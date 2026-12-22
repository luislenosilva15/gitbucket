GHD.app = (() => {
  const { icons, api, syntax, fileView } = GHD;
  const esc = syntax.escapeHtml;
  let host = null;
  let shadow = null;
  let root = null;
  let launcher = null;
  let ready = null;
  let page = null;
  let onClose = () => {};
  const prefs = { mode: 'split', treeOpen: true };

  const keyOf = (pr) => `${pr.ws}/${pr.repo}/${pr.id}`;
  const prUrl = (pr) => `https://bitbucket.org/${pr.ws}/${pr.repo}/pull-requests/${pr.id}`;

  function ensureHost() {
    if (ready) return ready;
    ready = (async () => {
      host = document.createElement('ghd-root');
      shadow = host.attachShadow({ mode: 'open' });
      const css = await (await fetch(chrome.runtime.getURL('src/viewer.css'))).text();
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
      root = document.createElement('div');
      root.className = 'app';
      root.hidden = true;
      launcher = document.createElement('button');
      launcher.type = 'button';
      launcher.className = 'launcher';
      launcher.hidden = true;
      launcher.innerHTML = `${icons('git-pull-request')}<span>GitHub view</span>`;
      shadow.append(root, launcher);
      document.documentElement.append(host);
      const stored = await chrome.storage.local.get({ mode: 'split', treeOpen: true });
      Object.assign(prefs, stored);
      root.addEventListener('click', onClick);
      root.addEventListener('change', onChange);
      root.addEventListener('input', onInput);
      root.addEventListener('scroll', onScroll, { passive: true });
      GHD.mentions.attach(root);
      root.addEventListener('keydown', (event) => {
        GHD.prList.handleHeaderKey(event);
        if (page?.kind === 'list') GHD.prList.handleKey(event, listContext());
        if (event.key === 'Enter' && event.target.dataset?.input === 'new-task') {
          event.preventDefault();
          root.querySelector('[data-action="task-add"]')?.click();
        }
      });
      document.addEventListener('keydown', onKey, true);
    })();
    return ready;
  }

  function theme() {
    const mode = document.documentElement.getAttribute('data-color-mode');
    if (mode === 'dark' || mode === 'light') return mode;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function context() {
    return {
      pr: page.pr,
      sourceCommit: page.info?.source?.commit?.hash,
      mode: () => prefs.mode,
      fileUrl: (file) => `https://bitbucket.org/${page.pr.ws}/${page.pr.repo}/src/${page.info?.source?.commit?.hash ?? 'HEAD'}/${file.path}`,
      commentCreated: (created) => registerComment(created, true),
    };
  }

  function registerComment(created, fromFiles) {
    page.comments.push(created);
    if (fromFiles || !page.files) return;
    const parentId = created.parent?.id;
    const state = parentId
      ? page.files.find((candidate) => candidate.threadIndex.has(parentId))
      : created.inline && page.files.find((candidate) => [candidate.file.path, candidate.file.newPath, candidate.file.oldPath].includes(created.inline.path));
    if (state) fileView.addComment(state, created);
  }

  async function setLauncher(pr, open) {
    await ensureHost();
    launcher.onclick = () => open(pr);
    launcher.dataset.theme = theme();
    launcher.hidden = !pr || !root.hidden;
  }

  async function open(pr, closeHandler, tab = 'conversation') {
    await ensureHost();
    onClose = closeHandler ?? (() => {});
    GHD.people.setScope(pr);
    root.dataset.theme = theme();
    root.hidden = false;
    launcher.hidden = true;
    document.documentElement.style.setProperty('overflow', 'hidden', 'important');
    if (!page || keyOf(page.pr) !== keyOf(pr) || page.error) {
      page = { pr, tab };
      root.innerHTML = `<div class="blankslate"><span class="spinner"></span><p>Loading pull request…</p></div>`;
      load(page);
    } else if (page.tab !== tab) {
      page.tab = tab;
      if (page.info) renderPage();
    }
  }

  async function openList(ref, closeHandler) {
    await ensureHost();
    onClose = closeHandler ?? (() => {});
    GHD.people.setScope(ref);
    root.dataset.theme = theme();
    root.hidden = false;
    launcher.hidden = true;
    document.documentElement.style.setProperty('overflow', 'hidden', 'important');
    const pr = { ws: ref.ws, repo: ref.repo, id: 'list' };
    if (page?.kind === 'list' && keyOf(page.pr) === keyOf(pr) && root.querySelector('.list-body')) return;
    page = { kind: 'list', pr };
    root.innerHTML = `<div class="list-header"></div><div class="list-body"></div>`;
    GHD.prList.mount(pr, listContext());
  }

  function listContext() {
    return {
      container: () => root.querySelector('.list-body'),
      updateHeader: () => {
        const header = root.querySelector('.list-header');
        if (header) header.innerHTML = GHD.prList.headerHtml(page.pr, 'pulls');
      },
      scrollTop: () => {
        root.scrollTop = 0;
      },
      flash,
    };
  }

  function close() {
    if (!root || root.hidden) return;
    root.hidden = true;
    document.documentElement.style.removeProperty('overflow');
    launcher.hidden = !page;
    onClose();
  }

  async function load(target) {
    try {
      const viewedKey = `viewed:${keyOf(target.pr)}`;
      const [info, diffText, comments, commits, activity, statuses, tasks, user, stored] = await Promise.all([
        api.pullRequest(target.pr),
        api.diff(target.pr),
        api.comments(target.pr).catch(() => []),
        api.commits(target.pr).catch(() => null),
        api.activity(target.pr).catch(() => []),
        api.statuses(target.pr).catch(() => []),
        api.tasks(target.pr).catch(() => []),
        api.currentUser().catch(() => null),
        chrome.storage.local.get({ [viewedKey]: {} }),
      ]);
      if (page !== target) return;
      target.info = info;
      target.commitCount = commits?.length ?? null;
      target.comments = comments;
      target.commits = commits ?? [];
      target.activity = activity;
      target.statuses = statuses;
      target.tasks = tasks;
      target.user = user;
      target.conv = null;
      GHD.people.setMe(user);
      GHD.people.remember([
        info.author,
        ...(info.reviewers ?? []),
        ...(info.participants ?? []).map((participant) => participant.user),
        ...comments.map((item) => item.user),
        ...target.commits.map((commit) => commit.author?.user),
      ]);
      target.viewedKey = viewedKey;
      target.viewed = stored[viewedKey];
      target.files = GHD.parseDiff(diffText).map(fileView.createState);
      for (const state of target.files) {
        state.viewed = target.viewed[state.file.path] === state.hash;
        state.collapsed = state.viewed;
      }
      fileView.attachComments(target.files, comments);
      target.attachments = { loading: true, items: [] };
      renderPage();
      loadAttachments(target);
    } catch (failure) {
      if (page !== target) return;
      target.error = failure;
      root.innerHTML = `<div class="blankslate">
        <div class="flash flash-error">Could not load this pull request: ${esc(failure.message)}</div>
        <button type="button" class="btn" data-action="close">Back to Bitbucket</button>
      </div>`;
    }
  }

  function stateLabel(info) {
    if (info.state === 'MERGED') return `<span class="State State--merged">${icons('git-merge')} Merged</span>`;
    if (info.state === 'OPEN') return `<span class="State State--open">${icons('git-pull-request')} Open</span>`;
    return `<span class="State State--closed">${icons('git-pull-request')} Closed</span>`;
  }

  function headerHtml() {
    const { pr, info, commitCount, files } = page;
    const commits = commitCount == null ? '' : ` ${commitCount} commit${commitCount === 1 ? '' : 's'}`;
    const actor = info.state === 'MERGED' ? info.closed_by ?? info.author : info.author;
    const verb = info.state === 'MERGED' ? 'merged' : 'wants to merge';
    const conversation = info.comment_count ?? 0;
    return `${GHD.prList.headerHtml(pr, 'pulls')}
      <div class="gh-header">
        <h1 class="gh-header-title"><bdi>${esc(info.title)}</bdi> <span class="gh-header-number">#${pr.id}</span></h1>
        <div class="gh-header-meta">
          ${stateLabel(info)}
          <span class="gh-header-text"><a class="author" href="#">${esc(actor?.display_name ?? '')}</a> ${verb}${commits} into <span class="commit-ref">${esc(info.destination?.branch?.name ?? '')}</span> from <span class="commit-ref">${esc(info.source?.branch?.name ?? '')}</span></span>
        </div>
      </div>
      <nav class="tabnav">
        ${tabHtml('conversation', 'comment-discussion', 'Conversation', conversation)}
        ${tabHtml('commits', 'git-commit', 'Commits', page.commitCount ?? '')}
        ${tabHtml('files', 'file-diff', 'Files changed', files.length)}
        <span class="tabnav-extra">${diffstatHtml()}</span>
      </nav>`;
  }

  function tabHtml(tab, icon, label, count) {
    const selected = page.tab === tab;
    return `<button type="button" class="tabnav-tab${selected ? ' selected' : ''}" data-action="tab" data-tab="${tab}"${selected ? ' aria-current="page"' : ''}>${icons(icon)} ${label} <span class="Counter">${count}</span></button>`;
  }

  function diffstatHtml() {
    const additions = page.files.reduce((total, state) => total + state.file.additions, 0);
    const deletions = page.files.reduce((total, state) => total + state.file.deletions, 0);
    return `<span class="color-success">+${additions.toLocaleString('en')}</span> <span class="color-danger">−${deletions.toLocaleString('en')}</span> ${GHD.diffstatBlocks(additions, deletions)}`;
  }

  function reviewPopover() {
    return `<div class="review-popover" hidden>
      <div class="review-popover-header">Finish your review</div>
      <textarea class="form-control review-textarea" placeholder="Leave a comment"></textarea>
      <div class="review-options">
        <label class="review-option"><input type="radio" name="review" value="comment" checked><span><strong>Comment</strong><small>Submit general feedback without explicit approval.</small></span></label>
        <label class="review-option"><input type="radio" name="review" value="approve"><span><strong>Approve</strong><small>Submit feedback and approve merging these changes.</small></span></label>
        <label class="review-option"><input type="radio" name="review" value="request-changes"><span><strong>Request changes</strong><small>Submit feedback that must be addressed before merging.</small></span></label>
      </div>
      <p class="review-error" hidden></p>
      <div class="review-actions"><button type="button" class="btn btn-primary" data-action="submit-review">Submit review</button></div>
    </div>`;
  }

  function toolbarHtml() {
    const additions = page.files.reduce((total, state) => total + state.file.additions, 0);
    const deletions = page.files.reduce((total, state) => total + state.file.deletions, 0);
    return `<div class="pr-toolbar">
      <div class="pr-toolbar-left">
        <button type="button" class="btn-octicon" data-action="toggle-tree" aria-label="Toggle file tree" aria-pressed="${prefs.treeOpen}">${icons('sidebar')}</button>
        <span class="toolbar-diffstat"><span class="color-success">+${additions.toLocaleString('en')}</span> <span class="color-danger">−${deletions.toLocaleString('en')}</span> ${GHD.diffstatBlocks(additions, deletions)}</span>
      </div>
      <div class="pr-toolbar-right">
        <span class="viewed-count"></span>
        <div class="SegmentedControl" role="group" aria-label="Diff view">
          <button type="button" data-action="mode" data-mode="unified" aria-current="${prefs.mode === 'unified'}">Unified</button>
          <button type="button" data-action="mode" data-mode="split" aria-current="${prefs.mode === 'split'}">Split</button>
        </div>
        <div class="review-wrapper">
          <button type="button" class="btn btn-primary" data-action="toggle-review">Review changes ${icons('triangle-down')}</button>
          ${reviewPopover()}
        </div>
      </div>
    </div>`;
  }

  function buildTree() {
    const tree = { children: new Map(), files: [] };
    for (const state of page.files) {
      const parts = state.file.path.split('/');
      const name = parts.pop();
      let node = tree;
      for (const part of parts) {
        if (!node.children.has(part)) node.children.set(part, { name: part, children: new Map(), files: [] });
        node = node.children.get(part);
      }
      node.files.push({ name, state });
    }
    const compress = (node) => {
      for (const child of node.children.values()) {
        while (child.files.length === 0 && child.children.size === 1) {
          const [only] = child.children.values();
          child.name = `${child.name}/${only.name}`;
          child.children = only.children;
          child.files = only.files;
        }
        compress(child);
      }
    };
    compress(tree);
    return tree;
  }

  const STATUS_ICON = { added: 'diff-added', removed: 'diff-removed', renamed: 'diff-renamed', modified: 'diff-modified' };

  function treeHtml(node, depth) {
    const directories = [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name));
    const files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
    return [
      ...directories.map(
        (directory) => `<li class="tree-item tree-directory">
          <div class="tree-row" data-action="toggle-directory" style="--depth:${depth}">
            <span class="tree-chevron">${icons('chevron-down', 12)}</span>
            <span class="tree-icon tree-icon-directory">${icons('file-directory-fill')}</span>
            <span class="tree-name">${esc(directory.name)}</span>
          </div>
          <ul class="tree-group">${treeHtml(directory, depth + 1)}</ul>
        </li>`,
      ),
      ...files.map(
        ({ name, state }) => `<li class="tree-item tree-file" data-path="${esc(state.file.path)}">
          <div class="tree-row" data-action="jump" data-index="${state.index}" style="--depth:${depth}">
            <span class="tree-chevron"></span>
            <span class="tree-icon">${icons('file')}</span>
            <span class="tree-name">${esc(name)}</span>
            <span class="tree-status tree-status-${state.file.status}">${icons(STATUS_ICON[state.file.status])}</span>
          </div>
        </li>`,
      ),
    ].join('');
  }

  async function loadAttachments(target) {
    try {
      const { items, auth } = await api.attachments(target.pr);
      target.attachments = { items, auth };
    } catch (failure) {
      target.attachments = { items: [], error: failure.message };
    }
    if (page === target && page.tab === 'conversation') renderTabBody();
  }

  function tabContext() {
    return {
      ...context(),
      container: () => root.querySelector('.tab-body'),
      rerender: renderTabBody,
      commentCreated: (created) => registerComment(created, false),
      flash,
      reload: () => load(page),
      reloadAttachments: () => loadAttachments(page),
      openFile: (path) => {
        switchTab('files');
        const state = page.files.find((candidate) => [candidate.file.path, candidate.file.newPath, candidate.file.oldPath].includes(path));
        if (state) requestAnimationFrame(() => scrollToFile(state.index));
      },
      openReview: () => {
        switchTab('files');
        const popover = root.querySelector('.review-popover');
        popover.hidden = false;
        popover.querySelector('textarea').focus();
      },
    };
  }

  function renderTabBody() {
    const body = root.querySelector('.tab-body');
    if (!body) return;
    body.innerHTML = page.tab === 'commits' ? GHD.commitsView.render(page) : GHD.conversation.render(page);
  }

  function switchTab(tab) {
    if (page.tab === tab) return;
    page.tab = tab;
    renderPage();
    root.scrollTop = 0;
  }

  function renderPage() {
    if (page.tab !== 'files') {
      root.innerHTML = `${headerHtml()}<div class="tab-body tab-body-${page.tab}"></div>`;
      renderTabBody();
      return;
    }
    root.innerHTML = `${headerHtml()}${toolbarHtml()}
      <div class="files-layout${prefs.treeOpen ? '' : ' tree-hidden'}">
        <aside class="file-tree">
          <label class="tree-filter">${icons('search')}<input type="text" class="form-control" data-input="filter" placeholder="Filter changed files"></label>
          <ul class="tree-root">${treeHtml(buildTree(), 0)}</ul>
        </aside>
        <div class="files"></div>
      </div>`;
    const container = root.querySelector('.files');
    const ctx = context();
    for (const state of page.files) container.append(fileView.render(state, ctx));
    if (!page.files.length) container.innerHTML = '<div class="blankslate"><p>No changes to show.</p></div>';
    updateViewedCount();
    measure();
  }

  function measure() {
    const toolbar = root.querySelector('.pr-toolbar');
    if (toolbar) root.style.setProperty('--toolbar-height', `${toolbar.offsetHeight}px`);
  }

  function updateViewedCount() {
    const count = page.files.filter((state) => state.viewed).length;
    const label = root.querySelector('.viewed-count');
    if (label) {
      label.innerHTML = `<span class="viewed-progress"><span style="width:${page.files.length ? (count / page.files.length) * 100 : 0}%"></span></span>${count} / ${page.files.length} files viewed`;
    }
  }

  function scrollToFile(index) {
    const card = page.files[index]?.element;
    if (!card) return;
    const toolbar = root.querySelector('.pr-toolbar').offsetHeight;
    const top = card.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - toolbar;
    root.scrollTo({ top });
  }

  async function submitReview() {
    const popover = root.querySelector('.review-popover');
    const text = GHD.people.serialize(popover.querySelector('textarea').value.trim());
    const choice = popover.querySelector('input[name="review"]:checked').value;
    const error = popover.querySelector('.review-error');
    const button = popover.querySelector('[data-action="submit-review"]');
    if (choice === 'comment' && !text) {
      error.textContent = 'Write a comment to submit this review.';
      error.hidden = false;
      return;
    }
    button.disabled = true;
    error.hidden = true;
    try {
      if (text) await api.addComment(page.pr, { content: { raw: text } });
      if (choice === 'approve') await api.approve(page.pr);
      if (choice === 'request-changes') await api.requestChanges(page.pr);
      popover.hidden = true;
      popover.querySelector('textarea').value = '';
      flash('Your review was submitted.');
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  }

  function flash(text) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = text;
    root.append(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  async function onClick(event) {
    const control = event.target.closest('[data-action]');
    const action = control?.dataset.action;
    const popover = root.querySelector('.review-popover');
    if (popover && !popover.hidden && !event.target.closest('.review-wrapper')) popover.hidden = true;

    if (action === 'close') return close();
    if (GHD.prList.handleHeaderClick(event.target, root)) return;
    if (page?.kind === 'list') return GHD.prList.handleClick(event.target, listContext());
    if (action === 'tab') return switchTab(control.dataset.tab);
    if (page?.info && (await GHD.commentActions.handleClick(page, root, event.target, tabContext()))) return;
    if (page?.tab !== 'files' && event.target.closest('.tab-body')) {
      const view = page.tab === 'commits' ? GHD.commitsView : GHD.conversation;
      return view.handleClick(page, event.target, tabContext());
    }
    if (action === 'toggle-tree') {
      prefs.treeOpen = !prefs.treeOpen;
      chrome.storage.local.set({ treeOpen: prefs.treeOpen });
      root.querySelector('.files-layout').classList.toggle('tree-hidden', !prefs.treeOpen);
      control.setAttribute('aria-pressed', prefs.treeOpen);
      return;
    }
    if (action === 'mode') {
      prefs.mode = control.dataset.mode;
      chrome.storage.local.set({ mode: prefs.mode });
      for (const button of root.querySelectorAll('[data-action="mode"]')) button.setAttribute('aria-current', button === control);
      const ctx = context();
      for (const state of page.files) fileView.render(state, ctx);
      return;
    }
    if (action === 'toggle-review') {
      popover.hidden = !popover.hidden;
      if (!popover.hidden) popover.querySelector('textarea').focus();
      return;
    }
    if (action === 'submit-review') return submitReview();
    if (action === 'toggle-directory') {
      control.parentElement.classList.toggle('is-collapsed');
      return;
    }
    if (action === 'jump') return scrollToFile(Number(control.dataset.index));

    const card = event.target.closest('.file');
    if (card && action !== 'viewed') {
      await fileView.handleClick(page.files[Number(card.dataset.index)], event.target, context());
    }
  }

  function onChange(event) {
    if (event.target.dataset.action !== 'viewed') return;
    const card = event.target.closest('.file');
    const state = page.files[Number(card.dataset.index)];
    state.viewed = event.target.checked;
    state.collapsed = state.viewed;
    if (state.viewed) page.viewed[state.file.path] = state.hash;
    else delete page.viewed[state.file.path];
    chrome.storage.local.set({ [page.viewedKey]: page.viewed });
    fileView.render(state, context());
    updateViewedCount();
    if (state.viewed && card.getBoundingClientRect().top < root.getBoundingClientRect().top) scrollToFile(state.index);
  }

  function onInput(event) {
    if (GHD.prList.handleHeaderInput(event.target)) return;
    if (page?.kind === 'list') return GHD.prList.handleInput(event.target, listContext());
    if (event.target.dataset.input === 'reviewer-filter') return GHD.conversation.handleInput(page, event.target, tabContext());
    if (event.target.dataset.input !== 'filter') return;
    const query = event.target.value.trim().toLowerCase();
    for (const state of page.files) state.element.hidden = Boolean(query) && !state.file.path.toLowerCase().includes(query);
    for (const item of root.querySelectorAll('.tree-file')) item.hidden = Boolean(query) && !item.dataset.path.toLowerCase().includes(query);
    for (const directory of [...root.querySelectorAll('.tree-directory')].reverse()) {
      directory.hidden = !directory.querySelector('.tree-file:not([hidden])');
    }
  }

  let scrollFrame = 0;
  function onScroll() {
    if (scrollFrame || !page?.files || page.tab !== 'files') return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      const toolbar = root.querySelector('.pr-toolbar');
      if (!toolbar) return;
      const limit = toolbar.getBoundingClientRect().bottom + 1;
      let current = null;
      for (const state of page.files) {
        if (state.element.hidden) continue;
        if (state.element.getBoundingClientRect().top <= limit) current = state;
        else break;
      }
      for (const row of root.querySelectorAll('.tree-row.is-current')) row.classList.remove('is-current');
      if (current) root.querySelector(`.tree-row[data-index="${current.index}"]`)?.classList.add('is-current');
    });
  }

  function onKey(event) {
    if (event.key !== 'Escape' || !root || root.hidden) return;
    const path = event.composedPath();
    if (path.some((node) => node.tagName === 'TEXTAREA' || node.tagName === 'INPUT')) return;
    event.stopPropagation();
    close();
  }

  return { open, openList, close, setLauncher, isOpen: () => Boolean(root && !root.hidden) };
})();
