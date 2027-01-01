// Runs the built extension in Chromium against a small fake YouTube server. No real YouTube traffic.
import {chromium} from 'playwright'; import {execFileSync} from 'child_process'; import https from 'https'; import fs from 'fs'; import os from 'os'; import path from 'path'; import {fileURLToPath} from 'url';
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'lf-'));const file=n=>path.join(TMP,n);
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',file('k.pem'),'-out',file('c.pem'),'-days','2','-subj','/CN=www.youtube.com'],{stdio:'ignore'});
const CH={ind:'Indien',thai:'Thailand',indo:'Indonesien',us:'USA',vn:'Vietnam',usa2:'Vereinigte Staaten',none:null,nonehi:null,nonevi:null,de:'Deutschland',collab:'Philippinen',pk:'Pakistan',lazy:'Malaysia'};
const V={collabvid001:0,VIDcollab01:'collab',VIDshortde1:'de',VIDshortin1:'ind',VIDshortde2:'de',VIDwatchth1:'thai',VIDwatchde1:'de',VIDembedno1:null};
const hits={};
const about=k=>({description:'x "}{ \\ India',...(CH[k]?{country:CH[k]}:{}),channelId:'UC'});
const card=(t,id,k,title,link=true)=>`<${t} id="${id}"><a href="/watch?v=VID${id.padEnd(8,'0')}"><span>${title}</span></a>${link?`<a href="/@${k}">${k}</a>`:''}</${t}>`;
const S=https.createServer({key:fs.readFileSync(file('k.pem')),cert:fs.readFileSync(file('c.pem'))},(q,r)=>{
 const u=new URL(q.url,'https://www.youtube.com'),p=decodeURIComponent(u.pathname); hits[p]=(hits[p]||0)+1;
 const html=b=>{r.setHeader('content-type','text/html;charset=utf-8');r.end('<!doctype html><html lang="de"><body>'+b)};
 const json=o=>{r.setHeader('content-type','application/json');r.end(JSON.stringify(o))};
 let m;
 if(p==='/oembed'){const id=new URL(u.searchParams.get('url')).searchParams.get('v');const k=V[id];if(!k){r.statusCode=401;return r.end()}return json({author_url:'https://www.youtube.com/@'+k})}
 if(p==='/youtubei/v1/browse'){let b='';q.on('data',d=>b+=d).on('end',()=>json({x:[{aboutChannelViewModel:about(JSON.parse(b).continuation)}]}));return}
 if(m=p.match(/^\/@(\w+)\/about$/)){const k=m[1];if(!(k in CH)){r.statusCode=404;return r.end()}
  if(k==='lazy')return html(`<script>ytcfg.set({"INNERTUBE_CONTEXT":{"client":{"hl":"de"}}});var ytInitialData = ${JSON.stringify({h:{showEngagementPanelEndpoint:{a:{continuationCommand:{token:'lazy'}}}}})};</script>`);
  return html(`<script>var ytInitialData = {"a":{"aboutChannelViewModel":${JSON.stringify(about(k))}}};</script>`)}
 if(p==='/')return html(card('ytd-rich-item-renderer','ind','ind','A')+card('ytd-rich-item-renderer','thai','thai','B')+card('ytd-video-renderer','indo','indo','C')+card('yt-lockup-view-model','vn','vn','D')+card('ytd-rich-item-renderer','us','usa2','E')+card('ytd-rich-item-renderer','none','none','F')+card('ytd-rich-item-renderer','nonehi','nonehi','नमस्ते दोस्तों')+card('ytd-rich-item-renderer','nonevi','nonevi','Những điều thú vị')+card('ytd-rich-item-renderer','de','de','Übergröße für Mädchen')+card('ytd-rich-item-renderer','pk','pk','G')+card('ytd-rich-item-renderer','lazy','lazy','H')+`<ytd-rich-item-renderer id="collab"><a href="/watch?v=VIDcollab01">x</a><span>A und 3 weitere</span></ytd-rich-item-renderer><grid-shelf-view-model><ytm-shorts-lockup-view-model id="sIn"><a href="/shorts/VIDshortin1">s</a></ytm-shorts-lockup-view-model><ytm-shorts-lockup-view-model id="sDe"><a href="/shorts/VIDshortde1">s</a></ytm-shorts-lockup-view-model></grid-shelf-view-model>`+card('ytd-rich-item-renderer','gone','gone','I')+`<ytd-comment-thread-renderer id="com"><a id="author-text" href="/@ind">@ind</a><div id="content-text">hi</div></ytd-comment-thread-renderer>`);
 if(p.startsWith('/shorts/'))return html(`<ytd-shorts>S</ytd-shorts><div id="navigation-button-down"><button onclick="const o=['VIDshortde1','VIDshortin1','VIDshortde2'];const i=o.indexOf(location.pathname.slice(8));if(o[i+1])history.pushState(0,'','/shorts/'+o[i+1]);document.body.append('x')">n</button></div>`);
 return html('<video></video>');
}).listen(8443);
const d=fileURLToPath(new URL('../dist/youtube-country-filter-chromium',import.meta.url));
const c=await chromium.launchPersistentContext(file('profile'),{executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:false,env:{...process.env,LANGUAGE:process.env.UI_LANG||'en'},args:['--headless=new','--no-sandbox','--no-proxy-server','--ignore-certificate-errors','--host-resolver-rules=MAP www.youtube.com:443 127.0.0.1:8443',`--disable-extensions-except=${d}`,`--load-extension=${d}`]});
let bad=0;const ok=(n,a,b)=>{const g=JSON.stringify(a)===JSON.stringify(b);if(!g)bad++;console.log(g?'ok  ':'FAIL',n,g?'':JSON.stringify(a)+' != '+JSON.stringify(b))};
const pg=await c.newPage();pg.on('pageerror',e=>console.log('ERR',e.message));
const hid=()=>pg.$$eval('[id]',e=>e.filter(x=>x.dataset.lf).map(x=>x.id+(x.dataset.lf==='wait'?'?':'')).sort());
await pg.goto('https://www.youtube.com/');await pg.waitForTimeout(3500);
const std=['collab','ind','indo','lazy','nonehi','nonevi','sIn','thai','vn'];
ok('home page',await hid(),std);
await pg.reload();await pg.waitForTimeout(1500);ok('cache: one request only',hits['/@ind/about'],1);ok('after reload',await hid(),std);
await pg.$eval('#ind a[href^="/@"]',a=>a.setAttribute('href','/@de'));await pg.waitForTimeout(600);ok('recycled card',(await hid()).includes('ind'),false);
await pg.goto('https://www.youtube.com/');
await c.newPage().then(x=>x.close());
// Popup
await pg.goto('chrome://extensions');
const ext=await pg.evaluate(()=>new Promise(r=>chrome.developerPrivate.getExtensionsInfo({},x=>r(x.map(e=>({id:e.id,err:[...(e.manifestErrors||[]),...(e.runtimeErrors||[])].map(y=>y.message)}))))));
ok('extension loads without errors',ext[0].err,[]);
await pg.goto('https://www.youtube.com/');
const pop=await c.newPage();pop.on('pageerror',e=>console.log('POPERR',e.message));await pop.setViewportSize({width:340,height:600});
await pop.goto(`chrome-extension://${ext[0].id}/popup.html`);await pop.waitForTimeout(600);
ok('12 countries',await pop.$$eval('#countries button',b=>b.length),12);
await pop.screenshot({path:file('pop.png'),fullPage:true});
await pop.selectOption('#country',{label:'South Asia'});await pop.click('#addCountry button');await pop.check('#strict');await pop.check('#comments');await pg.waitForTimeout(1200);
ok('South Asia + strict + comments',await hid(),[...std,'com','none','pk'].sort());
await pop.uncheck('#strict');await pop.fill('#addAllow input','https://www.youtube.com/@Thai/videos');await pop.click('#addAllow button');await pop.fill('#addBlock input','@de');await pop.click('#addBlock button');
for(const n of await pop.$$('#countries button'))if((await n.innerText()).startsWith('India')){await n.click();break}
await pg.waitForTimeout(800);ok('own lists',await hid(),['collab','de','indo','lazy','nonehi','nonevi','pk','sDe','vn']);
await pop.uncheck('#enabled');await pg.waitForTimeout(600);ok('switched off',await hid(),[]);
await pop.evaluate(()=>chrome.storage.local.remove('settings'));
const ov=()=>pg.evaluate(()=>document.querySelector('#lf-overlay p')?.textContent||null);
await pg.goto('https://www.youtube.com/watch?v=VIDwatchth1');await pg.waitForTimeout(1500);ok('blocked video',await ov(),'@thai states Thailand as its country.');await pg.screenshot({path:file('ov.png')});
await pg.click('text=Show once');await pg.waitForTimeout(400);ok('show once',await ov(),null);
await pg.goto('https://www.youtube.com/watch?v=VIDwatchde1');await pg.waitForTimeout(1200);ok('allowed video',await ov(),null);
await pg.goto('https://www.youtube.com/@indo');await pg.waitForTimeout(1200);ok('channel page',await ov(),'@indo states Indonesia as its country.');
await pg.goto('https://www.youtube.com/shorts/VIDshortde1');await pg.waitForTimeout(1000);ok('allowed Short stays',pg.url().slice(-11),'VIDshortde1');
await pg.click('#navigation-button-down button');await pg.waitForTimeout(2500);ok('blocked Short skipped',[pg.url().slice(-11),await ov()],['VIDshortde2',null]);
console.log('failures:',bad,'| screenshots:',TMP);await c.close();S.close();process.exit(bad?1:0);
