(() => {
  'use strict';
  const MINUTE = 6e4, DAY = 864e5;
  const TTL_KNOWN = 60 * DAY, TTL_NONE = 14 * DAY;
  const MAX_SAVED = 6000;             // per kind; the oldest entries go first
  const MAX_PARALLEL = 3, WAIT_MAX = 10000, TIMEOUT = 15000;
  const MAX_FAILS = 6;                // failures in a row before taking a break
  const PAGE = 0, CARD = 1, COMMENT = 2;   // request priority
  const MOBILE = location.hostname === 'm.youtube.com';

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
  const UNITS = CARDS + ',' + COMMENTS;

  let cfg, scriptHit;
  let ready = false;
  const channels = new Map();         // key      -> { cc, t, id?, h? }   cc: ISO code, 'ZZ' (unknown name) or '' (not stated)
  const videos = new Map();           // video ID -> { ch, t }
  const failed = new Map();           // request  -> time after which to retry
  const passes = new Set();           // pages opened with "Show once"
  const isFailed = id => (failed.get(id) || 0) > Date.now();
  const isPaused = () => pausedUntil > Date.now();

  function setConfig(next) {
    cfg = { ...LF_DEFAULTS, ...next };
    scriptHit = cfg.script ? lfScriptTest(cfg.countries) : () => false;
  }
  setConfig();

  /* ---------- Storage ---------- */
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  let unsaved = {}, saveTimer = 0;
  function save() {
    clearTimeout(saveTimer); saveTimer = 0;
    const d = unsaved; unsaved = {};
    if (alive() && Object.keys(d).length) chrome.storage.local.set(d).catch(() => {});
  }
  function remember(k, v) {
    unsaved[k] = v;
    if (!saveTimer) saveTimer = setTimeout(save, 800);
  }
  // A channel can be linked by @name and by ID. One lookup covers both.
  function addChannel(key, rec) {
    channels.set(key, rec);
    for (const k of lfNames(key, rec)) if (!channels.has(k)) channels.set(k, rec);
  }
  function dropChannel(key) {
    const rec = channels.get(key);
    for (const k of lfNames(key, rec)) if (channels.get(k) === rec) channels.delete(k);
  }
  async function load() {
    const all = await chrome.storage.local.get(null);
    const now = Date.now(), old = [], c = [], v = [];
    setConfig(all.settings);
    for (const [k, rec] of Object.entries(all)) {
      const kind = k.startsWith('c:') ? c : k.startsWith('v:') ? v : null;
      if (!kind) continue;
      if (now - rec.t > (rec.cc === '' ? TTL_NONE : TTL_KNOWN)) old.push(k); else kind.push([k, rec]);
    }
    for (const list of [c, v]) {
      if (list.length > MAX_SAVED) old.push(...list.sort((a, b) => b[1].t - a[1].t).splice(MAX_SAVED).map(e => e[0]));
    }
    for (const [k, rec] of c) addChannel(k.slice(2), rec);
    for (const [k, rec] of v) videos.set(k.slice(2), rec);
    if (old.length) chrome.storage.local.remove(old);
    ready = true;
  }

  /* ---------- Request queue ---------- */
  const queue = new Map(), running = new Set();
  const waiters = new Map();          // request -> elements that need the answer
  let pausedUntil = 0, pauseLength = MINUTE / 2, pauseTimer = 0, fails = 0;

  function request(id, level) {
    if (running.has(id)) return;
    const q = queue.get(id);
    if (q === undefined || level < q) queue.set(id, level);
    pump();
  }
  const wanted = id => [...(waiters.get(id) || [])].some(el => el.isConnected);
  function pump() {
    if (isPaused()) {
      pauseTimer ||= setTimeout(() => { pauseTimer = 0; pump(); }, pausedUntil - Date.now() + 50);
      return;
    }
    while (running.size < MAX_PARALLEL && queue.size) {
      let id = null, best = 9;
      for (const [k, level] of queue) if (level < best) { id = k; best = level; if (!level) break; }
      queue.delete(id);
      if (best !== PAGE && !wanted(id)) { waiters.delete(id); continue; }   // scrolled or navigated away
      running.add(id);
      run(id, best);
    }
  }
  async function run(id, level) {
    try {
      await (id.startsWith('c:') ? lookupChannel : lookupVideo)(id.slice(2));
      fails = 0; pauseLength = MINUTE / 2;
    } catch (e) {
      if (e?.status === 429) { queue.set(id, level); pause(); }
      else {
        const gone = e?.status === 404;
        const delay = gone ? DAY : 2 * MINUTE;
        failed.set(id, Date.now() + delay);
        if (!gone) {
          const again = waiters.get(id);
          setTimeout(() => wake(again), delay + 100);
          if (++fails >= MAX_FAILS) pause();
        }
      }
    }
    running.delete(id);
    const els = waiters.get(id);
    if (!queue.has(id)) waiters.delete(id);
    wake(els); schedule(); pump();
  }
  // YouTube is slowing us down or something is broken: stop asking and stop dimming for a while.
  function pause() {
    fails = 0;
    pausedUntil = Date.now() + pauseLength;
    pauseLength = Math.min(pauseLength * 2, 15 * MINUTE);
    for (const els of waiters.values()) wake(els);
  }
  async function get(url, opt) {
    const r = await fetch(new URL(url, location.origin).href, { signal: AbortSignal.timeout(TIMEOUT), ...opt });
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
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
  const LOCALES = ('en de fr es it pt pt-PT nl pl cs sk sl hr sr bs hu ro bg mk el tr ru uk be kk ky uz az hy ka he ar fa ur hi bn mr ne pa gu ' +
    'or ta te kn ml si th lo my km ko ja zh-CN zh-TW zh-HK vi id ms fil sv no da fi is et lv lt sq af sw zu am mn eu ca gl').split(' ');
  const nameMaps = new Map();
  const norm = s => s.normalize('NFKC').trim().toLowerCase();
  function namesFor(loc) {
    if (!nameMaps.has(loc)) {
      const m = new Map();
      try {
        for (const style of ['long', 'short']) {
          const d = new Intl.DisplayNames([loc], { type: 'region', fallback: 'none', style });
          for (const r of lfRegionCodes()) { const n = d.of(r); if (n && !m.has(norm(n))) m.set(norm(n), r); }
        }
      } catch { /* language not supported by the browser */ }
      nameMaps.set(loc, m);
    }
    return nameMaps.get(loc);
  }
  function countryCode(name) {
    if (!name) return '';
    const n = norm(name);
    for (const loc of new Set([document.documentElement.lang || 'en', ...LOCALES])) {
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
  // The mobile site wraps its data in a string with \x22 escapes. A loop, because a regex can overflow on a megabyte of text.
  function escapedJson(html) {
    const at = html.search(/ytInitialData\s*=\s*'/);
    if (at < 0) return null;
    const start = html.indexOf("'", at) + 1;
    let end = start;
    while (end < html.length && html[end] !== "'") end += html[end] === '\\' ? 2 : 1;
    try {
      return JSON.parse(html.slice(start, end).replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|([^]))/gi,
        (_, x, u, c) => x || u ? String.fromCharCode(parseInt(x || u, 16)) : ({ n: '\n', r: '\r', t: '\t' })[c] || c));
    } catch { return null; }
  }
  async function aboutViaPage(key) {
    const html = await (await get(lfChannelPath(key) + '/about', { credentials: 'include' })).text();
    const about = cutJson(html, '"aboutChannelViewModel":{');
    if (about) return about;
    const data = cutJson(html, 'ytInitialData = {') || cutJson(html, '"ytInitialData"] = {') || escapedJson(html);
    return aboutFrom(data, cutJson(html, '"INNERTUBE_CONTEXT":{') || CTX);
  }
  async function lookupChannel(key) {
    const [first, second] = MOBILE ? [aboutViaApi, aboutViaPage] : [aboutViaPage, aboutViaApi];
    const about = await first(key).catch(e => {
      if (e.status === 429 || e.status === 404) throw e;
      return second(key);
    });
    const rec = { cc: countryCode(about.country), t: Date.now() };
    const id = lfChannelKey('/channel/' + about.channelId), h = lfChannelKey(about.canonicalChannelUrl);
    if (id) rec.id = id;
    if (h) rec.h = h;
    dropChannel(key); addChannel(key, rec); remember('c:' + key, rec);
  }
  async function lookupVideo(id) {
    let ch = null;
    try {
      const r = await get('/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
      ch = lfChannelKey((await r.json()).author_url);
    } catch (e) { if (e.status === 429 || e.status === 404) throw e; }
    if (!ch) {
      // oEmbed gives nothing, e.g. when embedding is disabled.
      const b = deepFind(deepFind(await innertube('next', { videoId: id }), 'videoOwnerRenderer'), 'browseEndpoint');
      ch = lfChannelKey(b?.canonicalBaseUrl) || lfChannelKey('/channel/' + b?.browseId);
    }
    if (!ch) throw new Error('no channel');
    const rec = { ch, t: Date.now() };
    videos.set(id, rec); remember('v:' + id, rec);
  }

  /* ---------- Decision ---------- */
  // { reason } = block, false = show, null = not known yet. `text` is a function, as reading it is slow and rarely needed.
  function verdict(key, text) {
    const rec = channels.get(key), names = lfNames(key, rec);
    if (names.some(n => cfg.allow.includes(n))) return false;
    if (names.some(n => cfg.block.includes(n))) return { reason: 'list' };
    if (!rec) return null;
    if (rec.cc) return cfg.countries.includes(rec.cc) ? { reason: 'country', cc: rec.cc } : false;
    if (scriptHit(text())) return { reason: 'script' };
    return cfg.strict ? { reason: 'none' } : false;
  }

  /* ---------- Cards and comments ---------- */
  const units = new Map();            // element -> { comment, key, vid, name, sig, near, since, hit }
  const dirty = new Set();            // elements to read again
  const stale = new Set();            // elements to judge again

  function videoId(el) {
    const links = el.matches('a') ? [el] : el.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]');
    for (const a of links) {
      const m = (a.getAttribute('href') || '').match(/(?:[?&]v=|\/shorts\/)([\w-]{11})/);
      if (m) return m[1];
    }
    return null;
  }
  function mark(el, state) {
    if (!state) { if (el.dataset.lf) delete el.dataset.lf; }
    else if (el.dataset.lf !== state) el.dataset.lf = state;
  }
  function wake(els) {
    if (!els) return;
    for (const el of els) stale.add(el);
    schedule();
  }
  // Only channels close to the visible area are looked up.
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const u = units.get(e.target);
      if (!u) { io.unobserve(e.target); continue; }
      const noBox = !e.boundingClientRect.width && !e.boundingClientRect.height && getComputedStyle(e.target).display === 'contents';
      if (!e.isIntersecting && !noBox) continue;
      u.near = true; io.unobserve(e.target); stale.add(e.target);
    }
    if (stale.size) flush();
  }, { rootMargin: '150% 0px' });

  function forget(el) { units.delete(el); io.unobserve(el); }
  function read(el) {
    const comment = el.matches(COMMENTS);
    if (!comment) {
      const outer = el.parentElement?.closest(CARDS);
      if (outer) { mark(el, null); forget(el); dirty.add(outer); return; }
    }
    const link = comment ? el.querySelector('#author-text') || (MOBILE && el.querySelector(CHANNEL_LINK)) : el.querySelector(CHANNEL_LINK);
    const key = lfChannelKey(link && link.getAttribute('href')), vid = comment ? null : videoId(el);
    const sig = key + ' ' + vid, u = units.get(el);
    if (!u || u.sig !== sig) units.set(el, { comment, key, vid, sig, near: !!u?.near, since: 0, name: link ? link.textContent.trim() : '', hit: null });
    else u.name = link ? link.textContent.trim() : '';
    stale.add(el);
  }
  function judge(el) {
    const u = units.get(el);
    if (!u) return;
    u.hit = null;
    const key = u.key || videos.get(u.vid)?.ch;
    if (!cfg.enabled || (u.comment ? !cfg.comments || !key : !key && !u.vid)) return mark(el, null);
    const v = key ? verdict(key, () => el.textContent) : null;
    if (v) { u.hit = { key, ...v }; return mark(el, 'hide'); }
    if (v === false) return mark(el, null);
    if (!u.near) { io.observe(el); return mark(el, null); }

    // Still open: ask, and dim for a moment. When in doubt, show.
    const id = key ? 'c:' + key : 'v:' + u.vid;
    if (isFailed(id)) return mark(el, null);
    if (!waiters.has(id)) waiters.set(id, new Set());
    waiters.get(id).add(el);
    request(id, u.comment ? COMMENT : CARD);
    if (!u.since) { u.since = Date.now(); setTimeout(() => wake([el]), WAIT_MAX + 100); }
    mark(el, u.comment || isPaused() || Date.now() - u.since > WAIT_MAX ? null : 'wait');
  }

  /* ---------- Videos, Shorts and channel pages opened directly ---------- */
  let overlayFor = null, skipTried = null, skipAt = 0, openSince = {}, pageOpen = false, lastHref = '';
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
      btn(lfText('ovOnce'), () => { passes.add(pageId); closeOverlay(); (centerVideo() || document.querySelector('video'))?.play().catch(() => {}); }),
      btn(lfText('ovAlways'), () => { allowChannel(key); closeOverlay(); }));
    o.setAttribute('role', 'alert');
    o.append(box); document.body.append(o);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});   // the notice would be invisible behind it
    pauseAll();
  }
  function allowChannel(key) {
    const names = lfNames(key, channels.get(key));
    setConfig({ ...cfg, allow: [...new Set([...cfg.allow, key])], block: cfg.block.filter(k => !names.includes(k)) });
    chrome.storage.local.set({ settings: cfg });
  }
  function checkPage() {
    lastHref = location.href;
    pageOpen = false;
    const path = location.pathname;
    const short = path.match(/^\/shorts\/([\w-]{11})/)?.[1];
    const vid = short || (path === '/watch' ? new URLSearchParams(location.search).get('v') : null);
    let key = vid ? videos.get(vid)?.ch : lfChannelKey(path);
    const pageId = vid ? 'v:' + vid : 'c:' + key;
    if (overlayFor && overlayFor !== pageId) closeOverlay(!!short);
    const stage = document.querySelector('ytd-shorts, shorts-player');
    if (!cfg.enabled || (!vid && !key)) { if (stage) mark(stage, null); return closeOverlay(); }

    // Lookup failed: use the channel link below the video.
    if (!key && isFailed(pageId))
      key = lfChannelKey(document.querySelector(`ytd-watch-flexy[video-id="${CSS.escape(vid)}"] ytd-video-owner-renderer a[href], ytm-slim-owner-renderer a[href]`)?.getAttribute('href'));
    const v = passes.has(pageId) ? false : key ? verdict(key, () => document.title) : null;
    if (v === null) {
      pageOpen = true;
      const id = key ? 'c:' + key : pageId;
      if (!isFailed(id)) request(id, PAGE);
      // Shorts start at once: dim until the result is in.
      const open = short && !isFailed(id) && !isPaused();
      if (open && openSince.id !== pageId) { openSince = { id: pageId, t: Date.now() }; setTimeout(schedule, WAIT_MAX + 100); }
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
        if (nextShort()) { skipAt = Date.now(); setTimeout(schedule, 1600); return; }
      }
      if (Date.now() - skipAt < 1500) return;
    }
    showOverlay(pageId, key, v);
  }

  /* ---------- Main loop ---------- */
  // Only changed elements are read again. The page is searched in full once, at the start.
  let flushTimer = 0;
  function schedule() { flushTimer ||= setTimeout(flush, 100); }
  function flush() {
    clearTimeout(flushTimer); flushTimer = 0;
    if (!ready || !document.body) return;
    for (const el of dirty) if (el.isConnected) read(el);   // read() may add the enclosing card
    dirty.clear();
    for (const el of units.keys()) if (!el.isConnected) forget(el);
    const todo = [...stale]; stale.clear();
    todo.forEach(judge);
    checkPage();
  }
  function collect(root) {
    if (root.matches?.(UNITS)) dirty.add(root);
    for (const el of root.querySelectorAll(UNITS)) dirty.add(el);
  }
  function onMutations(records) {
    let last = null, card = null;
    for (const { target, addedNodes } of records) {
      if (target !== last) {
        last = target;
        const unit = target.closest(UNITS);
        if (unit) dirty.add(unit);
        card = unit?.matches(CARDS);
      }
      if (card) continue;             // the whole card is read again anyway
      for (const n of addedNodes) if (n.nodeType === 1) collect(n);
      if (target.nodeName === 'TITLE') schedule();
    }
    if (dirty.size || pageOpen || location.href !== lastHref) schedule();
  }

  load().then(() => {
    new MutationObserver(onMutations).observe(document.documentElement,
      { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'video-id'] });
    document.addEventListener('yt-navigate-finish', schedule);
    window.addEventListener('pagehide', save);
    collect(document);
    schedule();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let all = false;
    if (changes.settings) { setConfig(changes.settings.newValue); all = true; }
    for (const [k, { newValue }] of Object.entries(changes)) {   // pick up results from other tabs
      const id = k.slice(2);
      if (k.startsWith('c:')) { if (newValue) addChannel(id, newValue); else dropChannel(id); }
      else if (k.startsWith('v:')) { if (newValue) videos.set(id, newValue); else videos.delete(id); }
      else continue;
      if (newValue) wake(waiters.get(k)); else { failed.clear(); all = true; }
    }
    if (all) wake(units.keys());
  });
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg !== 'lf-status') return;
    const hidden = new Map();
    for (const [el, { hit, name }] of units) {
      if (!hit || !el.isConnected) continue;
      const e = hidden.get(hit.key) || { key: hit.key, name: name || hit.key, n: 0 };
      e.n++; hidden.set(hit.key, e);
    }
    reply({ hidden: [...hidden.values()], pending: queue.size + running.size, paused: isPaused() });
  });
})();
