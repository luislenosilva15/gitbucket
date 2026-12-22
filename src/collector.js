GHD.collect = async () => {
  const match = location.pathname.match(/^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)/);
  if (!match) throw new Error('Abra a página de um pull request antes de coletar.');
  const [, ws, repo, id] = match;
  const base = `/!api/2.0/repositories/${ws}/${repo}`;
  const pull = `${base}/pullrequests/${id}`;

  const MAX_STRING = 1500;
  const MAX_ITEMS = 40;
  const trim = (value, depth = 0) => {
    if (depth > 8) return '[deep]';
    if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[+${value.length - MAX_STRING}]` : value;
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_ITEMS).map((item) => trim(item, depth + 1));
      if (value.length > MAX_ITEMS) items.push(`[+${value.length - MAX_ITEMS} itens]`);
      return items;
    }
    if (value && typeof value === 'object') {
      const result = {};
      for (const [key, entry] of Object.entries(value)) {
        if (key === 'links') continue;
        result[key] = trim(entry, depth + 1);
      }
      return result;
    }
    return value;
  };

  const fetchJson = async (url) => {
    try {
      const response = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
      const text = await response.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
      return { url, status: response.status, body: trim(body) };
    } catch (failure) {
      return { url, error: String(failure) };
    }
  };

  const api = {};
  const endpoints = {
    pullrequest: pull,
    activity: `${pull}/activity?pagelen=50`,
    comments: `${pull}/comments?pagelen=100`,
    tasks: `${pull}/tasks?pagelen=100`,
    statuses: `${pull}/statuses?pagelen=50`,
    commits: `${pull}/commits?pagelen=50`,
    diffstat: `${pull}/diffstat?pagelen=100`,
    defaultReviewers: `${base}/effective-default-reviewers?pagelen=50`,
    branchRestrictions: `${base}/branch-restrictions?pagelen=50`,
  };
  await Promise.all(Object.entries(endpoints).map(async ([name, url]) => { api[name] = await fetchJson(url); }));

  const network = [...new Set(
    performance.getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((url) => /bitbucket\.org\/(!api|gateway|api)|api\.bitbucket\.org|graphql/.test(url))
      .map((url) => url.replace(/([?&](?:_|t|ts|cacheBust)=)\d+/g, '$1…'))
  )];

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'PATH', 'DEFS', 'G', 'TEMPLATE']);
  const outline = [];
  let budget = 4000;
  const ownText = (element) => [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent.trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  const walk = (element, depth) => {
    if (budget <= 0 || SKIP.has(element.tagName.toUpperCase())) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const testId = element.getAttribute('data-testid') || element.getAttribute('data-qa');
    const role = element.getAttribute('role');
    const label = element.getAttribute('aria-label');
    const text = ownText(element);
    const interesting = testId || role || label || element.id || text || /^(H[1-6]|BUTTON|A|SECTION|NAV|HEADER|ASIDE|MAIN|TEXTAREA|INPUT|IMG|TABLE|UL|LI)$/.test(element.tagName);
    if (interesting) {
      budget -= 1;
      const rect = element.getBoundingClientRect();
      const parts = [`${'  '.repeat(Math.min(depth, 30))}<${element.tagName.toLowerCase()}`];
      if (element.id) parts.push(`#${element.id}`);
      if (testId) parts.push(`testid=${testId}`);
      if (role) parts.push(`role=${role}`);
      if (label) parts.push(`aria=${JSON.stringify(label.slice(0, 60))}`);
      if (element.tagName === 'A') parts.push(`href=${(element.getAttribute('href') || '').slice(0, 80)}`);
      parts.push(`[${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}]>`);
      if (text) parts.push(JSON.stringify(text));
      outline.push(parts.join(' '));
    }
    for (const child of element.children) walk(child, interesting ? depth + 1 : depth);
  };
  const scope = document.querySelector('main, [role="main"], #root') || document.body;
  walk(scope, 0);

  const sanitized = scope.cloneNode(true);
  sanitized.querySelectorAll('script, style, noscript, svg path, svg defs').forEach((node) => node.remove());
  sanitized.querySelectorAll('*').forEach((node) => {
    for (const attribute of [...node.attributes]) {
      if (attribute.name === 'style' || attribute.name.startsWith('data-emotion') || attribute.name === 'srcset') node.removeAttribute(attribute.name);
      else if (attribute.value.length > 300) node.setAttribute(attribute.name, `${attribute.value.slice(0, 300)}…`);
    }
  });

  const report = {
    collectedAt: new Date().toISOString(),
    url: location.href,
    pr: { ws, repo, id },
    viewport: { width: innerWidth, height: innerHeight },
    colorMode: document.documentElement.getAttribute('data-color-mode'),
    extensionActive: document.documentElement.dataset.ghDiff === 'on',
    networkCalls: network,
    api,
    outline,
    outlineTruncated: budget <= 0,
    html: sanitized.outerHTML.replace(/\s{2,}/g, ' '),
  };

  const json = JSON.stringify(report, null, 1);
  return {
    file: `bb-pr-overview-${repo}-${id}.json`,
    json,
    summary: `${(json.length / 1024).toFixed(0)} KB · outline ${outline.length} nós · rede ${network.length} chamadas`,
  };
};

GHD.recorder = (() => {
  function askPage(cmd) {
    return new Promise((resolve, reject) => {
      const id = Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        removeEventListener('message', onReply);
        reject(new Error('O gravador não respondeu. Recarregue a aba do Bitbucket e tente de novo.'));
      }, 3000);
      function onReply(event) {
        if (event.source !== window || event.data?.ghdRecReply?.id !== id) return;
        clearTimeout(timer);
        removeEventListener('message', onReply);
        resolve(event.data.ghdRecReply);
      }
      addEventListener('message', onReply);
      window.postMessage({ ghdRec: { id, cmd } }, location.origin);
    });
  }

  async function snapshot() {
    const match = location.pathname.match(/^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)/);
    if (!match) return null;
    const [, ws, repo, id] = match;
    const pull = `/!api/2.0/repositories/${ws}/${repo}/pullrequests/${id}`;
    const get = async (url) => {
      try {
        const response = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
        return await response.json();
      } catch (failure) {
        return { error: String(failure) };
      }
    };
    const [info, comments] = await Promise.all([get(pull), get(`${pull}/comments?pagelen=100&sort=-created_on`)]);
    return {
      pr: { ws, repo, id },
      description: { raw: info.description, html: info.rendered?.description?.html },
      latestComments: (comments.values ?? []).slice(0, 5).map((item) => ({ id: item.id, raw: item.content?.raw, html: item.content?.html })),
    };
  }

  function pageConfigHints() {
    const KEYS = /clientId|client_id|mediaToken|media_token|baseUrl|bitbucket-cloud-repository|api\.media\.atlassian|tokenProvider|collectionName/g;
    const hints = [];
    for (const script of document.querySelectorAll('script:not([src])')) {
      const text = script.textContent;
      for (const match of text.matchAll(KEYS)) {
        const start = Math.max(0, match.index - 200);
        hints.push(text.slice(start, match.index + 300)
          .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted-jwt]')
          .replace(/("(?:[\w]*token[\w]*|secret|signature)"\s*:\s*")[^"]+/gi, '$1[redacted]'));
        if (hints.length >= 30) return hints;
      }
    }
    return hints;
  }

  async function stop() {
    const result = await askPage('stop');
    const report = {
      recordedFrom: result.startedAt,
      recordedUntil: new Date().toISOString(),
      url: location.href,
      after: await snapshot(),
      pageConfigHints: pageConfigHints(),
      requests: result.entries,
    };
    const json = JSON.stringify(report, null, 1);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return { file: `bb-upload-recording-${stamp}.json`, json, summary: `${result.entries.length} requisições · ${(json.length / 1024).toFixed(0)} KB` };
  }

  return { status: () => askPage('status'), start: () => askPage('start'), stop };
})();

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const recorderCommands = { 'ghd-record-status': 'status', 'ghd-record-start': 'start', 'ghd-record-stop': 'stop' };
  const command = recorderCommands[message?.type];
  if (command) {
    GHD.recorder[command]().then(
      (result) => respond({ ok: true, ...result, entries: undefined }),
      (failure) => respond({ ok: false, error: failure.message }),
    );
    return true;
  }
  if (message?.type !== 'ghd-collect') return false;
  GHD.collect().then(
    (result) => respond({ ok: true, ...result }),
    (failure) => respond({ ok: false, error: failure.message }),
  );
  return true;
});
