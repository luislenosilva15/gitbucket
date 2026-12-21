GHD.people = (() => {
  const known = new Map();
  let scope = '';
  let loading = null;
  let me = null;

  const normalize = (text) =>
    (text ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function remember(users) {
    for (const user of users ?? []) {
      if (!user?.uuid || user.type === 'team') continue;
      const current = known.get(user.uuid);
      known.set(user.uuid, current ? { ...current, ...user, links: user.links ?? current.links } : user);
    }
  }

  function setScope(pr) {
    const next = `${pr.ws}/${pr.repo}`;
    if (next === scope) return;
    scope = next;
    loading = null;
  }

  function load() {
    if (loading) return loading;
    const [ws, repo] = scope.split('/');
    loading = Promise.all([
      GHD.api.recommendedReviewers({ ws, repo }).then(remember, () => {}),
      GHD.api.workspaceMembers(ws).then(remember, () => {}),
    ]);
    return loading;
  }

  function search(term, { exclude = [], limit = 8 } = {}) {
    const query = normalize(term).trim();
    const skip = new Set(exclude);
    const scored = [];
    for (const user of known.values()) {
      if (skip.has(user.uuid)) continue;
      const name = normalize(user.display_name);
      const nickname = normalize(user.nickname);
      let score = -1;
      if (!query) score = 3;
      else if (name.startsWith(query) || nickname.startsWith(query)) score = 0;
      else if (name.split(/\s+/).some((part) => part.startsWith(query))) score = 1;
      else if (name.includes(query) || nickname.includes(query)) score = 2;
      if (score >= 0) scored.push({ user, score });
    }
    scored.sort((a, b) => a.score - b.score || (a.user.display_name ?? '').localeCompare(b.user.display_name ?? ''));
    return scored.slice(0, limit).map((entry) => entry.user);
  }

  function serialize(raw) {
    const users = [...known.values()].filter((user) => user.account_id && user.display_name).sort((a, b) => b.display_name.length - a.display_name.length);
    let text = raw;
    for (const user of users) {
      const pattern = new RegExp(`@${escapeRegExp(user.display_name)}(?![\\p{L}\\p{N}_])`, 'gu');
      text = text.replace(pattern, `@{${user.account_id}}`);
    }
    return text;
  }

  function deserialize(raw) {
    const byAccount = new Map([...known.values()].filter((user) => user.account_id).map((user) => [user.account_id, user]));
    return (raw ?? '').replace(/@\{([^}]+)\}/g, (match, accountId) => {
      const user = byAccount.get(accountId);
      return user ? `@${user.display_name}` : match;
    });
  }

  return {
    remember,
    setScope,
    load,
    search,
    serialize,
    deserialize,
    me: () => me,
    get: (uuid) => known.get(uuid),
    setMe: (user) => {
      me = user;
      if (user) remember([user]);
    },
  };
})();

GHD.mentions = (() => {
  const { icons, syntax, people } = GHD;
  const esc = syntax.escapeHtml;
  const TRIGGER = /(?:^|[\s(\[])@([^\s@]*(?: [^\s@]+){0,2})$/u;
  let root = null;
  let menu = null;
  let active = null;

  function avatarHtml(user) {
    const href = user.links?.avatar?.href;
    return href ? `<img class="avatar" src="${esc(href)}" width="20" height="20" alt="">` : '<span class="avatar"></span>';
  }

  function caretPoint(textarea, index) {
    const style = getComputedStyle(textarea);
    const mirror = document.createElement('div');
    for (const property of ['boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily', 'letterSpacing', 'wordSpacing', 'tabSize']) {
      mirror.style[property] = style[property];
    }
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
    mirror.textContent = textarea.value.slice(0, index);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.append(marker);
    root.append(mirror);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
    const top = marker.offsetTop - textarea.scrollTop + lineHeight;
    const left = marker.offsetLeft - textarea.scrollLeft;
    mirror.remove();
    const rect = textarea.getBoundingClientRect();
    return { top: Math.min(rect.top + top + 4, rect.bottom + 4), left: Math.min(rect.left + left, rect.right - 280) };
  }

  function ensureMenu() {
    if (!menu) {
      menu = document.createElement('ul');
      menu.className = 'suggester';
      menu.setAttribute('role', 'listbox');
      menu.addEventListener('mousedown', (event) => {
        event.preventDefault();
        const option = event.target.closest('[data-uuid]');
        if (option) choose(option.dataset.uuid);
      });
    }
    if (!menu.isConnected) root.append(menu);
    return menu;
  }

  function close() {
    active = null;
    if (menu) menu.hidden = true;
  }

  function renderMenu() {
    const list = ensureMenu();
    if (!active.results.length) {
      list.innerHTML = active.loading ? '<li class="suggester-empty">Loading people…</li>' : '<li class="suggester-empty">No matching people</li>';
      if (!active.loading && active.query.includes(' ')) return close();
    } else {
      list.innerHTML = active.results
        .map(
          (user, index) => `<li class="suggester-item" role="option" data-uuid="${esc(user.uuid)}" aria-selected="${index === active.index}">
            ${avatarHtml(user)}<strong>${esc(user.display_name ?? '')}</strong>${user.nickname && user.nickname !== user.display_name ? `<small>${esc(user.nickname)}</small>` : ''}
          </li>`,
        )
        .join('');
    }
    const point = caretPoint(active.textarea, active.start);
    list.style.top = `${point.top}px`;
    list.style.left = `${Math.max(8, point.left)}px`;
    list.hidden = false;
  }

  function update(textarea) {
    const caret = textarea.selectionStart;
    if (caret !== textarea.selectionEnd) return close();
    const before = textarea.value.slice(0, caret);
    const match = before.match(TRIGGER);
    if (!match) return close();
    const query = match[1];
    const start = caret - query.length - 1;
    active = { textarea, start, end: caret, query, index: 0, results: people.search(query), loading: true };
    renderMenu();
    const current = active;
    people.load().then(() => {
      if (active !== current) return;
      active.loading = false;
      active.results = people.search(query);
      renderMenu();
    });
  }

  function choose(uuid) {
    if (!active) return;
    const user = active.results.find((candidate) => candidate.uuid === uuid);
    if (!user) return close();
    const { textarea, start, end } = active;
    const insert = `@${user.display_name} `;
    textarea.value = textarea.value.slice(0, start) + insert + textarea.value.slice(end);
    const caret = start + insert.length;
    textarea.setSelectionRange(caret, caret);
    textarea.focus();
    close();
  }

  function onInput(event) {
    if (event.target.tagName === 'TEXTAREA') update(event.target);
  }

  function onKeyDown(event) {
    if (!active || event.target !== active.textarea || !active.results.length) {
      if (active && event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active.index = (active.index + step + active.results.length) % active.results.length;
      renderMenu();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      choose(active.results[active.index].uuid);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }

  function attach(element) {
    root = element;
    root.addEventListener('input', onInput);
    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('focusout', (event) => {
      if (active && event.target === active.textarea) setTimeout(close, 120);
    });
    root.addEventListener('scroll', close, { passive: true });
  }

  return { attach, close };
})();
