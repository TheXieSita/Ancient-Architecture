// node scripts/check_answer_review.cjs [包含两页的目录]
// Offline only. The exported choices are temporary browser fixtures, never human data.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('../frontend/node_modules/playwright');
const {expect} = require('../frontend/node_modules/@playwright/test');
const panel = require('../docs/vision-matched-panel.json');
const runs = require('../docs/vision-matched.json').results;
const reader = require('../docs/reader-trace.json').results;
const dir = path.resolve(process.argv[2] || path.join(__dirname,'../work/round3'));
const url = name => pathToFileURL(path.join(dir,name+'.html')).href;
const studentURL = url('我来核图'), bookletURL = url('本机视觉实测');
const names = {Y:'可见', N:'不符', U:'存疑'};
const digest = src => createHash('sha256').update(Buffer.from(src.split(',')[1],'base64')).digest('hex');
const jsonFile = data => ({
  name:'anonymous.json', mimeType:'application/json',
  buffer:Buffer.from(Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data))
});

function rawAt([scene,arm]) {
  const raw = arm === 'reader' ? reader.find(row => row.id === scene).trace.answer :
    runs.find(row => row.id === scene && row.arm === arm).calls[0].answer;
  return raw.replaceAll('\r','');
}

async function checkStudent(page) {
  await page.goto(studentURL);
  const el = name => page.locator('#'+name);
  const exportSheet = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'),el('save').click()]);
    return JSON.parse(await readFile(await file.path(),'utf8'));
  };
  const summary = page.locator('footer summary').first();
  await expect(el('after-answer')).toBeHidden();
  await summary.click();
  await page.keyboard.press('y');
  await expect(el('done')).toHaveText('0');
  await summary.click();
  await expect(el('claim')).toBeFocused();
  await page.keyboard.press('y');
  await expect(el('done')).toHaveText('1');
  const partial = await exportSheet();
  await expect(el('after-answer')).toBeVisible();
  await el('back').click();
  await el('clear').click();
  await expect(el('save')).toBeDisabled();
  await expect(el('status')).toContainText('已清空');
  await expect(el('after-answer')).toBeHidden();
  await summary.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(el('claim')).toBeFocused();
  await page.keyboard.press('u');
  const empty = {...partial,answers:Array(54).fill(null)};
  await el('file').setInputFiles(jsonFile(empty));
  await expect(el('status')).toContainText('整份未答');
  await expect(el('done')).toHaveText('1');
  for (let i=1; i<54; i++) {
    await expect(page.locator('[data-vote=Y]')).toBeEnabled();
    await page.keyboard.press('ynu'[i%3]);
  }
  await expect(el('status')).toContainText('对照原答');
  await expect(el('after-answer')).toBeHidden();
  const full = await exportSheet();
  assert.deepEqual(full.answers,['U',...Array.from({length:53},(_,i)=>'NUY'[i%3])]);
  const link = page.locator('#after-answer a');
  await expect(link).toHaveAttribute('rel',/noopener/);
  await expect(el('after-answer')).toContainText('单独收到题页');
  const [booklet] = await Promise.all([page.waitForEvent('popup'),link.click()]);
  await booklet.waitForLoadState('load');
  assert.equal(booklet.url(),bookletURL+'#answers');
  assert.ok(await booklet.evaluate(()=>window.opener === null && !document.referrer));
  await expect(el('done')).toHaveText('54');
  const sheet = JSON.parse(await el('sheet').textContent());
  const expected = sheet.groups.flatMap(group => {
    const batch = panel.batches.find(b => b.image === group.image);
    assert.deepEqual(group.texts,batch.items.map(item => item.text));
    return batch.items.map(item => ({...item,image:batch.image}));
  });
  return {booklet,partial,full,empty,expected};
}

async function checkBooklet({booklet:page,partial,full,empty,expected}) {
  const ui = name => page.locator('#answer-'+name);
  const load = data => ui('file').setInputFiles(jsonFile(data));
  const widths = [320,390,560,561,768,970,1366];
  async function layout() {
    for (const width of widths) {
      await page.setViewportSize({width,height:width===320?680:844});
      assert.deepEqual(await ui('dialog').evaluate(box => {
        const small = [...box.querySelectorAll('button, select')].filter(b => b.offsetWidth &&
          Math.min(b.offsetWidth,b.offsetHeight)<44);
        return [document.documentElement.scrollWidth,box.scrollWidth-box.clientWidth,small.map(b=>b.id)];
      }),[width,0,[]]);
    }
  }
  await expect(ui('dialog')).toBeVisible();
  await expect(ui('start')).toBeFocused();
  await expect(ui('jump').locator('option')).toHaveCount(0);
  await layout();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),ui('start').click()]);
  await chooser.setFiles(jsonFile(partial));
  await expect(ui('mine')).toHaveText('我选「可见」');
  await expect(ui('jump').locator('option')).toHaveCount(1);
  await expect(page.locator('[data-match=all] b')).toHaveText('1/54');
  await expect(page.locator('[data-match=split]')).toBeDisabled();
  await expect(ui('previous')).toBeDisabled();
  await expect(ui('next')).toBeDisabled();
  for (const [bad,why] of [
    [{...partial,edition:'stale'},'题单版本不符'],[empty,'整份未答'],
    [{...partial,student:'private'},'字段'],[{...partial,answers:[true]},'题数'],
    [Buffer.from([0xff]),'UTF-8'],[' '.repeat(16385),'超过'],
    ['{"edition":"x",'+JSON.stringify(partial).slice(1),'字段'],['{','JSON 格式错误']
  ]) {
    await load(bad);
    await expect(ui('status')).toContainText(why);
    await expect(ui('status')).toContainText('仍显示上一份');
    await expect(ui('jump').locator('option')).toHaveCount(1);
    await expect(ui('mine')).toHaveText('我选「可见」');
  }
  await ui('forget').click();
  await expect(ui('start')).toBeFocused();
  await expect(ui('mine')).toBeEmpty();
  await expect(ui('jump').locator('option')).toHaveCount(0);
  await load(full);
  await expect(ui('jump').locator('option')).toHaveCount(54);
  await ui('photo').focus();
  await page.keyboard.press('ArrowRight');
  await expect(ui('jump')).toHaveValue('1');
  await page.keyboard.press('ArrowLeft');
  await expect(ui('jump')).toHaveValue('0');
  await ui('photo').click();
  await expect(page.locator('#inspection')).toBeVisible();
  assert.equal(digest(await page.locator('#inspection img').getAttribute('src')),expected[0].image);
  await page.keyboard.press('Escape');
  await expect(ui('photo')).toBeFocused();
  await expect(ui('dialog')).toBeVisible();
  for (const match of ['agree','different','split','all']) {
    const keep = expected.flatMap(({votes},i) => {
      const kind = votes[0] !== votes[1] ? 'split' : votes[0]===full.answers[i] ? 'agree' : 'different';
      return match === 'all' || match === kind ? [i] : [];
    });
    const filter = page.locator('[data-match='+match+']');
    await filter.click();
    await expect(filter).toHaveAttribute('aria-pressed','true');
    await expect(filter.locator('b')).toHaveText(match==='all'?'54/54':String(keep.length));
    assert.deepEqual(await ui('jump').evaluate(el=>[...el.options].map(opt=>Number(opt.value))),keep);
  }
  await ui('jump').selectOption('8');
  await layout();
  await page.keyboard.press('Escape');
  await expect(ui('dialog')).toBeHidden();
  await expect(ui('open')).toBeFocused();
  await ui('open').click();
  await expect(ui('jump')).toHaveValue('8');

  const seen = new Set(), sources = new Set();
  let moved = 0, shared = 0;
  for (const [i,item] of expected.entries()) {
    if ([0,5,14,39].includes(i)) {
      await page.setViewportSize({width:({0:1366,5:390,14:320,39:768})[i],height:800});
    }
    await ui('jump').selectOption(String(i));
    await expect(ui('claim')).toHaveText(item.text);
    await expect(ui('mine')).toHaveText('我选「'+names[full.answers[i]]+'」');
    const note = await ui('context').textContent();
    if (item.refs.length>1) {
      assert.ok(note.includes('同图同句只答一次'));
      shared++;
    } else if (item.refs[0][1]==='frame') assert.ok(note.includes('框外'));
    if (note.includes('转入了推测')) moved++;
    if (!seen.has(item.image)) {
      assert.equal(digest(await ui('photo').locator('img').getAttribute('src')),item.image);
      seen.add(item.image);
    }
    await expect(ui('notes').locator('p')).toHaveText(item.notes.map((note,j) => 'AI '+'甲乙'[j]+' · '+names[item.votes[j]]+note));
    const links = ui('sources').locator('button');
    await expect(links).toHaveCount(item.refs.length);
    for (const [j,ref] of item.refs.entries()) {
      const [scene,arm,position] = ref;
      await links.nth(j).click();
      await expect(page.locator('nav [aria-pressed=true]')).toHaveAttribute('data-key',scene);
      const card = page.locator('[data-stage=second]:visible article[data-arm='+arm+']');
      await expect(card.locator('li').nth(position)).toHaveClass('answer-selected');
      await expect(card.locator('li.answer-selected details')).toHaveAttribute('open','');
      const fact = card.locator('.answer-fact');
      await expect(fact).toBeFocused();
      await expect(fact).toBeInViewport();
      await expect(fact).toHaveAttribute('data-fact',String(position));
      assert.equal(JSON.parse(await fact.textContent()),item.text);
      assert.equal(await card.locator('pre').textContent(),rawAt(ref));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
      if (page.viewportSize().width>=851) {
        const sideBySide = await card.evaluate(el => {
          const line = el.querySelector('.answer-selected').getBoundingClientRect();
          const raw = el.querySelector('[data-raw]').getBoundingClientRect();
          return line.right < raw.left && el.clientWidth >= el.parentElement.clientWidth-1;
        });
        assert.ok(sideBySide,'追溯原答应并排显示句子和原始回复');
      }
      if (scene==='jintang' && arm==='reader') {
        await card.locator('[data-preview]').click();
        assert.equal(digest(await page.locator('#inspection img').getAttribute('src')),item.image);
        await page.keyboard.press('Escape');
      }
      await card.locator('.answer-return').click();
      await expect(ui('jump')).toHaveValue(String(i));
      sources.add(JSON.stringify(ref));
    }
  }
  assert.equal(seen.size,9);
  assert.equal(sources.size,58);
  assert.equal(moved,2);
  assert.equal(shared,4);
  const [change] = await Promise.all([page.waitForEvent('filechooser'),ui('change').click()]);
  await change.setFiles(jsonFile(partial));
  await expect(ui('jump').locator('option')).toHaveCount(1);
  await expect(page.locator('.answer-fact,.answer-selected,.answer-trace')).toHaveCount(0);
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
  assert.equal(page.url(),bookletURL+'#answers');
  await page.reload();
  await expect(ui('start')).toBeVisible();
  await expect(ui('jump').locator('option')).toHaveCount(0);
}

async function main() {
  const browser = await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  try {
    const ctx = await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce'});
    ctx.setDefaultTimeout(6000);
    const errors = [];
    ctx.on('page',page => page.on('pageerror',e => errors.push(e.message)));
    ctx.on('console',m => { if (m.type()==='error') errors.push(m.text().slice(0,120)); });
    ctx.on('request',r => {
      if (![studentURL,bookletURL].includes(r.url().split('#')[0]) && !/^(data|blob):/.test(r.url())) {
        errors.push(r.url().slice(0,120));
      }
    });
    await ctx.route(/^https?:/i, route => route.abort());
    const result = await checkStudent(await ctx.newPage());
    await checkBooklet(result);
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log('Edge 离线答卷对照通过。7 种屏宽，9 图 54 题逐句回查 58 个原答位置。已覆盖空卷、帮助焦点、部分答卷、更换、清除、错版与无效文件，无外部请求。');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
