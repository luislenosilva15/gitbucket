(() => {
  const PR_PATH = /^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)(?:\/([^/?#]*))?/;
  const LIST_PATH = /^\/([^/]+)\/([^/]+)\/pull-requests\/?$/;
  const TAB_BY_ROUTE = { '': 'conversation', overview: 'conversation', commits: 'commits', diff: 'files' };
  let lastPath = '';
  let dismissed = '';
  let settings = { auto: true };

  chrome.storage.local.get({ auto: true }, (stored) => {
    settings = stored;
    check();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.auto) settings.auto = changes.auto.newValue;
  });

  function check() {
    const path = location.pathname;
    if (path === lastPath) return;
    lastPath = path;
    const list = path.match(LIST_PATH);
    if (list) {
      const ref = { ws: list[1], repo: list[2] };
      GHD.app.setLauncher(ref, () => openList(ref));
      if (settings.auto && dismissed !== path) openList(ref);
      return;
    }
    const match = path.match(PR_PATH);
    if (!match) {
      GHD.app.close();
      GHD.app.setLauncher(null, open);
      return;
    }
    const pr = { ws: match[1], repo: match[2], id: match[3] };
    const tab = TAB_BY_ROUTE[match[4] ?? ''];
    GHD.app.setLauncher(pr, (target) => open(target, tab ?? 'conversation'));
    if (tab && settings.auto && dismissed !== path) open(pr, tab);
  }

  function openList(ref) {
    GHD.app.openList(ref, () => {
      dismissed = location.pathname;
    });
  }

  function open(pr, tab) {
    GHD.app.open(
      pr,
      () => {
        dismissed = location.pathname;
      },
      tab,
    );
  }

  setInterval(check, 400);
})();
