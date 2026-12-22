GHD.conversation = (() => {
  const { icons, syntax, threads } = GHD;
  const esc = syntax.escapeHtml;
  const { ago } = threads;

  const STRATEGIES = {
    merge_commit: { button: 'Merge pull request', title: 'Create a merge commit', detail: 'All commits from this branch will be added to the base branch via a merge commit.' },
    squash: { button: 'Squash and merge', title: 'Squash and merge', detail: 'The commits from this branch will be combined into one commit in the base branch.' },
    fast_forward: { button: 'Fast-forward merge', title: 'Fast-forward merge', detail: 'The base branch will be moved to the head of this branch. No merge commit is created.' },
    squash_fast_forward: { button: 'Squash, fast-forward only', title: 'Squash, fast-forward only', detail: 'The commits will be combined into one commit, only if the base branch can be fast-forwarded.' },
    rebase_fast_forward: { button: 'Rebase and merge', title: 'Rebase and merge', detail: 'The commits from this branch will be rebased and added to the base branch.' },
    rebase_merge: { button: 'Rebase, merge', title: 'Rebase, merge', detail: 'The commits will be rebased and a merge commit will be created.' },
  };

  const time = (date) => `<relative-time title="${esc(new Date(date).toLocaleString())}">${ago(date)}</relative-time>`;
  const sameUser = (first, second) => Boolean(first?.uuid && second?.uuid && first.uuid === second.uuid);
  const shortSha = (hash) => (hash ?? '').slice(0, 7);
  const firstLine = (message) => (message ?? '').split('\n')[0];

  function avatar(user, size, className = '') {
    const href = user?.links?.avatar?.href;
    if (href) return `<img class="avatar ${className}" src="${esc(href)}" width="${size}" height="${size}" alt="@${esc(user?.nickname ?? '')}">`;
    const initials = (user?.display_name ?? '?')
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? '')
      .join('')
      .toUpperCase();
    return `<span class="avatar avatar-initials ${className}" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px">${esc(initials)}</span>`;
  }

  const author = (user) => `<a class="author Link--primary" href="#" title="${esc(user?.nickname ?? '')}">${esc(user?.display_name ?? 'Ghost')}</a>`;

  function ensureState(page) {
    if (!page.conv) {
      const strategy = page.info.destination?.branch?.default_merge_strategy ?? page.info.destination?.branch?.merge_strategies?.[0] ?? 'merge_commit';
      page.conv = { replying: new Set(), mergeMenu: false, confirming: false, strategy, busy: false, reviewerMenu: false, reviewerQuery: '', reviewerBusy: false, reviewerError: '', peopleLoading: false, taskForm: false };
    }
    return page.conv;
  }

  function buildThreads(comments) {
    const byId = new Map(comments.map((item) => [item.id, item]));
    const rootOf = (item) => {
      let current = item;
      while (current.parent && byId.has(current.parent.id)) current = byId.get(current.parent.id);
      return current;
    };
    const byRoot = new Map();
    const sorted = [...byId.values()].sort((a, b) => new Date(a.created_on) - new Date(b.created_on));
    for (const item of sorted) {
      const root = rootOf(item);
      if (!byRoot.has(root.id)) byRoot.set(root.id, { root, comments: [] });
      if (!item.deleted) byRoot.get(root.id).comments.push(item);
    }
    return [...byRoot.values()].filter((thread) => thread.comments.length);
  }

  function buildEvents(page) {
    const { info } = page;
    const created = new Date(info.created_on).getTime();
    const at = (date) => Math.max(new Date(date).getTime(), created);
    const events = [];

    const updates = page.activity
      .filter((item) => item.update)
      .map((item) => item.update)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    let previous = null;
    for (const update of updates) {
      const actor = update.author;
      const when = at(update.date);
      if (!previous) {
        const requested = (update.reviewers ?? []).filter((reviewer) => !sameUser(reviewer, actor));
        if (requested.length) events.push({ kind: 'review-requested', when, actor, users: requested });
      } else {
        const changes = update.changes ?? {};
        if (changes.title) events.push({ kind: 'renamed', when, actor, from: changes.title.old, to: changes.title.new });
        if (changes.reviewers?.added?.length) events.push({ kind: 'review-requested', when, actor, users: changes.reviewers.added });
        if (changes.reviewers?.removed?.length) events.push({ kind: 'review-removed', when, actor, users: changes.reviewers.removed });
        const fromBranch = previous.destination?.branch?.name;
        const toBranch = update.destination?.branch?.name;
        if (fromBranch && toBranch && fromBranch !== toBranch) events.push({ kind: 'base-changed', when, actor, from: fromBranch, to: toBranch });
        if (update.state !== previous.state) {
          if (update.state === 'MERGED') events.push({ kind: 'merged', when, actor: info.closed_by ?? actor, commit: info.merge_commit?.hash });
          else if (update.state === 'DECLINED' || update.state === 'SUPERSEDED') events.push({ kind: 'closed', when, actor: info.closed_by ?? actor });
          else if (update.state === 'OPEN') events.push({ kind: 'reopened', when, actor });
        }
      }
      previous = update;
    }
    if (info.state === 'MERGED' && !events.some((event) => event.kind === 'merged')) {
      events.push({ kind: 'merged', when: at(info.updated_on), actor: info.closed_by, commit: info.merge_commit?.hash });
    }
    if ((info.state === 'DECLINED' || info.state === 'SUPERSEDED') && !events.some((event) => event.kind === 'closed')) {
      events.push({ kind: 'closed', when: at(info.updated_on), actor: info.closed_by });
    }

    for (const item of page.activity) {
      if (item.approval) events.push({ kind: 'approved', when: at(item.approval.date), actor: item.approval.user });
      if (item.changes_requested) events.push({ kind: 'changes-requested', when: at(item.changes_requested.date), actor: item.changes_requested.user });
    }

    for (const thread of buildThreads(page.comments)) {
      events.push({ kind: thread.root.inline ? 'inline-thread' : 'comment-thread', when: at(thread.root.created_on), thread });
    }

    for (const commit of page.commits) events.push({ kind: 'commit', when: at(commit.date), commit });

    const order = { commit: 0 };
    events.sort((a, b) => a.when - b.when || (order[a.kind] ?? 1) - (order[b.kind] ?? 1));

    const grouped = [];
    for (const event of events) {
      const last = grouped[grouped.length - 1];
      if (event.kind === 'commit' && last?.kind === 'commits') last.commits.push(event.commit);
      else if (event.kind === 'commit') grouped.push({ kind: 'commits', when: event.when, commits: [event.commit] });
      else grouped.push(event);
    }
    return grouped;
  }

  function commentHeaderLabels(page, user) {
    return sameUser(user, page.info.author) ? '<span class="Label timeline-comment-label">Author</span>' : '';
  }

  function timelineComment(page, item, { action = 'commented', body, footer = '' } = {}) {
    const id = item.id ?? 'description';
    if (item.id) GHD.commentRegistry.set(item.id, item);
    const mine = sameUser(item.user, page.user);
    const html = body ?? (item.content?.html || esc(item.content?.raw ?? ''));
    return `<div class="timeline-comment${mine ? ' current-user' : ''}">
      <div class="timeline-comment-header">
        <h3 class="timeline-comment-header-text">${author(item.user)} ${action} <a class="Link--secondary" href="${esc(item.links?.html?.href ?? '#')}" target="_blank">${time(item.created_on)}</a>${item.updated_on && item.updated_on !== item.created_on && item.content?.raw ? ' <span class="edited">• edited</span>' : ''}</h3>
        <div class="timeline-comment-actions">${commentHeaderLabels(page, item.user)}${GHD.commentActions.kebab(id)}</div>
      </div>
      <div class="comment-body markdown-body" data-comment-body="${id}">${html}</div>
      ${footer}
    </div>`;
  }

  function attachmentItemHtml(item, auth) {
    const name = item.details.name ?? 'attachment';
    const type = item.details.mimeType ?? '';
    const url = auth ? GHD.api.mediaFileUrl(auth, item.uuid) : '#';
    const download = auth ? GHD.api.mediaFileUrl(auth, item.uuid, { download: true }) : '#';
    const artifacts = item.details.artifacts ?? {};
    const ready = (key) => (artifacts[key]?.processingStatus === 'succeeded' ? artifacts[key].url : null);
    let preview = '';
    if (auth && type.startsWith('video/')) {
      // Bitbucket transcodes uploads to mp4; the original (often .mov) may not play in Chrome.
      const mp4 = ready('video_hd.mp4') ?? ready('video.mp4');
      const poster = ready('poster_hd.jpg') ?? ready('poster.jpg');
      const src = mp4 ? GHD.api.mediaArtifactUrl(auth, mp4) : url;
      const posterAttr = poster ? ` poster="${esc(GHD.api.mediaArtifactUrl(auth, poster))}"` : '';
      preview = `<video class="attachment-video" controls preload="metadata"${posterAttr} src="${esc(src)}"></video>`;
      if (!mp4 && item.details.processingStatus === 'pending') preview += '<p class="color-fg-muted attachments-status">Bitbucket is still processing this video.</p>';
    }
    else if (auth && type.startsWith('image/')) preview = `<img class="attachment-image" src="${esc(url)}" alt="${esc(name)}">`;
    return `<li class="attachment">
      ${preview}
      <div class="attachment-meta">
        <a class="Link--primary" href="${esc(download)}" target="_blank" rel="noopener">${icons('file', 14)} ${esc(name)}</a>
        <span class="color-fg-muted">${esc(item.uploaded_by?.display_name ?? '')} · ${time(item.created_on)}</span>
      </div>
    </li>`;
  }

  function attachmentsHtml(page) {
    const state = page.attachments ?? { items: [] };
    const busy = page.conv?.uploading;
    const button = page.info.state === 'OPEN'
      ? `<button type="button" class="btn btn-sm" data-action="upload-video"${busy ? ' disabled' : ''}>${icons('device-camera-video')} ${busy ? esc(busy) : 'Upload video'}</button>`
      : '';
    let body = '';
    if (state.loading) body = '<p class="color-fg-muted attachments-status">Loading attachments…</p>';
    else if (state.error) body = `<p class="color-fg-muted attachments-status">Could not load attachments: ${esc(state.error)}</p>`;
    else if (state.items.length) body = `<ul class="attachments-list">${state.items.map((item) => attachmentItemHtml(item, state.auth)).join('')}</ul>`;
    if (!body && !button) return '';
    return `<div class="description-attachments">
      ${state.items.length ? `<h4 class="attachments-title">Attachments (${state.items.length})</h4>` : ''}
      ${body}
      ${button}
    </div>`;
  }

  function openingComment(page) {
    const { info } = page;
    const description = info.rendered?.description?.html || info.summary?.html || '';
    const body = description.trim() ? description : '<p class="no-description">No description provided.</p>';
    return `<div class="timeline-comment-wrapper">
      ${avatar(info.author, 40, 'timeline-comment-avatar')}
      ${timelineComment(page, { user: info.author, created_on: info.created_on, links: info.links }, { body, footer: attachmentsHtml(page) })}
    </div>`;
  }

  function pickVideo(page, ctx) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/*';
    input.addEventListener('change', () => {
      const [file] = input.files;
      if (file) uploadVideo(page, file, ctx);
    }, { once: true });
    input.click();
  }

  async function uploadVideo(page, file, ctx) {
    const conv = ensureState(page);
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    conv.uploading = `Uploading ${sizeMb} MB…`;
    ctx.rerender();
    try {
      await GHD.api.uploadAttachment(page.pr, file, (fraction) => {
        conv.uploading = `Uploading ${Math.round(fraction * 100)}% of ${sizeMb} MB…`;
        ctx.rerender();
      });
      ctx.flash('Video attached to the pull request.');
      conv.uploading = '';
      await ctx.reloadAttachments();
    } catch (failure) {
      ctx.flash(`Could not upload the video: ${failure.message}`);
    } finally {
      conv.uploading = '';
      ctx.rerender();
    }
  }

  function badgeItem(icon, badgeClass, content, condensed = false) {
    return `<div class="TimelineItem${condensed ? ' TimelineItem--condensed' : ''}">
      <div class="TimelineItem-badge ${badgeClass}">${icons(icon)}</div>
      <div class="TimelineItem-body">${content}</div>
    </div>`;
  }

  const names = (users) => users.map((user) => `<strong class="color-fg-default">${esc(user.display_name ?? '')}</strong>`).join(', ');
  const actorLine = (actor) => `${avatar(actor, 20, 'TimelineItem-avatar')} ${author(actor)}`;

  function commitsHtml(page, event) {
    const actors = [...new Map(event.commits.map((commit) => [commit.author?.user?.uuid ?? commit.author?.raw, commit.author])).values()];
    const who = actors[0]?.user ?? { display_name: (actors[0]?.raw ?? '').replace(/\s*<.*>$/, '') };
    const count = event.commits.length;
    const head = badgeItem('repo-push', '', `${actorLine(who)} added ${count} commit${count === 1 ? '' : 's'} <span class="Link--secondary">${time(event.when)}</span>`);
    const rows = event.commits
      .map((commit) => {
        const user = commit.author?.user ?? { display_name: (commit.author?.raw ?? '').replace(/\s*<.*>$/, '') };
        const url = `https://bitbucket.org/${page.pr.ws}/${page.pr.repo}/commits/${commit.hash}`;
        return `<div class="TimelineItem TimelineItem--condensed commit-item">
          <div class="TimelineItem-badge">${icons('git-commit')}</div>
          <div class="TimelineItem-body commit-item-body">
            ${avatar(user, 20)}
            <a class="commit-item-message Link--secondary" href="${esc(url)}" target="_blank" title="${esc(commit.message ?? '')}">${esc(firstLine(commit.message))}</a>
            <a class="commit-item-sha" href="${esc(url)}" target="_blank">${shortSha(commit.hash)}</a>
          </div>
        </div>`;
      })
      .join('');
    return head + rows;
  }

  function snippetHtml(page, inline) {
    const state = page.files?.find((candidate) => [candidate.file.path, candidate.file.newPath, candidate.file.oldPath].includes(inline.path));
    const line = inline.to ?? inline.from;
    if (!state || line == null) return '';
    const isNew = inline.to != null;
    for (const hunk of state.file.hunks) {
      const index = hunk.lines.findIndex((entry) => (isNew ? entry.type !== 'del' && entry.newNumber === line : entry.type !== 'add' && entry.oldNumber === line));
      if (index < 0) continue;
      const kind = { add: 'addition', del: 'deletion', context: 'context' };
      const marker = { add: '+', del: '-', context: ' ' };
      const rows = hunk.lines
        .slice(Math.max(0, index - 3), index + 1)
        .map(
          (entry) => `<tr>
            <td class="blob-num blob-num-${kind[entry.type]}" data-line-number="${entry.oldNumber ?? ''}"></td>
            <td class="blob-num blob-num-${kind[entry.type]}" data-line-number="${entry.newNumber ?? ''}"></td>
            <td class="blob-code blob-code-${kind[entry.type]}"><span class="blob-code-inner blob-code-marker" data-code-marker="${marker[entry.type]}">${esc(entry.text)}</span></td>
          </tr>`,
        )
        .join('');
      return `<table class="diff-table snippet-table"><colgroup><col width="44"><col width="44"><col></colgroup><tbody>${rows}</tbody></table>`;
    }
    return '';
  }

  function inlineThreadHtml(page, thread, conv) {
    const { root } = thread;
    const outdated = root.inline?.outdated;
    const replying = conv.replying.has(String(root.id));
    const reply = replying
      ? `<div class="review-thread-reply">${threads.form(`reply:${root.id}`, 'Comment')}</div>`
      : `<div class="review-thread-reply">${avatar(page.user, 28)}<button type="button" class="review-thread-reply-button" data-action="reply" data-root="${root.id}">Reply...</button></div>`;
    const header = badgeItem('eye', '', `${actorLine(root.user)} reviewed <span class="Link--secondary">${time(root.created_on)}</span>`);
    return `${header}
      <div class="timeline-review">
        <div class="review-thread-box">
          <div class="review-thread-file">
            <button type="button" class="Link--primary review-thread-path" data-action="open-file" data-path="${esc(root.inline.path)}">${esc(root.inline.path)}</button>
            ${outdated ? '<span class="Label Label--attention">Outdated</span>' : ''}
          </div>
          ${outdated ? '' : snippetHtml(page, root.inline)}
          <div class="review-thread-comments">${thread.comments.map((item) => threads.comment(item)).join('')}</div>
          ${reply}
        </div>
      </div>`;
  }

  function commentThreadHtml(page, thread, conv) {
    const [first, ...replies] = thread.comments;
    const replying = conv.replying.has(String(thread.root.id));
    const replyBlock = replies.length || replying
      ? `<div class="comment-replies">
          ${replies.map((item) => threads.comment(item)).join('')}
          ${replying ? `<div class="comment-replies-form">${threads.form(`reply:${thread.root.id}`, 'Reply')}</div>` : ''}
        </div>`
      : '';
    const replyButton = replying ? '' : `<button type="button" class="btn-link comment-reply-link" data-action="reply" data-root="${thread.root.id}">${icons('comment')} Reply</button>`;
    return `<div class="timeline-comment-wrapper">
      ${avatar(first.user, 40, 'timeline-comment-avatar')}
      <div class="timeline-comment-group">
        ${timelineComment(page, first)}
        ${replyBlock}
        <div class="comment-reply-bar">${replyButton}</div>
      </div>
    </div>`;
  }

  function eventHtml(page, event, conv) {
    const when = `<span class="Link--secondary">${time(event.when)}</span>`;
    switch (event.kind) {
      case 'commits':
        return commitsHtml(page, event);
      case 'review-requested':
        return badgeItem('eye', '', `${actorLine(event.actor)} requested a review from ${names(event.users)} ${when}`, true);
      case 'review-removed':
        return badgeItem('eye', '', `${actorLine(event.actor)} removed the request for review from ${names(event.users)} ${when}`, true);
      case 'renamed':
        return badgeItem('pencil', '', `${actorLine(event.actor)} changed the title <del class="title-old">${esc(event.from)}</del> <ins class="title-new">${esc(event.to)}</ins> ${when}`, true);
      case 'base-changed':
        return badgeItem('git-branch', '', `${actorLine(event.actor)} changed the base branch from <span class="commit-ref">${esc(event.from)}</span> to <span class="commit-ref">${esc(event.to)}</span> ${when}`, true);
      case 'approved':
        return badgeItem('check', 'TimelineItem-badge--success', `${actorLine(event.actor)} approved these changes ${when}`);
      case 'changes-requested':
        return badgeItem('file-diff', 'TimelineItem-badge--danger', `${actorLine(event.actor)} requested changes ${when}`);
      case 'merged':
        return badgeItem(
          'git-merge',
          'TimelineItem-badge--done',
          `${actorLine(event.actor)} merged commit <code class="commit-sha">${shortSha(event.commit)}</code> into <span class="commit-ref">${esc(page.info.destination?.branch?.name ?? '')}</span> ${when}`,
        );
      case 'closed':
        return badgeItem('git-pull-request-closed', 'TimelineItem-badge--danger', `${actorLine(event.actor)} closed this ${when}`);
      case 'reopened':
        return badgeItem('git-pull-request', 'TimelineItem-badge--success', `${actorLine(event.actor)} reopened this ${when}`);
      case 'inline-thread':
        return inlineThreadHtml(page, event.thread, conv);
      case 'comment-thread':
        return commentThreadHtml(page, event.thread, conv);
      default:
        return '';
    }
  }

  function statusItem({ icon, tone, title, detail, extra = '' }) {
    return `<div class="branch-action-item">
      <div class="branch-action-item-icon branch-action-item-icon--${tone}">${icons(icon)}</div>
      <div class="branch-action-item-main">
        <h3 class="branch-action-item-title">${title}</h3>
        <p class="branch-action-item-detail">${detail}</p>
      </div>
      ${extra}
    </div>`;
  }

  function checksHtml(page) {
    const { statuses } = page;
    if (!statuses.length) return '';
    const failed = statuses.filter((status) => status.state === 'FAILED' || status.state === 'STOPPED');
    const pending = statuses.filter((status) => status.state === 'INPROGRESS');
    const passed = statuses.filter((status) => status.state === 'SUCCESSFUL');
    const summary = [failed.length && `${failed.length} failing`, pending.length && `${pending.length} in progress`, passed.length && `${passed.length} successful`].filter(Boolean).join(', ');
    const head = failed.length
      ? { icon: 'x-circle-fill', tone: 'danger', title: 'Some checks were not successful' }
      : pending.length
        ? { icon: 'clock', tone: 'attention', title: 'Some checks haven’t completed yet' }
        : { icon: 'check-circle-fill', tone: 'success', title: 'All checks have passed' };
    const stateIcon = {
      SUCCESSFUL: icons('check', 16, 'color-success'),
      FAILED: icons('x', 16, 'color-danger'),
      STOPPED: icons('x', 16, 'color-danger'),
      INPROGRESS: icons('dot-fill', 16, 'color-attention'),
    };
    const list = statuses
      .map(
        (status) => `<div class="merge-status-item">
          ${stateIcon[status.state] ?? icons('dot-fill')}
          <strong>${esc(status.name ?? status.key ?? '')}</strong>
          <span class="merge-status-description">${esc(status.description ?? '')}</span>
          ${status.url ? `<a class="merge-status-details" href="${esc(status.url)}" target="_blank">Details</a>` : ''}
        </div>`,
      )
      .join('');
    return `${statusItem({ ...head, detail: summary })}<div class="merge-status-list">${list}</div>`;
  }

  function reviewStatusHtml(page) {
    const participants = page.info.participants ?? [];
    const changes = participants.filter((participant) => participant.state === 'changes_requested');
    const approved = participants.filter((participant) => participant.approved);
    const me = GHD.people.me();
    const mine = participants.find((participant) => participant.user?.uuid && participant.user.uuid === me?.uuid);
    const canReview = page.info.state === 'OPEN' && me && page.info.author?.uuid !== me.uuid;
    const approval = !canReview
      ? ''
      : mine?.approved
        ? '<button type="button" class="btn btn-sm" data-action="unapprove">Remove approval</button>'
        : mine?.state === 'changes_requested'
          ? '<button type="button" class="btn btn-sm" data-action="remove-request-changes">Remove change request</button>'
          : '<button type="button" class="btn btn-sm" data-action="approve">Approve</button>';
    const button = page.info.state === 'OPEN' ? `<div class="branch-action-buttons">${approval}<button type="button" class="btn btn-sm" data-action="add-review">Add your review</button></div>` : '';
    if (changes.length) {
      return statusItem({
        icon: 'x-circle-fill',
        tone: 'danger',
        title: 'Changes requested',
        detail: `${changes.length} review${changes.length === 1 ? '' : 's'} requesting changes by ${names(changes.map((participant) => participant.user))}`,
        extra: button,
      });
    }
    if (approved.length) {
      return statusItem({
        icon: 'check-circle-fill',
        tone: 'success',
        title: 'Changes approved',
        detail: `${approved.length} approving review${approved.length === 1 ? '' : 's'} by ${names(approved.map((participant) => participant.user))}`,
        extra: button,
      });
    }
    const requested = (page.info.reviewers ?? []).length;
    return statusItem({
      icon: requested ? 'dot-fill' : 'alert',
      tone: 'attention',
      title: requested ? 'Review requested' : 'No reviewers',
      detail: requested ? 'Review has been requested on this pull request. It is not required to merge.' : 'No reviewers have been requested for this pull request.',
      extra: button,
    });
  }

  function tasksStatusHtml(page) {
    const open = page.tasks.filter((task) => task.state !== 'RESOLVED');
    if (!page.tasks.length) return '';
    return open.length
      ? statusItem({ icon: 'alert', tone: 'attention', title: `${open.length} open task${open.length === 1 ? '' : 's'}`, detail: `${page.tasks.length - open.length} of ${page.tasks.length} tasks resolved.` })
      : statusItem({ icon: 'check-circle-fill', tone: 'success', title: 'All tasks resolved', detail: `${page.tasks.length} task${page.tasks.length === 1 ? '' : 's'} resolved.` });
  }

  function mergeFooterHtml(page, conv) {
    const { info } = page;
    const strategies = info.destination?.branch?.merge_strategies ?? Object.keys(STRATEGIES).slice(0, 3);
    const current = STRATEGIES[conv.strategy] ?? { button: conv.strategy, title: conv.strategy, detail: '' };
    if (conv.confirming) {
      const message = `Merged in ${info.source?.branch?.name ?? ''} (pull request #${page.pr.id})\n\n${info.title}`;
      return `<div class="merge-form">
        <input type="text" class="form-control merge-title" value="${esc(message.split('\n')[0])}" aria-label="Commit message">
        <textarea class="form-control merge-message" aria-label="Commit description">${esc(message.split('\n').slice(2).join('\n'))}</textarea>
        <label class="merge-close-source"><input type="checkbox" class="merge-close-branch"${info.close_source_branch ? ' checked' : ''}> Delete <span class="commit-ref">${esc(info.source?.branch?.name ?? '')}</span> after merging</label>
        <p class="comment-form-error merge-error" hidden></p>
        <div class="merge-form-actions">
          <button type="button" class="btn btn-primary" data-action="merge-confirm"${conv.busy ? ' disabled' : ''}>Confirm ${esc(current.button.toLowerCase())}</button>
          <button type="button" class="btn" data-action="merge-cancel">Cancel</button>
        </div>
      </div>`;
    }
    const menu = conv.mergeMenu
      ? `<div class="select-menu merge-menu">${strategies
          .map((key) => {
            const option = STRATEGIES[key] ?? { title: key, detail: '' };
            return `<button type="button" class="select-menu-item" data-action="merge-strategy" data-strategy="${esc(key)}" aria-checked="${key === conv.strategy}">
              <span class="select-menu-check">${key === conv.strategy ? icons('check') : ''}</span>
              <span><strong>${esc(option.title)}</strong><small>${esc(option.detail)}</small></span>
            </button>`;
          })
          .join('')}</div>`
      : '';
    return `<div class="merge-footer">
      <div class="BtnGroup merge-button-group">
        <button type="button" class="btn btn-primary BtnGroup-item" data-action="merge-open">${esc(current.button)}</button>
        <button type="button" class="btn btn-primary BtnGroup-item merge-dropdown" data-action="merge-menu" aria-label="Select merge method">${icons('triangle-down')}</button>
        ${menu}
      </div>
      <p class="merge-footer-note">You can also merge this with the command line or in Bitbucket.</p>
    </div>`;
  }

  function mergeBoxHtml(page, conv) {
    const { info } = page;
    if (info.state === 'MERGED') {
      return `<div class="branch-action">
        <div class="branch-action-icon branch-action-icon--done">${icons('git-merge', 24)}</div>
        <div class="branch-action-body branch-action-body--done">
          ${statusItem({ icon: 'git-merge', tone: 'done', title: 'Pull request successfully merged and closed', detail: `The <span class="commit-ref">${esc(info.source?.branch?.name ?? '')}</span> branch was merged into <span class="commit-ref">${esc(info.destination?.branch?.name ?? '')}</span>.` })}
        </div>
      </div>`;
    }
    if (info.state !== 'OPEN') {
      return `<div class="branch-action">
        <div class="branch-action-icon branch-action-icon--danger">${icons('git-pull-request-closed', 24)}</div>
        <div class="branch-action-body">
          ${statusItem({ icon: 'git-pull-request-closed', tone: 'danger', title: 'Closed with unmerged commits', detail: 'This pull request is closed.' })}
        </div>
      </div>`;
    }
    const blocked = (info.participants ?? []).some((participant) => participant.state === 'changes_requested') || page.statuses.some((status) => status.state === 'FAILED');
    return `<div class="branch-action">
      <div class="branch-action-icon branch-action-icon--${blocked ? 'neutral' : 'success'}">${icons('git-merge', 24)}</div>
      <div class="branch-action-body${blocked ? '' : ' branch-action-body--success'}">
        ${reviewStatusHtml(page)}
        ${checksHtml(page)}
        ${tasksStatusHtml(page)}
        ${statusItem({ icon: 'git-merge', tone: 'neutral', title: `Merge into <span class="commit-ref">${esc(info.destination?.branch?.name ?? '')}</span>`, detail: 'Bitbucket checks for conflicts with the base branch when you merge.' })}
        ${mergeFooterHtml(page, conv)}
      </div>
    </div>`;
  }

  function newCommentHtml(page) {
    const isOpen = page.info.state === 'OPEN';
    return `<div class="timeline-comment-wrapper timeline-new-comment">
      ${avatar(page.user, 40, 'timeline-comment-avatar')}
      <div class="timeline-comment new-comment-box">
        <div class="new-comment-heading">Add a comment</div>
        <div class="comment-form" data-form="new">
          <div class="comment-form-tabs"><span class="comment-form-tab selected">Write</span></div>
          <div class="comment-form-body">
            <textarea class="form-control comment-textarea" placeholder="Use Markdown to format your comment. Type @ to mention someone."></textarea>
            <p class="comment-form-error" hidden></p>
            <div class="comment-form-actions">
              ${isOpen ? `<button type="button" class="btn" data-action="decline">${icons('git-pull-request-closed', 16, 'color-danger')} Close pull request</button>` : ''}
              <button type="button" class="btn btn-primary" data-action="submit-comment">Comment</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  const normalize = (text) =>
    (text ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  function reviewerOptionsHtml(page, conv) {
    const current = page.info.reviewers ?? [];
    const query = conv.reviewerQuery.trim();
    const selected = query ? current.filter((user) => normalize(`${user.display_name} ${user.nickname}`).includes(normalize(query))) : current;
    const others = GHD.people.search(query, { exclude: [...current.map((user) => user.uuid), page.info.author?.uuid], limit: 20 });
    const option = (user, checked) => `<button type="button" class="select-menu-item reviewer-option" data-action="toggle-reviewer" data-uuid="${esc(user.uuid)}" aria-checked="${checked}"${conv.reviewerBusy ? ' disabled' : ''}>
        <span class="select-menu-check">${checked ? icons('check') : ''}</span>
        ${avatar(user, 20)}
        <span class="reviewer-option-text"><strong>${esc(user.display_name ?? '')}</strong>${user.nickname && user.nickname !== user.display_name ? ` <small>${esc(user.nickname)}</small>` : ''}</span>
      </button>`;
    const rows = [...selected.map((user) => option(user, true)), ...others.map((user) => option(user, false))].join('');
    const status = conv.peopleLoading ? '<p class="select-menu-status">Loading people…</p>' : rows ? '' : '<p class="select-menu-status">No matching people</p>';
    const error = conv.reviewerError ? `<p class="select-menu-status color-danger">${esc(conv.reviewerError)}</p>` : '';
    return `${error}${rows}${status}`;
  }

  function reviewerMenuHtml(page, conv) {
    return `<div class="sidebar-menu" data-menu="reviewers">
      <div class="sidebar-menu-header"><span>Request up to 15 reviewers</span><button type="button" class="btn-octicon" data-action="reviewers-menu" aria-label="Close">${icons('x')}</button></div>
      <div class="sidebar-menu-filter"><input type="text" class="form-control" data-input="reviewer-filter" placeholder="Type or choose a user" value="${esc(conv.reviewerQuery)}"></div>
      <div class="sidebar-menu-list">${reviewerOptionsHtml(page, conv)}</div>
    </div>`;
  }

  function sidebarHtml(page, conv) {
    const { info } = page;
    const participants = info.participants ?? [];
    const stateOf = new Map(participants.map((participant) => [participant.user?.uuid, participant]));
    const reviewers = (info.reviewers ?? []).map((user) => ({ user, participant: stateOf.get(user.uuid) }));
    const listed = new Set(reviewers.map(({ user }) => user.uuid));
    for (const participant of participants) {
      const reviewed = participant.approved || participant.state === 'approved' || participant.state === 'changes_requested';
      if (!reviewed || !participant.user?.uuid || listed.has(participant.user.uuid)) continue;
      listed.add(participant.user.uuid);
      reviewers.push({ user: participant.user, participant });
    }
    const editable = info.state === 'OPEN';
    const reviewerRows = reviewers.length
      ? reviewers
          .map(({ user, participant }) => {
            const icon = participant?.approved
              ? `<span class="reviewer-state color-success" title="Approved">${icons('check')}</span>`
              : participant?.state === 'changes_requested'
                ? `<span class="reviewer-state color-danger" title="Requested changes">${icons('file-diff')}</span>`
                : `<span class="reviewer-state color-attention" title="Awaiting requested review">${icons('dot-fill')}</span>`;
            return `<p class="sidebar-person">${avatar(user, 20)}<span class="sidebar-person-name">${esc(user.display_name ?? '')}</span>${icon}</p>`;
          })
          .join('')
      : '<p class="sidebar-empty">No reviews</p>';
    const taskRows = page.tasks
      .map(
        (task) => `<li class="sidebar-task${task.state === 'RESOLVED' ? ' is-resolved' : ''}">
          <input type="checkbox" data-action="toggle-task" data-task="${task.id}"${task.state === 'RESOLVED' ? ' checked' : ''} aria-label="Resolve task">
          <span class="sidebar-task-text">${esc(task.content?.raw ?? '')}</span>
          <button type="button" class="btn-octicon sidebar-task-delete" data-action="delete-task" data-task="${task.id}" aria-label="Delete task">${icons('x', 12)}</button>
        </li>`,
      )
      .join('');
    const taskForm = conv.taskForm
      ? `<div class="sidebar-task-form">
          <input type="text" class="form-control" data-input="new-task" placeholder="Add a task">
          <div class="sidebar-task-actions">
            <button type="button" class="btn btn-sm" data-action="task-cancel">Cancel</button>
            <button type="button" class="btn btn-sm btn-primary" data-action="task-add">Add task</button>
          </div>
        </div>`
      : '';
    const tasks = `${taskRows ? `<ul class="sidebar-tasks">${taskRows}</ul>` : conv.taskForm ? '' : '<p class="sidebar-empty">No tasks</p>'}${taskForm}`;
    const people = new Map();
    for (const user of [info.author, ...participants.map((participant) => participant.user), ...page.comments.filter((item) => !item.deleted).map((item) => item.user)]) {
      if (user?.uuid && !people.has(user.uuid)) people.set(user.uuid, user);
    }
    const heading = (title, action) =>
      action && editable
        ? `<button type="button" class="discussion-sidebar-heading discussion-sidebar-toggle" data-action="${action}">${title}<span class="discussion-sidebar-gear">${icons('gear')}</span></button>`
        : `<div class="discussion-sidebar-heading">${title}</div>`;
    return `<aside class="discussion-sidebar">
      <div class="discussion-sidebar-item sidebar-reviewers">
        ${heading('Reviewers', 'reviewers-menu')}
        ${conv.reviewerMenu ? reviewerMenuHtml(page, conv) : ''}
        ${reviewerRows}
      </div>
      <div class="discussion-sidebar-item sidebar-assignees">
        <div class="discussion-sidebar-heading">Assignees</div>
        ${info.author ? `<p class="sidebar-person" title="Created this pull request">${avatar(info.author, 20)}<span class="sidebar-person-name">${esc(info.author.display_name ?? '')}</span></p>` : '<p class="sidebar-empty">No one assigned</p>'}
      </div>
      <div class="discussion-sidebar-item">
        ${heading('Tasks', 'task-form')}
        ${tasks}
      </div>
      <div class="discussion-sidebar-item">
        <div class="discussion-sidebar-heading">${people.size} participant${people.size === 1 ? '' : 's'}</div>
        <div class="participant-avatars">${[...people.values()].map((user) => `<span title="${esc(user.display_name ?? '')}">${avatar(user, 26)}</span>`).join('')}</div>
      </div>
    </aside>`;
  }

  function render(page) {
    const conv = ensureState(page);
    const events = buildEvents(page);
    return `<div class="conversation-layout">
      <div class="discussion-timeline">
        ${openingComment(page)}
        <div class="timeline-items">${events.map((event) => eventHtml(page, event, conv)).join('')}</div>
        <div class="discussion-timeline-actions">
          ${mergeBoxHtml(page, conv)}
          ${newCommentHtml(page)}
        </div>
      </div>
      ${sidebarHtml(page, conv)}
    </div>`;
  }

  function focusForm(container, key) {
    container.querySelector(`[data-form="${CSS.escape(key)}"] textarea`)?.focus();
  }

  async function submitComment(page, form, ctx) {
    const key = form.dataset.form;
    const textarea = form.querySelector('textarea');
    const error = form.querySelector('.comment-form-error');
    const raw = GHD.people.serialize(textarea.value.trim());
    if (!raw) return;
    const buttons = form.querySelectorAll('button');
    buttons.forEach((button) => {
      button.disabled = true;
    });
    const body = key === 'new' ? { content: { raw } } : { content: { raw }, parent: { id: Number(key.slice(6)) } };
    try {
      const created = await GHD.api.addComment(page.pr, body);
      ctx.commentCreated(created);
      page.info.comment_count = (page.info.comment_count ?? 0) + 1;
      if (key !== 'new') page.conv.replying.delete(key.slice(6));
      ctx.rerender();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  }

  async function merge(page, container, ctx) {
    const conv = page.conv;
    const title = container.querySelector('.merge-title').value.trim();
    const description = container.querySelector('.merge-message').value.trim();
    const closeBranch = container.querySelector('.merge-close-branch').checked;
    const error = container.querySelector('.merge-error');
    conv.busy = true;
    container.querySelector('[data-action="merge-confirm"]').disabled = true;
    try {
      const status = await GHD.api.merge(page.pr, {
        type: 'pullrequest',
        message: description ? `${title}\n\n${description}` : title,
        close_source_branch: closeBranch,
        merge_strategy: conv.strategy,
      });
      conv.busy = false;
      conv.confirming = false;
      ctx.flash(status === 202 ? 'Merge started. Bitbucket is still processing it.' : 'Pull request successfully merged.');
      ctx.reload();
    } catch (failure) {
      conv.busy = false;
      error.textContent = failure.message;
      error.hidden = false;
      container.querySelector('[data-action="merge-confirm"]').disabled = false;
    }
  }

  function refreshReviewerList(page, ctx) {
    const list = ctx.container()?.querySelector('.sidebar-menu-list');
    if (list) list.innerHTML = reviewerOptionsHtml(page, page.conv);
  }

  function rerenderKeepingFocus(ctx, selector) {
    const field = ctx.container().querySelector(selector);
    const caret = field?.selectionStart;
    ctx.rerender();
    const next = ctx.container().querySelector(selector);
    if (next && field) {
      next.focus();
      next.setSelectionRange(caret, caret);
    }
  }

  function openReviewerMenu(page, ctx) {
    const conv = page.conv;
    conv.reviewerMenu = true;
    conv.reviewerQuery = '';
    conv.reviewerError = '';
    conv.peopleLoading = true;
    ctx.rerender();
    ctx.container().querySelector('[data-input="reviewer-filter"]')?.focus();
    GHD.people.load().then(() => {
      conv.peopleLoading = false;
      if (conv.reviewerMenu) refreshReviewerList(page, ctx);
    });
  }

  async function toggleReviewer(page, uuid, ctx) {
    const conv = page.conv;
    const current = page.info.reviewers ?? [];
    const exists = current.some((user) => user.uuid === uuid);
    const user = GHD.people.get(uuid) ?? current.find((candidate) => candidate.uuid === uuid);
    const next = exists ? current.filter((candidate) => candidate.uuid !== uuid) : [...current, user];
    conv.reviewerBusy = true;
    conv.reviewerError = '';
    refreshReviewerList(page, ctx);
    try {
      const updated = await GHD.api.updatePullRequest(page.pr, { title: page.info.title, reviewers: next.map((reviewer) => ({ uuid: reviewer.uuid })) });
      page.info.reviewers = updated.reviewers ?? next;
      page.info.participants = updated.participants ?? page.info.participants;
      GHD.people.remember(page.info.reviewers);
    } catch (failure) {
      conv.reviewerError = failure.message;
    }
    conv.reviewerBusy = false;
    rerenderKeepingFocus(ctx, '[data-input="reviewer-filter"]');
  }

  async function addTask(page, ctx) {
    const input = ctx.container().querySelector('[data-input="new-task"]');
    const raw = input?.value.trim();
    if (!raw) return;
    input.disabled = true;
    try {
      const created = await GHD.api.addTask(page.pr, { content: { raw } });
      page.tasks.push(created);
      ctx.rerender();
      ctx.container().querySelector('[data-input="new-task"]')?.focus();
    } catch (failure) {
      input.disabled = false;
      ctx.flash(`Could not add the task: ${failure.message}`);
    }
  }

  async function toggleTask(page, id, ctx) {
    const task = page.tasks.find((candidate) => String(candidate.id) === id);
    if (!task) return;
    const state = task.state === 'RESOLVED' ? 'UNRESOLVED' : 'RESOLVED';
    try {
      const updated = await GHD.api.updateTask(page.pr, task.id, { state, content: { raw: task.content?.raw ?? '' } });
      Object.assign(task, updated, { state: updated.state ?? state });
    } catch (failure) {
      ctx.flash(`Could not update the task: ${failure.message}`);
    }
    ctx.rerender();
  }

  async function deleteTask(page, id, ctx) {
    if (!confirm('Delete this task?')) return;
    try {
      await GHD.api.deleteTask(page.pr, id);
      page.tasks = page.tasks.filter((task) => String(task.id) !== id);
      ctx.rerender();
    } catch (failure) {
      ctx.flash(`Could not delete the task: ${failure.message}`);
    }
  }

  async function reviewAction(page, request, message, ctx) {
    try {
      await request(page.pr);
      ctx.flash(message);
      ctx.reload();
    } catch (failure) {
      ctx.flash(failure.message);
    }
  }

  function handleInput(page, target, ctx) {
    if (target.dataset.input !== 'reviewer-filter' || !page.conv) return;
    page.conv.reviewerQuery = target.value;
    refreshReviewerList(page, ctx);
  }

  async function handleClick(page, target, ctx) {
    const conv = ensureState(page);
    const control = target.closest('[data-action]');
    const action = control?.dataset.action;
    if (conv.mergeMenu && action !== 'merge-strategy' && action !== 'merge-menu') {
      conv.mergeMenu = false;
      ctx.rerender();
      if (!action) return;
    }
    if (conv.reviewerMenu && !target.closest('.sidebar-menu') && action !== 'reviewers-menu') {
      conv.reviewerMenu = false;
      ctx.rerender();
      if (!action) return;
    }
    if (!action) return;
    const container = ctx.container();

    if (action === 'reviewers-menu') {
      if (conv.reviewerMenu) {
        conv.reviewerMenu = false;
        ctx.rerender();
      } else openReviewerMenu(page, ctx);
      return;
    }
    if (action === 'upload-video') return pickVideo(page, ctx);
    if (action === 'toggle-reviewer') return toggleReviewer(page, control.dataset.uuid, ctx);
    if (action === 'task-form') {
      conv.taskForm = !conv.taskForm;
      ctx.rerender();
      ctx.container().querySelector('[data-input="new-task"]')?.focus();
      return;
    }
    if (action === 'task-cancel') {
      conv.taskForm = false;
      ctx.rerender();
      return;
    }
    if (action === 'task-add') return addTask(page, ctx);
    if (action === 'toggle-task') return toggleTask(page, control.dataset.task, ctx);
    if (action === 'delete-task') return deleteTask(page, control.dataset.task, ctx);
    if (action === 'approve') return reviewAction(page, GHD.api.approve, 'You approved this pull request.', ctx);
    if (action === 'unapprove') return reviewAction(page, GHD.api.unapprove, 'Your approval was removed.', ctx);
    if (action === 'remove-request-changes') return reviewAction(page, GHD.api.removeRequestChanges, 'Your change request was removed.', ctx);

    if (action === 'reply') {
      conv.replying.add(control.dataset.root);
      ctx.rerender();
      focusForm(ctx.container(), `reply:${control.dataset.root}`);
    } else if (action === 'cancel-comment') {
      const key = control.closest('[data-form]').dataset.form;
      if (key.startsWith('reply:')) conv.replying.delete(key.slice(6));
      ctx.rerender();
    } else if (action === 'submit-comment') {
      await submitComment(page, control.closest('[data-form]'), ctx);
    } else if (action === 'open-file') {
      ctx.openFile(control.dataset.path);
    } else if (action === 'add-review') {
      ctx.openReview();
    } else if (action === 'merge-menu') {
      conv.mergeMenu = !conv.mergeMenu;
      ctx.rerender();
    } else if (action === 'merge-strategy') {
      conv.strategy = control.dataset.strategy;
      conv.mergeMenu = false;
      ctx.rerender();
    } else if (action === 'merge-open') {
      conv.confirming = true;
      ctx.rerender();
      ctx.container().querySelector('.merge-title')?.focus();
    } else if (action === 'merge-cancel') {
      conv.confirming = false;
      ctx.rerender();
    } else if (action === 'merge-confirm') {
      await merge(page, container, ctx);
    } else if (action === 'decline') {
      if (!confirm(`Close pull request #${page.pr.id}? It will be declined in Bitbucket.`)) return;
      control.disabled = true;
      try {
        await GHD.api.decline(page.pr);
        ctx.flash('Pull request closed.');
        ctx.reload();
      } catch (failure) {
        control.disabled = false;
        const error = control.closest('[data-form]').querySelector('.comment-form-error');
        error.textContent = failure.message;
        error.hidden = false;
      }
    }
  }

  return { render, handleClick, handleInput, avatar, time };
})();
