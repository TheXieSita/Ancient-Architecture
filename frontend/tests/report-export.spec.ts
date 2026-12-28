import {pathToFileURL} from 'node:url';
import {test,expect,type Page,type TestInfo} from '@playwright/test';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

async function verifyOffline(page: Page, info: TestInfo, name: string, plates: number, words: string[]) {
  const download = page.waitForEvent('download',{timeout:12000});
  await page.getByRole('button',{name:'导出离线图文 HTML'}).click();
  const file = info.outputPath(name+'.html');
  await (await download).saveAs(file);
  const isolated = await page.context().browser()!.newPage({offline:true,viewport:{width:390,height:844}});
  const network: string[] = [];
  isolated.on('request',req=>{if (/^https?:/.test(req.url())) network.push(req.url());});
  try {
    await isolated.goto(pathToFileURL(file).href);
    for (const word of words) await expect(isolated.locator('article')).toContainText(word);
    await expect(isolated.locator('img')).toHaveCount(plates);
    expect(await isolated.evaluate(()=>Array.from(document.images).every(i=>i.src.startsWith('data:image/jpeg;') && i.naturalWidth>0))).toBe(true);
    expect(await isolated.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(isolated.locator('script,iframe,form,a')).toHaveCount(0);
    expect(network).toEqual([]);
    await isolated.screenshot({path:info.outputPath(name+'-mobile.png'),fullPage:true});
  } finally {await isolated.close();}
}

test('未配置视觉模型时可直达设置，浏览器返回后保留已选原图和重试入口', async ({page,baseURL}) => {
  const root = process.env.GUJIAN_AGENT_TEST_ROOT;
  test.skip(process.env.GUJIAN_E2E_ISOLATED !== '1' || !root || baseURL !== process.env.BASE_URL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), '只向独立空配置测试服务提交公开示例图。');
  const instance = (await readFile(join(root!, 'instance.txt'), 'utf8')).trim();
  const identity = await page.request.get('/api/agent/instance', {maxRedirects:0});
  await expect(identity).toBeOK();
  expect(await identity.json()).toMatchObject({integrated:true, instance, port:Number(new URL(baseURL!).port)});
  const config = await page.request.get('/api/provider-settings', {maxRedirects:0});
  await expect(config).toBeOK();
  expect(await config.json()).toMatchObject({'视觉复核':{configured:false}, '文字会商':{configured:false}});
  const name = 'cb0560d46e5200cf4547.jpg';
  const sample = await page.request.get('/examples/retake/' + name, {maxRedirects:0});
  await expect(sample).toBeOK();
  const writes: string[] = [];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (request.method() !== 'GET') {
      writes.push(request.method() + ' ' + url.pathname);
      if (writes.length !== 1 || writes[0] !== 'POST /api/observations') return route.abort();
    }
    return route.continue();
  });
  await page.goto('/');
  await page.getByLabel('选择现场照片').setInputFiles({name, mimeType:'image/jpeg', buffer:await sample.body()});
  const original = page.getByAltText('上传的原图：' + name, {exact:true});
  await expect(original).toBeVisible();
  const source = await original.getAttribute('src');
  expect(source).toMatch(/^blob:/);
  const response = page.waitForResponse(r => r.url() === baseURL + '/api/observations');
  await page.getByRole('button', {name:'开始观察', exact:true}).click();
  expect((await response).status()).toBe(503);
  const notice = page.getByRole('alert').filter({hasText:'尚未设置视觉模型'});
  await expect(notice).toContainText('已选照片会保留');
  await expect(notice.getByRole('link', {name:'免密钥体验'})).toHaveAttribute('href','/?story=qinian');
  await notice.getByRole('link', {name:'设置视觉模型'}).click();
  await expect(page).toHaveURL(/settings=vision/);
  const vision = page.getByRole('navigation', {name:'服务设置分组'}).getByRole('button', {name:/视觉复核/});
  await expect(vision).toHaveAttribute('aria-pressed','true');
  await expect(vision).toContainText('待配置');
  const check = page.getByRole('button',{name:'模型连接体检'});
  await expect(check).toBeVisible();
  await page.route('**/api/provider-settings/probe',async route=>{
    expect(route.request().postDataJSON()).toEqual({group:'视觉复核'});
    expect(route.request().headers()['x-workbench-settings']).toBe('1');
    await route.fulfill({json:{http:200,message:'仅验证目录访问，未测试推理。'}});
  });
  await check.click();
  await expect(page.getByText(/HTTP 200 · 仅验证目录访问/)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(baseURL + '/');
  await expect(original).toBeVisible();
  await expect(original).toHaveAttribute('src', source!);
  await expect.poll(() => original.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.photo-meta strong')).toHaveText(name);
  await expect(page.getByRole('button', {name:'重试观察', exact:true})).toBeEnabled();
  expect(writes).toEqual(['POST /api/observations']);
});

test('隔离工作台保存真实选区，导出 Markdown 与 A4 图文报告', async ({page,baseURL}, info) => {
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),
    '会写入测试照片，仅在明确使用专用测试库时开启。');
  const bytes = await (await page.request.get('/examples/retake/cb0560d46e5200cf4547.jpg')).body();
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = '/api/detail-photos/' + hash;
  expect((await page.request.put(path,{headers:{'Content-Type':'image/jpeg'},data:bytes})).ok()).toBeTruthy();
  const region = await page.request.post(path+'/regions',{data:{name:'匾额中央', key:randomUUID(),
    box:{left:.37,top:.12,right:.61,bottom:.37}}});
  expect(region.ok()).toBeTruthy();
  await page.goto('/?photo='+hash+'&report=1');
  await expect(page.getByRole('button',{name:'导出报告 JSON'})).toBeVisible();
  await verifyOffline(page, info, 'single', 2, [hash,'匾额中央','待观察','复核人']);
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'导出 Markdown'}).click();
  const saved = await download;
  const file = info.outputPath('report.md');
  await saved.saveAs(file);
  const markdown = await readFile(file,'utf8');
  for(const expected of [hash,'匾额中央','待观察','持续未知','复核人']) expect(markdown).toContain(expected);
  await page.evaluate(()=>{window.print=()=>{document.body.dataset.print='ready';};});
  await page.getByRole('button',{name:'打印 / 另存为 PDF'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-print','ready');
  await page.emulateMedia({media:'print'});
  await expect(page.locator('#root')).toBeHidden();
  await expect(page.locator('.survey-paper')).toBeVisible();
  expect(await page.locator('.survey-paper img').evaluateAll(images => images.length >= 2 &&
    images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const pdf = await page.pdf({path:info.outputPath('report.pdf'),preferCSSPageSize:true,printBackground:true});
  expect(pdf.length).toBeGreaterThan(10000);
  await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('.survey-paper')).toHaveCount(0);
});

test('存档回放的多版长报告保留角色、补拍照片、原话与未决项', async ({page}, info) => {
  const replay = await (await page.request.get('/examples/retake/retake-clear.json')).json();
  const source = replay.source;
  const path = '/api/detail-photos/' + source.photo_id;
  const [first, second] = replay.follow.versions;
  const answer = second.items.find((item: {id: string}) => item.id === 'F1');
  const report = {
    photo_id:source.photo_id, generated:second.created, unknowns:['结构安全','内部状态'],
    parts:[{region:1,name:'祈年殿匾额 · 历史回放',version:2,
      evidence_history:[{...first,claims:first.observer.claims},second],
      open:['教学校注 · 灰块由人工添加。清晰补图中匾额中央可见字形，复核员仍沿用旧图遮挡判断。请对图重查，不采作现场事实。'],supported:[],images:second.images,requests:[]}],
  };
  const data = await (await page.request.get(source.original)).body();
  await page.route('**'+path+'/original',route=>route.fulfill({contentType:'image/jpeg',body:data}));
  await page.route('**'+path+'/regions',route=>route.fulfill({json:[{
    photo_id:source.photo_id,number:1,name:'祈年殿匾额',box:source.box,thumbnail:source.crop,status:'example',notes:null,error:null,
  }]}));
  await page.route('**'+path+'/report',route=>route.fulfill({json:report}));
  await page.goto('/?photo='+source.photo_id+'&report=1');
  await verifyOffline(page, info, 'history', 4, ['看图员','复核员','V1','V2',second.images[1].photo_id,answer.reason,'待核实清单','教学校注']);
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'导出 Markdown'}).click();
  const saved = await download;
  const file = info.outputPath('history.md');
  await saved.saveAs(file);
  const md = await readFile(file, 'utf8');
  for (const part of ['看图员','复核员','V1','V2',second.images[1].photo_id,answer.reason,'待核实清单']) {
    expect(md).toContain(part);
  }
  await page.evaluate(()=>{window.print=()=>{document.body.dataset.print='ready';};});
  await page.getByRole('button',{name:'打印 / 另存为 PDF'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-print','ready');
  await page.emulateMedia({media:'print'});
  await expect(page.locator('.survey-paper')).toContainText(answer.evidence);
  await expect(page.locator('.survey-paper img')).toHaveCount(4);
  await expect(page.locator('#root')).toBeHidden();
  await page.pdf({path:info.outputPath('history.pdf'),preferCSSPageSize:true,printBackground:true});
  await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  await page.route('**'+path+'/original',route=>route.fulfill({contentType:'image/jpeg',body:Buffer.from('wrong')}));
  await page.getByRole('button',{name:'导出离线图文 HTML'}).click();
  await expect(page.getByText(/图版未能完整核验/)).toBeVisible();
});
