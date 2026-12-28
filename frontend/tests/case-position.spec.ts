import {expect, test} from '@playwright/test';

const cases = [
  ['qinian', '原案例 V2', 1440, 900, 2527],
  ['retake-clear', '清晰补图 V2', 320, 640, 2528],
  ['retake-blur', '模糊补图 V3', 390, 844, 2527],
] as const;

for (const [id, name, width, height, right] of cases) {
  test(name + ' · 实际两图本机核对，遮挡或参照不足时保留原框', async ({page, baseURL}) => {
    const unexpected: string[] = [];
    page.on('pageerror', e => unexpected.push(e.message));
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== baseURL || request.method() !== 'GET' ||
        (url.pathname.startsWith('/api/') && url.pathname !== '/api/agent/instance')) {
        unexpected.push(request.method() + ' ' + url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.setViewportSize({width, height});
    await page.goto('/?case=' + id);
    const open = page.getByRole('button', {name: '核对位置', exact: true});
    await open.click();
    const dialog = page.getByRole('dialog', {name: '核对位置 · ' + name});
    const coordinates = dialog.locator('.pixel-box summary');
    const stored = '1458 / 251 / ' + right + ' / 835';
    await expect(dialog.getByRole('button', {name: '关闭位置核对'})).toBeFocused();
    await expect(coordinates).toContainText(stored);
    for (const alt of ['原片所选部位', '补图待核部位']) {
      await expect(dialog.getByAltText(alt)).toBeInViewport({ratio: .95});
    }
    expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1 &&
      document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const expand = dialog.getByRole('button', {name: '放大对照', exact: true});
    await expand.click();
    await expect(page.getByRole('dialog', {name: '放大对照两个选区'}).getByRole('img')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(expand).toBeFocused();
    await dialog.getByRole('button', {name: '按前图找位'}).click();
    await expect(dialog.locator('.locate-help')).toContainText(id === 'qinian' ? '没有足够相似的局部' : '画面缺少可比的轮廓');
    const decision = dialog.getByRole('group', {name: '同一处确认'});
    const register = dialog.getByRole('button', {name: '用两张原片校准'});
    const fill = dialog.getByRole('button', {name: '试填参考位'});
    if (id === 'qinian') {
      await register.click();
      await dialog.getByRole('button', {name: '停止校准'}).click();
      await expect(fill).toHaveCount(0);
      await expect(coordinates).toContainText(stored);
    }
    await register.click();
    if (id === 'qinian') {
      await expect(dialog.locator('.calibrate')).toContainText('双向匹配点', {timeout: 26000});
      await expect(coordinates).toContainText(stored);
      const projected = dialog.getByRole('img', {name: '补图上的虚线参考框'});
      await expect(projected.locator('circle')).toHaveCount(4);
      const box = await projected.locator('rect').last().evaluate(rect => {
        const x=Number(rect.getAttribute('x')),y=Number(rect.getAttribute('y'));
        return [x,y,x + Number(rect.getAttribute('width')),y + Number(rect.getAttribute('height'))];
      });
      // The archive includes more roof than the independent sign annotation.
      // The real estimate must cover the sign and must not copy the archive.
      expect(box[0]).toBeLessThanOrEqual(1748);
      expect(box[1]).toBeLessThanOrEqual(344);
      expect(box[2]).toBeGreaterThanOrEqual(2247);
      expect(box[3]).toBeGreaterThanOrEqual(775);
      expect(box.join(' / ')).not.toEqual(stored);
      await page.screenshot({path:test.info().outputPath('retake-calibrated.png')});
      await decision.getByRole('button', {name: '无法确认'}).click();
      await fill.click();
      await expect(coordinates).toContainText(box.join(' / '));
      await expect(dialog.locator('.retake-place')).toContainText('双向匹配点');
      await expect(decision.getByRole('button', {pressed: true})).toHaveCount(0);
      await dialog.getByRole('button', {name: '还原选框'}).click();
    } else {
      await expect(dialog.locator('.calibrate')).toContainText('暂不提供参考位', {timeout: 26000});
      await expect(dialog.getByRole('button', {name: /试填/})).toHaveCount(0);
    }
    await expect(coordinates).toContainText(stored);
    await expect(decision.getByRole('button', {pressed: true})).toHaveCount(0);
    await decision.getByRole('button', {name: '无法确认'}).click();
    await expect(decision.getByRole('button', {pressed: true})).toHaveText('无法确认');
    await coordinates.click();
    await dialog.getByRole('spinbutton').first().fill('1500');
    await dialog.getByRole('button', {name: '应用坐标'}).click();
    await expect(coordinates).toContainText('1500 /');
    await expect(decision.getByRole('button', {pressed: true})).toHaveCount(0);
    await dialog.getByRole('button', {name: '还原选框'}).click();
    await expect(coordinates).toContainText(stored);
    await decision.getByRole('button', {name: '同一处', exact: true}).click();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await open.click();
    await expect(dialog.getByText('存档选框')).toBeVisible();
    await expect(decision.getByRole('button', {pressed: true})).toHaveCount(0);
    await dialog.getByRole('button', {name: '关闭位置核对'}).click();
    await expect(open).toBeFocused();
    expect(unexpected).toEqual([]);
  });
}

test('模糊版中回查清晰 V2，拒绝错图，重试后仍使用所选版本', async ({page}) => {
  const record = await (await page.request.get('/examples/retake/retake-blur.json')).json();
  const [, clear, blur] = record.follow.versions;
  await page.goto('/?case=retake-blur');
  await page.getByRole('navigation', {name: '定位记录'}).getByRole('button', {name: '补图 V2'}).click();
  await expect(page.getByAltText('补拍照片', {exact: true})).toHaveAttribute('src', clear.images[1].original);
  const wrong = await page.request.get(blur.images[1].original);
  await page.route('**' + clear.images[1].original, route => route.fulfill({response: wrong}), {times: 1});
  await page.getByRole('button', {name: '核对位置', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: /清晰补图 V2/});
  await expect(dialog.getByRole('alert')).toContainText('无法核对本版照片和选区');
  await expect(dialog.locator('.retake-editor')).toHaveCount(0);
  await dialog.getByRole('button', {name: '重试'}).click();
  await expect(dialog.locator('.pixel-box summary')).toContainText(clear.images[1].pixels.join(' / '));
  await expect(dialog.getByAltText('原片所选部位')).toBeVisible();
});

test('工作台的整图参考位只供试填，更换照片会撤回旧建议', async ({page, baseURL}) => {
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), '隔离测试');
  const path = '/examples/qinian/';
  const {assets} = await (await page.request.get(path+'record.json')).json();
  const [wide,near] = assets;
  const bytes = async (url:string) => (await page.request.get(url)).body();
  const original = await bytes(path+wide.original);
  const second = await bytes(path+near.original);
  const sample = await (await page.request.get('/examples/retake/retake-clear.json')).json();
  const primary = {...sample.source,photo_id:wide.photo_id,original:path+wide.original,
    pixels:wide.pixels,crop:path+wide.crop,thumbnail:path+wide.crop};
  const version = {...sample.follow.versions[0],primary,images:[primary]};
  const pending = {id:'example-cross-view',mode:'补图',state:'待提交',base:1,spec:null,reason:'核对公开示例'};
  const entry = '/api/detail-photos/'+wide.photo_id;
  const unexpected:string[]=[];
  page.on('pageerror',e=>unexpected.push(e.message));
  // Only the archive API is simulated. All sampling, workers and UI actions
  // use the real application. Never connect to a local project or write a file.
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin!==baseURL || req.method()!=='GET') {
      unexpected.push(req.method()+' '+url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname===entry+'/original') return route.fulfill({contentType:'image/jpeg',body:original});
    if (url.pathname===entry+'/regions') return route.fulfill({json:[{
      photo_id:wide.photo_id,number:1,name:'正面上层匾额',box:primary.box,thumbnail:primary.crop,status:'example',
      survey:{...sample.survey,photo_id:wide.photo_id},notes:null,error:null,
    }]});
    if (url.pathname===entry+'/regions/1/followups') return route.fulfill({json:{versions:[version],requests:[pending]}});
    if (url.pathname==='/api/agent/instance') return route.fulfill({status:404,json:{}});
    return route.fulfill({json:[]});
  });
  await page.goto('/?photo='+wide.photo_id+'&region=1');
  const panel=page.locator('.follow-panel');
  const upload=panel.getByLabel('选择补充照片');
  const start=panel.getByRole('button',{name:'用两张原片校准'});
  const trial=panel.getByRole('button',{name:'试填参考位'});
  const submit=panel.getByRole('button',{name:'提交证据并更新判断'});
  const decision=panel.getByRole('group',{name:'同一处确认'});
  await upload.setInputFiles({name:near.original,mimeType:'image/jpeg',buffer:second});
  await start.click();
  await expect(panel.locator('.calibrate')).toContainText('双向匹配点',{timeout:26000});
  await expect(panel.locator('.retake-place')).toHaveCount(0);
  await trial.click();
  await expect(panel.locator('.retake-place')).toContainText('双向匹配点');
  await expect(decision.getByRole('button',{pressed:true})).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await decision.getByRole('button',{name:'同一处',exact:true}).click();
  await expect(submit).toBeEnabled();
  await upload.setInputFiles({name:'other.jpg',mimeType:'image/jpeg',buffer:await bytes('/examples/jintang/original.jpg')});
  await expect(panel.locator('.retake-place')).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'重看参考位'})).toHaveCount(0);
  await expect(decision.getByRole('button',{pressed:true})).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await start.click();
  await expect(panel.locator('.calibrate')).toContainText('暂不提供参考位',{timeout:26000});
  await expect(trial).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('模糊补图在本机从两版真实裁剪重新判断，框变更立即清空，未提交照片',async({page,baseURL})=>{
  const unexpected:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==baseURL||request.method()!=='GET'||
      (url.pathname.startsWith('/api/')&&url.pathname!=='/api/agent/instance')){
      unexpected.push(request.method()+' '+url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.setViewportSize({width:1440,height:980});
  await page.goto('/?case=retake-blur');
  await page.getByRole('button',{name:'核对位置',exact:true}).click();
  const dialog=page.locator('dialog.case-position');
  const review=dialog.locator('.case-quality');
  await review.getByRole('button',{name:'对照 V2 和 V3 画质'}).click();
  await expect(review.locator('.case-quality-line')).toHaveCount(2);
  await expect(review).toContainText('V2 补图');
  await expect(review).toContainText('V3 当前选框');
  await review.locator('summary').click();
  await expect(review).toContainText('cb0560d46e52');
  await expect(review).toContainText('4062aa0ea120');
  await expect(review).toContainText('1070 × 584');
  await expect(review).toContainText('1069 × 584');
  await expect(review).toContainText('capture-v1');
  await expect(review).toContainText('pair-v1');
  await review.screenshot({path:test.info().outputPath('quality-detail.png')});
  await review.locator('summary').click();
  await page.screenshot({path:test.info().outputPath('quality-in-place.png')});
  await page.setViewportSize({width:360,height:800});
  await review.scrollIntoViewIfNeeded();
  expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.screenshot({path:test.info().outputPath('quality-narrow.png')});
  await dialog.locator('.pixel-box summary').click();
  await dialog.getByRole('spinbutton').first().fill('1500');
  await dialog.getByRole('button',{name:'应用坐标'}).click();
  await expect(review.locator('.case-quality-line')).toHaveCount(0);
  await expect(review.getByRole('button',{name:'检查补图画质'})).toBeVisible();
  await expect(dialog.locator('.match-decide [aria-pressed=true]')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
