GHD.commitsView = (() => {
  const { icons, syntax, conversation } = GHD;
  const esc = syntax.escapeHtml;
  const dayFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });

  const authorOf = (commit) => commit.author?.user ?? { display_name: (commit.author?.raw ?? '').replace(/\s*<.*>$/, '') };

  function rowHtml(page, commit, expanded) {
    const [title, ...rest] = (commit.message ?? '').trim().split('\n');
    const body = rest.join('\n').trim();
    const url = `https://bitbucket.org/${page.pr.ws}/${page.pr.repo}/commits/${commit.hash}`;
    const browse = `https://bitbucket.org/${page.pr.ws}/${page.pr.repo}/src/${commit.hash}/`;
    const user = authorOf(commit);
    return `<li class="commit-row">
      <div class="commit-row-main">
        <p class="commit-row-title">
          <a class="Link--primary" href="${esc(url)}" target="_blank">${esc(title)}</a>
          ${body ? `<button type="button" class="ellipsis-expander" data-action="toggle-commit-body" data-hash="${esc(commit.hash)}" aria-expanded="${expanded}">…</button>` : ''}
        </p>
        ${body && expanded ? `<pre class="commit-row-body">${esc(body)}</pre>` : ''}
        <div class="commit-row-meta">
          ${conversation.avatar(user, 16)}
          <strong class="color-fg-default">${esc(user.display_name ?? '')}</strong> committed ${conversation.time(commit.date)}
        </div>
      </div>
      <div class="commit-row-actions">
        <div class="BtnGroup">
          <a class="btn btn-sm BtnGroup-item commit-sha-button" href="${esc(url)}" target="_blank">${esc(commit.hash.slice(0, 7))}</a>
          <button type="button" class="btn btn-sm BtnGroup-item" data-action="copy-sha" data-hash="${esc(commit.hash)}" aria-label="Copy full SHA">${icons('copy')}</button>
        </div>
        <a class="btn btn-sm btn-octicon-bordered" href="${esc(browse)}" target="_blank" aria-label="Browse the repository at this point in the history">${icons('file-code')}</a>
      </div>
    </li>`;
  }

  function render(page) {
    page.expandedCommits ??= new Set();
    const commits = [...page.commits].sort((a, b) => new Date(b.date) - new Date(a.date));
    if (!commits.length) return '<div class="blankslate"><p>There are no commits in this pull request.</p></div>';
    const groups = new Map();
    for (const commit of commits) {
      const day = dayFormat.format(new Date(commit.date));
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(commit);
    }
    const sections = [...groups.entries()]
      .map(
        ([day, items]) => `<div class="commits-group">
          <div class="TimelineItem TimelineItem--condensed commits-group-heading">
            <div class="TimelineItem-badge">${icons('git-commit')}</div>
            <div class="TimelineItem-body"><h2 class="commits-group-title">Commits on ${esc(day)}</h2></div>
          </div>
          <ol class="commits-list">${items.map((commit) => rowHtml(page, commit, page.expandedCommits.has(commit.hash))).join('')}</ol>
        </div>`,
      )
      .join('');
    return `<div class="commits-page">${sections}</div>`;
  }

  async function handleClick(page, target, ctx) {
    const control = target.closest('[data-action]');
    if (!control) return;
    const { action, hash } = control.dataset;
    if (action === 'toggle-commit-body') {
      if (page.expandedCommits.has(hash)) page.expandedCommits.delete(hash);
      else page.expandedCommits.add(hash);
      ctx.rerender();
    } else if (action === 'copy-sha') {
      await navigator.clipboard.writeText(hash);
      control.innerHTML = icons('check', 16, 'color-success');
      setTimeout(() => {
        if (control.isConnected) control.innerHTML = icons('copy');
      }, 2000);
    }
  }

  return { render, handleClick };
})();
