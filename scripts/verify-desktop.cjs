// Windows installation smoke test. A new, isolated desktop profile and only public evidence.
// Run from the repository root: node scripts/verify-desktop.cjs <installed desktop executable> [--without-blender]
const { _electron: electron } = require('../frontend/node_modules/playwright');
const { expect } = require('../frontend/node_modules/@playwright/test');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

const exe = path.resolve(process.argv[2] || 'releases/win-unpacked/古建修缮局（协作版）.exe');
const binary = path.join(path.dirname(exe), 'resources/service/gujian-service.exe');
const assets = path.join(path.dirname(binary), '_internal');
const sample = path.join(assets, 'frontend/public/examples/qinian/near.jpg');
const pid = createHash('sha256').update(fs.readFileSync(sample)).digest('hex');
const root = path.resolve(__dirname, '../work');
fs.mkdirSync(root, {recursive:true});
const report = fs.mkdtempSync(path.join(root, 'desktop-qa-'));
const profile = path.join(report, 'profile');
const version = require('../clients/package.json').version;
const env = {};
for (const key of ['SYSTEMROOT','WINDIR','SYSTEMDRIVE','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMDATA',
  'USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','COMSPEC','PATHEXT','BLENDER_EXE']) {
  if (process.env[key]) env[key] = process.env[key];
}
env.PATH = path.join(env.SYSTEMROOT,'System32') + ';' + env.SYSTEMROOT;
env.CODEX_HOME = path.join(report,'no-credentials');
const withoutBlender = process.argv.includes('--without-blender');
if (withoutBlender) delete env.BLENDER_EXE;
const results = [];
function pass(name) { results.push(name); console.log('PASS', name); }
const errors = [];
let current = '', app, page, origin;
function step(name) { current=name; console.log('TEST', name); }
const btn = name=>page.getByRole('button',{name,exact:true});
const click = name=>btn(name).click({timeout:12000});
const nav = name=>page.getByRole('link',{name,exact:true}).click({timeout:12000});
const snap = name=>page.screenshot({path:path.join(report,name+'.jpg'),quality:94,scale:'css'});
const status = ()=>page.locator('.ac-task-title .ac-tag');
async function api(suffix, body) {
  return page.evaluate(async ({url,body})=>{
    const init=body===undefined?{}:{method:'POST',headers:{'X-Agent-UI':'1','Content-Type':'application/json'},body:JSON.stringify(body)};
    const r=await fetch(url,init);
    if (!r.ok) throw Error('Desktop API status '+r.status);
    return r.json();
  },{url:'/api/agent/p/'+pid+suffix,body});
}
async function launch() {
  app=await electron.launch({executablePath:exe,args:['--user-data-dir='+profile,'--no-first-run','--disable-background-networking'],env,cwd:report,timeout:40000});
  page=await app.firstWindow({timeout:25000});
  // Keep the QA window away from the user's desktop and independent from native input.
  await app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.setIgnoreMouseEvents(true);
    win.setOpacity(0);
    win.blur();
  });
  page.setDefaultTimeout(16000);
  page.on('framenavigated',frame=>{
    if(frame!==page.mainFrame())return;
    const u=new URL(frame.url());
    if(u.protocol==='http:')console.log('route',u.pathname,[...u.searchParams.keys()].join(','));
  });
  const ident=await app.evaluate(({app})=>[app.getPath('userData'),app.getVersion(),app.isPackaged]);
  expect(ident).toEqual([profile, version, true]);
  page.on('pageerror',e=>errors.push(e.name));
  page.on('request',r=>{
    const u=new URL(r.url());
    if (/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1') errors.push('unexpected remote request');
  });
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//,{timeout:65000});
  origin=new URL(page.url()).origin;
  await expect(page.getByRole('link',{name:'Agent 协作中心',exact:true})).toBeVisible({timeout:16000});
  expect(await page.evaluate(()=>document.visibilityState)).toEqual('visible');
  const info=await page.evaluate(async()=>({
    binary:window.desktopFiles?.mcpExecutable,
    projects:(await fetch('/api/agent/projects')).status,
    instance:(await fetch('/api/agent/instance')).status,
    cookies:document.cookie.length
  }));
  expect(path.resolve(info.binary)).toBe(binary);
  expect([info.projects,info.instance,info.cookies]).toEqual([200,200,0]);
  for (const url of ['/','/api/client-info','/api/agent/instance','/api/agent/projects','/api/archives']) {
    expect((await fetch(origin+url)).status).toBe(403);
  }
  const testGrant='Bearer '+'q'.repeat(36);
  expect((await fetch(origin+'/api/agent/projects',{headers:{Authorization:testGrant}})).status).toBe(403);
  expect((await fetch(origin+'/api/agent/tool/project_context',{method:'POST',
    headers:{Authorization:testGrant,'Content-Type':'application/json'},body:'{}'})).status).toBe(401);
  expect((await fetch(origin+'/api/agent/tool/project_context',{method:'POST',
    headers:{Authorization:testGrant,Origin:origin,'Content-Type':'application/json'},body:'{}'})).status).toBe(403);
  pass('installed session paired, other clients blocked');
}
async function close() {
  if (!app) return;
  const closing=app;
  app=null;
  await closing.close();
  if(origin)await expect.poll(async()=>{
    try{await fetch(origin+'/api/client-info',{signal:AbortSignal.timeout(500)});return false;}catch{return true;}
  },{timeout:10000}).toBe(true);
}

async function camera() {
  step('camera animation, drawing and preference recovery after relaunch');
  await expect(btn('相机取景')).toHaveAttribute('aria-pressed','true');
  const line=page.locator('.camera-sweep');
  await expect(line).toHaveCSS('animation-play-state','running');
  await expect(line).toHaveCSS('animation-direction','alternate');
  const result=await line.evaluate(async el=>{
    const positions=[];
    for(let i=0;i<17;i++){
      positions.push(el.getBoundingClientRect().y);
      await new Promise(r=>setTimeout(r,395));
    }
    return positions;
  });
  expect(Math.max(...result)-Math.min(...result)).toBeGreaterThan(100);
  expect(result.some((v,i)=>v>result[i-1])&&result.some((v,i)=>v<result[i-1])).toBe(true);
  await snap('camera');
  await click('暂停扫线');await expect(line).toHaveCSS('animation-play-state','paused');
  await click('线描对照');
  await page.getByRole('slider',{name:'实景与线描对照'}).press('Home');
  await click('相机取景');await expect(line).toHaveCSS('animation-play-state','paused');
  await click('继续扫线');await click('线描对照');
  await expect(btn('线描对照')).toHaveAttribute('aria-pressed','true');
  await close();
  await launch();
  await expect(btn('线描对照')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('slider',{name:'实景与线描对照'})).toBeVisible();
  await page.waitForTimeout(1600); await snap('drawing');
  await click('相机取景');
  await expect(btn('从取景框选择照片')).toBeVisible();
  const picker=page.waitForEvent('filechooser');
  await click('从取景框选择照片');
  await (await picker).setFiles(sample);
  await expect(page.getByAltText('上传的原图：near.jpg')).toBeVisible();
  await expect(btn('框选细节')).toBeVisible();
  await click('结束预览'); await click('确认结束');
  await expect(btn('相机取景')).toHaveAttribute('aria-pressed','true');
  pass('default camera sweep, pause/resume, drawing, preference after restart, real photo picker');
}

async function gallery() {
  step('Lingling positioning, archive, gallery, public case');
  await click('回到顶栏');
  await expect(page.locator('.ll-dock')).toHaveAttribute('data-docked','true');
  await click('出来走走');
  await expect(page.locator('.ll-dock .ll-full')).toBeVisible();
  await nav('数字档案');
  await expect(btn('放大对照')).toBeVisible();
  await click('放大对照');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await nav('祈年殿案例');
  const pano=page.getByAltText('北京天坛祈年殿未遮挡全景远景');
  await expect(pano).toBeVisible();
  await expect.poll(()=>pano.evaluate(img=>img.naturalWidth)).toBeGreaterThan(1000);
  await nav('听雨书院');
  await expect(page.getByRole('heading',{name:'听雨书院'})).toBeVisible();
  await page.getByRole('button',{name:/验收清单/}).click();
  await expect(page.getByRole('dialog',{name:'验收清单'})).toContainText('当前项目进度');
  await page.keyboard.press('Escape');
  await nav('3D 展厅');
  await expect(btn('恢复默认视角')).toBeVisible({timeout:35000});
  const figure=page.locator('.gallery-host model-viewer');
  await expect(figure).toBeVisible();
  const ref=await figure.elementHandle();
  // Direct only the destination dialog to the disposable directory. Keep real IPC, transfer and disk writes.
  const galleryFile=path.join(report,'exhibition.glb');
  await app.evaluate(({dialog},dest)=>{
    const original=dialog.showSaveDialog;
    dialog.showSaveDialog=async()=>{
      dialog.showSaveDialog=original;
      return {filePath:dest,canceled:false};
    };
  },galleryFile);
  const download=page.locator('.hall-download').first();
  const expected=await download.evaluate(async a=>{
    const r=await fetch(a.href);
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
  });
  await download.click();
  await expect.poll(()=>fs.existsSync(galleryFile)?createHash('sha256').update(fs.readFileSync(galleryFile)).digest('hex'):null,
    {timeout:24000}).toBe(expected);
  expect(fs.readFileSync(galleryFile).toString('ascii',0,4)).toBe('glTF');
  pass('public case, school checklist and desktop Save As with byte-identical GLB');
  await nav('数字档案');await expect(figure).toBeHidden();
  await nav('3D 展厅');await expect(figure).toBeVisible();
  expect(await figure.evaluate((node,old)=>node===old,ref)).toBe(true);
  await nav('照片会勘');
  await expect(btn('相机取景')).toHaveAttribute('aria-pressed','true');
  pass('Lingling dock and roam, archive comparison, gallery and model retained across tabs');
}

async function saveFiles(checks) {
  step('native download links');
  const downloads=page.locator('.ac-downloads a');
  for (let i=0;i<4;i++) {
    const dest=path.join(report,'output-'+i);
    await app.evaluate(({BrowserWindow},dest)=>{
      const win=BrowserWindow.getAllWindows()[0];
      win.webContents.session.once('will-download',(_event,item)=>{ item.setSavePath(dest); });
    },dest);
    await downloads.nth(i).click();
    await expect.poll(()=>{
      if(!fs.existsSync(dest))return null;
      return createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
    },{timeout:16000}).toBe(checks[i].sha);
  }
  pass('four real delivery links saved with matching file hashes');
}

async function importProject() {
  await nav('Agent 协作中心');
  await expect(page.getByLabel('本机配对码')).toHaveCount(0);
  await page.locator('.ac input[type=file]').setInputFiles(sample);
  await expect(page.locator('.ac-board')).toBeVisible();
  return api('/state');
}

async function withoutModeler() {
  step('workbench without Blender');
  const info=await importProject();
  for (const id of ['blender', 'inspector']) {
    expect(info.agents.find(a=>a.id===id)?.available).toBe(false);
  }
  await click('新建任务');
  await expect(page.getByText('未检测到 Blender，请检查安装后重新探测。')).toBeVisible();
  await expect(btn('创建并运行')).toBeDisabled();
  await click('保存草稿');
  await expect(status()).toHaveText('草稿');
  await expect(btn('运行')).toBeDisabled();
  await snap('without-blender');
  pass('missing Blender identified, run disabled, draft preserved');
  await click('新建任务');
  await page.getByRole('combobox',{name:'任务类型'}).selectOption('advice');
  await click('创建并运行');
  await expect(status()).toHaveText('已完成');
  const updated=await api('/state');
  const advice=updated.tasks.find(t=>t.draft.kind==='advice');
  expect(advice.result.status).toBe('建议草稿，待人工复核');
  expect(advice.result.uncertainty).toContain('须现场复核');
  expect(updated.versions).toHaveLength(0);
  pass('local advice still works and requires human review');
}

async function model() {
  step('create project and evidence selection');
  const info=await importProject();
  const blender=info.agents.find(a=>a.id==='blender');
  if(!blender?.available) throw Error('Blender unavailable: '+blender?.detail);
  console.log(blender.detail);
  await page.locator('.ac-reference').click();
  await click('新增选区');
  await page.getByLabel('选区名称').fill('斗拱现场');
  await page.getByLabel('左（%）').fill('30');
  await click('保存并选用');
  await expect(page.locator('.ac-reference')).toContainText('斗拱现场');
  pass('public photo and region stored in new profile');
  step('draft, pause, resume, real Blender model');
  await click('新建任务');
  await page.getByLabel('任务名称').fill('桌面斗拱复验');
  await page.getByRole('combobox',{name:'构件',exact:true}).selectOption('dougong');
  await page.getByLabel('追加独立质检').check();
  await click('保存草稿');await expect(status()).toHaveText('草稿');
  await click('编辑');await page.getByLabel('任务名称').fill('桌面斗拱复验 V1');await click('保存更改');
  await expect(page.locator('.ac-task-title')).toContainText('桌面斗拱复验 V1');
  await click('运行'); await click('暂停');await expect(status()).toHaveText('已暂停');
  await click('恢复');
  await expect.poll(async()=> {
    const s=await api('/state'), task=s.tasks[0];
    if(task.status==='failed')throw Error('Local worker: '+task.error);
    return task.status;
  },{timeout:150000,intervals:[800,1200,1900]}).toBe('completed');
  await expect(status()).toHaveText('已完成',{timeout:15000});
  await expect(page.locator('.ac-model[data-ready=true]')).toBeVisible({timeout:23000});
  const first=await api('/state');
  expect(first.tasks[0].result.inspection.passed).toBe(true);
  expect(first.versions[0].decision).toBe('pending');
  await click('侧面'); await expect(btn('侧面')).toHaveAttribute('aria-pressed','true');
  await page.waitForTimeout(1100); await snap('model');
  await click('审阅与下载');
  const files=page.locator('.ac-downloads a');
  await expect(files).toHaveCount(4);
  const checks=await files.evaluateAll(async links=>Promise.all(links.map(async link=>{
    const r=await fetch(link.href);
    const data=new Uint8Array(await r.arrayBuffer());
    const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
    return {status:r.status,n:data.length,sha:h};
  })));
  for(const row of checks) {expect(row.status).toBe(200);expect(row.n).toBeGreaterThan(100);}
  const out=path.join(profile,'local-workbench/agent-center/objects',pid,first.versions[0].id);
  for(const name of ['model.glb','model.blend','preview.png','quality.json']){
    const data=fs.readFileSync(path.join(out,name));
    const hash=createHash('sha256').update(data).digest('hex');
    expect(checks.some(x=>x.sha===hash&&x.n===data.length)).toBe(true);
    if(name==='model.glb')expect(data.toString('ascii',0,4)).toEqual('glTF');
    console.log(name,data.length);
  }
  await snap('review');
  await saveFiles(checks);
  await click('采用此版本');await click('确认采用');
  await expect(page.locator('.ac-scene-content')).toContainText('已采用');
  pass('pause/resume, Blender, independent inspection, four verified files and adoption');
}

// Real MCP JSON-RPC over the installed stdio executable. The grant stays in memory.
async function withMcp(grant, fn) {
  const child=spawn(binary,['--mcp'],{cwd:report,windowsHide:true,stdio:['pipe','pipe','pipe'],
    env:{...env,GUJIAN_AGENT_TOKEN:grant.token,GUJIAN_AGENT_PORT:new URL(origin).port}});
  const ended=once(child,'exit');
  let id=0;
  const queue=new Map();
  const lines=createInterface({input:child.stdout});
  lines.on('line',line=>{
    const item=JSON.parse(line);
    if(queue.has(item.id)) queue.get(item.id)(item);
  });
  child.stderr.resume();
  async function request(method,params) {
    const key=++id;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{queue.delete(key);reject(Error('MCP timeout '+method));},25000);
      queue.set(key,message=>{
        queue.delete(key);clearTimeout(timer);
        if(message.error)reject(Error('MCP error '+method));
        else resolve(message.result);
      });
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id:key,params})+'\n');
    });
  }
  try {
    await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'desktop-qa',version:'1'}});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const tools=await request('tools/list',{});
    expect(tools.tools.map(t=>t.name)).toContain('control_workbench');
    async function call(name,args={},denied=false) {
      const result=await request('tools/call',{name,arguments:args});
      if(Boolean(result.isError)!==denied)throw Error('MCP status mismatch '+name);
      return result.structuredContent;
    }
    await fn(call,request);
  }finally{
    child.stdin.end();
    const watchdog=setTimeout(()=>child.kill(),7500);
    const [code]=await ended;
    clearTimeout(watchdog);
    expect(code).toBe(0);
  }
}
async function remote() {
  step('desktop MCP guide, permissions, page control and revocation');
  const region=await page.evaluate(async pid=>{
    const r=await fetch('/api/detail-photos/'+pid+'/regions',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({key:crypto.randomUUID(),name:'近景斗拱',box:{left:.2,top:.26,right:.53,bottom:.61}})});
    return (await r.json()).number;
  },pid);
  expect(region).toBe(2);
  await click('连接与授权');await click('新建授权');
  await page.getByLabel('接入方名称').fill('桌面只读与接管验收');
  await page.locator('input[value=workbench]').check();
  await click('生成访问令牌');
  const dialog=page.getByRole('dialog',{name:'接入令牌仅显示一次'});
  await expect(dialog).toContainText('--mcp');
  await expect(dialog).toContainText(new URL(origin).port);
  const token=await dialog.locator('input[type=password]').inputValue();
  await click('完成');
  const grant=(await api('/state')).grants.find(g=>g.label==='桌面只读与接管验收');
  await page.goto(origin+'/?photo='+pid+'&region=1');
  await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region','1');
  await withMcp({token}, async (call,request)=>{
    const guide=await call('read_agent_guide');
    const resource=await request('resources/read',{uri:'gujian://guide/AGENTS.md'});
    expect(resource.contents[0].text).toBe(guide.markdown);
    expect(guide.markdown).toBe(fs.readFileSync(path.join(assets,'AGENTS.md'),'utf8'));
    expect((await call('project_context')).project.id).toBe(pid);
    await call('read_photo',{region:1},true);
    expect((await call('list_workbenches')).workbenches).toHaveLength(0);
    const dock=page.locator('dialog.wb-dock[open]');
    await click('调用 Agent');
    await dock.getByRole('button',{name:'本页接管',exact:true}).click();
    await dock.getByRole('button',{name:'允许本页接管'}).click();
    const live=page.locator('.wb-live[data-active=true]');
    await expect(live).toBeVisible();
    await expect.poll(async()=>(await call('list_workbenches')).workbenches.length).toBe(1);
    const session_id=(await call('list_workbenches')).workbenches[0].session_id;
    const command=await call('control_workbench',{session_id,action:'focus_region',region:2});
    await expect.poll(async()=>(await call('get_workbench_command',{command_id:command.command_id})).status,{timeout:17000}).toBe('succeeded');
    await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region','2');
    await snap('takeover');await click('停止接管');await expect(live).toHaveCount(0);
    await expect.poll(async()=>(await call('list_workbenches')).workbenches.length).toBe(0);
    await api('/grants/'+grant.id+'/revoke',{});
    await call('project_context',{},true);
  });
  pass('MCP resource, read grant, scope rejection, takeover from region 1 to 2, stop, revoke');
}

async function handoff() {
  step('Lingling delegates from the controlled selection');
  const dock=page.locator('dialog.wb-dock[open]');
  const instruction='让 Agent 帮我给这个选区建一个斗拱模型';
  await click('打开灵灵助手');
  const chat=page.getByRole('dialog',{name:'灵灵助手'});
  const input=chat.getByLabel('询问灵灵');
  await input.fill(instruction);await input.press('Enter');
  await expect(dock.locator('.wb-note')).toContainText(instruction);
  await dock.getByRole('button',{name:'核对任务与执行方'}).click();
  const editor=page.getByRole('dialog',{name:'新建任务'});
  await expect(editor.getByLabel('任务类型')).toHaveValue('model');
  await expect(editor.getByRole('combobox',{name:'构件',exact:true})).toHaveValue('dougong');
  await expect(editor.getByRole('combobox',{name:/证据范围/})).toHaveValue('2');
  await expect(editor.getByLabel('分派给')).toHaveValue('blender');
  await editor.getByLabel('任务名称').fill('灵灵委托第二版');
  await snap('lingling');
  await editor.getByRole('button',{name:'创建并运行',exact:true}).click();
  await expect(dock.locator('[data-wb-task]')).toContainText('灵灵委托第二版');
  await expect(dock.locator('[data-wb-task] .ac-tag')).toHaveText('已完成',{timeout:150000});
  await dock.getByRole('link',{name:'打开协作中心'}).click();
  await expect(page.locator('.ac-board')).toBeVisible();
  const state=await api('/state');
  expect(state.versions.length).toBe(2);
  const older=state.versions.find(v=>v.number===1);
  const second=state.versions.find(v=>v.number===2);
  expect(older.decision).toBe('adopted');expect(second.decision).toBe('pending');
  await page.locator('.ac-film button').filter({hasText:'V2'}).first().click();
  await click('版本对比');await expect(page.locator('.ac-compare img')).toHaveCount(2);
  await page.waitForTimeout(720);await snap('comparison');
  await click('审阅与下载');await click('拒绝');await click('确认拒绝');
  await expect(page.locator('.ac-film [aria-pressed=true]')).toContainText('已拒绝');
  expect((await api('/state')).adopted).toBe(older.id);
  pass('Lingling handoff, V2 comparison and rejection, V1 adoption retained');
  step('cancel and restart');
  await click('新建任务');await page.getByLabel('任务名称').fill('中止核验');await click('创建并运行');
  await click('停止');await expect(status()).toHaveText('已停止');
  await click('费用与审计');await expect(page.locator('.ac-timeline')).toBeVisible();
  await click('协作工作台');
  await close(); await launch();
  await expect(page.locator('.ac-board')).toBeVisible();
  const restored=await api('/state');
  expect(restored.versions.length).toBe(2);
  expect(restored.adopted).toBe(older.id);
  expect(restored.versions.find(v=>v.id===second.id).decision).toBe('rejected');
  expect(restored.tasks.some(t=>t.status==='cancelled')).toBe(true);
  expect(restored.grants.every(g=>g.revoked)).toBe(true);
  await nav('数字档案');
  await expect(page.getByRole('link',{name:'继续会勘'}).first()).toBeVisible();
  await snap('archive');
  pass('cancel, audit, restore archive, models, review decisions and grants after restart');
}

async function main() {
  console.log('QA',report);
  try {
    step('launch and authenticate');
    await launch();
    if (withoutBlender) {
      await withoutModeler();
    } else {
      await camera();
      await gallery();
      await model();
      await remote();
      await handoff();
    }
    await close();
    expect(errors).toEqual([]);
    fs.writeFileSync(path.join(report,'verified.json'),JSON.stringify({version,results},null,2));
    console.log('Desktop checks passed',results.length);
  }catch(e){
    console.error('FAILED', current, String(e.message).slice(0,540));
    if(page&&!page.isClosed())await snap('failure').catch(()=>{});
    process.exitCode=1;
  }finally{await close().catch(()=>{});}
}
main().catch(()=>{console.error('desktop verification aborted');process.exitCode=1;});
