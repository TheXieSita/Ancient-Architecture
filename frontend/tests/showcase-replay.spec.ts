import {test,expect,type Page} from '@playwright/test';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {existsSync,readdirSync,readFileSync,realpathSync} from 'node:fs';

test.use({serviceWorkers:'block'});
const archive = JSON.parse(readFileSync(new URL('../public/examples/qinian/record.json',import.meta.url),'utf8'));

async function play(page:Page) {
  const steps=page.getByRole('navigation',{name:'回放步骤'});
  await expect(steps.getByRole('link')).toHaveCount(4);
  const current=steps.locator('[aria-current="step"]');
  await expect(current).toContainText('01');
  await expect(page.getByRole('heading',{name:'祈年殿正面匾额'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'看图员 · 初步观察'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'复核员 · 逐条复核'})).toBeVisible();
  for(const claim of archive.survey.observer.claims){
    const row=page.locator('.reading-row[aria-label="'+claim.id+' 初审与复核"]');
    const pair=row.locator('.reading-label b');
    await expect(pair).toHaveText([claim.id,claim.id]);
    await expect(row).toContainText(claim.text);
    const check=archive.survey.reviewer.checks.find((item:{claim_id:string})=>item.claim_id===claim.id);
    await expect(row).toContainText(check.basis);
    if((page.viewportSize()?.width ?? 0)>730){
      const tops=await pair.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));
      expect(Math.abs(tops[0]-tops[1])).toBeLessThan(2);
    }
  }
  await page.getByRole('button',{name:'复核定位'}).click();
  await page.getByRole('link',{name:'02 请求补图'}).click();
  await expect(current).toContainText('02');
  const originals=page.locator('.replay-image > img');
  await expect(originals).toHaveCount(2);
  const crops=page.locator('.replay-crop img');
  for(const [i,expected] of [[0,[519,232]],[1,[1069,584]]] as const){
    const asset=archive.assets[i];
    await expect(page.locator('.replay-notes').getByRole('link',{name:asset.credit})).toHaveAttribute('href',asset.source);
    await originals.nth(i).evaluate(async (img:HTMLImageElement)=>img.decode());
    await crops.nth(i).evaluate(async (img:HTMLImageElement)=>img.decode());
    expect(await crops.nth(i).evaluate((img:HTMLImageElement)=>[img.naturalWidth,img.naturalHeight])).toEqual(expected);
  }
  await page.getByRole('button',{name:'下一步 · 更新判断'}).click();
  await expect(current).toContainText('03');
  await expect(page.locator('.version-body')).toContainText('新证据');
  await page.getByRole('button',{name:'下一步 · 会勘报告'}).click();
  await expect(current).toContainText('04');
  await page.reload();
  await expect(current).toContainText('04');
  await expect(page.getByRole('heading',{name:'会勘报告 · 归档核对版'})).toBeVisible();
  await expect(page.locator('.report-body')).toContainText('三个竖排字形');
  await page.getByText('当时自动生成的报告（含误判）',{exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('link',{name:'下载本次完整记录'}).click();
  const saved=await download;
  expect(saved.suggestedFilename()).toBe('祈年殿会勘档案.json');
  const record=JSON.parse(readFileSync((await saved.path())!,'utf8'));
  expect(record.transport.map((c:{images:string[]})=>c.images.length)).toEqual([2,2,4]);
  expect(record.survey.reviewer.call_id).toBe('1c14d1b65b4a46af89e60cbb83a9b1e2');
  expect(record).toEqual(archive);
}

// Both sites are loopback-only. Only the canonical local host enables the
// workbench's optional collaboration probe. Neither site has a backend.
for(const [title,host] of [
  ['本机首页可打开示例回放，协作探测不可用时仍能返回工作台','127.0.0.1'],
  ['新浏览器仅用静态文件回放，不访问会话库和模型接口','127.0.0.2'],
] as const) test(title,async({page,context})=>{
  const dist=realpathSync(fileURLToPath(new URL('../dist/',import.meta.url)));
  const calls:string[]=[];
  // Downloads and in-flight module preloads can reach the server across a
  // navigation without hitting Playwright's route handler. Serve the same
  // allowlist in both cases. No filesystem path comes from an HTTP request.
  const recordPath='/examples/qinian/record.json';
  const assets=realpathSync(resolve(dist,'assets'));
  expect(assets.startsWith(dist+sep)).toBe(true);
  const files=new Map<string,{mime:string,bytes:Buffer}>();
  files.set(recordPath,{mime:'application/json',bytes:readFileSync(resolve(dist,'.'+recordPath))});
  // The first visit preloads this local GLB for the opening scene. API requests stay blocked.
  const openingModel='/examples/song-hall.glb';
  files.set(openingModel,{mime:'model/gltf-binary',bytes:readFileSync(resolve(dist,'.'+openingModel))});
  for(const entry of readdirSync(assets,{withFileTypes:true})){
    if(!entry.isFile() || !/^[\w.-]+\.(?:js|css)$/.test(entry.name))continue;
    files.set('/assets/'+entry.name,{
      mime:entry.name.endsWith('.css')?'text/css':'text/javascript',
      bytes:readFileSync(resolve(assets,entry.name)),
    });
  }
  const server=createServer((request,response)=>{
    const file=files.get(request.url??'');
    if(request.method==='GET' && file){
      response.writeHead(200,{'Content-Type':file.mime}).end(file.bytes);
      return;
    }
    calls.push(request.method+' '+request.url);
    response.writeHead(404).end();
  });
  server.listen(0,host);
  await once(server,'listening');
  try {
    const origin='http://'+host+':'+(server.address() as AddressInfo).port;
    await context.route('**/*',route=>{
      const req=route.request();
      const url=new URL(req.url());
      if(req.method()==='GET' && url.origin===origin){
        if(host==='127.0.0.1' && url.href===origin+'/api/agent/instance')return route.abort();
        if(!url.search && files.has(url.pathname))return route.continue();
        const path=url.pathname==='/'?'/index.html':url.pathname;
        if(!path.startsWith('/api/') && /^\/[\w./-]+\.(?:html|css|js|json|jpe?g|png|webp|svg|woff2?)$/i.test(path)){
          const file=resolve(dist,'.'+path);
          if(file.startsWith(dist+sep) && existsSync(file) && realpathSync(file).startsWith(dist+sep))
            return route.fulfill({path:file});
        }
      }
      calls.push(req.method()+' '+req.url());
      return route.abort();
    });
    await page.goto(origin+'/');
    await expect(page.getByRole('button',{name:'开始照片会勘',exact:true})).toBeVisible();
    await page.getByRole('link',{name:'打开示例回放'}).click();
    await play(page);
    expect(calls).toEqual([]);
    await page.getByRole('link',{name:'进入实时分析'}).click();
    await expect(page.getByLabel('选择现场照片')).toBeAttached();
    expect(calls).toEqual([]);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
async function checkOfflineHeader(page:Page){
  await expect(page.getByText('离线会勘档案',{exact:true})).toBeVisible();
  const header=page.locator('.mast');
  await expect(header.locator('.seal svg')).toBeVisible();
  await expect(header.locator('.brand-name')).toHaveText('古建修缮局');
  expect(await header.evaluate(el=>{
    const bar=el.getBoundingClientRect();
    return [...el.querySelectorAll('.seal svg,.brand-name,.offline-tag')].every(node=>{
      const box=node.getBoundingClientRect();
      return box.top>=bar.top && box.bottom<=bar.bottom && box.left>=0 && box.right<=innerWidth;
    });
  })).toBe(true);
}

test('单文件离线回放通过四步、刷新和导出',async({page,context})=>{
  test.skip(!process.env.OFFLINE_REPLAY,'先用 scripts/package_replay.py 生成单文件');
  const requests:string[]=[];
  const file=pathToFileURL(resolve(process.env.OFFLINE_REPLAY!)).href;
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{
    if(r.url().split('#')[0]!==file && !/^(blob|data):/.test(r.url()))requests.push(r.url());
  });
  await context.setOffline(true);
  await page.goto(file);
  await checkOfflineHeader(page);
  await expect(page.locator('script[src],link[rel="stylesheet"],link[rel="modulepreload"]')).toHaveCount(0);
  await expect(page.getByRole('link',{name:'进入实时分析'})).toHaveCount(0);
  const images=await page.evaluate(() => JSON.parse(document.getElementById('archive')!.textContent!).images);
  expect(Object.keys(images).sort()).toEqual(['near-crop.png','near.jpg','wide-crop.png','wide.jpg']);
  for(const item of archive.assets){
    for(const [name,digest] of [[item.original,item.photo_id],[item.crop,item.crop_sha256]]){
      expect(createHash('sha256').update(Buffer.from(images[name],'base64')).digest('hex')).toBe(digest);
    }
  }
  const warning = page.locator('.replay-reading').getByText('初审和复核保留模型原话。');
  await expect(warning).toBeInViewport();
  expect((await warning.boundingBox())!.y).toBeLessThan((await page.locator('.replay-reading .reading-row').first().boundingBox())!.y);
  await play(page);
  expect(requests).toEqual([]);
  await page.setViewportSize({width:390,height:844});
  await checkOfflineHeader(page);
  await page.getByRole('link',{name:'03 更新判断'}).click();
  await expect(page.locator('.version-body')).toBeVisible();
  await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
  const next = page.getByRole('link',{name:'继续 · 会勘报告'});
  await expect(next).toBeInViewport();
  await next.click();
  await expect(page.getByRole('heading',{name:'会勘报告 · 归档核对版'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});
