GHD.api = (() => {
  const base = ({ ws, repo }) => `/!api/2.0/repositories/${ws}/${repo}`;
  const pullBase = (pr) => `${base(pr)}/pullrequests/${pr.id}`;

  function localize(url) {
    return url
      .replace(/^https:\/\/api\.bitbucket\.org\/2\.0\//, '/!api/2.0/')
      .replace(/^https:\/\/bitbucket\.org\/!api\//, '/!api/');
  }

  function csrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function request(url, { method = 'GET', body, accept = 'application/json' } = {}) {
    const headers = { Accept: accept };
    if (method !== 'GET') {
      headers['X-CSRFToken'] = csrfToken();
      headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    const response = await fetch(localize(url), {
      method,
      headers,
      credentials: 'include',
      body: body === undefined || isForm ? body : JSON.stringify(body),
    });
    if (!response.ok) {
      let detail = '';
      try {
        const data = await response.json();
        detail = data?.error?.message ?? '';
      } catch {}
      throw new Error(detail || `Bitbucket returned ${response.status}`);
    }
    return response;
  }

  const getJson = async (url) => (await request(url)).json();
  const getText = async (url) => (await request(url, { accept: '*/*' })).text();

  async function getAll(url) {
    const values = [];
    let next = url;
    while (next) {
      const page = await getJson(next);
      values.push(...page.values);
      next = page.next;
    }
    return values;
  }

  // Atlassian Media API, used by Bitbucket for PR attachments.
  const MEDIA = 'https://api.media.atlassian.com';
  const CHUNK_SIZE = 5 * 1024 * 1024;

  // Same call Bitbucket's own page makes: returns a short-lived token for the repository's media collection.
  async function mediaAuth(pr) {
    const data = await getJson(`/!api/internal/repositories/${pr.ws}/${pr.repo}/media-authorization/`);
    const provider = data?.authProvider ?? {};
    if (!provider.token || !provider.clientId || !data?.collectionName) {
      throw new Error('Bitbucket did not return media credentials for this repository.');
    }
    return { token: provider.token, clientId: provider.clientId, baseUrl: provider.baseUrl || MEDIA, collection: data.collectionName };
  }

  async function mediaRequest(auth, path, { method = 'GET', body, json = true } = {}) {
    const headers = { Authorization: `Bearer ${auth.token}`, 'X-Client-Id': auth.clientId };
    if (json && body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers.Accept = 'application/json';
    }
    const response = await fetch(`${auth.baseUrl ?? MEDIA}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : json ? JSON.stringify(body) : body,
    });
    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.json())?.error?.title ?? '';
      } catch {}
      throw new Error(detail || `Media API returned ${response.status}`);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function sha256Hex(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async function uploadAttachment(pr, file, onProgress = () => {}) {
    const auth = await mediaAuth(pr);
    const fileId = crypto.randomUUID();
    const occurrenceKey = crypto.randomUUID();
    const created = await mediaRequest(auth, '/upload/createWithFiles?hashAlgorithm=sha256', {
      method: 'POST',
      body: { descriptors: [{ fileId, occurrenceKey, collection: auth.collection, size: file.size }] },
    });
    const uploadId = created.data.created[0].uploadId;

    const chunks = [];
    const total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    for (let index = 0; index < total; index += 1) {
      const blob = file.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
      const name = `sha256-${await sha256Hex(blob)}-${blob.size}`;
      await mediaRequest(auth, `/chunk/${name}?partNumber=${index + 1}&uploadId=${uploadId}`, { method: 'PUT', body: blob, json: false });
      chunks.push(name);
      onProgress((index + 1) / total);
    }
    await mediaRequest(auth, `/upload/${uploadId}/chunks`, { method: 'PUT', body: { chunks, offset: 0 } });
    const query = new URLSearchParams({ collection: auth.collection, occurrenceKey, replaceFileId: fileId });
    await mediaRequest(auth, `/file/upload?${query}`, {
      method: 'POST',
      body: { uploadId, name: file.name, mimeType: file.type || 'application/octet-stream', conditions: { size: file.size } },
    });
    await request(`/!api/internal/repositories/${pr.ws}/${pr.repo}/pullrequests/${pr.id}/bulk_attachments/`, {
      method: 'POST',
      body: [{ media_id: fileId }],
    });
    return fileId;
  }

  async function attachments(pr) {
    const fields = 'values.uuid,values.metadata,values.description,values.created_on,values.uploaded_by';
    const list = await getJson(`/!api/internal/repositories/${pr.ws}/${pr.repo}/pullrequests/${pr.id}/attachments?fields=${encodeURIComponent(fields)}&pagelen=100`);
    const values = list.values ?? [];
    if (!values.length) return { items: [], auth: null };
    const auth = await mediaAuth(pr);
    const details = await mediaRequest(auth, '/items', {
      method: 'POST',
      body: { descriptors: values.map((item) => ({ type: 'file', id: item.uuid, collection: auth.collection })) },
    });
    const byId = new Map((details?.data?.items ?? []).map((item) => [item.id, item.details]));
    const items = values.map((item) => ({ ...item, details: byId.get(item.uuid) ?? {} }));
    return { items, auth };
  }

  function mediaQuery(auth, extra = {}) {
    return new URLSearchParams({ client: auth.clientId, token: auth.token, collection: auth.collection, 'max-age': '3600', ...extra });
  }

  function mediaFileUrl(auth, id, { download = false } = {}) {
    return `${auth.baseUrl ?? MEDIA}/file/${id}/binary?${mediaQuery(auth, download ? { dl: 'true' } : {})}`;
  }

  // Artifact paths come from /items details, e.g. /file/<id>/artifact/video_640.mp4/binary (Bitbucket converts videos to mp4).
  function mediaArtifactUrl(auth, path) {
    return `${auth.baseUrl ?? MEDIA}${path}?${mediaQuery(auth)}`;
  }

  const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

  return {
    getJson,
    pullRequest: (pr) => getJson(`${pullBase(pr)}?fields=%2Bdestination.branch.merge_strategies%2C%2Bdestination.branch.default_merge_strategy`).catch(() => getJson(pullBase(pr))),
    activity: (pr) => getAll(`${pullBase(pr)}/activity?pagelen=50`),
    statuses: (pr) => getAll(`${pullBase(pr)}/statuses?pagelen=100`),
    tasks: (pr) => getAll(`${pullBase(pr)}/tasks?pagelen=100`),
    currentUser: () => getJson('/!api/2.0/user'),
    recommendedReviewers: async (pr) => {
      const data = await getJson(`/!api/internal/repositories/${pr.ws}/${pr.repo}/recommended-reviewers`);
      const list = Array.isArray(data) ? data : data.values ?? [];
      return list.map((entry) => entry.user ?? entry);
    },
    workspaceMembers: async (ws) => {
      const users = [];
      let next = `/!api/2.0/workspaces/${ws}/members?pagelen=100`;
      for (let pages = 0; next && pages < 30; pages += 1) {
        const page = await getJson(next);
        users.push(...page.values.map((membership) => membership.user));
        next = page.next;
      }
      return users;
    },
    updatePullRequest: async (pr, body) => (await request(pullBase(pr), { method: 'PUT', body })).json(),
    updateComment: async (pr, id, body) => (await request(`${pullBase(pr)}/comments/${id}`, { method: 'PUT', body })).json(),
    deleteComment: (pr, id) => request(`${pullBase(pr)}/comments/${id}`, { method: 'DELETE' }),
    addTask: async (pr, body) => (await request(`${pullBase(pr)}/tasks`, { method: 'POST', body })).json(),
    updateTask: async (pr, id, body) => (await request(`${pullBase(pr)}/tasks/${id}`, { method: 'PUT', body })).json(),
    deleteTask: (pr, id) => request(`${pullBase(pr)}/tasks/${id}`, { method: 'DELETE' }),
    unapprove: (pr) => request(`${pullBase(pr)}/approve`, { method: 'DELETE' }),
    removeRequestChanges: (pr) => request(`${pullBase(pr)}/request-changes`, { method: 'DELETE' }),
    merge: async (pr, body) => (await request(`${pullBase(pr)}/merge`, { method: 'POST', body })).status,
    decline: (pr) => request(`${pullBase(pr)}/decline`, { method: 'POST' }),
    diff: (pr) => getText(`${pullBase(pr)}/diff`),
    comments: (pr) => getAll(`${pullBase(pr)}/comments?pagelen=100`),
    commits: (pr) => getAll(`${pullBase(pr)}/commits?pagelen=100`),
    fileContent: (pr, commit, path) => getText(`${base(pr)}/src/${commit}/${encodePath(path)}`),
    addComment: async (pr, body) => (await request(`${pullBase(pr)}/comments`, { method: 'POST', body })).json(),
    approve: (pr) => request(`${pullBase(pr)}/approve`, { method: 'POST' }),
    uploadAttachment,
    attachments,
    mediaFileUrl,
    mediaArtifactUrl,
    requestChanges: (pr) => request(`${pullBase(pr)}/request-changes`, { method: 'POST' }),
  };
})();
