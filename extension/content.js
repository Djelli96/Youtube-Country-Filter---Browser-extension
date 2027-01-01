(() => {
  'use strict';
  const DAY = 864e5;
  const TTL_KNOWN = 60 * DAY, TTL_NONE = 14 * DAY, TTL_VIDEO = 60 * DAY;
  const MOBILE = location.hostname === 'm.youtube.com';
  const MAX_PARALLEL = 3, WAIT_MAX = 10000;

  const CARDS = [
    'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer',
    'ytd-channel-renderer', 'ytd-grid-channel-renderer', 'ytd-playlist-renderer', 'ytd-reel-item-renderer',
    'yt-lockup-view-model', 'ytm-shorts-lockup-view-model', 'ytm-shorts-lockup-view-model-v2',
    'a.ytp-videowall-still', 'a.ytp-modern-videowall-still',
    'ytd-backstage-post-thread-renderer', 'ytd-post-renderer', 'ytd-shared-post-renderer',
    // mobile site
    'ytm-rich-item-renderer', 'ytm-media-item', 'ytm-video-with-context-renderer', 'ytm-compact-video-renderer',
    'ytm-video-card-renderer', 'ytm-compact-channel-renderer', 'ytm-compact-playlist-renderer', 'ytm-reel-item-renderer',
    'ytm-backstage-post-thread-renderer', 'ytm-backstage-post-renderer', 'ytm-post-renderer', 'ytm-shared-post-renderer'
  ].join(',');
  const COMMENTS = 'ytd-comment-thread-renderer, #replies ytd-comment-view-model, #replies ytd-comment-renderer, ytm-comment-thread-renderer';
  const CHANNEL_LINK = ['/@', '/channel/', '/c/', '/user/']
    .flatMap(p => [`a[href^="${p}"]`, `a[href^="https://www.youtube.com${p}"]`, `a[href^="https://m.youtube.com${p}"]`]).join(',');

  let cfg = { ...LF_DEFAULTS };
  let ready = false;
  const channels = new Map();         // key      -> { cc, t }   cc: ISO code, 'ZZ' (unknown name) or '' (not stated)
  const videos = new Map();           // video ID -> { ch, t }
  const failed = new Map();           // request  -> time after which to retry
  const passes = new Set();           // "Show once"
  const hiddenHere = new Map();       // key      -> { name, reason, n } for the popup

  /* ---------- Storage ---------- */
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  let dirty = {}, saveTimer;
  function remember(k, v) {
    dirty[k] = v;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const d = dirty; dirty = {};
      if (alive()) chrome.storage.local.set(d).catch(() => {});
    }, 800);
  }
  async function load() {
    const all = await chrome.storage.local.get(null);
    const now = Date.now(), old = [];
    cfg = { ...LF_DEFAULTS, ...(all.settings || {}) };
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith('c:')) {
        if (now - v.t > (v.cc ? TTL_KNOWN : TTL_NONE)) old.push(k); else channels.set(k.slice(2), v);
      } else if (k.startsWith('v:')) {
        if (now - v.t > TTL_VIDEO) old.push(k); else videos.set(k.slice(2), v);
      }
    }
    if (old.length) chrome.storage.local.remove(old);
    ready = true;
  }

  /* ---------- Request queue ---------- */
  const queue = [], inflight = new Map();
  let running = 0, pausedUntil = 0, backoff = 30000;
  function enqueue(id, job, low) {
    if (inflight.has(id)) return inflight.get(id);
    if ((failed.get(id) || 0) > Date.now()) return Promise.resolve(null);
    const p = new Promise(res => { queue[low ? 'push' : 'unshift']({ id, job, res }); });
    inflight.set(id, p);
    pump();
    return p;
  }
  function pump() {
    const wait = pausedUntil - Date.now();
    if (wait > 0) { setTimeout(pump, wait + 50); return; }
    while (running < MAX_PARALLEL && queue.length) {
      const { id, job, res } = queue.shift();
      running++;
      job().then(r => { backoff = 30000; return r; }, e => {
        if (e?.status === 429) { pausedUntil = Date.now() + backoff; backoff = Math.min(backoff * 2, 15 * 60000); }
        failed.set(id, Date.now() + (e?.permanent ? DAY : 2 * 60000));
        return null;
      }).then(r => { running--; inflight.delete(id); res(r); scheduleScan(); pump(); });
    }
  }
  async function get(url, opt) {
    const r = await fetch(new URL(url, location.origin).href, opt);
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, permanent: [400, 401, 403, 404].includes(r.status) });
    return r;
  }

  /* ---------- Country of a channel ---------- */
  // Cuts out the JSON object that starts after `marker`.
  function cutJson(text, marker, from = 0) {
    const at = text.indexOf(marker, from);
    if (at < 0) return null;
    const start = text.indexOf('{', at + marker.length - 1);
    if (start < 0) return null;
    let depth = 0, str = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (str) { if (c === '\\') i++; else if (c === '"') str = false; }
      else if (c === '"') str = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; } }
    }
    return null;
  }
  function deepFind(o, key) {
    if (!o || typeof o !== 'object') return undefined;
    if (!Array.isArray(o) && key in o) return o[key];
    for (const v of Object.values(o)) { const r = deepFind(v, key); if (r !== undefined) return r; }
    return undefined;
  }
  // YouTube returns the country name in the display language ("India", "Indien", "Inde" …)
  const REGIONS = [];
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
    // skip outdated codes, or "Vietnam" becomes VD (North Vietnam)
    const r = String.fromCharCode(a, b);
    if (new Intl.Locale('und-' + r).region === r) REGIONS.push(r);
  }
  const LOCALES = ('en de fr es it pt pt-PT nl pl cs sk sl hr sr bs hu ro bg mk el tr ru uk be kk ky uz az hy ka he ar fa ur hi bn mr ne pa gu ' +
    'or ta te kn ml si th lo my km ko ja zh-CN zh-TW zh-HK vi id ms fil sv no da fi is et lv lt sq af sw zu am mn eu ca gl').split(' ');
  const nameMaps = new Map();
  const norm = s => s.normalize('NFKC').trim().toLowerCase();
  function namesFor(loc) {
    if (!nameMaps.has(loc)) {
      const m = new Map();
      try {
        const d = new Intl.DisplayNames([loc], { type: 'region', fallback: 'none' });
        for (const r of REGIONS) { const n = d.of(r); if (n && !m.has(norm(n))) m.set(norm(n), r); }
      } catch { /* language not supported by the browser */ }
      nameMaps.set(loc, m);
    }
    return nameMaps.get(loc);
  }
  function countryCode(name) {
    if (!name) return '';
    const n = norm(name);
    for (const loc of [document.documentElement.lang || 'en', ...LOCALES]) {
      const c = namesFor(loc).get(n);
      if (c) return c;
    }
    return 'ZZ';
  }
  // The API the YouTube site itself uses. No cookies, answers in English.
  const CTX = { client: { clientName: 'WEB', clientVersion: '2.20260623.01.00', hl: 'en', gl: 'US' } };
  async function innertube(path, body, context = CTX) {
    const r = await get(`/youtubei/v1/${path}?prettyPrint=false`, {
      method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ context, ...body })
    });
    return r.json();
  }
  // All continuation tokens for info panels, those from the page header first
  function aboutTokens(data) {
    const out = new Set();
    const walk = (o, inPanel) => {
      if (!o || typeof o !== 'object') return;
      if (inPanel && o.continuationCommand?.token) out.add(o.continuationCommand.token);
      for (const [k, v] of Object.entries(o)) walk(v, inPanel || k === 'showEngagementPanelEndpoint');
    };
    walk(data?.header, false); walk(data, false);
    return [...out].slice(0, 3);
  }
  async function aboutFrom(data, context) {
    const direct = deepFind(data, 'aboutChannelViewModel');
    if (direct) return direct;
    for (const continuation of aboutTokens(data)) {
      const hit = deepFind(await innertube('browse', { continuation }, context), 'aboutChannelViewModel');
      if (hit) return hit;
    }
    throw new Error('channel info not found');
  }
  async function aboutViaApi(key) {
    let id = key.startsWith('channel/') ? key.slice(8) : null;
    if (!id) id = deepFind(await innertube('navigation/resolve_url', { url: 'https://www.youtube.com' + lfChannelPath(key) }), 'browseEndpoint')?.browseId;
    if (!id) throw new Error('channel not found');
    return aboutFrom(await innertube('browse', { browseId: id }));
  }
  async function aboutViaPage(key) {
    const html = await (await get(lfChannelPath(key) + '/about', { credentials: 'include' })).text();
    const about = cutJson(html, '"aboutChannelViewModel":{');
    if (about) return about;
    let data = cutJson(html, 'ytInitialData = {') || cutJson(html, '"ytInitialData"] = {');
    if (!data) {
      // The mobile site wraps the data in a string with \x22 escapes.
      const m = html.match(/ytInitialData\s*=\s*'((?:[^'\\]|\\.)*)'/);
      if (m) data = JSON.parse(m[1].replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|(.))/gis,
        (_, x, u, c) => x || u ? String.fromCharCode(parseInt(x || u, 16)) : ({ n: '\n', r: '\r', t: '\t' })[c] || c));
    }
    return aboutFrom(data, cutJson(html, '"INNERTUBE_CONTEXT":{') || CTX);
  }
  async function fetchCountry(key) {
    const ways = MOBILE ? [aboutViaApi, aboutViaPage] : [aboutViaPage, aboutViaApi];
    try { return countryCode((await ways[0](key)).country); }
    catch (e) { if (e.status === 429 || e.status === 404) throw e; }
    return countryCode((await ways[1](key)).country);
  }
  function lookupChannel(key, low) {
    return enqueue('c:' + key, async () => {
      const rec = { cc: await fetchCountry(key), t: Date.now() };
      channels.set(key, rec); remember('c:' + key, rec);
      return rec;
    }, low);
  }
  function lookupVideo(id) {
    return enqueue('v:' + id, async () => {
      const u = '/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
      let ch = null;
      try { ch = lfChannelKey((await (await get(u)).json()).author_url); }
      catch (e) { if (e.status === 429 || e.status === 404) throw e; }
      if (!ch) {
        // oEmbed gives nothing, e.g. when embedding is disabled.
        const owner = deepFind(await innertube('next', { videoId: id }), 'videoOwnerRenderer');
        const b = deepFind(owner, 'browseEndpoint');
        ch = lfChannelKey(b?.canonicalBaseUrl) || lfChannelKey('/channel/' + b?.browseId);
      }
      if (!ch) throw Object.assign(new Error('no channel'), { permanent: true });
      const rec = { ch, t: Date.now() };
      videos.set(id, rec); remember('v:' + id, rec);
      return rec;
    });
  }

  /* ---------- Decision ---------- */
  // { reason } = block, false = show, null = not known yet
  function verdict(key, text) {
    if (cfg.allow.includes(key)) return false;
    if (cfg.block.includes(key)) return { reason: 'list' };
    const rec = channels.get(key);
    if (!rec) return null;
    if (rec.cc && cfg.countries.includes(rec.cc)) return { reason: 'country', cc: rec.cc };
    if (!rec.cc && cfg.script && lfScriptHit(text, cfg.countries)) return { reason: 'script' };
    if (!rec.cc && cfg.strict) return { reason: 'none' };
    return false;
  }

  function videoId(el) {
    const links = el.matches('a') ? [el] : el.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]');
    for (const a of links) {
      const m = (a.getAttribute('href') || '').match(/(?:[?&]v=|\/shorts\/)([\w-]{11})/);
      if (m) return m[1];
    }
    return null;
  }

  /* ---------- Cards and comments ---------- */
  const waiting = new WeakMap();      // element -> { sig, since }
  function mark(el, state) {
    if (!state) { if (el.dataset.lf) delete el.dataset.lf; }
    else if (el.dataset.lf !== state) el.dataset.lf = state;
  }
  function note(key, name, v) {
    const e = hiddenHere.get(key) || { name, reason: v.reason, cc: v.cc, n: 0 };
    e.n++; hiddenHere.set(key, e);
  }
  function judge(el, key, sig, text, name, low) {
    const v = key ? verdict(key, text) : null;
    if (v) { note(key, name || key, v); return mark(el, 'hide'); }
    if (v === false) return mark(el, null);
    // Still open: dim for a moment, show after WAIT_MAX when in doubt.
    const id = key ? 'c:' + key : sig;
    if (key) lookupChannel(key, low); else if (id.startsWith('v:')) lookupVideo(id.slice(2));
    if ((failed.get(id) || 0) > Date.now()) return mark(el, null);
    let w = waiting.get(el);
    if (!w || w.sig !== sig) {
      waiting.set(el, w = { sig, since: Date.now() });
      setTimeout(scheduleScan, WAIT_MAX + 100);
    }
    mark(el, low || Date.now() - w.since > WAIT_MAX ? null : 'wait');
  }
  function scanCards() {
    const jobs = [];
    for (const el of document.querySelectorAll(CARDS)) {
      if (el.parentElement?.closest(CARDS)) { mark(el, null); continue; }
      const vid = videoId(el);
      const link = el.querySelector(CHANNEL_LINK);
      const key = lfChannelKey(link?.getAttribute('href')) || videos.get(vid)?.ch || null;
      if (!key && !vid) { mark(el, null); continue; }
      jobs.push([el, key, vid ? 'v:' + vid : 'k:' + key, el.textContent, link?.textContent.trim()]);
    }
    for (const j of jobs.reverse()) judge(...j);   // queue in reverse so the topmost cards come first
  }
  function scanComments() {
    for (const el of document.querySelectorAll(COMMENTS)) {
      const a = el.querySelector('#author-text') || (MOBILE && el.querySelector(CHANNEL_LINK));
      const key = lfChannelKey(a?.getAttribute('href'));
      if (!cfg.comments || !key) { mark(el, null); continue; }
      const text = a.textContent + ' ' + (el.querySelector('#content-text') || el).textContent;
      judge(el, key, 'k:' + key, text, a.textContent.trim(), true);
    }
  }

  /* ---------- Videos, Shorts and channel pages opened directly ---------- */
  let overlayFor = null, skipTried = null, skipAt = 0, openSince = {};
  function closeOverlay(resume) {
    if (!overlayFor) return;
    document.getElementById('lf-overlay')?.remove(); overlayFor = null;
    if (resume) centerVideo()?.play().catch(() => {});   // swiping on also paused the next Short
  }
  function centerVideo() {
    return [...document.querySelectorAll('video')].find(v => {
      const r = v.getBoundingClientRect();
      return r.top < innerHeight / 2 && r.bottom > innerHeight / 2;
    });
  }
  // Jumps to the next Short: the page's arrow button or, on phones, scrolling by one screen.
  function nextShort() {
    const b = document.querySelector('#navigation-button-down button');
    if (b) { b.click(); return true; }
    for (let el = centerVideo(); el; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight * 1.5) {
        const before = el.scrollTop;
        el.scrollBy({ top: el.clientHeight, behavior: 'instant' });
        if (el.scrollTop !== before) return true;
      }
    }
    return false;
  }
  function pauseAll() { document.querySelectorAll('video').forEach(v => { if (!v.paused) v.pause(); }); }
  document.addEventListener('play', e => { if (overlayFor && e.target.pause) e.target.pause(); }, true);

  function showOverlay(pageId, key, v) {
    if (overlayFor === pageId) return pauseAll();
    closeOverlay();
    overlayFor = pageId;
    const btn = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; return b; };
    const o = document.createElement('div'); o.id = 'lf-overlay';
    if (MOBILE) o.className = pageId.startsWith('v:') && location.pathname.startsWith('/shorts/') ? 'lf-mobile lf-swipe' : 'lf-mobile';
    const box = document.createElement('div');
    const h = document.createElement('h2'); h.textContent = lfText('ovTitle');
    const p = document.createElement('p');
    const country = v.cc ? new Intl.DisplayNames([lfLocale()], { type: 'region' }).of(v.cc) : null;
    p.textContent = country ? lfText('ovCountry', key, country)
      : v.reason === 'script' ? lfText('ovScript', key)
      : v.reason === 'none' ? lfText('ovNone', key)
      : lfText('ovList', key);
    if (o.classList.contains('lf-swipe')) p.textContent += ' ' + lfText('ovSwipe');
    box.append(h, p,
      btn(lfText('ovBack'), () => { closeOverlay(); history.length > 1 ? history.back() : location.assign('/'); }),
      btn(lfText('ovOnce'), () => { passes.add(key); closeOverlay(); document.querySelector('video')?.play?.().catch(() => {}); }),
      btn(lfText('ovAlways'), () => { allowChannel(key); closeOverlay(); }));
    o.append(box); document.body.append(o);
    pauseAll();
  }
  function allowChannel(key) {
    cfg = { ...cfg, allow: [...new Set([...cfg.allow, key])], block: cfg.block.filter(k => k !== key) };
    chrome.storage.local.set({ settings: cfg });
  }
  function checkPage() {
    const path = location.pathname;
    const short = path.match(/^\/shorts\/([\w-]{11})/)?.[1];
    const vid = short || (path === '/watch' ? new URLSearchParams(location.search).get('v') : null);
    const pageId = vid ? 'v:' + vid : path;
    if (overlayFor && overlayFor !== pageId) closeOverlay(!!short);

    let key = vid ? videos.get(vid)?.ch : lfChannelKey(path);
    if (vid && !key) {
      // Lookup failed: use the channel link below the video.
      if ((failed.get(pageId) || 0) > Date.now())
        key = lfChannelKey(document.querySelector(`ytd-watch-flexy[video-id="${vid}"] ytd-video-owner-renderer a[href], ytm-slim-owner-renderer a[href]`)?.getAttribute('href'));
      else lookupVideo(vid);
    }
    const v = !key ? null : passes.has(key) ? false : verdict(key, document.title);
    const stage = document.querySelector('ytd-shorts, shorts-player');
    if (v === null) {
      if (key) lookupChannel(key);
      // Shorts start at once: dim until the result is in.
      const open = short && !((failed.get(key ? 'c:' + key : pageId) || 0) > Date.now());
      if (open && openSince.id !== pageId) { openSince = { id: pageId, t: Date.now() }; setTimeout(scheduleScan, WAIT_MAX + 100); }
      if (stage) mark(stage, open && Date.now() - openSince.t < WAIT_MAX ? 'wait' : null);
      return closeOverlay();
    }
    if (stage) mark(stage, v && short ? 'wait' : null);
    if (!v) return closeOverlay();

    if (short) {
      // Blocked Short: jump to the next one. If that fails, show a notice.
      if (skipTried !== short) {
        skipTried = short; skipAt = 0;
        pauseAll();
        if (nextShort()) { skipAt = Date.now(); setTimeout(scheduleScan, 1600); return; }
      }
      if (Date.now() - skipAt < 1500) return;
    }
    showOverlay(pageId, key, v);
  }

  /* ---------- Main loop ---------- */
  let scanTimer = 0;
  function scheduleScan() { if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = 0; scan(); }, 150); }
  function scan() {
    if (!ready || !document.body) return;
    hiddenHere.clear();
    if (!cfg.enabled) {
      document.querySelectorAll('[data-lf]').forEach(el => mark(el, null));
      return closeOverlay();
    }
    scanCards(); scanComments(); checkPage();
  }

  load().then(() => {
    new MutationObserver(scheduleScan).observe(document.documentElement,
      { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'video-id'] });
    document.addEventListener('yt-navigate-finish', scheduleScan);
    scheduleScan();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.settings) cfg = { ...LF_DEFAULTS, ...(ch.settings.newValue || {}) };
    for (const [k, { newValue }] of Object.entries(ch)) {   // pick up results from other tabs
      const map = k.startsWith('c:') ? channels : k.startsWith('v:') ? videos : null;
      if (map) newValue ? map.set(k.slice(2), newValue) : map.delete(k.slice(2));
    }
    scheduleScan();
  });
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg === 'lf-status') reply({
      hidden: [...hiddenHere].map(([key, e]) => ({ key, ...e })),
      pending: inflight.size, paused: pausedUntil > Date.now()
    });
  });
})();
