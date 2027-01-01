const $ = id => document.getElementById(id);
const region = new Intl.DisplayNames([lfLocale()], { type: 'region', fallback: 'none' });
let cfg;

document.documentElement.lang = lfLocale();
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = lfText(el.dataset.i18n);
for (const el of document.querySelectorAll('[data-i18n-label]')) el.ariaLabel = lfText(el.dataset.i18nLabel);
for (const el of document.querySelectorAll('[data-i18n-hint]')) el.placeholder = lfText(el.dataset.i18nHint);

const save = patch => { cfg = { ...cfg, ...patch }; render(); return chrome.storage.local.set({ settings: cfg }); };
const without = (list, x) => list.filter(y => y !== x);

function row(text, label, fn, title) {
  const li = document.createElement('li'), s = document.createElement('span'), b = document.createElement('button');
  s.textContent = text; s.title = title || text; b.textContent = label; b.onclick = fn;
  li.append(s, b); return li;
}
function fill(id, items, empty) {
  $(id).replaceChildren(...items);
  if (!items.length && empty) { const li = document.createElement('li'); li.className = 'mute'; li.textContent = empty; $(id).append(li); }
}
function render() {
  for (const k of ['enabled', 'script', 'strict', 'comments']) $(k).checked = cfg[k];
  $('countries').replaceChildren(...cfg.countries.map(c => {
    const b = document.createElement('button'), n = region.of(c) || c;
    b.textContent = n + ' ×'; b.title = b.ariaLabel = lfText('removeX', n);
    b.onclick = () => save({ countries: without(cfg.countries, c) });
    return b;
  }));
  if (!cfg.countries.length) $('countries').textContent = lfText('noCountry');
  for (const k of ['block', 'allow']) fill(k, cfg[k].map(c => row(c, lfText('remove'), () => save({ [k]: without(cfg[k], c) }))), lfText('empty'));
}
function move(key, to) {
  const from = to === 'allow' ? 'block' : 'allow';
  return save({ [to]: [...new Set([...cfg[to], key])], [from]: without(cfg[from], key) });
}
let shown = '';
async function status() {
  let s = null;
  // On phones this menu may open as its own tab: then ask the YouTube tab used last.
  const tabs = await chrome.tabs.query(matchMedia('(pointer: coarse)').matches ? {} : { active: true, currentWindow: true });
  tabs.sort((a, b) => (b.active - a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const t of tabs.slice(0, 15)) {
    try { s = await chrome.tabs.sendMessage(t.id, 'lf-status'); if (s) break; } catch { /* not a YouTube tab */ }
  }
  // Redraw only when something changed, so the list does not jump while you tap.
  const now = JSON.stringify(s);
  if (now === shown) return;
  shown = now;
  if (!s) { fill('hidden', []); $('status').textContent = lfText('openYouTube'); return; }
  fill('hidden', s.hidden.map(h => row((h.name || h.key) + (h.n > 1 ? ` (${h.n})` : ''), lfText('allow'),
    async () => { await move(h.key, 'allow'); setTimeout(status, 500); }, h.key)), lfText('nothing'));
  $('status').textContent = s.paused ? lfText('paused')
    : s.pending ? lfText('pending', String(s.pending)) : '';
}
chrome.storage.local.get('settings').then(({ settings }) => {
  cfg = { ...LF_DEFAULTS, ...settings };
  const groupCodes = ['EU', 'EZ', 'UN', 'ZZ', 'XA', 'XB', 'QO'];
  const opts = lfRegionCodes().filter(c => region.of(c) && !groupCodes.includes(c)).map(c => [region.of(c), c]);
  opts.sort((x, y) => x[0].localeCompare(y[0], lfLocale()));
  const group = (label, list) => { const g = document.createElement('optgroup'); g.label = label; g.append(...list); return g; };
  $('country').append(
    group(lfText('wholeRegions'), Object.entries(LF_REGIONS).map(([n, c]) => new Option(lfText('r_' + n), c))),
    group(lfText('singleCountries'), opts.map(([n, c]) => new Option(n, c))));
  for (const k of ['enabled', 'script', 'strict', 'comments']) $(k).onchange = e => { save({ [k]: e.target.checked }); setTimeout(status, 500); };
  $('addCountry').onsubmit = e => { e.preventDefault(); save({ countries: [...new Set([...cfg.countries, ...$('country').value.split(' ')])] }); };
  for (const [f, to] of [['addBlock', 'block'], ['addAllow', 'allow']]) $(f).onsubmit = e => {
    e.preventDefault();
    const inp = e.target.querySelector('input');
    const raw = inp.value.trim();
    const key = lfChannelKey(raw) || (/^[\w.\-·]{3,}$/.test(raw) ? lfChannelKey('@' + raw) : null);
    $('msg').textContent = key ? '' : lfText('notAChannel');
    if (key) { inp.value = ''; move(key, to); }
  };
  $('clear').onclick = async () => {
    const keys = Object.keys(await chrome.storage.local.get(null)).filter(k => /^[cv]:/.test(k));
    await chrome.storage.local.remove(keys);
    $('clear').textContent = lfText('done');
  };
  chrome.storage.onChanged.addListener(ch => {   // e.g. a channel allowed on the page itself
    if (ch.settings) { cfg = { ...LF_DEFAULTS, ...ch.settings.newValue }; render(); }
  });
  render(); status(); setInterval(status, 2000);
});
