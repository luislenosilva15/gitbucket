GHD.threads = (() => {
  const esc = GHD.syntax.escapeHtml;
  const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];

  function ago(date) {
    const seconds = (new Date(date).getTime() - Date.now()) / 1000;
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
    }
    return 'now';
  }

  function comment(item) {
    if (item.deleted) return '';
    GHD.commentRegistry.set(item.id, item);
    const avatar = item.user?.links?.avatar?.href;
    const body = item.content?.html || esc(item.content?.raw ?? '');
    return `<div class="review-comment" data-comment-id="${item.id}">
      ${avatar ? `<img class="avatar" src="${esc(avatar)}" width="24" height="24" alt="">` : '<span class="avatar"></span>'}
      <div class="review-comment-main">
        <div class="review-comment-header">
          <strong class="review-comment-author">${esc(item.user?.display_name ?? 'Ghost')}</strong>
          <a class="review-comment-time" href="${esc(item.links?.html?.href ?? '#')}" target="_blank" title="${esc(new Date(item.created_on).toLocaleString())}">${ago(item.created_on)}</a>
          ${GHD.commentActions.kebab(item.id)}
        </div>
        <div class="markdown-body" data-comment-body="${item.id}">${body}</div>
      </div>
    </div>`;
  }

  function form(key, submitLabel) {
    return `<div class="comment-form" data-form="${key}">
      <div class="comment-form-tabs"><span class="comment-form-tab selected">Write</span></div>
      <div class="comment-form-body">
        <textarea class="form-control comment-textarea" placeholder="Leave a comment. Type @ to mention someone."></textarea>
        <p class="comment-form-error" hidden></p>
        <div class="comment-form-actions">
          <button type="button" class="btn" data-action="cancel-comment">Cancel</button>
          <button type="button" class="btn btn-primary" data-action="submit-comment">${submitLabel}</button>
        </div>
      </div>
    </div>`;
  }

  function thread(item, { replying, caption }) {
    const reply = replying
      ? `<div class="review-thread-reply">${form(`reply:${item.root.id}`, 'Comment')}</div>`
      : `<div class="review-thread-reply"><button type="button" class="review-thread-reply-button" data-action="reply" data-root="${item.root.id}">Reply...</button></div>`;
    return `<div class="review-thread">
      ${caption ? `<div class="review-thread-caption"><span class="Label">Outdated</span> ${esc(caption)}</div>` : ''}
      ${item.comments.map(comment).join('')}
      ${reply}
    </div>`;
  }

  return { thread, form, comment, ago };
})();
