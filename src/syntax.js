GHD.syntax = (() => {
  const byExtension = {
    ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', css: 'css', scss: 'scss', less: 'less',
    html: 'xml', xml: 'xml', svg: 'xml', plist: 'xml', storyboard: 'xml', xib: 'xml',
    md: 'markdown', yml: 'yaml', yaml: 'yaml',
    kt: 'kotlin', kts: 'kotlin', java: 'java', swift: 'swift',
    m: 'objectivec', mm: 'objectivec', h: 'objectivec',
    c: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp',
    rb: 'ruby', py: 'python', go: 'go', rs: 'rust', php: 'php', lua: 'lua', r: 'r', pl: 'perl',
    sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', graphql: 'graphql', gql: 'graphql',
    properties: 'ini', ini: 'ini', toml: 'ini', gradle: 'kotlin', diff: 'diff', patch: 'diff',
  };
  const byName = { podfile: 'ruby', gemfile: 'ruby', fastfile: 'ruby', appfile: 'ruby', makefile: 'makefile', '.env': 'bash' };

  function languageFor(path) {
    if (typeof hljs === 'undefined') return null;
    const name = path.split('/').pop().toLowerCase();
    const extension = name.includes('.') ? name.split('.').pop() : '';
    const language = byName[name] ?? byExtension[extension];
    return language && hljs.getLanguage(language) ? language : null;
  }

  function escapeHtml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function splitLines(html) {
    const lines = [];
    const open = [];
    let current = '';
    for (const [token, opening, closing, newline] of html.matchAll(/(<span[^>]*>)|(<\/span>)|(\n)|([^<\n]+)/g)) {
      if (opening) {
        open.push(opening);
        current += opening;
      } else if (closing) {
        open.pop();
        current += closing;
      } else if (newline) {
        lines.push(current + '</span>'.repeat(open.length));
        current = open.join('');
      } else {
        current += token;
      }
    }
    lines.push(current + '</span>'.repeat(open.length));
    return lines;
  }

  function highlightLines(texts, language) {
    if (language && texts.length) {
      try {
        const html = hljs.highlight(texts.join('\n'), { language, ignoreIllegals: true }).value;
        const lines = splitLines(html);
        if (lines.length === texts.length) return lines;
      } catch {}
    }
    return texts.map(escapeHtml);
  }

  function markRange(html, start, end, className) {
    if (start >= end) return html;
    let output = '';
    let position = 0;
    let marking = false;
    for (const [token, tag] of html.matchAll(/(<[^>]+>)|(&[a-zA-Z#0-9]+;)|([^<&])/g)) {
      if (tag) {
        output += marking ? `</span>${tag}<span class="${className}">` : tag;
        continue;
      }
      if (position === start) {
        output += `<span class="${className}">`;
        marking = true;
      }
      output += token;
      position += 1;
      if (marking && position === end) {
        output += '</span>';
        marking = false;
      }
    }
    if (marking) output += '</span>';
    return output;
  }

  function wordDiff(before, after) {
    const limit = Math.min(before.length, after.length);
    let start = 0;
    while (start < limit && before[start] === after[start]) start += 1;
    let end = 0;
    while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
    while (start > 0 && /\w/.test(before[start - 1]) && /\w/.test(before[start] ?? '')) start -= 1;
    while (end > 0 && /\w/.test(before[before.length - end] ?? '') && /\w/.test(before[before.length - end - 1] ?? '')) end -= 1;
    const longest = Math.max(before.length, after.length);
    if (longest === 0 || (start + end) / longest < 0.3) return null;
    return { before: [start, before.length - end], after: [start, after.length - end] };
  }

  return { languageFor, escapeHtml, highlightLines, markRange, wordDiff };
})();
