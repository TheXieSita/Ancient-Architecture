// node scripts/check_teacher_review.cjs [我来核图.html] [课堂复核.html]
// Only software fixtures. All downloads stay inside the temporary browser profile.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,expect} = require('../frontend/node_modules/@playwright/test');

const fileURL = (arg,name) => pathToFileURL(path.resolve(arg || path.join(__dirname,'../work/round3',name))).href;
const studentURL = fileURL(process.argv[2],'我来核图.html');
const teacherURL = fileURL(process.argv[3],'课堂复核.html');
const encoded = value => Buffer.isBuffer(value) ? value :
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
const file = (value,i=0) => ({name:'private-test-'+i+'.json',mimeType:'application/json',buffer:encoded(value)});

async function download(page,name) {
  const [item] = await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]);
  assert.equal(item.suggestedFilename(),name);
  return JSON.parse(await readFile(await item.path(),'utf8'));
}

// Exercise the actual anonymous exercise. No direct writes to the page state.
async function answer(page,letters) {
  await page.goto(studentURL);
  for (const mark of letters) {
    if (mark === '-') await page.locator('#next').click();
    else {
      await expect(page.locator('[data-vote="'+mark+'"]')).toBeEnabled();
      await page.keyboard.press(mark.toLowerCase());
    }
  }
  const saved = await download(page,'匿名核图记录.json');
  assert.deepEqual(saved.answers,Array.from({length:54},(_,i) =>
    !letters[i] || letters[i] === '-' ? null : letters[i]));
  return saved;
}

function directAgreement(records) {
  let matched = 0, shared = 0;
  for (let i=0;i<records.length;i++) {
    for (const other of records.slice(i+1)) {
      records[i].answers.forEach((mark,j) => {
        if (!mark || !other.answers[j]) return;
        shared++;
        matched += Number(mark === other.answers[j]);
      });
    }
  }
  return {matched,shared};
}

async function run() {
  const browser = await chromium.launch({headless:true,args:['--disable-background-networking'],
    ...(process.env.GUJIAN_BROWSER === 'headless-shell' ? {} : {channel:'msedge'})});
  try {
    const ctx = await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:true});
    ctx.setDefaultTimeout(7000);
    const errors = [];
    ctx.on('request',r => {
      if (![studentURL,teacherURL].includes(r.url()) && !/^(data|blob):/.test(r.url())) errors.push(r.url().slice(0,90));
    });
    ctx.on('page',page => {
      page.on('pageerror',e => errors.push(e.message));
      page.on('console',m => { if (m.type() === 'error') errors.push(m.text().slice(0,160)); });
    });
    await ctx.route(/^https?:/i,route => route.abort());
    const student = await ctx.newPage();
    const a = await answer(student,'YNU'.repeat(18));
    const b = await answer(student,'YUU-N');
    const c = await answer(student,'NUU-Y');
    const original = await student.locator('#sheet').textContent();
    await student.close();

    const page = await ctx.newPage();
    await page.goto(teacherURL);
    const el = s => page.locator(s);
    const click = s => el(s).click();
    const msg = s => expect(el('#message')).toContainText(s);
    const read = files => el('#files').setInputFiles(files.map(file));
    const restore = data => el('#summary').setInputFiles(file(data));
    const save = () => download(page,'课堂复核单.json');
    const check = async (id,want) => expect(el(id)).toHaveText(want);
    const confirm = async (op,yes) => {
      const waiting = page.waitForEvent('dialog');
      const action = op();
      const question = await waiting;
      assert.equal(question.type(),'confirm');
      await (yes ? question.accept() : question.dismiss());
      await action;
    };
    const fit = async width => {
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
      assert.deepEqual(await el('button:visible,select:visible,summary:visible,textarea:visible,#files-read label:visible')
        .evaluateAll(nodes => nodes.filter(n => Math.min(n.offsetWidth,n.offsetHeight)<44).map(n => n.id||n.tagName)),[]);
    };
    const sizes = [1440,1366,970,820,768,730,430,390,360,320];
    assert.equal(original === await el('#sheet').textContent(),true);
    await expect(el('#review')).toBeHidden();
    await expect(el('#resume')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(el('#resume')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(el('#start')).toBeFocused();
    await el('#zoom').focus();
    await page.keyboard.press('Enter');
    await expect(el('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(el('#zoom')).toBeFocused();
    for (const width of sizes) await fit(width);
    const bad = [
      {...a,edition:'0'.repeat(64)}, {...a,format:'other'}, {...a,name:'forbidden'},
      {...a,answers:a.answers.slice(1)}, {...a,answers:Array(54).fill(null)},
      {...a,answers:[false,...a.answers.slice(1)]}, {...a,answers:['YN',...a.answers.slice(1)]},
      '{"format":"fake",'+JSON.stringify(a).slice(1), ' '.repeat(16385), Buffer.from([255]), '{'
    ];
    await read([a,b,c,'\ufeff'+JSON.stringify(b,null,2),...bad]);
    await msg('同选答卷需要核对');
    await expect(el('#ledger-title')).toBeFocused();
    await expect(el('#same-groups')).toContainText('第 02、04 份');
    await expect(el('#agreement')).toBeHidden();
    await expect(el('#save')).toBeHidden();
    await expect(el('#print')).toBeDisabled();
    for (const width of sizes) await fit(width);
    await check('#included-count','准备计入 3 份');
    await click('#check-done');
    await msg('按勾选计入 3 份');
    await check('#total','计入 3 份答卷');
    await check('#shared','4 题至少两份作答');
    await check('#split','3 题有分歧');
    await check('#agreement','同选率 50.0%');
    await check('#pairs','同选 6 / 共同作答 12 对');
    await expect(el('#intake')).toContainText('共 62 项已答，100 项未答');
    await expect(el('#files-read input:disabled')).toHaveCount(bad.length);
    await expect(el('#files-read input:checked')).toHaveCount(3);
    await expect(el('#files-read label.same')).toContainText('选择同第 02 份');
    await expect(el('#files-read')).not.toContainText('private-test-');
    const groups = JSON.parse(original).groups;
    await check('#claim',groups[0].texts[0]);
    assert.equal(await el('#picture').getAttribute('src') === groups[0].src,true);
    await expect(el('#votes b')).toHaveText(['2','1','0','0']);
    await expect(el('#jump option')).toHaveCount(3);
    await click('#check');
    for (const width of sizes) {
      await fit(width);
      await click('#enlarge');
      await click('#magnify');
      assert.equal(await el('#zoom-view').evaluate(e => e.scrollWidth > e.clientWidth),true);
      await page.keyboard.press('Escape');
    }
    const duplicate = el('#files-read input').nth(3);
    await duplicate.check();
    await check('#total','计入 4 份答卷');
    await expect(el('#intake')).toContainText('有 1 份与其他答卷完全相同');
    await duplicate.uncheck();
    await check('#pairs','同选 6 / 共同作答 12 对');
    await click('#check-done');
    await expect(el('#check')).toBeFocused();
    await click('#next');
    await check('#claim',groups[0].texts[1]);
    await page.keyboard.press('ArrowRight');
    await check('#claim',groups[0].texts[4]);
    await el('#filter').selectOption('missing');
    await check('#claim',groups[0].texts[3]);
    await expect(el('#votes b')).toHaveText(['1','0','0','2']);
    for (const [i,g] of groups.entries()) {
      await el('#strip button').nth(i).click();
      await check('#claim',g.texts[0]);
      assert.equal(await el('#picture').getAttribute('src') === g.src,true);
      await expect(el('#filter')).toHaveValue('all');
    }
    await el('#filter').selectOption('split');
    await fit(390);
    await click('#mark');
    await expect(el('#keep-pin')).toBeDisabled();
    await el('#canvas img').click();
    await expect(el('#draft')).toBeVisible();
    await click('#remove-pin');
    await expect(el('#draft')).toBeHidden();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('ArrowUp');
    await check('#where','从左 55%，从上 49.9%');
    await click('#magnify');
    await expect(el('#draft')).toBeVisible();
    await click('#keep-pin');
    await expect(el('#mark')).toBeFocused();
    await expect(el('#point')).toBeVisible();
    const verifyPin = () => expect.poll(async () => page.evaluate(() => {
      const image = document.getElementById('picture');
      const rect = image.getBoundingClientRect(), pin = document.getElementById('point').getBoundingClientRect();
      const scale = Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight);
      const x = (pin.x+pin.width/2 - rect.x-rect.width/2)/(scale*image.naturalWidth)+.5;
      const y = (pin.y+pin.height/2 - rect.y-rect.height/2)/(scale*image.naturalHeight)+.5;
      return Math.abs(x-.55) < .01 && Math.abs(y-.499) < .01;
    })).toBe(true);
    for (const width of sizes) { await fit(width); await verifyPin(); }
    await click('#mark');
    await click('#remove-pin');
    await page.keyboard.press('Escape');
    await verifyPin();
    await click('#next');
    await expect(el('#point')).toBeHidden();
    await click('#prev');
    await verifyPin();
    const memo = '仅测试：线索在何处？ "边缘" : \\ \n</script><img src="#" onerror="throw Error()">';
    await el('#memo').fill(memo);
    await page.keyboard.press('ArrowRight');
    await check('#claim',groups[0].texts[0]);
    await el('#state').selectOption('reviewed');
    await confirm(() => read([a,b,c,{...a,answers:Array(54).fill('N')}]),false);
    await msg('已取消');
    await check('#total','计入 3 份答卷');
    await click('#check');
    await confirm(() => duplicate.click(),true);
    await expect(el('#state')).toHaveValue('pending');
    await duplicate.uncheck();
    await click('#check-done');
    await expect(el('#memo')).toHaveValue(memo);
    const closed = page.waitForEvent('dialog');
    const reload = page.reload().catch(() => null);
    const warning = await closed;
    assert.equal(warning.type(),'beforeunload');
    await warning.dismiss();
    await reload;
    const result = await save();
    assert.deepEqual(Object.keys(result).sort(),['annotations','counts','edition','format','intake']);
    assert.deepEqual(result.intake,[1,2,1,bad.length,0]);
    assert.deepEqual(result.annotations[0],['pending',memo,[550,499]]);
    assert.deepEqual(result.counts[0],[2,1,0]);
    assert.ok(!/private-test-|data:image|"answers"|forbidden/.test(JSON.stringify(result)));
    await page.reload();
    const invalid = [
      {...result,edition:'other'}, {...result,format:a.format}, {...result,answers:a.answers},
      {...result,intake:[3,0,1,0,0]}, {...result,intake:[2,1,-1,0,0]},
      {...result,intake:[1,2,1,0,3]}, {...result,counts:result.counts.slice(1)},
      {...result,counts:[[1.25,1,0],...result.counts.slice(1)]},
      {...result,counts:[[3,3,0],...result.counts.slice(1)]},
      {...result,annotations:[['changed','',null],...result.annotations.slice(1)]},
      {...result,annotations:[['','x'.repeat(161),null],...result.annotations.slice(1)]},
      {...result,annotations:[['','',[0,-1]],...result.annotations.slice(1)]},
      {...result,annotations:[['','',[0,1001]],...result.annotations.slice(1)]},
      {...result,annotations:[['','',[1.5,500]],...result.annotations.slice(1)]},
      {...result,annotations:[['','',[0,0,0]],...result.annotations.slice(1)]},
      '{"intake":null,'+JSON.stringify(result).slice(1), ' '.repeat(131073)
    ];
    for (const record of invalid) {
      await restore(record);
      await msg('未载入');
      await expect(el('#review')).toBeHidden();
    }
    await restore(result);
    await msg('已继续复核');
    await check('#pairs','同选 6 / 共同作答 12 对');
    await expect(el('#memo')).toHaveValue(memo);
    await expect(el('#filter')).toHaveValue('pending');
    await expect(el('#add')).toBeHidden();
    await expect(el('#check')).toBeHidden();
    await verifyPin();
    assert.deepEqual(await save(),result);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(el('#paper tbody tr')).toHaveCount(54);
    await expect(el('#paper img,#paper script')).toHaveCount(0);
    assert.ok((await el('#paper').textContent()).includes(memo));
    await expect(el('#paper')).toContainText('局部标记　从左 55%，从上 49.9%');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const pdf = await page.pdf({format:'A4',printBackground:true});
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    await click('#mark');
    await click('#remove-pin');
    await click('#keep-pin');
    await expect(el('#point')).toBeHidden();
    assert.equal((await save()).annotations[0][2],null);
    await confirm(() => click('#restart'),true);

    // Disjoint partial records must not imply either 0% or 100% agreement.
    const single = i => ({...a,answers:Array.from({length:54},(_,j) => i === j ? 'U' : null)});
    await read([single(0),single(1)]);
    await check('#agreement','同选率待比较');
    await check('#split','0 题有分歧');
    await read([single(2)]);
    await check('#total','计入 3 份答卷');
    await read(Array(98).fill(a));
    await msg('一批最多读取 100 份');
    await check('#total','计入 3 份答卷');
    await confirm(() => click('#restart'),true);

    // Distinct students may agree on a short sheet. A teacher can count
    // both and must confirm even when the only new file repeats old answers.
    await read([single(0)]);
    await check('#total','计入 1 份答卷');
    await read([single(0)]);
    await expect(el('#same-warning')).toBeVisible();
    await expect(el('#review')).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(el('#paper')).toContainText('尚有相同答卷');
    await expect(el('#paper table')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await el('#files-read input').last().check();
    await check('#included-count','准备计入 2 份');
    await click('#check-done');
    await check('#pairs','同选 1 / 共同作答 1 对');
    assert.deepEqual((await save()).intake,[0,2,0,0,1]);
    await confirm(() => click('#restart'),true);

    // Compare the grouped formula against a literal enumeration of all pairs.
    const records = Array.from({length:100},(_,i) => ({...a,answers:Array.from({length:54},
      (_,j) => j < 7 ? ((i >> j) & 1 ? 'N':'Y') : ['Y','N','U',null][((i+1)*j)%4])}));
    const direct = directAgreement(records);
    await read(records);
    await check('#total','计入 100 份答卷');
    await check('#pairs','同选 '+direct.matched+' / 共同作答 '+direct.shared+' 对');
    await click('#check');
    for (const width of sizes) await fit(width);
    const touch = await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:2,reducedMotion:'reduce',
      offline:true,serviceWorkers:'block'});
    touch.setDefaultTimeout(7000);
    await touch.route(/^https?:/i,r => r.abort());
    touch.on('request',r => {
      if (![studentURL,teacherURL].includes(r.url()) && !/^(data|blob):/.test(r.url())) errors.push(r.url().slice(0,90));
    });
    const handset = await touch.newPage();
    handset.on('pageerror',error => errors.push(error.message));
    handset.on('console',m => { if (m.type() === 'error') errors.push(m.text().slice(0,160)); });
    const mobile = s => handset.locator(s);
    await handset.goto(studentURL);
    for (const width of [320,360,390,430]) {
      await handset.setViewportSize({width,height:720});
      await mobile('#resume').scrollIntoViewIfNeeded();
      await mobile('#file').setInputFiles(file('{'));
      await expect(mobile('#status')).toContainText('无法读取');
      await expect(mobile('#status')).toBeInViewport({ratio:1});
      await mobile('nav button').last().tap();
      await mobile('#jumps button').last().tap();
      await expect(mobile('#number')).toHaveText('第 54 题');
      await mobile('[data-vote="U"]').tap();
      await expect(mobile('[data-vote="U"]')).toHaveAttribute('aria-pressed','true');
      await mobile('#clear').tap();
      await expect(mobile('#done')).toHaveText('0');
      await mobile('#zoom').tap();
      await mobile('#magnify').tap();
      await mobile('#close').tap();
      await expect(mobile('dialog')).toBeHidden();
      assert.equal(await mobile('#resume').evaluate(n => getComputedStyle(n).transitionDuration),'0s');
    }
    await handset.goto(teacherURL);
    await mobile('#files').setInputFiles(file(a));
    await mobile('#review').waitFor();
    for (const [width,height] of [[320,568],[375,667],[480,300],[568,320],[740,360],[844,390]]) {
      await handset.setViewportSize({width,height});
      await mobile('#mark').tap();
      await expect(mobile('dialog')).toBeVisible();
      assert.equal(await mobile('dialog button:visible').evaluateAll(buttons =>
        buttons.every(b => Math.min(b.offsetHeight,b.offsetWidth)>=44)),true);
      assert.equal(await handset.evaluate(() => {
        const dialog = document.querySelector('dialog');
        return document.documentElement.scrollWidth === innerWidth &&
          dialog.clientHeight === dialog.scrollHeight && document.getElementById('zoom-view').clientHeight > 80;
      }),true);
      await mobile('#canvas img').tap();
      await expect(mobile('#draft')).toBeVisible();
      await mobile('#magnify').tap();
      await expect(mobile('#draft')).toBeVisible();
      await mobile('#keep-pin').tap();
      await expect(mobile('#point')).toBeVisible();
      await mobile('#next').tap();
      await expect(mobile('#point')).toBeHidden();
    }
    await touch.close();
    assert.deepEqual(errors,[]);
    console.log('教师复核断网通过。学生页实际导出 3 份测试答卷，核对交集、分歧、空交集、重复、'+
      bad.length+' 种异常答卷、'+invalid.length+' 种异常复核单、批注定位、打印续查、100 份逐对复算、'+sizes.length+' 种屏宽、4 种学生触屏和 6 种教师触屏视口。所有选择均为软件测试。');
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode=1; });
