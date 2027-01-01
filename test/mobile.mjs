// Runs the built extension in Chromium against a small fake YouTube server. No real YouTube traffic.
import {chromium} from 'playwright'; import {execFileSync} from 'child_process'; import https from 'https'; import fs from 'fs'; import os from 'os'; import path from 'path'; import {fileURLToPath} from 'url';
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'lf-'));const file=n=>path.join(TMP,n);
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',file('k.pem'),'-out',file('c.pem'),'-days','2','-subj','/CN=www.youtube.com'],{stdio:'ignore'});
const CH={ind:'India',thai:'Thailand',vn:'Vietnam',de:'Germany',none:null,hexonly:'Philippines'};
const ids={}; Object.keys(CH).forEach((k,i)=>ids['UC'+String(i).repeat(22)]=k);
const idOf=k=>Object.keys(ids).find(i=>ids[i]===k);
const V={VIDshortde1:'de',VIDshortin1:'ind',VIDshortde2:'de',VIDwatchth1:'thai',VIDembedno1:'vn'};
const hits={};const hex=s=>[...s].map(c=>/[a-z0-9 ]/i.test(c)?c:'\\x'+c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
const S=https.createServer({key:fs.readFileSync(file('k.pem')),cert:fs.readFileSync(file('c.pem'))},(q,r)=>{
 const u=new URL(q.url,'https://m.youtube.com'),p=decodeURIComponent(u.pathname);hits[p]=(hits[p]||0)+1;
 if(q.headers.host.startsWith('www')){r.statusCode=302;r.setHeader('location','https://m.youtube.com'+q.url);return r.end()}
 const html=b=>{r.setHeader('content-type','text/html;charset=utf-8');r.end('<!doctype html><html lang="de"><meta name=viewport content="width=device-width"><body style="margin:0">'+b)};
 const json=o=>{r.setHeader('content-type','application/json');r.end(JSON.stringify(o))};
 if(p==='/oembed'){const id=new URL(u.searchParams.get('url')).searchParams.get('v');if(!V[id]||id==='VIDembedno1'){r.statusCode=401;return r.end()}return json({author_url:'https://www.youtube.com/@'+V[id]})}
 if(p.startsWith('/youtubei/')){let b='';q.on('data',d=>b+=d).on('end',()=>{b=JSON.parse(b);
  if(p.endsWith('resolve_url')){const k=b.url.split('@')[1];if(k==='hexonly'){r.statusCode=400;return r.end()}return json({endpoint:{browseEndpoint:{browseId:idOf(k)}}})}
  if(p.endsWith('/next'))return json({a:{videoOwnerRenderer:{navigationEndpoint:{browseEndpoint:{browseId:idOf(V[b.videoId]),canonicalBaseUrl:'/@'+V[b.videoId]}}}}});
  if(b.continuation==='wrong')return json({});
  if(b.continuation)return json({x:{aboutChannelViewModel:CH[b.continuation]?{country:CH[b.continuation]}:{}}});
  return json({contents:{showEngagementPanelEndpoint:{continuationCommand:{token:'wrong'}}},header:{showEngagementPanelEndpoint:{c:{continuationCommand:{token:ids[b.browseId]}}}}})});return}
 if(p==='/@hexonly/about')return html(`<script>var ytInitialData = '${hex(JSON.stringify({header:{showEngagementPanelEndpoint:{continuationCommand:{token:'hexonly'}}}}))}';</script>`);
 const c=(id,k,t)=>`<ytm-rich-item-renderer id="${id}" style="display:block"><ytm-media-item><a href="/watch?v=VID${id.padEnd(8,'0')}">${t}</a><a href="/@${k}">${k}</a></ytm-media-item></ytm-rich-item-renderer>`;
 if(p==='/')return html(c('ind','ind','A')+c('thai','thai','B')+c('de','de','C')+c('none','none','D')+c('hexo','hexonly','E')+c('scr','none','สวัสดีครับเพื่อน')+`<ytm-video-with-context-renderer id="noemb"><a href="/watch?v=VIDembedno1">x</a></ytm-video-with-context-renderer><ytm-shorts-lockup-view-model id="sh"><a href="/shorts/VIDshortin1">s</a></ytm-shorts-lockup-view-model><ytm-backstage-post-thread-renderer id="post"><a href="/@vn">vn</a> Post <a href="/@de">de</a></ytm-backstage-post-thread-renderer>`);
 if(p.startsWith('/shorts/')){const scroll=u.searchParams.get('noscroll')?'hidden':'scroll';return html(`<div id="f" style="height:100vh;overflow-y:${scroll}"><video style="display:block;width:100%;height:100vh;background:#345"></video><video style="display:block;width:100%;height:100vh;background:#543"></video><video style="display:block;width:100%;height:100vh;background:#353"></video></div><script>const o=['VIDshortde1','VIDshortin1','VIDshortde2'],s0=o.indexOf(location.pathname.slice(8));f.onscroll=()=>{const i=s0+Math.round(f.scrollTop/f.clientHeight);if(o[i]&&!location.pathname.endsWith(o[i])){history.pushState(0,'','/shorts/'+o[i]);document.body.append('')}}</script>`)}
 html('<video></video>');
}).listen(8444);
const d=fileURLToPath(new URL('../dist/youtube-country-filter-chromium',import.meta.url));
const c=await chromium.launchPersistentContext(file('profile'),{executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:false,env:{...process.env,LANGUAGE:process.env.UI_LANG||'en'},viewport:{width:390,height:780},isMobile:true,hasTouch:true,args:['--headless=new','--no-sandbox','--no-proxy-server','--ignore-certificate-errors','--host-resolver-rules=MAP *.youtube.com:443 127.0.0.1:8444',`--disable-extensions-except=${d}`,`--load-extension=${d}`]});
let bad=0;const ok=(n,a,b)=>{const g=JSON.stringify(a)===JSON.stringify(b);if(!g)bad++;console.log(g?'ok  ':'FAIL',n,g?'':JSON.stringify(a)+' != '+JSON.stringify(b))};
const pg=await c.newPage();pg.on('pageerror',e=>console.log('ERR',e.message));
const ov=()=>pg.evaluate(()=>document.querySelector('#lf-overlay p')?.textContent||null);
await pg.goto('https://m.youtube.com/');await pg.waitForTimeout(3000);
ok('mobile home page',await pg.$$eval('[data-lf]',e=>e.map(x=>x.id+(x.dataset.lf==='wait'?'?':'')).sort()),['hexo','ind','noemb','post','scr','sh','thai'].sort());
await pg.goto('https://m.youtube.com/watch?v=VIDwatchth1');await pg.waitForTimeout(1500);ok('blocked video',await ov(),'@thai states Thailand as its country.');await pg.screenshot({path:file('mov.png')});
await pg.goto('https://m.youtube.com/shorts/VIDshortde1');await pg.waitForTimeout(1200);ok('allowed Short stays',[pg.url().slice(-11),await ov()],['VIDshortde1',null]);
await pg.evaluate(()=>f.scrollBy(0,f.clientHeight));await pg.waitForTimeout(2500);ok('blocked Short skipped',[pg.url().slice(-11),await ov()],['VIDshortde2',null]);
await pg.goto('https://m.youtube.com/shorts/VIDshortin1?noscroll=1');await pg.waitForTimeout(2500);ok('Short cannot be skipped: notice',await ov(),'@ind states India as its country. Just swipe on.');
ok('swipes pass through',await pg.evaluate(()=>document.elementFromPoint(195,150).tagName),'VIDEO');
await pg.screenshot({path:file('msh.png')});
const e=await c.newPage();await e.goto('chrome://extensions');const id=await e.evaluate(()=>new Promise(r=>chrome.developerPrivate.getExtensionsInfo({},x=>r(x[0].id))));
await pg.goto('https://m.youtube.com/');await pg.waitForTimeout(800);
await e.goto(`chrome-extension://${id}/popup.html`);await e.waitForTimeout(800);ok('menu finds the YouTube tab',await e.$$eval('#hidden button',b=>b.length)>0,true);
await e.screenshot({path:file('mpop.png'),fullPage:true});
console.log('failures:',bad,'| screenshots:',TMP);await c.close();S.close();process.exit(bad?1:0);
