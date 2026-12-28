import {test, expect} from '@playwright/test';
import {pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';

test('现场复拍单 · 同部位图号、断网交接、备注保真与原件校验', async ({page,baseURL,browser}, info) => {
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), '仅加载本机测试站点');
  const replay = await (await page.request.get('/examples/retake/retake-clear.json')).json();
  const {source} = replay;
  const [first, second] = replay.follow.versions;
  const report = {
    photo_id:source.photo_id, generated:second.created, unknowns:['结构安全'],
    parts:[{region:1,name:'祈年殿匾额',version:2,
      evidence_history:[first,second],
      open:['教学校注 · 初图灰块为人工添加，补图中央可见金色字形。请对照图 2 和图 4 重查模型沿用的遮挡判断。'],
      supported:[],images:second.images,requests:[]}],
  };
  const path = '/api/detail-photos/' + source.photo_id;
  const data = await (await page.request.get(source.original)).body();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === path + '/original') return route.fulfill({contentType:'image/jpeg',body:data});
    if (url.pathname === path + '/report') return route.fulfill({json:report});
    if (url.pathname === path + '/regions') return route.fulfill({json:[{
      photo_id:source.photo_id,number:1,name:'祈年殿匾额',box:source.box,thumbnail:source.crop,status:'example',notes:null,error:null,
    }]});
    return url.pathname.startsWith('/api/') ? route.fulfill({json:[]}) : route.continue();
  });
  await page.goto('/?photo='+source.photo_id+'&report=1');
  const start = page.getByRole('button',{name:'导出现场复拍单'});
  await expect(start).toBeVisible();
  const download = page.waitForEvent('download');
  await start.click();
  const file = info.outputPath('field.html');
  await (await download).saveAs(file);
  const isolated = await browser.newPage({offline:true});
  const errors: string[] = [];
  isolated.on('request', req=>{if (/^https?:/.test(req.url())) errors.push(req.url());});
  isolated.on('pageerror', err=>errors.push(err.message));
  try {
    await isolated.goto(pathToFileURL(file).href);
    const article = isolated.locator('article');
    for (const text of ['已拍 0 / 2','教学校注','V2 图2','V2 图4','V1 拍摄建议', ...second.questions]) {
      await expect(article).toContainText(text);
    }
    await expect(article.locator('img')).toHaveCount(2);
    await isolated.evaluate(()=>Promise.all(Array.from(document.images, i=>i.decode())));
    for (const width of [1366,768,390,320]) {
      await isolated.setViewportSize({width,height:850});
      expect(await isolated.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width === 1366 || width === 390) await isolated.screenshot({path:info.outputPath(width+'.png'),fullPage:true});
    }
    const firstBox = isolated.getByLabel('R-01 已拍环境定位照');
    const ref = isolated.getByLabel('R-01 环境定位照编号');
    const detail = isolated.getByLabel('R-01 局部细节照编号');
    const bottom = isolated.locator('#save-bottom');
    const protectedDraft = () => isolated.evaluate(() =>
      !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
    expect(await protectedDraft()).toBe(false);
    await expect(bottom).toBeVisible();
    const filename = '001 & "002" <a>.jpg';
    const note = isolated.getByLabel('R-01 现场记录');
    const words = '\n\n照片 001 & 002\n</textarea><img src="https://invalid.test/a"><script>throw Error(0)</script>';
    await firstBox.check();
    expect(await protectedDraft()).toBe(true);
    await firstBox.uncheck();
    expect(await protectedDraft()).toBe(false);
    await firstBox.check();
    await expect(article).toContainText('拍摄勾选和照片编号不齐');
    await ref.fill(filename);
    await expect(article).not.toContainText('拍摄勾选和照片编号不齐');
    await detail.fill(' ' + filename.toUpperCase());
    await expect(article).toContainText('环境照与局部照编号相同');
    await expect(bottom).toBeEnabled();
    await detail.clear();
    await expect(article).not.toContainText('环境照与局部照编号相同');
    await note.fill(words);
    await expect(article).toContainText('已拍 1 / 2');
    await expect(isolated.locator('.save-bar')).toContainText('有未另存的记录');
    const draftJson = isolated.waitForEvent('download');
    await isolated.locator('#json').click();
    const exportName = (ext: string) => new RegExp('^现场复拍记录-'+source.photo_id.slice(0,12)+'-\\d{8}T\\d{6}Z-[0-9a-f]{8}\\.'+ext+'$');
    const firstName = (await draftJson).suggestedFilename();
    expect(firstName).toMatch(exportName('json'));
    expect(await protectedDraft()).toBe(true);
    const save = isolated.waitForEvent('download');
    await bottom.click();
    const copy = info.outputPath('copy.html');
    const saved = await save;
    expect(saved.suggestedFilename()).toMatch(exportName('html'));
    await saved.saveAs(copy);
    expect(await protectedDraft()).toBe(false);
    await expect(note).toHaveValue(words);
    await isolated.goto(pathToFileURL(copy).href);
    expect(await protectedDraft()).toBe(false);
    await expect(isolated.locator('#message')).toBeEmpty();
    await expect(firstBox).toBeChecked();
    await expect(ref).toHaveValue(filename);
    await expect(note).toHaveValue(words);
    await expect(isolated.locator('script')).toHaveCount(1);
    await expect(isolated.locator('img')).toHaveCount(2);
    const json = isolated.waitForEvent('download');
    await isolated.getByText('导出无图 JSON').click();
    const result = info.outputPath('record.json');
    const exported = await json;
    expect(exported.suggestedFilename()).toMatch(exportName('json'));
    expect(exported.suggestedFilename()).not.toEqual(firstName);
    await exported.saveAs(result);
    expect(JSON.parse(await readFile(result,'utf8'))).toEqual({
      schema:'gujian.field.v1', photo_id:source.photo_id, report_generated:second.created,
      records:[{region:1,version:2,evidence:expect.stringMatching(/^[a-f0-9]{64}$/),notes:words,shots:[{view:'context',taken:true,file:filename},{view:'detail',taken:false,file:''}]}],
    });
    await page.getByText('核对现场复拍记录',{exact:true}).click();
    const upload = page.getByLabel('读取复拍记录');
    const returned = page.locator('.field-return');
    await upload.setInputFiles(result);
    await expect(returned).toContainText('待补登记 1 项');
    await expect(returned).toContainText(filename);
    await expect(returned).toContainText(words);
    await expect(returned.locator('img,script')).toHaveCount(0);
    await returned.getByRole('button',{name:/对照 R-01/}).click();
    await expect(page.locator('#case-report [data-part="1"]')).toHaveAttribute('open','');
    const mismatch = JSON.parse(await readFile(result,'utf8'));
    mismatch.records[0].version++;
    await upload.setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(mismatch))});
    await expect(returned).toContainText('选区版本、图证或待核事项已变化');
    await expect(returned).not.toContainText(words);
    const batch = page.locator('.field-batch');
    await batch.locator('summary').click();
    const contents = await readFile(result);
    const selected = (name:string,buffer:Buffer)=>({name,buffer,mimeType:'application/json'});
    await batch.getByLabel('批量读取无图 JSON').setInputFiles([
      selected('A.json',contents), selected('B.json',contents),
      selected('旧版.json',Buffer.from(JSON.stringify(mismatch))), selected('损坏.json',Buffer.from('{bad')),
    ]);
    await expect(batch.getByRole('status')).toContainText('计入 1 份　内容相同 1 份　未通过 2 份');
    await expect(batch.getByRole('status')).toContainText('已登记 1 / 2');
    await expect(batch).toContainText('与第 1 份相同');
    await expect(batch).toContainText('选区版本、图证或待核事项已变化');
    await expect(batch).toContainText('无法读取记录');
    await batch.locator('details.field-file summary').click();
    await expect(batch).toContainText(words);
    await expect(batch.locator('img,script')).toHaveCount(0);
    await batch.getByRole('button',{name:'清除本批记录'}).click();
    await expect(batch.locator('.field-file')).toHaveCount(0);
    await isolated.getByLabel('R-01 已拍局部细节照').check();
    await expect(article).toContainText('已拍 2 / 2');
    expect(await protectedDraft()).toBe(true);
    const resaved = isolated.waitForEvent('download');
    await isolated.locator('#save').click();
    const third = info.outputPath('resaved.html');
    await (await resaved).saveAs(third);
    await isolated.goto(pathToFileURL(third).href);
    await expect(note).toHaveValue(words);
    await expect(article).toContainText('已拍 2 / 2');
    await isolated.emulateMedia({media:'print'});
    await expect(isolated.locator('.mirror')).toHaveText([filename,'',words]);
    await expect(isolated.locator('.toolbar')).toBeHidden();
    await expect(bottom).toBeHidden();
    await isolated.pdf({path:info.outputPath('copy.pdf'),preferCSSPageSize:true});
    expect(errors).toEqual([]);
  } finally { await isolated.close(); }
  await page.route('**'+path+'/original',route=>route.fulfill({contentType:'image/jpeg',body:Buffer.from('wrong')}));
  await start.click();
  await expect(page.getByText(/图版未能完整核验/)).toBeVisible();
});

