(() => {
  const root = document.documentElement;
  root.dataset.ghDiff = 'on';

  const WORD_SELECTOR = '.line-wrapper:is(.type-add, .type-del, .type-remove, .type-removed, .type-delete) .code-component *';

  function tag(scope) {
    for (const element of scope.querySelectorAll(WORD_SELECTOR)) {
      if (element.dataset.ghdWord) continue;
      const background = getComputedStyle(element).backgroundColor;
      if (/rgba\(0, 0, 0, 0\)|transparent/.test(background)) {
        element.dataset.ghdWord = 'none';
        continue;
      }
      element.dataset.ghdWord = element.closest('.type-add') ? 'add' : 'del';
    }
  }

  let pending = false;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      for (const diff of document.querySelectorAll('.bitkit-diff-wrapper-diff')) tag(diff);
    });
  });

  function start() {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
