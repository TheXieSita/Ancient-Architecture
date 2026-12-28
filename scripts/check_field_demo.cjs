// node scripts/check_field_demo.cjs [现场复拍单.html] [核对复拍记录.html]
// No backend. Use an installed Edge, or set GUJIAN_BROWSER=headless-shell for Playwright Chromium.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium, expect} = require('../frontend/node_modules/@playwright/test');
const sample = require('../frontend/public/examples/retake/retake-clear.json');

const folder = path.resolve(__dirname, '../work/round3');
const file = (arg, name) => pathToFileURL(path.resolve(arg || path.join(folder, name))).href;
const sheet = file(process.argv[2], '现场复拍单-批量版.html');
const reader = file(process.argv[3], '核对复拍记录.html');
const upload = buffer => ({name:'现场复拍记录.json', mimeType:'application/json', buffer});
const urls = [sheet, reader];

async function check() {
  const browser = await chromium.launch({headless:true, args:['--disable-background-networking'],
    ...(process.env.GUJIAN_BROWSER === 'headless-shell' ? {} : {channel:'msedge'})});
  try {
    const ctx = await browser.newContext({offline:true, serviceWorkers:'block', acceptDownloads:true});
    ctx.setDefaultTimeout(6000);
    const errors = [];
    ctx.on('request', r => {
      if (!urls.includes(r.url()) && !/^(data|blob):/.test(r.url())) errors.push('意外请求 ' + r.url().slice(0,80));
    });
    ctx.on('page', p => {
      p.on('pageerror', error => errors.push(error.message));
      p.on('console', msg => {if (msg.type()==='error') errors.push(msg.text().slice(0,150));});
    });
    await ctx.route(/^https?:/i, r => r.abort());
    const form = await ctx.newPage();
    await form.goto(sheet);
    const memo = '\n\n外檐东侧\n</textarea><img src="https://invalid.test/a"><script>throw Error(1)</script>';
    const id = 'A'.repeat(92) + '<b>01</b>.jpg';
    await form.getByLabel('R-01 已拍环境定位照').check();
    await form.getByLabel('R-01 环境定位照编号').fill(id);
    await form.getByLabel('R-01 现场记录').fill(memo);
    const [download] = await Promise.all([form.waitForEvent('download'), form.locator('#json').click()]);
    const exportName = ext => new RegExp('^现场复拍记录-' + sample.source.photo_id.slice(0,12)
      + '-\\d{8}T\\d{6}Z-[0-9a-f]{8}\\.' + ext + '$');
    assert.match(download.suggestedFilename(), exportName('json'));
    const bytes = await readFile(await download.path());
    const receipt = JSON.parse(bytes.toString('utf8'));
    assert.equal(receipt.photo_id, sample.source.photo_id);
    assert.equal(receipt.records[0].notes, memo);
    assert.doesNotMatch(bytes.toString('utf8'), /data:image\//);
    const [copy] = await Promise.all([form.waitForEvent('download'),form.locator('#save').click()]);
    assert.match(copy.suggestedFilename(),exportName('html'));
    const [repeated] = await Promise.all([form.waitForEvent('download'),form.locator('#json').click()]);
    assert.match(repeated.suggestedFilename(),exportName('json'));
    assert.notEqual(repeated.suggestedFilename(),download.suggestedFilename());
    assert.deepEqual(await readFile(await repeated.path()),bytes);
    await form.close();

    const page = await ctx.newPage();
    await page.goto(reader);
    const pane = page.locator('.field-return');
    const input = pane.getByLabel('读取复拍记录');
    const compare = page.locator('#case-report [data-part="1"]');
    await expect(input).toBeVisible();
    await expect(pane.locator('section')).toHaveCount(0);
    await expect(page.locator('.note')).toContainText('初图灰块为人工添加');
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'none'/);
    await input.setInputFiles(upload(bytes));
    await expect(pane.locator('summary')).toContainText('已登记 1 / 2');
    await expect(pane.getByRole('status')).toContainText('待补登记 1 项');
    await expect(pane).toContainText('待补拍');
    await expect(pane).toContainText(id);
    assert.equal(await pane.locator('.field-memo').textContent(), '现场记录　'+memo);
    await expect(pane.locator('img,script,iframe,link,object')).toHaveCount(0);

    await expect(compare).not.toHaveAttribute('open','');
    await pane.getByRole('button',{name:/对照 R-01/}).click();
    await expect(compare).toHaveAttribute('open','');
    await expect(compare.locator('summary')).toBeFocused();
    await expect(compare.locator('summary')).toBeInViewport();
    await page.evaluate(()=>Promise.all(Array.from(document.images, img=>img.decode())));
    const gallery = await page.locator('img').evaluateAll(imgs => imgs.map(img=>
      ({src:img.src, width:img.naturalWidth, height:img.naturalHeight})));
    assert.equal(gallery.length,4);
    const version = sample.follow.versions[1];
    for (const [n,i] of [1,3,0,2].entries()) { // crops first, then full frames
      const img = gallery[n];
      assert.match(img.src, /^data:image\/(jpeg|png);base64,/);
      const actual = createHash('sha256').update(Buffer.from(img.src.split(',')[1],'base64')).digest('hex');
      assert.equal(actual, version.image_sha256[i]);
      const [left,top,right,bottom] = version.images[i>>1].pixels;
      const expected = i%2 ? [right-left,bottom-top] : i===0 ? [3000,2000] : [3888,2592];
      assert.deepEqual([img.width,img.height], expected);
    }
    for (const width of [1366,768,390,320]) {
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      for (let i=0;i<2;i++) {
        const scene = compare.locator('.scene').nth(i);
        const bounds = await scene.boundingBox(), frame = await scene.locator('.frame').boundingBox();
        const [x,y,r,b] = version.images[i].pixels;
        const {width:w,height:h} = gallery[i+2];
        for (const [actual,expected] of [[frame.x-bounds.x,x*bounds.width/w],[frame.y-bounds.y,y*bounds.height/h],
          [frame.width,(r-x)*bounds.width/w],[frame.height,(b-y)*bounds.height/h]]) assert.ok(Math.abs(actual-expected)<1);
      }
    }
    await page.getByLabel('标出裁剪位置').uncheck();
    await expect(compare.locator('.frame').first()).toBeHidden();
    await pane.getByRole('button',{name:'清除本页记录'}).click();
    await expect(pane.locator('section')).toHaveCount(0);
    await expect(pane).not.toContainText(memo);

    const variant = mutate => {
      const data = structuredClone(receipt);
      mutate(data, data.records[0]);
      return upload(Buffer.from(JSON.stringify(data)));
    };
    await input.setInputFiles(variant((_,r)=>{r.shots[0].file=''; r.shots[1].file='B02.jpg';}));
    await expect(pane).toContainText('已勾选，缺编号');
    await expect(pane).toContainText('有编号，未勾选');
    await expect(pane).toContainText('待补登记 2 项');
    await input.setInputFiles(variant((_,r)=>{r.shots[1].taken=true; r.shots[1].file='B02.jpg';}));
    await expect(pane).toContainText('待补登记 0 项');
    const cases = [
      [variant(d=>{d.photo_id='0'.repeat(64);}), '另一张主照片'],
      [variant((_,r)=>r.version++), '选区版本'],
      [variant((_,r)=>{r.evidence='0'.repeat(64);}), '待核事项已变化'],
      [variant((_,r)=>r.region++), '选区已变更'],
      [variant((_,r)=>r.shots.reverse()), '拍摄类型不匹配'],
      [variant((_,r)=>{r.notes='长'.repeat(1201);}), '长度不符'],
      [upload(Buffer.from('{bad')), '无法读取记录'],
      [upload(Buffer.alloc(2*1024*1024+1)), '超过 2 MiB'],
    ];
    for (const [payload, reason] of cases) {
      await input.setInputFiles(payload);
      await expect(pane.getByRole('alert')).toContainText(reason);
      await expect(pane.locator('section')).toHaveCount(0);
      await expect(pane).not.toContainText(memo);
    }
    await input.setInputFiles(upload(bytes));
    await expect(pane).toContainText('已登记 1 / 2');
    const batch = page.locator('.field-batch');
    const picker = batch.getByLabel('批量读取无图 JSON');
    await expect(picker).toBeHidden();
    await batch.locator('summary').click();
    const items = [
      upload(bytes),
      variant(d=>d.report_generated++),
      variant((_,r)=>{r.shots[0].file=''; r.shots[1].file='B02.jpg';}),
      variant((_,r)=>{r.shots[0].file=' A03.JPG '; r.shots[1].taken=true; r.shots[1].file='a03.jpg';}),
      variant((_,r)=>{r.shots[0].file='b02.JPG';}),
      variant((_,r)=>r.version++),
      upload(Buffer.from('{bad')),
      upload(Buffer.alloc(2*1024*1024+1)),
    ].map((payload,i)=>({...payload,name: i ? '记录-'+(i+1)+'.json' : 'a'.repeat(120)+'.json'}));
    await picker.setInputFiles(items);
    const totals = batch.getByRole('status');
    for (const label of ['计入 4 份','内容相同 1 份','未通过 3 份','已登记 4 / 8','缺编号 1','未勾选 1',
      '待补拍 2','选区内同号 1 处','跨记录同号 1 个']) await expect(totals).toContainText(label);
    const files = batch.locator('.field-file');
    await expect(files).toHaveCount(items.length);
    await expect(files.nth(1)).toContainText('与第 1 份相同');
    await expect(files.nth(5)).toContainText('选区版本');
    await expect(files.nth(6)).toContainText('无法读取记录');
    await expect(files.nth(7)).toContainText('超过 2 MiB');
    for (const index of [0,2,3,4]) await files.nth(index).locator('summary').click();
    await expect(files.first()).toContainText(id);
    await expect(files.nth(2)).toContainText('与第 5 份同号');
    await expect(files.nth(3)).toContainText('环境照与局部照同号');
    await expect(files.nth(4)).toContainText('与第 3 份同号');
    await expect(batch.locator('img,script,iframe,link,object')).toHaveCount(0);
    assert.equal(await files.first().locator('.field-memo').textContent(),'现场记录　'+memo);
    for (const width of [1366,768,390,320]) {
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await files.first().getByRole('button',{name:/对照 R-01/}).click();
    await expect(compare.locator('summary')).toBeFocused();
    await batch.getByRole('button',{name:'清除本批记录'}).click();
    await expect(files).toHaveCount(0);
    await expect(batch).not.toContainText(memo);
    await expect(pane).toContainText('已登记 1 / 2');
    await picker.setInputFiles(Array.from({length:51},()=>upload(bytes)));
    await expect(batch.getByRole('alert')).toContainText('最多核对 50 份');
    await picker.setInputFiles([items[0],items[1]]);
    await expect(totals).toContainText('计入 1 份');
    await expect(batch.getByRole('alert')).toHaveCount(0);
    await pane.getByRole('button',{name:'清除单份记录'}).click();
    await expect(totals).toContainText('计入 1 份');
    await page.reload();
    await expect(input).toBeVisible();
    await expect(pane.locator('section')).toHaveCount(0);
    await expect(files).toHaveCount(0);
    assert.equal(await page.evaluate(()=>localStorage.length + sessionStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log('通过　导出命名、离线单份和批量回读、内容去重、同号提示、待补计数、纯文本、清除与刷新、四图摘要与像素框、320–1366px 布局、' +
      cases.length + ' 种错误记录。无外部请求或脚本错误。');
  } finally {await browser.close();}
}

check().catch(error=>{console.error(error); process.exitCode=1;});
