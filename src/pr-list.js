GHD.prList = (() => {
  const { icons, syntax, people } = GHD;
  const esc = syntax.escapeHtml;
  const PAGE_SIZE = 25;
  const DEFAULT_QUERY = 'is:pr is:open ';
  const SORTS = {
    'created-desc': { label: 'Newest', api: '-created_on' },
    'created-asc': { label: 'Oldest', api: 'created_on' },
    'updated-desc': { label: 'Recently updated', api: '-updated_on' },
    'updated-asc': { label: 'Least recently updated', api: 'updated_on' },
  };
  const STATES = { open: ['OPEN'], closed: ['MERGED', 'DECLINED', 'SUPERSEDED'], merged: ['MERGED'], declined: ['DECLINED'], all: ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED'] };
  const stores = new Map();
  const counts = new Map();

  const repoKey = (ref) => `${ref.ws}/${ref.repo}`;
  const repoUrl = (ref) => `https://bitbucket.org/${ref.ws}/${ref.repo}`;
  const apiBase = (ref) => `/!api/2.0/repositories/${ref.ws}/${ref.repo}/pullrequests`;
  const time = (date) => GHD.conversation.time(date);
  const avatar = (user, size, className) => GHD.conversation.avatar(user, size, className);

  function headerHtml(ref, active) {
    switcher.open = false;
    const openCount = counts.get(repoKey(ref))?.open;
    const item = (key, icon, label, href, counter = '') =>
      `<a class="UnderlineNav-item${key === active ? ' selected' : ''}" href="${esc(href)}"${key === active ? ' aria-current="page"' : ''}>${icons(icon)}<span>${label}</span>${counter !== '' ? `<span class="Counter">${counter}</span>` : ''}</a>`;
    return `<header class="AppHeader">
      <div class="AppHeader-globalBar">
        <div class="AppHeader-context">
          <button type="button" class="btn-octicon AppHeader-button" data-action="close" aria-label="Back to Bitbucket" title="Back to Bitbucket (Esc)">${icons('x')}</button>
          <a class="AppHeader-context-item" href="https://bitbucket.org/${esc(ref.ws)}/">${esc(ref.ws)}</a><span class="AppHeader-separator">/</span>
          <div class="repo-switcher" data-ws="${esc(ref.ws)}" data-repo="${esc(ref.repo)}">
            <button type="button" class="AppHeader-context-item repo-switcher-button" data-action="repo-switcher" aria-haspopup="true" aria-expanded="false" title="Switch repository"><strong>${esc(ref.repo)}</strong>${icons('triangle-down')}</button>
            <div class="repo-switcher-slot"></div>
          </div>
        </div>
        <button type="button" class="btn btn-sm" data-action="close">Open in Bitbucket</button>
      </div>
      <nav class="UnderlineNav" aria-label="Repository">
        ${item('code', 'code', 'Code', `${repoUrl(ref)}/src`)}
        ${item('pulls', 'git-pull-request', 'Pull requests', `${repoUrl(ref)}/pull-requests/`, openCount ?? '')}
        ${item('pipelines', 'play', 'Pipelines', `${repoUrl(ref)}/pipelines`)}
        ${item('branches', 'git-branch', 'Branches', `${repoUrl(ref)}/branches/`)}
        ${item('commits', 'git-commit', 'Commits', `${repoUrl(ref)}/commits/`)}
      </nav>
    </header>`;
  }

  const repositories = new Map();
  const switcher = { open: false, filter: '', root: null };
  const REPO_PAGE_TIMEOUT = 20000;

  function withTimeout(promise) {
    return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('Bitbucket took too long to answer')), REPO_PAGE_TIMEOUT))]);
  }

  function refreshSwitcherLists() {
    if (!switcher.open || !switcher.root) return;
    for (const element of switcher.root.querySelectorAll('.repo-switcher')) {
      const list = element.querySelector('.repo-switcher-list');
      if (list) list.innerHTML = switcherListHtml(element);
    }
  }

  function loadRepositories(ws) {
    const current = repositories.get(ws);
    if (current && !current.error) return;
    const entry = { list: [], done: false, error: '' };
    repositories.set(ws, entry);
    (async () => {
      let next = `/!api/2.0/repositories/${encodeURIComponent(ws)}?pagelen=100&sort=-updated_on&fields=next,values.slug,values.name,values.is_private`;
      for (let pages = 0; next && pages < 30; pages += 1) {
        const page = await withTimeout(GHD.api.getJson(next));
        entry.list.push(...(page.values ?? []));
        next = page.next;
        refreshSwitcherLists();
      }
    })()
      .catch((failure) => {
        entry.error = failure?.message || 'Unknown error';
      })
      .finally(() => {
        entry.done = true;
        refreshSwitcherLists();
      });
  }

  function switcherListHtml(element) {
    const { ws, repo } = element.dataset;
    const entry = repositories.get(ws);
    const loading = !entry || !entry.done;
    const wanted = switcher.filter.trim().toLowerCase();
    const matches = (entry?.list ?? []).filter((item) => !wanted || [item.slug, item.name].some((name) => (name ?? '').toLowerCase().includes(wanted)));
    const rows = matches
      .map((item) => {
        const selected = item.slug === repo;
        return `<a class="select-menu-item repo-switcher-option" href="https://bitbucket.org/${esc(ws)}/${esc(item.slug)}/pull-requests/" aria-checked="${selected}">
          <span class="select-menu-check">${selected ? icons('check') : ''}</span>
          <span class="reviewer-option-text"><strong>${esc(item.name ?? item.slug)}</strong>${item.name && item.name !== item.slug ? ` <small>${esc(item.slug)}</small>` : ''}</span>
          ${item.is_private ? '<span class="Label">Private</span>' : ''}
        </a>`;
      })
      .join('');
    const status = entry?.error
      ? `<p class="select-menu-status">Could not load repositories: ${esc(entry.error)} <button type="button" class="btn-link" data-action="repo-retry">Try again</button></p>`
      : loading
        ? `<p class="select-menu-status">Loading repositories…${entry?.list.length ? ` (${entry.list.length})` : ''}</p>`
        : matches.length
          ? ''
          : '<p class="select-menu-status">No matching repositories</p>';
    return `${rows}${status}`;
  }

  function renderSwitcher(element) {
    const slot = element.querySelector('.repo-switcher-slot');
    element.querySelector('.repo-switcher-button')?.setAttribute('aria-expanded', String(switcher.open));
    if (!switcher.open) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `<div class="list-menu list-menu-left repo-switcher-menu">
      <div class="sidebar-menu-header"><span>Switch repository</span><button type="button" class="btn-octicon" data-action="repo-switcher" aria-label="Close">${icons('x')}</button></div>
      <div class="sidebar-menu-filter"><input type="text" class="form-control" data-input="repo-filter" placeholder="Find a repository" value="${esc(switcher.filter)}"></div>
      <div class="sidebar-menu-list repo-switcher-list">${switcherListHtml(element)}</div>
    </div>`;
  }

  function closeSwitcher(root) {
    if (!switcher.open) return;
    switcher.open = false;
    for (const element of root.querySelectorAll('.repo-switcher')) renderSwitcher(element);
  }

  function handleHeaderClick(target, root) {
    switcher.root = root;
    const element = target.closest('.repo-switcher');
    if (!element) {
      closeSwitcher(root);
      return false;
    }
    if (target.closest('[data-action="repo-retry"]')) {
      loadRepositories(element.dataset.ws);
      refreshSwitcherLists();
    } else if (target.closest('[data-action="repo-switcher"]')) {
      switcher.open = !switcher.open;
      switcher.filter = '';
      if (switcher.open) loadRepositories(element.dataset.ws);
      renderSwitcher(element);
      if (switcher.open) element.querySelector('[data-input="repo-filter"]')?.focus();
    }
    return !target.closest('a[href]');
  }

  function handleHeaderInput(target) {
    if (target.dataset.input !== 'repo-filter') return false;
    const element = target.closest('.repo-switcher');
    switcher.filter = target.value;
    const list = element?.querySelector('.repo-switcher-list');
    if (list) list.innerHTML = switcherListHtml(element);
    return true;
  }

  function handleHeaderKey(event) {
    if (event.target.dataset?.input !== 'repo-filter') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.target.closest('.repo-switcher')?.querySelector('.repo-switcher-option')?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      switcher.open = false;
      renderSwitcher(event.target.closest('.repo-switcher'));
    }
  }

  function tokenize(query) {
    return query.match(/[^\s:"]+:"[^"]*"|[^\s"]+|"[^"]*"/g) ?? [];
  }

  const unquote = (value) => value.replace(/^"|"$/g, '');

  function parse(query) {
    const parsed = { state: 'all', author: null, reviewRequested: null, draft: null, base: null, head: null, sort: 'created-desc', text: [] };
    for (const token of tokenize(query)) {
      const match = token.match(/^(-?)([a-z-]+):(.+)$/);
      if (!match) {
        parsed.text.push(unquote(token));
        continue;
      }
      const [, , key, raw] = match;
      const value = unquote(raw);
      if (key === 'is') {
        if (STATES[value]) parsed.state = value;
        else if (value === 'draft') parsed.draft = true;
      } else if (key === 'state' && STATES[value]) parsed.state = value;
      else if (key === 'author') parsed.author = value;
      else if (key === 'review-requested') parsed.reviewRequested = value;
      else if (key === 'base') parsed.base = value;
      else if (key === 'head') parsed.head = value;
      else if (key === 'sort' && SORTS[value]) parsed.sort = value;
      else parsed.text.push(token);
    }
    return parsed;
  }

  function setQualifier(query, key, value) {
    const kept = tokenize(query).filter((token) => !token.startsWith(`${key}:`) && token !== 'is:pr');
    const extra = value == null ? [] : [`${key}:${/\s/.test(value) ? `"${value}"` : value}`];
    return `is:pr ${[...kept, ...extra].join(' ')} `.replace(/\s+/g, ' ');
  }

  function resolveUser(value) {
    if (value === '@me') return people.me();
    const wanted = value.replace(/^@/, '').toLowerCase();
    return people.search(value.replace(/^@/, ''), { limit: 50 }).find((user) => [user.nickname, user.display_name].some((name) => (name ?? '').toLowerCase() === wanted)) ?? null;
  }

  const quoteQ = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

  function filterQ(parsed) {
    const clauses = [];
    if (parsed.author) {
      const user = resolveUser(parsed.author);
      clauses.push(user ? `author.uuid=${quoteQ(user.uuid)}` : `author.display_name ~ ${quoteQ(parsed.author.replace(/^@/, ''))}`);
    }
    if (parsed.reviewRequested) {
      const user = resolveUser(parsed.reviewRequested);
      clauses.push(user ? `reviewers.uuid=${quoteQ(user.uuid)}` : `reviewers.display_name ~ ${quoteQ(parsed.reviewRequested.replace(/^@/, ''))}`);
    }
    if (parsed.draft) clauses.push('draft=true');
    if (parsed.base) clauses.push(`destination.branch.name=${quoteQ(parsed.base)}`);
    if (parsed.head) clauses.push(`source.branch.name=${quoteQ(parsed.head)}`);
    const text = parsed.text.join(' ').trim();
    if (text) clauses.push(/^#?\d+$/.test(text) ? `id=${text.replace('#', '')}` : `(title ~ ${quoteQ(text)} OR description ~ ${quoteQ(text)})`);
    return clauses.join(' AND ');
  }

  function listUrl(ref, states, q, { sort, page = 1, pagelen = PAGE_SIZE, fields } = {}) {
    const params = new URLSearchParams();
    for (const state of states) params.append('state', state);
    if (q) params.set('q', q);
    if (sort) params.set('sort', sort);
    params.set('page', page);
    params.set('pagelen', pagelen);
    if (fields) params.set('fields', fields);
    return `${apiBase(ref)}?${params}`;
  }

  async function count(ref, states, q) {
    try {
      const data = await GHD.api.getJson(listUrl(ref, states, q, { pagelen: 1, fields: 'size' }));
      return typeof data.size === 'number' ? data.size : null;
    } catch {
      return null;
    }
  }

  async function load(store, ctx) {
    const parsed = parse(store.query);
    const q = filterQ(parsed);
    const token = {};
    store.token = token;
    store.loading = true;
    store.error = '';
    render(store, ctx);
    try {
      if (!people.me()) people.setMe(await GHD.api.currentUser().catch(() => null));
      if ((parsed.author && parsed.author !== '@me') || (parsed.reviewRequested && parsed.reviewRequested !== '@me')) await people.load();
      const [result, open, closed] = await Promise.all([
        GHD.api.getJson(listUrl(store.ref, STATES[parsed.state], filterQ(parse(store.query)), { sort: SORTS[parsed.sort].api, page: store.page, fields: '+values.participants,+values.reviewers,+values.draft,+values.task_count' })),
        count(store.ref, STATES.open, q),
        count(store.ref, STATES.closed, q),
      ]);
      if (store.token !== token) return;
      store.result = result;
      store.counts = { open, closed };
      if (!q) counts.set(repoKey(store.ref), { open, closed });
      people.remember(result.values.flatMap((pr) => [pr.author, ...(pr.reviewers ?? [])]));
    } catch (failure) {
      if (store.token !== token) return;
      store.error = failure.message;
      store.result = null;
    }
    store.loading = false;
    render(store, ctx);
    loadChecks(store, ctx, token);
  }

  function checksIcon(statuses) {
    if (!statuses.length) return '';
    const failed = statuses.filter((status) => status.state === 'FAILED' || status.state === 'STOPPED').length;
    const pending = statuses.filter((status) => status.state === 'INPROGRESS').length;
    const passed = statuses.filter((status) => status.state === 'SUCCESSFUL').length;
    const title = `${passed} / ${statuses.length} checks OK`;
    if (failed) return `<span class="pr-row-checks color-danger" title="${title}">${icons('x')}</span>`;
    if (pending) return `<span class="pr-row-checks color-attention" title="${title}">${icons('dot-fill')}</span>`;
    return `<span class="pr-row-checks color-success" title="${title}">${icons('check')}</span>`;
  }

  async function loadChecks(store, ctx, token) {
    const values = store.result?.values ?? [];
    await Promise.all(
      values.map(async (pr) => {
        if (store.checks.has(pr.id)) return;
        try {
          const data = await GHD.api.getJson(`${apiBase(store.ref)}/${pr.id}/statuses?pagelen=50`);
          store.checks.set(pr.id, data.values ?? []);
        } catch {
          store.checks.set(pr.id, []);
        }
        if (store.token !== token) return;
        const slot = ctx.container()?.querySelector(`[data-checks="${pr.id}"]`);
        if (slot) slot.innerHTML = checksIcon(store.checks.get(pr.id));
      }),
    );
  }

  function stateIcon(pr) {
    if (pr.state === 'MERGED') return `<span class="pr-row-icon color-done" title="Merged">${icons('git-merge')}</span>`;
    if (pr.state !== 'OPEN') return `<span class="pr-row-icon color-danger" title="Closed">${icons('git-pull-request-closed')}</span>`;
    if (pr.draft) return `<span class="pr-row-icon color-muted" title="Draft">${icons('git-pull-request-draft')}</span>`;
    return `<span class="pr-row-icon color-success" title="Open">${icons('git-pull-request')}</span>`;
  }

  function reviewLabel(pr) {
    if (pr.state !== 'OPEN') return '';
    if (pr.draft) return ' • Draft';
    const participants = pr.participants ?? [];
    if (participants.some((participant) => participant.state === 'changes_requested')) return ' • <span class="color-danger">Changes requested</span>';
    if (participants.some((participant) => participant.approved)) return ' • <span class="color-success">Approved</span>';
    if ((pr.reviewers ?? []).length) return ' • Review required';
    return '';
  }

  function rowHtml(store, pr) {
    const url = `${repoUrl(store.ref)}/pull-requests/${pr.id}`;
    const who = `<a class="Link--secondary pr-row-author" href="#" data-action="list-author" data-name="${esc(pr.author?.display_name ?? '')}" title="Open pull requests created by ${esc(pr.author?.display_name ?? '')}">${esc(pr.author?.display_name ?? 'Ghost')}</a>`;
    const meta =
      pr.state === 'OPEN'
        ? `#${pr.id} opened ${time(pr.created_on)} by ${who}`
        : `#${pr.id} by ${who} was ${pr.state === 'MERGED' ? 'merged' : 'closed'} ${time(pr.updated_on)}`;
    const tasks = pr.task_count ? ` • ${icons('check-circle', 12)} ${pr.task_count} task${pr.task_count === 1 ? '' : 's'}` : '';
    const allReviewers = [...(pr.reviewers ?? [])];
    for (const participant of pr.participants ?? []) {
      const reviewed = participant.approved || participant.state === 'approved' || participant.state === 'changes_requested';
      if (reviewed && participant.user?.uuid && !allReviewers.some((user) => user.uuid === participant.user.uuid)) allReviewers.push(participant.user);
    }
    const reviewers = allReviewers.slice(0, 4);
    const stack = reviewers.length
      ? `<span class="AvatarStack" title="Reviewers: ${esc(allReviewers.map((user) => user.display_name).join(', '))}">${reviewers.map((user) => avatar(user, 20, 'AvatarStack-item')).join('')}</span>`
      : '';
    const assignee = pr.author ? `<span class="AvatarStack" title="Assigned to ${esc(pr.author.display_name ?? '')}">${avatar(pr.author, 20, 'AvatarStack-item')}</span>` : '';
    const comments = pr.comment_count ? `<a class="Link--muted pr-row-comments" href="${esc(url)}/overview" aria-label="${pr.comment_count} comments">${icons('comment')}<span>${pr.comment_count}</span></a>` : '';
    return `<div class="pr-row">
      ${stateIcon(pr)}
      <div class="pr-row-main">
        <div class="pr-row-heading">
          <a class="Link--primary pr-row-title" href="${esc(url)}">${esc(pr.title)}</a>
          <span data-checks="${pr.id}">${store.checks.has(pr.id) ? checksIcon(store.checks.get(pr.id)) : ''}</span>
          <span class="pr-row-branch" title="${esc(pr.source?.branch?.name ?? '')} → ${esc(pr.destination?.branch?.name ?? '')}">${icons('git-branch', 12)} ${esc(pr.destination?.branch?.name ?? '')}</span>
        </div>
        <div class="pr-row-meta">${meta}${reviewLabel(pr)}${tasks}</div>
      </div>
      <div class="pr-row-side">
        <span class="pr-row-side-cell pr-row-side-assignees">${assignee}</span>
        <span class="pr-row-side-cell">${stack}</span>
        <span class="pr-row-side-cell pr-row-side-comments">${comments}</span>
      </div>
    </div>`;
  }

  function menuHtml(store) {
    const parsed = parse(store.query);
    const option = (action, value, label, selected, detail = '') =>
      `<button type="button" class="select-menu-item" data-action="${action}" data-value="${esc(value)}" aria-checked="${selected}">
        <span class="select-menu-check">${selected ? icons('check') : ''}</span>
        <span>${label}${detail ? `<small>${detail}</small>` : ''}</span>
      </button>`;
    const header = (title) => `<div class="sidebar-menu-header"><span>${title}</span><button type="button" class="btn-octicon" data-action="list-menu" data-menu="" aria-label="Close">${icons('x')}</button></div>`;
    if (store.menu === 'filters') {
      const presets = [
        ['is:pr is:open ', 'Open pull requests'],
        ['is:pr is:open author:@me ', 'Your pull requests'],
        ['is:pr is:open review-requested:@me ', 'Everything that needs your review'],
        ['is:pr is:closed ', 'Closed pull requests'],
        ['is:pr is:merged ', 'Merged pull requests'],
      ];
      return `<div class="list-menu list-menu-left">${header('Filter pull requests')}${presets.map(([query, label]) => option('list-preset', query, label, store.query.trim() === query.trim())).join('')}</div>`;
    }
    if (store.menu === 'author') {
      const users = people.search(store.authorFilter, { limit: 20 });
      const rows = users
        .map((user) => {
          const selected = parsed.author && [user.display_name, user.nickname].some((name) => (name ?? '').toLowerCase() === parsed.author.replace(/^@/, '').toLowerCase());
          return `<button type="button" class="select-menu-item reviewer-option" data-action="list-set-author" data-value="${esc(user.display_name ?? '')}" aria-checked="${Boolean(selected)}">
            <span class="select-menu-check">${selected ? icons('check') : ''}</span>${avatar(user, 20)}
            <span class="reviewer-option-text"><strong>${esc(user.display_name ?? '')}</strong>${user.nickname && user.nickname !== user.display_name ? ` <small>${esc(user.nickname)}</small>` : ''}</span>
          </button>`;
        })
        .join('');
      return `<div class="list-menu">${header('Filter by author')}
        <div class="sidebar-menu-filter"><input type="text" class="form-control" data-input="list-author-filter" placeholder="Filter users" value="${esc(store.authorFilter)}"></div>
        <div class="sidebar-menu-list">${parsed.author ? option('list-set-author', '', 'Clear author filter', false) : ''}${rows || `<p class="select-menu-status">${store.peopleLoading ? 'Loading people…' : 'No matching users'}</p>`}</div>
      </div>`;
    }
    if (store.menu === 'reviews') {
      return `<div class="list-menu">${header('Filter by reviews')}
        ${option('list-set-review', '', 'Any review state', !parsed.reviewRequested && !parsed.draft)}
        ${option('list-set-review', 'review-requested', 'Awaiting review from you', parsed.reviewRequested === '@me')}
        ${option('list-set-review', 'draft', 'Draft', Boolean(parsed.draft))}
      </div>`;
    }
    if (store.menu === 'sort') {
      return `<div class="list-menu">${header('Sort by')}${Object.entries(SORTS)
        .map(([key, sort]) => option('list-set-sort', key, sort.label, parsed.sort === key))
        .join('')}</div>`;
    }
    return '';
  }

  function paginationHtml(store) {
    const size = store.result?.size;
    const current = store.page;
    const last = typeof size === 'number' ? Math.max(1, Math.ceil(size / PAGE_SIZE)) : current + (store.result?.next ? 1 : 0);
    if (last <= 1) return '';
    const pages = new Set([1, last, current - 1, current, current + 1, 2, last - 1].filter((number) => number >= 1 && number <= last));
    const sorted = [...pages].sort((a, b) => a - b);
    const items = [];
    let previous = 0;
    for (const number of sorted) {
      if (number - previous > 1) items.push('<span class="pagination-gap">…</span>');
      items.push(number === current ? `<em class="pagination-current" aria-current="page">${number}</em>` : `<button type="button" data-action="list-page" data-value="${number}">${number}</button>`);
      previous = number;
    }
    return `<nav class="pagination" aria-label="Pagination">
      <button type="button" class="pagination-previous" data-action="list-page" data-value="${current - 1}"${current <= 1 ? ' disabled' : ''}>${icons('chevron-left')} Previous</button>
      ${items.join('')}
      <button type="button" class="pagination-next" data-action="list-page" data-value="${current + 1}"${current >= last ? ' disabled' : ''}>Next ${icons('chevron-right')}</button>
    </nav>`;
  }

  function render(store, ctx) {
    const container = ctx.container();
    if (!container) return;
    const parsed = parse(store.query);
    const openActive = parsed.state === 'open';
    const closedActive = ['closed', 'merged', 'declined'].includes(parsed.state);
    const number = (value) => (value == null ? '' : `${value.toLocaleString('en')} `);
    const toggle = (target, icon, label, value, active) =>
      `<button type="button" class="table-list-header-toggle-item${active ? ' selected' : ''}" data-action="list-state" data-value="${target}">${icons(icon)} ${number(value)}${label}</button>`;
    const filterButton = (menu, label) =>
      `<div class="list-filter"><button type="button" class="btn-link list-filter-button" data-action="list-menu" data-menu="${menu}">${label} ${icons('triangle-down')}</button>${store.menu === menu ? menuHtml(store) : ''}</div>`;
    let rows;
    if (store.loading && !store.result) rows = '<div class="blankslate list-blankslate"><span class="spinner"></span></div>';
    else if (store.error) rows = `<div class="blankslate list-blankslate"><div class="flash flash-error">Could not load pull requests: ${esc(store.error)}</div></div>`;
    else if (!store.result?.values?.length) rows = `<div class="blankslate list-blankslate">${icons('git-pull-request', 24)}<h3>No results matched your search.</h3><p>Try a different search, or clear the filters.</p></div>`;
    else rows = store.result.values.map((pr) => rowHtml(store, pr)).join('');
    const customized = store.query.trim() !== DEFAULT_QUERY.trim();
    container.innerHTML = `<div class="list-page${store.loading ? ' is-loading' : ''}">
      <div class="subnav">
        <div class="subnav-search-group">
          <div class="list-filter">
            <button type="button" class="btn subnav-filters" data-action="list-menu" data-menu="filters">Filters ${icons('triangle-down')}</button>
            ${store.menu === 'filters' ? menuHtml(store) : ''}
          </div>
          <label class="subnav-search">${icons('search')}<input type="text" class="form-control subnav-search-input" data-input="list-search" value="${esc(store.query)}" aria-label="Search all pull requests"></label>
        </div>
        <a class="btn btn-primary" href="${esc(repoUrl(store.ref))}/pull-requests/new">New pull request</a>
      </div>
      ${customized ? `<button type="button" class="btn-link list-clear" data-action="list-clear">${icons('x-circle-fill')} Clear current search query, filters, and sorts</button>` : ''}
      <div class="Box list-box">
        <div class="Box-header table-list-header">
          <div class="table-list-header-toggle">
            ${toggle('open', 'git-pull-request', 'Open', store.counts?.open, openActive)}
            ${toggle('closed', 'check', 'Closed', store.counts?.closed, closedActive)}
          </div>
          <div class="table-list-filters">
            ${filterButton('author', 'Author')}
            ${filterButton('reviews', 'Reviews')}
            ${filterButton('sort', 'Sort')}
          </div>
        </div>
        ${rows}
      </div>
      ${paginationHtml(store)}
      <p class="protip">${icons('light-bulb')} <strong>ProTip!</strong> Type <code>author:@me</code>, <code>review-requested:@me</code>, <code>base:branch</code> or <code>sort:updated-desc</code> in the search box.</p>
    </div>`;
    ctx.updateHeader?.();
  }

  function storeFor(ref) {
    const key = repoKey(ref);
    if (!stores.has(key)) stores.set(key, { ref, query: DEFAULT_QUERY, page: 1, result: null, counts: null, checks: new Map(), menu: null, authorFilter: '', loading: false, error: '' });
    return stores.get(key);
  }

  let currentStore = null;

  function mount(ref, ctx) {
    currentStore = storeFor(ref);
    const fromUrl = new URLSearchParams(location.search).get('state');
    if (!currentStore.result && fromUrl) {
      const state = { OPEN: 'open', MERGED: 'merged', DECLINED: 'declined', ALL: 'all' }[fromUrl.toUpperCase()];
      if (state) currentStore.query = setQualifier(currentStore.query, 'is', state);
    }
    if (currentStore.result) render(currentStore, ctx);
    else load(currentStore, ctx);
  }

  function apply(query, ctx) {
    currentStore.query = query.trim() ? `${query.trim()} ` : DEFAULT_QUERY;
    currentStore.page = 1;
    currentStore.menu = null;
    load(currentStore, ctx);
  }

  function refreshAuthorList(ctx) {
    const list = ctx.container()?.querySelector('.list-menu .sidebar-menu-list');
    if (!list) return;
    const field = ctx.container().querySelector('[data-input="list-author-filter"]');
    const caret = field?.selectionStart;
    render(currentStore, ctx);
    const next = ctx.container().querySelector('[data-input="list-author-filter"]');
    if (next) {
      next.focus();
      next.setSelectionRange(caret, caret);
    }
  }

  function handleClick(target, ctx) {
    const store = currentStore;
    if (!store) return;
    const control = target.closest('[data-action]');
    const action = control?.dataset.action;
    if (store.menu && !target.closest('.list-menu') && action !== 'list-menu') {
      store.menu = null;
      render(store, ctx);
      if (!action) return;
    }
    if (!action) return;
    const { value } = control.dataset;
    if (action === 'list-menu') {
      const menu = control.dataset.menu;
      store.menu = !menu || store.menu === menu ? null : menu;
      store.authorFilter = '';
      render(store, ctx);
      if (store.menu === 'author') {
        ctx.container().querySelector('[data-input="list-author-filter"]')?.focus();
        store.peopleLoading = true;
        people.load().then(() => {
          store.peopleLoading = false;
          if (store.menu === 'author') refreshAuthorList(ctx);
        });
      }
    } else if (action === 'list-state') {
      apply(setQualifier(store.query, 'is', value), ctx);
    } else if (action === 'list-preset') {
      apply(value, ctx);
    } else if (action === 'list-set-author' || action === 'list-author') {
      const name = action === 'list-author' ? control.dataset.name : value;
      apply(setQualifier(store.query, 'author', name || null), ctx);
    } else if (action === 'list-set-review') {
      let query = setQualifier(store.query, 'review-requested', value === 'review-requested' ? '@me' : null);
      query = tokenize(query)
        .filter((token) => token !== 'is:draft')
        .join(' ');
      if (value === 'draft') query = `${query} is:draft`;
      apply(query, ctx);
    } else if (action === 'list-set-sort') {
      apply(setQualifier(store.query, 'sort', value === 'created-desc' ? null : value), ctx);
    } else if (action === 'list-clear') {
      apply(DEFAULT_QUERY, ctx);
    } else if (action === 'list-page') {
      store.page = Number(value);
      load(store, ctx);
      ctx.scrollTop();
    }
  }

  function handleInput(target, ctx) {
    if (target.dataset.input !== 'list-author-filter' || !currentStore) return;
    currentStore.authorFilter = target.value;
    refreshAuthorList(ctx);
  }

  function handleKey(event, ctx) {
    if (event.key === 'Enter' && event.target.dataset?.input === 'list-search' && currentStore) {
      event.preventDefault();
      apply(event.target.value, ctx);
    }
  }

  return { headerHtml, handleHeaderClick, handleHeaderInput, handleHeaderKey, mount, handleClick, handleInput, handleKey };
})();
