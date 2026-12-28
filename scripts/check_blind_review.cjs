// node scripts/check_blind_review.cjs [我来核图.html]
// Browser-generated test downloads live only inside Playwright's temporary context.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('../frontend/node_modules/playwright');
const {expect} = require('../frontend/node_modules/@playwright/test');
const root = path.resolve(__dirname, '..');
const pageURL = pathToFileURL(path.resolve(process.argv[2] || path.join(root,'work/round3/我来核图.html'))).href;
const panel = require('../docs/vision-matched-panel.json');

async function check() {
  const browser = await chromium.launch({headless:true,channel:'msedge',args:['--disable-background-networking']});
  try {
    const ctx = await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:true});
    ctx.setDefaultTimeout(5000);
    const errors = [];
    ctx.on('request',r => {
      if (r.url()!==pageURL && !/^(data|blob):/.test(r.url())) errors.push(r.url().slice(0,80));
    });
    await ctx.route(/^https?:/i, r => r.abort());
    const page = await ctx.newPage();
    page.on('pageerror',e => errors.push(e.message));
    page.on('console',m => { if (m.type()==='error') errors.push(m.text().slice(0,120)); });
    await page.goto(pageURL);
    const el = s => page.locator(s);
    const press = key => page.keyboard.press(key);
    const click = s => el(s).click();
    const vote = key => '[data-vote="'+key+'"]';
    const total = n => expect(el('#done')).toHaveText(String(n));
    const status = text => expect(el('#status')).toContainText(text);
    const download = async () => {
      const [file] = await Promise.all([page.waitForEvent('download'),click('#save')]);
      assert.equal(file.suggestedFilename(),'匿名核图记录.json');
      return JSON.parse(await readFile(await file.path(),'utf8'));
    };
    const upload = raw => el('#file').setInputFiles({name:'test.json',mimeType:'application/json',
      buffer:Buffer.from(typeof raw==='string' ? raw : JSON.stringify(raw))});
    await total(0);
    await expect(el('#total')).toHaveText('54');
    await expect(el('nav button')).toHaveCount(9);
    await expect(el('#save')).toBeDisabled();
    await expect(el('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content',/connect-src 'none'/);
    const sheet = JSON.parse(await el('#sheet').textContent());
    assert.deepEqual(Object.keys(sheet).sort(),['edition','format','groups','limit']);
    for (const [i,group] of sheet.groups.entries()) {
      assert.deepEqual(Object.keys(group).sort(),['image','src','texts']);
      assert.equal(createHash('sha256').update(Buffer.from(group.src.split(',')[1],'base64')).digest('hex'),group.image);
      const source = panel.batches.find(b => b.image===group.image);
      assert.deepEqual(group.texts,source.items.map(item => item.text));
      await el('nav button').nth(i).click();
      await expect(el(vote('Y'))).toBeEnabled();
      assert.equal(await el('#picture').getAttribute('src')===group.src,true);
      await expect(el('#claim')).toHaveText(group.texts[0]);
    }
    const sizes = [1366,970,771,768,430,390,360,320];
    for (const width of sizes) {
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(await page.locator('button:visible,summary:visible').evaluateAll(controls =>
        controls.filter(c=>Math.min(c.offsetWidth,c.offsetHeight)<44).map(c=>c.id||c.innerText)),[]);
      await expect.poll(() => el('nav button[aria-current=true]').evaluate(button => {
        const track=button.parentElement;
        return button.offsetLeft+button.offsetWidth <= track.scrollLeft+track.clientWidth+1;
      })).toBe(true);
      await click('#enlarge');
      await expect(el('dialog')).toBeVisible();
      await click('#magnify');
      assert.ok(await el('.zoom-area').evaluate(area => area.scrollWidth>area.clientWidth));
      await press('y');
      await total(0);
      await press('Escape');
      await expect(el('dialog')).not.toBeVisible();
      await expect(el('#enlarge')).toBeFocused();
    }
    await el('#jumps button').last().click();
    await press('ArrowLeft');
    await press('ArrowRight');
    await expect(el('#jumps [aria-current=true]')).toBeInViewport({ratio:0.99});
    await el('#zoom').focus();
    await press('Enter');
    await expect(el('dialog')).toBeVisible();
    await press('Escape');
    await expect(el('#zoom')).toBeFocused();
    await el('summary').first().focus();
    await press('y');
    await total(0);
    await el('nav button').first().click();
    await press('y');
    await total(1);
    await press('ArrowRight');
    await click(vote('N'));
    await press('u');
    await total(3);
    await click('#unanswered');
    await expect(el('#number')).toHaveText('第 06 题');
    await press('ArrowLeft');
    await press('ArrowLeft');
    await expect(el(vote('U'))).toHaveAttribute('aria-pressed','true');
    await click('#clear');
    await total(2);
    const closed = page.waitForEvent('dialog');
    const reload = page.reload().catch(()=>null);
    const warning = await closed;
    assert.equal(warning.type(),'beforeunload');
    await warning.dismiss();
    await reload;
    await total(2);
    const saved = await download();
    assert.deepEqual(saved,{format:sheet.format,edition:sheet.edition,answers:['Y',null,'N',...Array(51).fill(null)]});
    await page.reload();
    await total(0);
    await upload(saved);
    await status('第一道未答题');
    await total(2);
    await expect(el('#number')).toHaveText('第 02 题');
    await press('u');
    await total(3);
    await upload({...saved,edition:'0'.repeat(64)});
    await status('版本不符');
    for (const bad of ['{', ' '.repeat(sheet.limit+1), {...saved,name:'x'},
      {...saved,answers:saved.answers.slice(1)}, {...saved,answers:['YY',...saved.answers.slice(1)]},
      '{"format":"a",'+JSON.stringify(saved).slice(1)]) {
      await upload(bad);
      await status('无法读取');
      await total(3);
    }
    const pending = page.waitForEvent('dialog');
    const attempt = upload(saved);
    const confirm = await pending;
    assert.equal(confirm.type(),'confirm');
    await confirm.dismiss();
    await attempt;
    await status('已取消载入');
    await total(3);
    await el('#jumps button').first().click();
    await expect(el(vote('Y'))).toHaveAttribute('aria-pressed','true');
    await click('#unanswered');
    const statements = sheet.groups.flatMap(g=>g.texts);
    const answers = ['Y','U','N'];
    for (let i = 3; i<54; i++) {
      await expect(el('#claim')).toHaveText(statements[i]);
      await expect(el(vote('Y'))).toBeEnabled();
      const mark = 'YNU'[i%3];
      await press(mark.toLowerCase());
      answers.push(mark);
    }
    await total(54);
    await expect(el('nav button.complete')).toHaveCount(9);
    await status('全部答完');
    const finished = await download();
    assert.deepEqual(finished.answers,answers);
    await page.reload();
    await upload(finished);
    await status('全部答完');
    await total(54);
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log('Edge 离线自测通过，9 图 54 题，'+sizes.length+' 种屏宽。已验证按键焦点、触点、导出、续填、改选、误关提示、无效记录拦截，无外部请求。测试选项不计入课堂数据。');
  } finally {
    await browser.close();
  }
}
check().catch(error => {console.error(error);process.exitCode=1;});
