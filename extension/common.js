// Helpers shared by the content script and the popup.
const lfText = (key, ...args) => chrome.i18n.getMessage(key, args);
const lfLocale = () => chrome.i18n.getMessage('@@ui_locale').replace('_', '-');
const LF_DEFAULTS = {
  enabled: true,
  // ISO codes of blocked countries: India and Southeast Asia
  countries: ['IN', 'BN', 'ID', 'KH', 'LA', 'MM', 'MY', 'PH', 'SG', 'TH', 'TL', 'VN'],
  script: true,          // no stated country, but name/title uses a script of these countries -> hide
  strict: false,         // hide every channel without a stated country
  comments: false,       // filter comments too
  allow: [],             // never hide these channels
  block: []              // always hide these channels
};

// Turns a link, path or "@name" into one canonical key: "@name", "channel/UC…", "c/…", "user/…"
function lfChannelKey(input) {
  if (!input) return null;
  let s = String(input).trim();
  try {
    if (/^(https?:)?\/\//i.test(s)) {
      const u = new URL(s, 'https://www.youtube.com');
      if (!/(^|\.)youtube\.com$/i.test(u.hostname)) return null;
      s = u.pathname;
    } else {
      s = s.replace(/^(www\.)?youtube\.com/i, '');
    }
    s = decodeURIComponent(s.split(/[?#]/)[0]);
  } catch { return null; }
  s = s.replace(/^\/+/, '');
  let m = s.match(/^@([^/\s]+)/);
  if (m) return '@' + m[1].toLowerCase();
  m = s.match(/^channel\/(UC[\w-]{22})/);          // channel IDs are case-sensitive
  if (m) return 'channel/' + m[1];
  m = s.match(/^(c|user)\/([^/\s]+)/);
  return m ? m[1] + '/' + m[2].toLowerCase() : null;
}
function lfChannelPath(key) {
  return '/' + key.split('/').map(encodeURIComponent).join('/').replace('%40', '@');
}

const LF_REGIONS = {
  seAsia: 'BN ID KH LA MM MY PH SG TH TL VN',
  southAsia: 'AF BD BT IN LK MV NP PK',
  eastAsia: 'CN HK JP KP KR MN MO TW',
  centralAsia: 'KG KZ TJ TM UZ',
  middleEast: 'AE BH IL IQ IR JO KW LB OM PS QA SA SY TR YE',
  northAfrica: 'DZ EG LY MA SD TN',
  easternEurope: 'BG BY CZ HU MD PL RO RU SK UA',
  latinAmerica: 'AR BO BR CL CO CR CU DO EC GT HN MX NI PA PE PY SV UY VE'
};

// Scripts that hint at certain countries. Only used when a channel states no country.
const LF_SCRIPTS = [
  [/[\u0900-\u097F]/g, 'IN NP'],                 // Devanagari
  [/[\u0980-\u09FF]/g, 'IN BD'],                 // Bengali
  [/[\u0A00-\u0B7F\u0C00-\u0D7F]/g, 'IN'],      // Gurmukhi, Gujarati, Oriya, Telugu, Kannada, Malayalam
  [/[\u0B80-\u0BFF]/g, 'IN LK'],                 // Tamil
  [/[\u0D80-\u0DFF]/g, 'LK'],
  [/[\u0E00-\u0E7F]/g, 'TH'],
  [/[\u0E80-\u0EFF]/g, 'LA'],
  [/[\u1000-\u109F]/g, 'MM'],
  [/[\u1780-\u17FF]/g, 'KH'],
  [/[ơưăđ\u1EA0-\u1EF9]/gi, 'VN'],
  [/[\u3040-\u30FF]/g, 'JP'],
  [/[\uAC00-\uD7AF]/g, 'KR KP']
].map(([re, cc]) => [re, cc.split(' ')]);
function lfScriptHit(text, countries) {
  const t = (text || '').normalize('NFC');
  return LF_SCRIPTS.some(([re, cc]) => cc.some(x => countries.includes(x)) && (t.match(re) || []).length >= 3);
}
