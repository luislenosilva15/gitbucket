GHD.fileView = (() => {
  const { icons, syntax, threads } = GHD;
  const esc = syntax.escapeHtml;
  const STEP = 20;
  const LARGE = 600;
  const GENERATED = /(^|\/)(yarn\.lock|package-lock\.json|pnpm-lock\.yaml|Podfile\.lock|Gemfile\.lock|Cargo\.lock|composer\.lock)$|\.min\.(js|css)$/;
  const KIND = { add: 'addition', del: 'deletion', context: 'context' };
  const MARKER = { add: '+', del: '-', context: ' ' };

  const countNew = (hunk) => hunk.lines.filter((line) => line.type !== 'del').length;
  const countOld = (hunk) => hunk.lines.filter((line) => line.type !== 'add').length;
  const firstNew = (hunk) => (countNew(hunk) === 0 ? hunk.newStart + 1 : hunk.newStart);
  const firstOld = (hunk) => (countOld(hunk) === 0 ? hunk.oldStart + 1 : hunk.oldStart);
  const lastNew = (hunk) => firstNew(hunk) + countNew(hunk) - 1;
  const lastOld = (hunk) => firstOld(hunk) + countOld(hunk) - 1;

  function hashFile(file) {
    let hash = 5381;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        const text = line.type + line.text;
        for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
      }
    }
    return String(hash);
  }

  function createState(file, index) {
    const size = file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
    let deferred = null;
    if (file.status === 'removed') deferred = 'removed';
    else if (GENERATED.test(file.path)) deferred = 'generated';
    else if (size > LARGE) deferred = 'large';
    return {
      file,
      index,
      hash: hashFile(file),
      deferred,
      collapsed: false,
      viewed: false,
      content: null,
      contentHtml: null,
      threads: { new: new Map(), old: new Map() },
      looseThreads: [],
      threadIndex: new Map(),
      openForms: new Set(),
      replying: new Set(),
      menuOpen: false,
      element: null,
    };
  }

  function addThread(state, thread) {
    const { inline } = thread.root;
    const side = inline.to != null ? 'new' : 'old';
    const line = inline.to ?? inline.from;
    if (line == null) state.looseThreads.push(thread);
    else {
      const map = state.threads[side];
      if (!map.has(line)) map.set(line, []);
      map.get(line).push(thread);
    }
    for (const item of thread.comments) state.threadIndex.set(item.id, thread);
  }

  function attachComments(states, comments) {
    const byId = new Map(comments.filter((item) => !item.deleted).map((item) => [item.id, item]));
    const rootOf = (item) => {
      let current = item;
      while (current.parent && byId.has(current.parent.id)) current = byId.get(current.parent.id);
      return current;
    };
    const byRoot = new Map();
    const sorted = [...byId.values()].sort((a, b) => new Date(a.created_on) - new Date(b.created_on));
    for (const item of sorted) {
      const root = rootOf(item);
      if (!root.inline) continue;
      if (!byRoot.has(root.id)) byRoot.set(root.id, { root, comments: [] });
      byRoot.get(root.id).comments.push(item);
    }
    const byPath = new Map();
    for (const state of states) {
      byPath.set(state.file.oldPath, state);
      byPath.set(state.file.newPath, state);
    }
    for (const thread of byRoot.values()) {
      const state = byPath.get(thread.root.inline.path);
      if (state) addThread(state, thread);
    }
  }

  function addComment(state, created) {
    const parentThread = created.parent ? state.threadIndex.get(created.parent.id) : null;
    if (parentThread) {
      parentThread.comments.push(created);
      state.threadIndex.set(created.id, parentThread);
    } else {
      addThread(state, { root: created, comments: [created] });
    }
  }

  function decorate(state) {
    const language = syntax.languageFor(state.file.path);
    for (const hunk of state.file.hunks) {
      const oldLines = hunk.lines.filter((line) => line.type !== 'add');
      const newLines = hunk.lines.filter((line) => line.type !== 'del');
      const oldHtml = syntax.highlightLines(oldLines.map((line) => line.text), language);
      const newHtml = state.contentHtml
        ? newLines.map((line) => state.contentHtml[line.newNumber - 1] ?? esc(line.text))
        : syntax.highlightLines(newLines.map((line) => line.text), language);
      oldLines.forEach((line, i) => {
        if (line.type === 'del') line.html = oldHtml[i];
      });
      newLines.forEach((line, i) => {
        line.html = newHtml[i];
      });
      markWords(hunk.lines);
    }
  }

  function markWords(lines) {
    let i = 0;
    while (i < lines.length) {
      if (lines[i].type !== 'del') {
        i += 1;
        continue;
      }
      const deleted = [];
      while (i < lines.length && lines[i].type === 'del') deleted.push(lines[i++]);
      const added = [];
      while (i < lines.length && lines[i].type === 'add') added.push(lines[i++]);
      for (let k = 0; k < Math.min(deleted.length, added.length); k += 1) {
        const ranges = syntax.wordDiff(deleted[k].text, added[k].text);
        if (!ranges) continue;
        deleted[k].html = syntax.markRange(deleted[k].html, ...ranges.before, 'x');
        added[k].html = syntax.markRange(added[k].html, ...ranges.after, 'x');
      }
    }
  }

  function canExpand(state, context) {
    const { file } = state;
    return Boolean(context.sourceCommit) && !file.binary && file.status !== 'added' && file.status !== 'removed' && file.hunks.length > 0;
  }

  function gapBefore(hunks, index) {
    const previousEnd = index === 0 ? 0 : lastNew(hunks[index - 1]);
    return firstNew(hunks[index]) - previousEnd - 1;
  }

  function numCell(kind, number) {
    return `<td class="blob-num blob-num-${kind}"${number != null ? ` data-line-number="${number}"` : ''}></td>`;
  }

  function codeCell(line, side, number) {
    const kind = KIND[line.type];
    const end = line.noNewline ? `<span class="no-newline" title="No newline at end of file">${icons('no-entry')}</span>` : '';
    return `<td class="blob-code blob-code-${kind}">
      <button type="button" class="add-line-comment" data-action="add-comment" data-side="${side}" data-line="${number}" aria-label="Add line comment">${icons('plus')}</button><span class="blob-code-inner blob-code-marker" data-code-marker="${MARKER[line.type]}">${line.html ?? ''}${end}</span></td>`;
  }

  const emptyPair = '<td class="blob-num blob-num-empty"></td><td class="blob-code blob-code-empty"></td>';

  function threadsAt(state, side, number, rendered) {
    const found = number == null ? [] : state.threads[side].get(number) ?? [];
    for (const thread of found) rendered.add(thread.root.id);
    return found;
  }

  function commentCell(state, side, number, rendered) {
    if (number == null) return '';
    const parts = threadsAt(state, side, number, rendered).map((thread) =>
      threads.thread(thread, { replying: state.replying.has(String(thread.root.id)) }),
    );
    const key = `${side}:${number}`;
    if (state.openForms.has(key)) parts.push(`<div class="review-thread review-thread-new">${threads.form(key, 'Add single comment')}</div>`);
    return parts.join('');
  }

  function unifiedLine(state, line, rendered) {
    const kind = KIND[line.type];
    const side = line.type === 'del' ? 'old' : 'new';
    const number = side === 'old' ? line.oldNumber : line.newNumber;
    const row = `<tr>${numCell(kind, line.type === 'add' ? null : line.oldNumber)}${numCell(kind, line.type === 'del' ? null : line.newNumber)}${codeCell(line, side, number)}</tr>`;
    const comments =
      (line.type === 'context' ? commentCell(state, 'old', line.oldNumber, rendered) : '') +
      commentCell(state, side, number, rendered);
    return comments ? `${row}<tr class="inline-comments"><td class="line-comments" colspan="3">${comments}</td></tr>` : row;
  }

  function splitLine(state, left, right, rendered) {
    const leftCells = left ? `${numCell(KIND[left.type], left.oldNumber)}${codeCell(left, 'old', left.oldNumber)}` : emptyPair;
    const rightCells = right ? `${numCell(KIND[right.type], right.newNumber)}${codeCell(right, 'new', right.newNumber)}` : emptyPair;
    const leftComments = left ? commentCell(state, 'old', left.oldNumber, rendered) : '';
    const rightComments = right ? commentCell(state, 'new', right.newNumber, rendered) : '';
    const row = `<tr>${leftCells}${rightCells}</tr>`;
    if (!leftComments && !rightComments) return row;
    return `${row}<tr class="inline-comments"><td class="line-comments${leftComments ? '' : ' empty-cell'}" colspan="2">${leftComments}</td><td class="line-comments${rightComments ? '' : ' empty-cell'}" colspan="2">${rightComments}</td></tr>`;
  }

  function splitHunk(state, hunk, rendered) {
    const rows = [];
    const { lines } = hunk;
    let i = 0;
    while (i < lines.length) {
      if (lines[i].type === 'context') {
        rows.push(splitLine(state, lines[i], lines[i], rendered));
        i += 1;
        continue;
      }
      const deleted = [];
      while (i < lines.length && lines[i].type === 'del') deleted.push(lines[i++]);
      const added = [];
      while (i < lines.length && lines[i].type === 'add') added.push(lines[i++]);
      for (let k = 0; k < Math.max(deleted.length, added.length); k += 1) rows.push(splitLine(state, deleted[k], added[k], rendered));
    }
    return rows.join('');
  }

  function expander(direction, index, icon, label) {
    return `<button type="button" class="directional-expander" data-action="expand" data-direction="${direction}" data-hunk="${index}" aria-label="${label}" title="${label}">${icons(icon)}</button>`;
  }

  function hunkRow(state, index, split, expandable) {
    const { hunks } = state.file;
    const hunk = hunks[index];
    const gap = gapBefore(hunks, index);
    let controls = '';
    if (expandable && gap > 0) {
      if (gap > STEP && index > 0) controls = expander('down', index, 'fold-down', 'Expand Down') + expander('up', index, 'fold-up', 'Expand Up');
      else if (gap > STEP) controls = expander('up', index, 'fold-up', 'Expand Up');
      else controls = expander('all', index, 'unfold', 'Expand All');
    }
    const header = `@@ -${hunk.oldStart},${countOld(hunk)} +${hunk.newStart},${countNew(hunk)} @@${hunk.section ? ` ${hunk.section}` : ''}`;
    return `<tr class="hunk-row"><td class="blob-num blob-num-hunk blob-num-expandable" colspan="${split ? 1 : 2}">${controls}</td><td class="blob-code blob-code-hunk" colspan="${split ? 3 : 1}">${esc(header)}</td></tr>`;
  }

  function tailRow(state, split) {
    const last = state.file.hunks.at(-1);
    const remaining = state.content ? state.content.length - lastNew(last) : Infinity;
    if (remaining <= 0) return '';
    const control = remaining > STEP ? expander('tail', -1, 'fold-down', 'Expand Down') : expander('tail', -1, 'unfold', 'Expand All');
    return `<tr class="hunk-row"><td class="blob-num blob-num-hunk blob-num-expandable" colspan="${split ? 1 : 2}">${control}</td><td class="blob-code blob-code-hunk" colspan="${split ? 3 : 1}"></td></tr>`;
  }

  function message(text, action) {
    return `<div class="file-message">${action ? `<button type="button" class="btn-link load-diff" data-action="load-diff">Load diff</button>` : ''}<p>${text}</p></div>`;
  }

  function looseThreadsHtml(state, rendered) {
    const parts = [];
    const collect = (map, side) => {
      for (const [line, list] of map) {
        for (const thread of list) {
          if (!rendered.has(thread.root.id)) {
            parts.push(threads.thread(thread, { replying: state.replying.has(String(thread.root.id)), caption: `${side === 'new' ? 'Line' : 'Original line'} ${line}` }));
          }
        }
      }
    };
    collect(state.threads.new, 'new');
    collect(state.threads.old, 'old');
    for (const thread of state.looseThreads) {
      parts.push(threads.thread(thread, { replying: state.replying.has(String(thread.root.id)), caption: 'File comment' }));
    }
    return parts.length ? `<div class="loose-threads">${parts.join('')}</div>` : '';
  }

  function bodyHtml(state, context) {
    const { file } = state;
    if (file.binary) return message('Binary file not shown.');
    if (!file.hunks.length) {
      if (file.status === 'renamed') return message('File renamed without changes.');
      if (file.status === 'added') return message('Empty file.');
      if (file.status === 'removed') return message('Empty file deleted.');
      return message('File mode changed.');
    }
    if (state.deferred === 'removed') return message('This file was deleted.', true);
    if (state.deferred === 'generated') return message('Some generated files are not rendered by default.', true);
    if (state.deferred === 'large') return message('Large diffs are not rendered by default.', true);

    decorate(state);
    const split = context.mode() === 'split';
    const expandable = canExpand(state, context);
    const rendered = new Set();
    const rows = [];
    let maxNumber = 1;
    file.hunks.forEach((hunk, index) => {
      maxNumber = Math.max(maxNumber, lastNew(hunk), lastOld(hunk));
      rows.push(hunkRow(state, index, split, expandable));
      if (split) rows.push(splitHunk(state, hunk, rendered));
      else rows.push(...hunk.lines.map((line) => unifiedLine(state, line, rendered)));
    });
    if (expandable) rows.push(tailRow(state, split));
    const numberWidth = `max(50px, calc(${String(maxNumber).length}ch + 20px))`;
    const columns = split
      ? `<col style="width:${numberWidth}"><col><col style="width:${numberWidth}"><col>`
      : `<col style="width:${numberWidth}"><col style="width:${numberWidth}"><col>`;
    return `<table class="diff-table ${split ? 'file-diff-split' : ''}"><colgroup>${columns}</colgroup><tbody>${rows.join('')}</tbody></table>${looseThreadsHtml(state, rendered)}`;
  }

  function headerHtml(state, context) {
    const { file } = state;
    const total = file.additions + file.deletions;
    const path =
      file.status === 'renamed' && file.oldPath !== file.newPath
        ? `${esc(file.oldPath)} → ${esc(file.newPath)}`
        : esc(file.path);
    return `<div class="file-header">
      <div class="file-info">
        <button type="button" class="btn-octicon" data-action="toggle-file" aria-label="Toggle diff contents" aria-expanded="${!state.collapsed}">${icons(state.collapsed ? 'chevron-right' : 'chevron-down')}</button>
        <span class="diffstat">${file.binary ? 'BIN' : total}${GHD.diffstatBlocks(file.additions, file.deletions)}</span>
        <span class="file-path"><a class="Link--primary" href="${esc(context.fileUrl(file))}" target="_blank" title="${esc(file.path)}">${path}</a></span>
        <button type="button" class="btn-octicon copy-path" data-action="copy-path" aria-label="Copy file name to clipboard">${icons('copy')}</button>
      </div>
      <div class="file-actions">
        <label class="viewed-toggle${state.viewed ? ' is-viewed' : ''}"><input type="checkbox" class="viewed-checkbox" data-action="viewed"${state.viewed ? ' checked' : ''}> Viewed</label>
        <div class="file-menu">
          <button type="button" class="btn-octicon" data-action="file-menu" aria-label="Show options">${icons('kebab-horizontal')}</button>
          <div class="dropdown-menu"${state.menuOpen ? '' : ' hidden'}>
            <a class="dropdown-item" href="${esc(context.fileUrl(file))}" target="_blank">View file</a>
            <button type="button" class="dropdown-item" data-action="copy-path">Copy file path</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function render(state, context) {
    if (!state.element) {
      state.element = document.createElement('div');
      state.element.className = 'file';
      state.element.dataset.index = state.index;
    }
    state.element.classList.toggle('is-collapsed', state.collapsed);
    state.element.innerHTML = `${headerHtml(state, context)}<div class="file-body"${state.collapsed ? ' hidden' : ''}>${state.collapsed ? '' : bodyHtml(state, context)}</div>`;
    return state.element;
  }

  async function ensureContent(state, context) {
    if (state.content) return;
    const text = await GHD.api.fileContent(context.pr, context.sourceCommit, state.file.newPath);
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    state.content = lines;
    state.contentHtml = syntax.highlightLines(lines, syntax.languageFor(state.file.path));
  }

  function contextLines(state, from, to, delta) {
    const lines = [];
    for (let number = from; number <= to; number += 1) {
      lines.push({ type: 'context', text: state.content[number - 1] ?? '', newNumber: number, oldNumber: number + delta });
    }
    return lines;
  }

  function normalize(hunk) {
    const newFirst = firstNew(hunk);
    const oldFirst = firstOld(hunk);
    hunk.newStart = newFirst;
    hunk.oldStart = oldFirst;
  }

  function expand(state, direction, index) {
    const { hunks } = state.file;
    if (direction === 'tail') {
      const last = hunks.at(-1);
      normalize(last);
      const from = lastNew(last) + 1;
      const to = Math.min(state.content.length, from + STEP - 1);
      last.lines.push(...contextLines(state, from, to, lastOld(last) - lastNew(last)));
      return;
    }
    const hunk = hunks[index];
    const previous = index > 0 ? hunks[index - 1] : null;
    const gapStart = previous ? lastNew(previous) + 1 : 1;
    const gapEnd = firstNew(hunk) - 1;
    if (direction === 'down' && previous) {
      normalize(previous);
      const delta = lastOld(previous) - lastNew(previous);
      const to = Math.min(gapEnd, gapStart + STEP - 1);
      previous.lines.push(...contextLines(state, gapStart, to, delta));
    } else {
      const delta = firstOld(hunk) - firstNew(hunk);
      const from = direction === 'all' ? gapStart : Math.max(gapStart, gapEnd - STEP + 1);
      normalize(hunk);
      hunk.lines.unshift(...contextLines(state, from, gapEnd, delta));
      hunk.newStart = from;
      hunk.oldStart = from + delta;
    }
    if (previous && gapBefore(hunks, index) <= 0) {
      previous.lines.push(...hunk.lines);
      hunks.splice(index, 1);
    }
  }

  function focusForm(state, key) {
    state.element.querySelector(`[data-form="${CSS.escape(key)}"] textarea`)?.focus();
  }

  async function submitComment(state, context, formElement) {
    const key = formElement.dataset.form;
    const textarea = formElement.querySelector('textarea');
    const error = formElement.querySelector('.comment-form-error');
    const raw = GHD.people.serialize(textarea.value.trim());
    if (!raw) return;
    const buttons = formElement.querySelectorAll('button');
    buttons.forEach((button) => {
      button.disabled = true;
    });
    let body;
    if (key.startsWith('reply:')) {
      body = { content: { raw }, parent: { id: Number(key.slice(6)) } };
    } else {
      const [side, line] = key.split(':');
      body = { content: { raw }, inline: { path: state.file.path, [side === 'new' ? 'to' : 'from']: Number(line) } };
    }
    try {
      const created = await GHD.api.addComment(context.pr, body);
      addComment(state, created);
      context.commentCreated?.(created);
      if (key.startsWith('reply:')) state.replying.delete(key.slice(6));
      else state.openForms.delete(key);
      render(state, context);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  }

  async function handleClick(state, target, context) {
    const control = target.closest('[data-action]');
    if (!control) {
      if (state.menuOpen) {
        state.menuOpen = false;
        render(state, context);
      }
      return;
    }
    const { action } = control.dataset;
    if (action === 'toggle-file') {
      state.collapsed = !state.collapsed;
      render(state, context);
    } else if (action === 'load-diff') {
      state.deferred = null;
      render(state, context);
    } else if (action === 'file-menu') {
      state.menuOpen = !state.menuOpen;
      render(state, context);
    } else if (action === 'copy-path') {
      await navigator.clipboard.writeText(state.file.path);
      state.menuOpen = false;
      render(state, context);
      const button = state.element.querySelector('.copy-path');
      button.innerHTML = icons('check', 16, 'color-success');
      setTimeout(() => {
        if (button.isConnected) button.innerHTML = icons('copy');
      }, 2000);
    } else if (action === 'add-comment') {
      const key = `${control.dataset.side}:${control.dataset.line}`;
      state.openForms.add(key);
      render(state, context);
      focusForm(state, key);
    } else if (action === 'reply') {
      state.replying.add(control.dataset.root);
      render(state, context);
      focusForm(state, `reply:${control.dataset.root}`);
    } else if (action === 'cancel-comment') {
      const key = control.closest('[data-form]').dataset.form;
      if (key.startsWith('reply:')) state.replying.delete(key.slice(6));
      else state.openForms.delete(key);
      render(state, context);
    } else if (action === 'submit-comment') {
      await submitComment(state, context, control.closest('[data-form]'));
    } else if (action === 'expand') {
      control.disabled = true;
      try {
        await ensureContent(state, context);
        expand(state, control.dataset.direction, Number(control.dataset.hunk));
        render(state, context);
      } catch (failure) {
        control.disabled = false;
        control.title = failure.message;
      }
    }
  }

  return { createState, attachComments, render, handleClick, addComment };
})();
