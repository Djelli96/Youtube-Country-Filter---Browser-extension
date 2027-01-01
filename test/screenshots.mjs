// Creates the README screenshots from a demo page with invented channels. No real YouTube traffic.
import {chromium} from 'playwright';
import {execFileSync} from 'child_process';
import https from 'https'; import fs from 'fs'; import os from 'os'; import path from 'path'; import {fileURLToPath} from 'url';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-')), file = n => path.join(TMP, n);
const here = p => fileURLToPath(new URL(p, import.meta.url));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', file('k.pem'), '-out', file('c.pem'), '-days', '2', '-subj', '/CN=www.youtube.com'], {stdio: 'ignore'});
const CH = {
  'demo-woodshop': ['Demo Woodshop', 'Germany', 'Building an oak workbench', '#8a5a2b'],
  'sample-clips-one': ['Sample Clips One', 'India', 'You will not believe this #1', '#b23a6b'],
  'demo-orbit': ['Demo Orbit', 'Canada', 'How satellites stay in orbit', '#27408b'],
  'sample-clips-two': ['Sample Clips Two', 'Indonesia', 'AI story compilation', '#7a3ab2'],
  'demo-kitchen': ['Demo Kitchen', 'France', 'Three sauces in ten minutes', '#a8432f'],
  'sample-clips-three': ['Sample Clips Three', 'Vietnam', 'Try not to laugh #84', '#b2853a'],
  'demo-trails': ['Demo Trails', 'Norway', 'Two days on the ridge', '#2f7a4f'],
  'demo-retro': ['Demo Retro', 'Japan', 'Repairing a 1984 computer', '#3a6fb2']
};
const KEYS = Object.keys(CH), vid = k => 'DEMOvideo0' + KEYS.indexOf(k);
const css = `<meta name=viewport content="width=device-width"><style>body{margin:0;font:15px/1.35 Arial,sans-serif;background:#fff;color:#111}header{height:56px;line-height:56px;padding:0 24px;font-weight:700;border-bottom:1px solid #ddd}main{display:flex;flex-wrap:wrap;gap:22px;padding:22px 24px}ytd-rich-item-renderer{width:calc(25% - 17px);display:block}.t{display:block;aspect-ratio:16/9;border-radius:10px;margin-bottom:8px}a{color:inherit;text-decoration:none}b{display:block}.c{color:#666;font-size:13px}</style>`;
const server = https.createServer({key: fs.readFileSync(file('k.pem')), cert: fs.readFileSync(file('c.pem'))}, (q, r) => {
  const u = new URL(q.url, 'https://www.youtube.com'), p = decodeURIComponent(u.pathname);
  const html = b => { r.setHeader('content-type', 'text/html;charset=utf-8'); r.end('<!doctype html><html lang="en">' + css + b); };
  const about = k => JSON.stringify({aboutChannelViewModel: {country: CH[k][1]}});
  const m = p.match(/^\/@([\w-]+)\/about$/);
  if (m) return html(`<script>var ytInitialData = ${about(m[1])};</script>`);
  if (p === '/oembed') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({author_url: '/@' + KEYS[+u.searchParams.get('url').slice(-1)]})); }
  if (p.startsWith('/youtubei/')) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(p.endsWith('resolve_url') ? {browseEndpoint: {browseId: 'UC'}} : JSON.parse(about('sample-clips-one')))); }
  if (p === '/') return html('<header>Demo page</header><main>' + KEYS.map(k => `<ytd-rich-item-renderer><a href="/watch?v=${vid(k)}"><span class="t" style="background:${CH[k][3]}"></span><b>${CH[k][2]}</b></a><a class="c" href="/@${k}">${CH[k][0]}</a> <span class="c">· ${CH[k][1]}</span></ytd-rich-item-renderer>`).join('') + '</main>');
  html('<header>Demo page</header><video></video>');
}).listen(8445);
const ext = here('../dist/youtube-country-filter-chromium');
async function open(name, opt) {
  const c = await chromium.launchPersistentContext(file(name), {
    executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(), headless: false, env: {...process.env, LANGUAGE: process.env.UI_LANG || 'en'}, deviceScaleFactor: 2, ...opt,
    args: ['--headless=new', '--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', '--host-resolver-rules=MAP *.youtube.com:443 127.0.0.1:8445', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`]
  });
  return [c, await c.newPage()];
}
const out = process.env.OUT || here('../docs');
const [d, page] = await open('desktop', {viewport: {width: 1100, height: 560}});
const e = await d.newPage(); await e.goto('chrome://extensions');
const id = await e.evaluate(() => new Promise(r => chrome.developerPrivate.getExtensionsInfo({}, x => r(x[0].id))));
await e.goto(`chrome-extension://${id}/popup.html`);
await e.uncheck('#enabled'); await page.goto('https://www.youtube.com/'); await page.waitForTimeout(800);
await page.screenshot({path: path.join(out, 'before.png')});
await e.check('#enabled'); await page.waitForTimeout(2500);
await page.screenshot({path: path.join(out, 'after.png')});
// The popup lives in its own tab here, so let it ask the demo tab as it would when opened from the toolbar.
await e.addInitScript(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async () => (await q({})).filter(t => !t.active); });
await page.bringToFront(); await e.bringToFront(); await e.setViewportSize({width: 340, height: 500}); await e.reload(); await e.waitForTimeout(900);
await e.screenshot({path: path.join(out, 'menu.png'), fullPage: true});
await d.close();
const [m, phone] = await open('phone', {viewport: {width: 390, height: 700}, isMobile: true, hasTouch: true});
await phone.goto('https://m.youtube.com/shorts/' + vid('sample-clips-one')); await phone.waitForTimeout(3000);
await phone.screenshot({path: path.join(out, 'android-short.png')});
await m.close(); server.close(); process.exit(0);
