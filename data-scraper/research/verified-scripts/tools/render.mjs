// usage: node render.mjs <outfile> <url> [waitMs] [scrolls]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [out, url, waitMsArg='15000', scrollsArg='4'] = process.argv.slice(2);
const waitMs = +waitMsArg, scrolls = +scrollsArg;
const port = 9300 + Math.floor(Math.random()*300);
const bin = '/root/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell';
const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const proc = spawn(bin, ['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--mute-audio','--autoplay-policy=user-gesture-required',
  '--window-size=1280,3000','--lang=en-US',`--user-agent=${ua}`,`--remote-debugging-port=${port}`,'about:blank'], {stdio:['ignore','ignore','pipe']});
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let wsUrl=null;
for (let i=0;i<40 && !wsUrl;i++){ await sleep(250); try{ const r=await fetch(`http://127.0.0.1:${port}/json/version`); wsUrl=(await r.json()).webSocketDebuggerUrl; }catch{} }
if(!wsUrl){ console.error('no devtools'); proc.kill(); process.exit(1); }
const ws = new WebSocket(wsUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pending=new Map();
ws.onmessage = e => { const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){ pending.get(m.id)(m); pending.delete(m.id);} };
const send=(method,params={},sessionId)=>new Promise(res=>{ const i=++id; pending.set(i,res); ws.send(JSON.stringify({id:i,method,params,sessionId})); });
const {result:{targetId}} = await send('Target.createTarget',{url:'about:blank'});
const {result:{sessionId}} = await send('Target.attachToTarget',{targetId,flatten:true});
await send('Page.enable',{},sessionId); await send('Runtime.enable',{},sessionId);
await send('Emulation.setUserAgentOverride',{userAgent:ua,acceptLanguage:'en-US,en'},sessionId);
await send('Page.navigate',{url},sessionId);
await sleep(waitMs);
for(let i=0;i<scrolls;i++){ await send('Runtime.evaluate',{expression:`window.scrollBy(0, 900)`},sessionId); await sleep(1500); }
await send('Runtime.evaluate',{expression:`window.scrollTo(0,0)`},sessionId); await sleep(1000);
const r = await send('Runtime.evaluate',{expression:'document.documentElement.outerHTML',returnByValue:true},sessionId);
const html = r.result?.result?.value ?? '';
writeFileSync(out, html);
const t = await send('Runtime.evaluate',{expression:'document.title + " || " + location.href',returnByValue:true},sessionId);
console.log(out, 'bytes='+html.length, t.result?.result?.value);
ws.close(); proc.kill('SIGKILL');
