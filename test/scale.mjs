// Long page, slow or failing server. Also prints timing, so versions can be compared: node test/scale.mjs [extension folder]
import {chromium} from 'playwright'; import {execFileSync} from 'child_process'; import https from 'https'; import fs from 'fs'; import os from 'os'; import path from 'path'; import {fileURLToPath} from 'url';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-')), file = n => path.join(TMP, n);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', file('k.pem'), '-out', file('c.pem'), '-days', '2', '-subj', '/CN=www.youtube.com'], {stdio: 'ignore'});
const ID = 'UC' + 'x'.repeat(22);
let mode = 'ok', lookups = 0;
const server = https.createServer({key: fs.readFileSync(file('k.pem')), cert: fs.readFileSync(file('c.pem'))}, (q, r) => {
  const p = new URL(q.url, 'https://www.youtube.com').pathname;
  const html = b => { r.setHeader('content-type', 'text/html;charset=utf-8'); r.end('<!doctype html><html lang="en"><body>' + b); };
  const about = /\/about$/.test(p);
  if (about || p.startsWith('/youtubei/') || p === '/oembed') {
    lookups++;
    if (mode === '429') { r.statusCode = 429; return r.end(); }
    if (mode === 'broken') return html('nothing useful');
    const n = +(p.match(/\/@c(\d+)/)?.[1] || 0);
    return setTimeout(() => html(`<script>var ytInitialData = ${JSON.stringify({aboutChannelViewModel: {country: n % 3 ? 'Germany' : 'India', ...(p.includes('both') ? {country: 'India', channelId: ID, canonicalChannelUrl: 'http://www.youtube.com/@both'} : {})}})};</script>`), 20);
  }
  if (p === '/both') return html(`<ytd-rich-item-renderer id="a"><a href="/@both">x</a></ytd-rich-item-renderer>`);
  const card = i => `<ytd-rich-item-renderer style="display:inline-block;width:24%;height:260px"><a href="/watch?v=V${String(i).padStart(10, '0')}">Video ${i} ${'text '.repeat(20)}</a>${'<div><span>meta</span></div>'.repeat(25)}<a href="/@c${i}">c${i}</a></ytd-rich-item-renderer>`;
  html('<div id="movie_player"><div id="bar"></div></div><div id="list">' + Array.from({length: 600}, (_, i) => card(i)).join('') + '</div>');
}).listen(8446);
const ext = path.resolve(process.argv[2] || fileURLToPath(new URL('../dist/youtube-country-filter-chromium', import.meta.url)));
const compare = !!process.argv[2];
let bad = 0;
const ok = (name, good, info = '') => { if (!good) bad++; console.log(good ? 'ok  ' : 'FAIL', name, info); };
async function fresh(run) {
  const c = await chromium.launchPersistentContext(file('p' + Math.random()), {executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(), headless: false, viewport: {width: 1200, height: 800}, env: {...process.env, LANGUAGE: 'en'},
    args: ['--headless=new', '--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', '--host-resolver-rules=MAP *.youtube.com:443 127.0.0.1:8446', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`]});
  lookups = 0;
  const page = await c.newPage(); await run(page, c); await c.close();
}
const state = (page, s) => page.$$eval(`[data-lf="${s}"]`, e => e.length);
await fresh(async (page, c) => {
  await page.goto('https://www.youtube.com/'); await page.waitForTimeout(4000);
  const first = lookups, cdp = await c.newCDPSession(page); await cdp.send('Performance.enable');
  const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  const t0 = await busy();
  // A playing video changes its controls all the time.
  await page.evaluate(() => new Promise(done => { let n = 0; const t = setInterval(() => { bar.replaceChildren(document.createElement('i')); if (++n === 100) { clearInterval(t); done(); } }, 50); }));
  const ms = Math.round((await busy() - t0) * 1000);
  console.log(`     600 cards: ${first} lookups after 4 s, ${ms} ms of work during 5 s of playback`);
  if (compare) return;
  ok('looks up nearby channels only', first < 100);
  ok('cards in view are decided', await page.$$eval('ytd-rich-item-renderer', e => e.filter(x => { const r = x.getBoundingClientRect(); return r.height && r.top < innerHeight && +x.lastChild.textContent.slice(1) % 3 === 0; }).length) === 0);
  await page.evaluate(() => scrollTo(0, 12000)); await page.waitForTimeout(3000);
  ok('scrolling looks up more', lookups > first);
  ok('no blocked card in view after scrolling', await page.$$eval('ytd-rich-item-renderer', e => e.filter(x => { const r = x.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight && +x.lastChild.textContent.slice(1) % 3 === 0; }).length) === 0);
});
if (!compare) {
  await fresh(async page => {
    mode = '429'; await page.goto('https://www.youtube.com/'); await page.waitForTimeout(2500);
    ok('stops asking when YouTube slows down', lookups <= 6, `(${lookups} requests)`);
    ok('dims nothing meanwhile', await state(page, 'wait') === 0);
  });
  await fresh(async page => {
    mode = 'broken'; await page.goto('https://www.youtube.com/'); await page.waitForTimeout(3000);
    ok('takes a break when lookups are broken', lookups < 50, `(${lookups} requests)`);
    ok('shows everything then', await state(page, 'wait') + await state(page, 'hide') === 0);
  });
  await fresh(async page => {
    mode = 'ok'; await page.goto('https://www.youtube.com/both'); await page.waitForTimeout(1200);
    const before = lookups;
    await page.evaluate(id => document.body.insertAdjacentHTML('beforeend', `<ytd-rich-item-renderer id="b"><a href="/channel/${id}">x</a></ytd-rich-item-renderer>`), ID); await page.waitForTimeout(500);
    ok('@name and channel ID count as one channel', await state(page, 'hide') === 2 && lookups === before);
  });
}
console.log('failures:', bad); server.close(); process.exit(bad ? 1 : 0);
