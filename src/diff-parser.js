GHD.parseDiff = (text) => {
  const files = [];
  let file = null;
  let hunk = null;
  let oldLeft = 0;
  let newLeft = 0;
  let oldNumber = 0;
  let newNumber = 0;

  const clean = (path) => path.replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '');

  function splitGitPaths(rest) {
    const half = (rest.length - 1) / 2;
    if (Number.isInteger(half)) {
      const left = clean(rest.slice(0, half));
      const right = clean(rest.slice(half + 1));
      if (left === right) return [left, right];
    }
    const match = rest.match(/^"?a\/(.+?)"? "?b\/(.+?)"?$/);
    return match ? [match[1], match[2]] : [rest, rest];
  }

  for (const line of text.split('\n')) {
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const marker = line[0];
      const content = line.slice(1);
      if (marker === '+') {
        hunk.lines.push({ type: 'add', text: content, newNumber });
        newNumber += 1;
        newLeft -= 1;
        file.additions += 1;
        continue;
      }
      if (marker === '-') {
        hunk.lines.push({ type: 'del', text: content, oldNumber });
        oldNumber += 1;
        oldLeft -= 1;
        file.deletions += 1;
        continue;
      }
      if (marker === ' ' || line === '') {
        hunk.lines.push({ type: 'context', text: content, oldNumber, newNumber });
        oldNumber += 1;
        newNumber += 1;
        oldLeft -= 1;
        newLeft -= 1;
        continue;
      }
    }

    if (line.startsWith('\\')) {
      const last = hunk?.lines.at(-1);
      if (last) last.noNewline = true;
      continue;
    }

    if (line.startsWith('diff --git ')) {
      const [oldPath, newPath] = splitGitPaths(line.slice(11));
      file = { oldPath, newPath, path: newPath, status: 'modified', binary: false, hunks: [], additions: 0, deletions: 0 };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;

    const header = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/);
    if (header) {
      oldNumber = Number(header[1]);
      newNumber = Number(header[3]);
      oldLeft = header[2] === undefined ? 1 : Number(header[2]);
      newLeft = header[4] === undefined ? 1 : Number(header[4]);
      hunk = { oldStart: oldNumber, newStart: newNumber, section: header[5], lines: [] };
      file.hunks.push(hunk);
      continue;
    }

    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'removed';
    else if (line.startsWith('rename from ')) {
      file.oldPath = line.slice(12);
      file.status = 'renamed';
    } else if (line.startsWith('rename to ')) {
      file.newPath = line.slice(10);
      file.status = 'renamed';
    } else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) file.binary = true;
    else if (line.startsWith('--- ')) {
      const path = line.slice(4);
      if (path === '/dev/null') file.status = 'added';
      else file.oldPath = clean(path);
    } else if (line.startsWith('+++ ')) {
      const path = line.slice(4);
      if (path === '/dev/null') file.status = 'removed';
      else file.newPath = clean(path);
    }
  }

  for (const parsed of files) parsed.path = parsed.status === 'removed' ? parsed.oldPath : parsed.newPath;
  return files;
};
