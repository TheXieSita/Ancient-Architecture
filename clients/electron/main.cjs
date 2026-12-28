const {app,BrowserWindow,Menu,session,dialog,shell,ipcMain}=require('electron');
const {guardNavigation} = require('./navigation.cjs');
const {spawn}=require('node:child_process');const path=require('node:path');const crypto=require('node:crypto');const fs=require('node:fs');
let service,win,quitting=false;
const preferenceKeys = [
 'gujian-atmosphere-v2', 'gujian-prologue-v1', 'gujian-tracing-light-seen', 'gujian.lingling.v1', 'gujian.photo-effect.v1', 'nav-fold',
];
const maxPreferenceBytes = 8192;

// Only persist UI settings. Never copy the rest of the renderer's localStorage.
function preferencesFrom(raw) {
 if (typeof raw !== 'string' || Buffer.byteLength(raw) > maxPreferenceBytes) return null;
 let input;
 try { input = JSON.parse(raw); } catch { return null; }
 if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
 const result = {};
 for (const key of preferenceKeys) {
  const value = input[key];
  if (typeof value !== 'string' || value.length > 1024) continue;
  if (key === 'gujian.photo-effect.v1') {
   if (value === 'camera' || value === 'drawing') result[key] = value;
   continue;
  }
  if (key === 'nav-fold' || key === 'gujian-tracing-light-seen') {
   if (value === '0' || value === '1') result[key] = value;
   continue;
  }
  let obj;
  try { obj = JSON.parse(value); } catch { continue; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
  const clean = {};
  function flag(name) { if (typeof obj[name] === 'boolean') clean[name] = obj[name]; }
  function choice(name, options) { if (options.includes(obj[name])) clean[name] = obj[name]; }
  if (key === 'gujian-atmosphere-v2') {
   choice('mode', ['manual', 'auto']);
   flag('explicit'); flag('low');
   choice('strength', [0, 1, 2]);
   choice('quality', ['auto', 'standard', '4k']);
   if (Number.isFinite(obj.fps) && obj.fps >= 0 && obj.fps <= 1000) clean.fps = obj.fps;
   choice('picture', ['desk', 'case', 'tingyu', 'gallery', 'study']);
   choice('time', ['dawn', 'day', 'dusk', 'night']);
   choice('weather', ['clear', 'cloud', 'mist', 'rain', 'snow', 'petals']);
  } else if (key === 'gujian-prologue-v1') {
   flag('enabled'); flag('follow');
   choice('policy', ['auto', 'always', 'session', 'launch']);
   choice('version', ['quick', 'full']);
  } else if (key === 'gujian.lingling.v1') {
   flag('hidden'); flag('quiet'); flag('offline'); flag('walk');
   choice('placement', ['auto', 'dock', 'roam']);
   if (Number.isFinite(obj.position?.x) && Number.isFinite(obj.position?.y)) {
    clean.position = {x: obj.position.x, y: obj.position.y};
   }
  }
  if (Object.keys(clean).length) result[key] = JSON.stringify(clean);
 }
 return result;
}

async function installPreferenceStore(data, isLocalFrame, mcpExecutable) {
 const file = path.join(data, 'preferences.json');
 let current = {};
 try {
  if ((await fs.promises.stat(file)).size <= maxPreferenceBytes) {
   current = preferencesFrom(await fs.promises.readFile(file, 'utf8')) || {};
  }
 } catch { /* First run or unreadable preferences. */ }
 // The preload must populate storage before React reads it. Serve only the memory copy.
 let starting = true;
 ipcMain.on('read-ui-preferences', event => {
  if (!isLocalFrame(event)) { event.returnValue = null; return; }
  event.returnValue = {keys: preferenceKeys, values: current, starting, mcpExecutable};
  starting = false;
 });
 let writing = null;
 let pending = null;
 async function flush() {
  while (pending !== null) {
   const snapshot = pending;
   pending = null;
   try {
    await fs.promises.writeFile(file + '.tmp', snapshot, 'utf8');
    await fs.promises.rename(file + '.tmp', file);
   } catch { console.warn('本地外观偏好保存失败'); }
  }
 }
 ipcMain.on('write-ui-preferences', (event, raw) => {
  if (!isLocalFrame(event)) return;
  const next = preferencesFrom(raw);
  if (!next) return;
  current = next;
  pending = JSON.stringify(next);
  if (!writing) writing = flush().finally(() => { writing = null; });
 });
 app.on('before-quit', event => {
  if (!writing) return;
  event.preventDefault();
  writing.then(() => app.quit());
 });
}

if(!app.requestSingleInstanceLock())app.quit();
else {
app.on('second-instance',()=>{if(win){win.show();win.focus()}});
app.whenReady().then(async()=>{
 const data=path.join(app.getPath('userData'),'local-workbench');fs.mkdirSync(data,{recursive:true});
 const token=crypto.randomBytes(32).toString('hex');
 const web = session.fromPartition('gujian-workbench');
 win=new BrowserWindow({width:1440,height:950,minWidth:390,backgroundColor:'#10242e',icon:path.join(__dirname,'../assets/gujian.ico'),webPreferences:{session:web,preload:path.join(__dirname,'local-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'工作台',submenu:[{label:'打开本地档案目录',click:()=>shell.openPath(data)},{label:'重新启动客户端',click:()=>{app.relaunch();app.quit()}},{type:'separator'},{role:'quit',label:'退出'}]},{label:'视图',submenu:[{role:'reload',label:'刷新页面'},{role:'resetZoom',label:'恢复缩放'},{role:'zoomIn',label:'放大'},{role:'zoomOut',label:'缩小'},{role:'togglefullscreen',label:'全屏'}]}]));
 win.on('page-title-updated', event => {
  event.preventDefault();
  win.setTitle('古建修缮局 · 协作版 V1.0');
 });
 win.setTitle('古建修缮局 · 协作版 V1.0');
 web.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const curtain=fs.readFileSync(path.join(__dirname,'../assets/curtain.html'),'utf8');
 const scriptHashes=[...curtain.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
   .map(([,code])=>"'sha256-"+crypto.createHash('sha256').update(code.replace(/\r\n?/g,'\n')).digest('base64')+"'").join(' ');
 const policy="default-src 'none'; base-uri 'none'; object-src 'none'; script-src "+scriptHashes+"; style-src 'unsafe-inline'";
 const boot='<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>古建修缮局</title><body style="margin:0;background:#10242e">'+curtain+'</body></html>';
 await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(boot));
 function progress(n){ if(!win.isDestroyed())win.webContents.send('startup-progress',n); }
 const binary=app.isPackaged?path.join(process.resourcesPath,'service','gujian-service.exe'):path.resolve(__dirname,'../../work/backend-dist/gujian-service/gujian-service.exe');
 const env={...process.env,GUJIAN_LOCAL_TOKEN:token};
 for(const k of Object.keys(env))if(/^(MODEL_|VISION_|EDIT_|MESHY_|TRIPO_|MODEL3D_|ANTHROPIC_|OPENAI_|GEMINI_|DEEPSEEK_|GUJIAN_AGENT_|GAME_DB|GUJIAN_ENV_FILE|PYTHONPATH|PYTHONHOME|ELECTRON_RUN_AS_NODE)/i.test(k))delete env[k];
 service=spawn(binary,['--data',data,'--watch-parent'],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
 service.stdin.on('error',()=>{ /* Exit handling below owns startup failures. */ });
 service.once('spawn',()=>progress(8));
 let connected=false,buffer='',failureShown=false;
 function fail(){if(quitting||failureShown)return;failureShown=true;dialog.showErrorBox('本地工作台启动失败','请从“工作台 → 重新启动客户端”重试。档案会保留；若仍失败，请重新安装完整客户端。');}
 service.on('error',fail);service.on('exit',()=>{if(!quitting)fail()});service.stderr.on('data',()=>{});
 const timeout=setTimeout(()=>{if(!connected){fail();service.kill()}},60000);
 service.stdout.on('data',async chunk=>{buffer+=chunk.toString();const m=buffer.match(/GUJIAN_READY (\d+)/);if(!m||connected)return;connected=true;const origin='http://127.0.0.1:'+m[1];
  progress(20);
  try{for(let i=0;i<120;i++){try{const r=await fetch(origin+'/api/client-info',{headers:{'x-gujian-local':token},redirect:'error',signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.json()).app==='gujian-workbench')break;}catch{}if(i===119)throw Error('startup timeout');await new Promise(r=>setTimeout(r,250));}
   // A cookie alone would reach unrelated services on other loopback ports.
   // Keep the shell credential in the main process and scope it to this launch.
   const localUrl = value => {try {return new URL(value).origin===origin;} catch {return false;}};
   web.webRequest.onBeforeRequest((details,done)=>{
    done({cancel: !(localUrl(details.url)||details.url.startsWith('data:')||details.url==='about:blank')});
   });
   web.webRequest.onBeforeSendHeaders((details, done)=>{
    const headers=details.requestHeaders;
    for(const key of Object.keys(headers)) if(key.toLowerCase()==='x-gujian-local')delete headers[key];
    if(localUrl(details.url))headers['X-Gujian-Local']=token;
    done({requestHeaders:headers});
   });
   const pairFile=path.join(data,'agent-center','pair.txt');
   const code=(await fs.promises.readFile(pairFile,'ascii')).trim();
   const paired=await web.fetch(origin+'/api/agent/pair',{
    method:'POST', redirect:'error', credentials:'include',
    headers:{'Content-Type':'application/json','X-Agent-UI':'1'},
    body:JSON.stringify({code}), signal:AbortSignal.timeout(5000),
   });
   if(!paired.ok || !(await paired.json()).ok)throw Error('local pairing failed');
   progress(26);
   guardNavigation(win.webContents, origin);
   const isLocalFrame = event => {
    try {
     return !win.isDestroyed() && event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame && new URL(event.senderFrame.url).origin === origin;
    } catch { return false; }
   };
   await installPreferenceStore(data, isLocalFrame, binary);
   ipcMain.handle('save-local-file',async(event,input)=>{
    if(!isLocalFrame(event))throw Error('来源无效');
    const name=path.basename(String(input.name||'下载文件'));
    const chosen=await dialog.showSaveDialog(win,{defaultPath:name});if(chosen.canceled)return {saved:false};
    let bytes;
    if(input.url){const u=new URL(input.url,origin);if(u.origin!==origin)throw Error('只允许本地档案文件');const response=await web.fetch(u.href,{redirect:'error',credentials:'include'});if(!response.ok)throw Error('读取文件失败');bytes=Buffer.from(await response.arrayBuffer());}
    else {if(typeof input.base64!=='string'||input.base64.length>280000000)throw Error('文件过大');bytes=Buffer.from(input.base64,'base64');}
    if(bytes.length>200*1024*1024)throw Error('文件超过200MB');await fs.promises.writeFile(chosen.filePath,bytes);return {saved:true};
   });
   const navigationFile=path.join(data,'navigation.json');
   let route='/';try{const saved=JSON.parse(fs.readFileSync(navigationFile,'utf8'));if(typeof saved.path==='string'&&/^\/(?:\?|$)/.test(saved.path))route=saved.path;}catch{}
   const remember=(_event,url)=>{try{const u=new URL(url);if(u.origin===origin&&!u.searchParams.has('settings'))fs.writeFileSync(navigationFile,JSON.stringify({path:u.pathname+u.search}));}catch{}};
   win.webContents.on('did-navigate',remember);win.webContents.on('did-navigate-in-page',remember);
   progress(30);
   await win.loadURL(origin+route);clearTimeout(timeout);
  }catch{fail();clearTimeout(timeout)}
 });
});
app.on('before-quit',event=>{
 if(!service || service.exitCode!==null || service.signalCode!==null || !service.pid)return;
 event.preventDefault();
 if(quitting)return;
 quitting=true;
 const fallback=setTimeout(()=>service.kill(),15000);
 service.once('exit',()=>{clearTimeout(fallback);app.quit();});
 service.stdin.end();
});
app.on('window-all-closed',()=>app.quit());
}
