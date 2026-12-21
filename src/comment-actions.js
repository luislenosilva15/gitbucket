GHD.commentRegistry = new Map();

GHD.commentActions = (() => {
  const { icons, syntax, people, commentRegistry } = GHD;
  const esc = syntax.escapeHtml;

  const sameUser = (first, second) => Boolean(first?.uuid && second?.uuid && first.uuid === second.uuid);
  const prUrl = (page) => `https://bitbucket.org/${page.pr.ws}/${page.pr.repo}/pull-requests/${page.pr.id}`;

  function resolve(page, id) {
    if (id === 'description') {
      return { isDescription: true, user: page.info.author, raw: page.info.description ?? '', url: `${prUrl(page)}/overview` };
    }
    const item = commentRegistry.get(Number(id));
    if (!item) return null;
    return { item, user: item.user, raw: item.content?.raw ?? '', url: item.links?.html?.href ?? `${prUrl(page)}#comment-${item.id}` };
  }

  function closeMenus(root, except) {
    for (const open of root.querySelectorAll('.comment-menu')) if (open !== except) open.remove();
  }

  function menuHtml(page, id, target) {
    const mine = sameUser(target.user, people.me());
    const items = [`<button type="button" class="dropdown-item" data-action="comment-copy-link" data-comment="${esc(id)}">Copy link</button>`];
    if (page.tab === 'conversation') items.push(`<button type="button" class="dropdown-item" data-action="comment-quote" data-comment="${esc(id)}">Quote reply</button>`);
    if (mine) {
      items.push('<div class="dropdown-divider"></div>');
      items.push(`<button type="button" class="dropdown-item" data-action="comment-edit" data-comment="${esc(id)}">Edit</button>`);
      if (!target.isDescription) items.push(`<button type="button" class="dropdown-item dropdown-item-danger" data-action="comment-delete" data-comment="${esc(id)}">Delete</button>`);
    }
    return `<div class="dropdown-menu comment-menu">${items.join('')}</div>`;
  }

  function bodyOf(root, id) {
    return root.querySelector(`[data-comment-body="${CSS.escape(String(id))}"]`);
  }

  function startEdit(root, id, target) {
    const body = bodyOf(root, id);
    if (!body || body.nextElementSibling?.matches('.comment-edit-form')) return;
    body.hidden = true;
    body.insertAdjacentHTML(
      'afterend',
      `<div class="comment-edit-form" data-edit="${esc(id)}">
        <textarea class="form-control comment-textarea"></textarea>
        <p class="comment-form-error" hidden></p>
        <div class="comment-form-actions">
          <button type="button" class="btn" data-action="comment-edit-cancel" data-comment="${esc(id)}">Cancel</button>
          <button type="button" class="btn btn-primary" data-action="comment-edit-save" data-comment="${esc(id)}">Update comment</button>
        </div>
      </div>`,
    );
    const textarea = body.nextElementSibling.querySelector('textarea');
    textarea.value = people.deserialize(target.raw);
    textarea.focus();
  }

  function stopEdit(root, id) {
    const body = bodyOf(root, id);
    body?.nextElementSibling?.matches('.comment-edit-form') && body.nextElementSibling.remove();
    if (body) body.hidden = false;
  }

  async function saveEdit(page, root, id, target, control) {
    const form = control.closest('.comment-edit-form');
    const raw = people.serialize(form.querySelector('textarea').value.trim());
    const error = form.querySelector('.comment-form-error');
    if (!raw && !target.isDescription) return;
    control.disabled = true;
    try {
      let html;
      if (target.isDescription) {
        const updated = await GHD.api.updatePullRequest(page.pr, { title: page.info.title, description: raw });
        page.info.description = updated.description ?? raw;
        page.info.summary = updated.summary ?? page.info.summary;
        page.info.rendered = updated.rendered ?? page.info.rendered;
        html = page.info.rendered?.description?.html || page.info.summary?.html || '<p class="no-description">No description provided.</p>';
      } else {
        const updated = await GHD.api.updateComment(page.pr, target.item.id, { content: { raw } });
        Object.assign(target.item, updated);
        html = updated.content?.html || esc(raw);
      }
      const body = bodyOf(root, id);
      body.innerHTML = html;
      stopEdit(root, id);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      control.disabled = false;
    }
  }

  async function remove(page, root, id, target, ctx) {
    if (!confirm('Are you sure you want to delete this comment?')) return;
    try {
      await GHD.api.deleteComment(page.pr, target.item.id);
      target.item.deleted = true;
      page.info.comment_count = Math.max(0, (page.info.comment_count ?? 1) - 1);
      if (page.tab === 'conversation') {
        ctx.rerender();
        return;
      }
      const element = root.querySelector(`.review-comment[data-comment-id="${CSS.escape(String(target.item.id))}"]`);
      const thread = element?.closest('.review-thread');
      element?.remove();
      if (thread && !thread.querySelector('.review-comment')) thread.remove();
    } catch (failure) {
      ctx.flash(`Could not delete the comment: ${failure.message}`);
    }
  }

  function quote(root, target) {
    const textarea = root.querySelector('[data-form="new"] textarea');
    if (!textarea) return;
    const quoted = people
      .deserialize(target.raw)
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    textarea.value = `${textarea.value ? `${textarea.value}\n\n` : ''}${quoted}\n\n`;
    textarea.scrollIntoView({ block: 'center' });
    textarea.focus();
  }

  async function handleClick(page, root, eventTarget, ctx) {
    const control = eventTarget.closest('[data-action]');
    if (!eventTarget.closest('.comment-menu') && control?.dataset.action !== 'comment-menu') closeMenus(root);
    const action = control?.dataset.action;
    if (!action?.startsWith('comment-')) return false;
    const id = control.dataset.comment;
    const target = resolve(page, id);
    if (!target) return true;

    if (action === 'comment-menu') {
      const anchor = control.parentElement;
      const existing = anchor.querySelector('.comment-menu');
      closeMenus(root, existing);
      if (existing) existing.remove();
      else anchor.insertAdjacentHTML('beforeend', menuHtml(page, id, target));
    } else if (action === 'comment-copy-link') {
      await navigator.clipboard.writeText(target.url);
      closeMenus(root);
      ctx.flash('Link copied.');
    } else if (action === 'comment-quote') {
      closeMenus(root);
      quote(root, target);
    } else if (action === 'comment-edit') {
      closeMenus(root);
      startEdit(root, id, target);
    } else if (action === 'comment-edit-cancel') {
      stopEdit(root, id);
    } else if (action === 'comment-edit-save') {
      await saveEdit(page, root, id, target, control);
    } else if (action === 'comment-delete') {
      closeMenus(root);
      await remove(page, root, id, target, ctx);
    }
    return true;
  }

  function kebab(id) {
    return `<span class="comment-actions-anchor"><button type="button" class="btn-octicon comment-kebab" data-action="comment-menu" data-comment="${esc(String(id))}" aria-label="Show options">${icons('kebab-horizontal')}</button></span>`;
  }

  return { handleClick, kebab };
})();
