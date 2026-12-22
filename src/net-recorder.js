// Runs in the page's MAIN world so it can see Bitbucket's own fetch/XHR calls.
// Records nothing until the extension sends "start"; secrets are redacted before storage.
(() => {
  if (window.__ghdRecorder) return;
  window.__ghdRecorder = true;

  const STORE_KEY = 'ghd-net-recording';
  const MAX_TEXT = 4000;
  const MAX_ENTRIES = 500;
  const SECRET = /token|secret|signature|jwt|password|csrf|cookie|authorization|credential|session|api[-_]?key/i;
  const REDACTED = '[redacted]';

  let state = { on: false, startedAt: null, entries: [] };
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    if (saved?.on) state = saved;
  } catch {}

  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        if (state.on) sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
        else sessionStorage.removeItem(STORE_KEY);
      } catch {}
    }, 200);
  }

  const clip = (text) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…[+${text.length - MAX_TEXT}]` : text);

  function redactUrl(raw) {
    try {
      const url = new URL(raw, location.href);
      for (const key of [...url.searchParams.keys()]) {
        if (SECRET.test(key) || /^x-amz-/i.test(key)) url.searchParams.set(key, REDACTED);
      }
      return url.toString();
    } catch {
      return String(raw);
    }
  }

  function redactValue(value, depth = 0) {
    if (depth > 10) return '[deep]';
    if (typeof value === 'string') return clip(value);
    if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, entry] of Object.entries(value)) {
        out[key] = SECRET.test(key) && (typeof entry === 'string' || typeof entry === 'number') ? REDACTED : redactValue(entry, depth + 1);
      }
      return out;
    }
    return value;
  }

  function redactText(text) {
    try {
      return { json: redactValue(JSON.parse(text)) };
    } catch {
      const scrubbed = text
        .replace(/((?:token|jwt|signature|secret|password)[^=:"&\s]*["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, `$1${REDACTED}`)
        .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, REDACTED);
      return { text: clip(scrubbed) };
    }
  }

  function headersOf(source) {
    const out = {};
    try {
      for (const [key, value] of new Headers(source || {})) out[key] = SECRET.test(key) ? REDACTED : clip(value);
    } catch {}
    return out;
  }

  function describeBody(body) {
    if (body == null) return null;
    if (typeof body === 'string') return redactText(body);
    if (body instanceof URLSearchParams) return redactText(JSON.stringify(Object.fromEntries(body)));
    if (body instanceof FormData) {
      return {
        formData: [...body.entries()].map(([field, value]) =>
          typeof value === 'string'
            ? { field, value: SECRET.test(field) ? REDACTED : clip(value) }
            : { field, file: value.name, type: value.type, size: value.size },
        ),
      };
    }
    if (body instanceof Blob) return { blob: true, type: body.type, size: body.size };
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return { binary: true, size: body.byteLength };
    return { kind: Object.prototype.toString.call(body) };
  }

  const isTextual = (type) => /json|text|xml|javascript|x-www-form-urlencoded/i.test(type || '');

  function record(entry) {
    if (!state.on) return null;
    entry.t = Math.round(performance.now());
    entry.at = new Date().toISOString();
    state.entries.push(entry);
    if (state.entries.length > MAX_ENTRIES) state.entries.shift();
    persist();
    return entry;
  }

  // fetch
  const originalFetch = window.fetch;
  window.fetch = function patchedFetch(input, init = {}) {
    let entry = null;
    if (state.on) {
      const isRequest = input instanceof Request;
      entry = record({
        via: 'fetch',
        method: (init.method || (isRequest ? input.method : 'GET')).toUpperCase(),
        url: redactUrl(isRequest ? input.url : String(input)),
        requestHeaders: headersOf(init.headers || (isRequest ? input.headers : undefined)),
        requestBody: init.body !== undefined ? describeBody(init.body) : null,
      });
      if (init.body === undefined && isRequest && input.method !== 'GET' && input.method !== 'HEAD') {
        try {
          const type = input.headers.get('content-type');
          const copy = input.clone();
          (isTextual(type) ? copy.text().then(redactText) : copy.blob().then(describeBody)).then((body) => {
            entry.requestBody = body;
            persist();
          }, () => {});
        } catch {}
      }
    }
    const promise = originalFetch.apply(this, arguments);
    if (entry) {
      promise.then(
        async (response) => {
          entry.status = response.status;
          entry.responseHeaders = headersOf(response.headers);
          const type = response.headers.get('content-type');
          if (isTextual(type)) {
            try {
              entry.responseBody = redactText(await response.clone().text());
            } catch {}
          } else {
            entry.responseBody = { type, length: response.headers.get('content-length') };
          }
          persist();
        },
        (failure) => {
          entry.error = String(failure);
          persist();
        },
      );
    }
    return promise;
  };

  // XMLHttpRequest
  const proto = XMLHttpRequest.prototype;
  const originalOpen = proto.open;
  const originalSetHeader = proto.setRequestHeader;
  const originalSend = proto.send;
  proto.open = function open(method, url) {
    this.__ghd = { method: String(method).toUpperCase(), url: String(url), headers: {} };
    return originalOpen.apply(this, arguments);
  };
  proto.setRequestHeader = function setRequestHeader(key, value) {
    if (this.__ghd) this.__ghd.headers[key] = SECRET.test(key) ? REDACTED : clip(String(value));
    return originalSetHeader.apply(this, arguments);
  };
  proto.send = function send(body) {
    const meta = this.__ghd;
    if (meta && state.on) {
      const entry = record({
        via: 'xhr',
        method: meta.method,
        url: redactUrl(meta.url),
        requestHeaders: meta.headers,
        requestBody: describeBody(body),
      });
      this.addEventListener('loadend', () => {
        entry.status = this.status;
        const type = this.getResponseHeader('content-type');
        entry.responseHeaders = { 'content-type': type, location: this.getResponseHeader('location') };
        try {
          if (this.responseType === '' || this.responseType === 'text') entry.responseBody = redactText(this.responseText || '');
          else if (this.responseType === 'json') entry.responseBody = { json: redactValue(this.response) };
          else entry.responseBody = { responseType: this.responseType };
        } catch {}
        persist();
      });
    }
    return originalSend.apply(this, arguments);
  };

  // Commands from the extension's content script.
  window.addEventListener('message', (event) => {
    const command = event.source === window ? event.data?.ghdRec : null;
    if (!command?.id) return;
    let reply = {};
    if (command.cmd === 'start') {
      state = { on: true, startedAt: new Date().toISOString(), entries: [] };
      persist();
    } else if (command.cmd === 'stop') {
      reply = { startedAt: state.startedAt, entries: state.entries };
      state = { on: false, startedAt: null, entries: [] };
      persist();
    }
    window.postMessage({ ghdRecReply: { id: command.id, on: state.on, startedAt: state.startedAt, count: state.entries.length, ...reply } }, location.origin);
  });
})();
