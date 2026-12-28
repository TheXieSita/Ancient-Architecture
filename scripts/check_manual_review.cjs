// node scripts/check_manual_review.cjs [灵灵引文核对.html]
// Exercise the exported file offline in Edge. No application server or model.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('../frontend/node_modules/playwright');
const {expect} = require('../frontend/node_modules/@playwright/test');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'work/round3/manual-qa');
const url = pathToFileURL(process.argv[2] || path.join(root, 'work/round3/灵灵引文核对.html')).href;
const sha = raw => createHash('sha256').update(raw).digest('hex');
const archive = require('../docs/handbook-supported.json');
const fresh = archive.items.fresh;
const samples = require('./lingling_blind_v10.json');
const methods = ['v1', 'veto_only', 'api'];
const labels = {top1:'选对卡片', wrong_card:'选错卡片', missing:'有依据却弃答', refused:'正确弃答', false_answer:'资料不足仍答'};
const status = (row, key) => row.ids.length
  ? row.ids.includes(row[key]) ? 'top1' : row[key] ? 'wrong_card' : 'missing'
  : row[key] ? 'false_answer' : 'refused';
const correct = (r, key) => ['top1', 'refused'].includes(status(r, key));
const all = fresh.rows.map((r, index) => index + 1);
const turns = all.filter(n => samples[n - 1].previous);
const groups = {all, single:all.filter(n => !turns.includes(n)), follow:turns};
const dropped = all.filter(n => correct(fresh.rows[n - 1], 'v1') && !correct(fresh.rows[n - 1], 'api'));
const gained = all.filter(n => !correct(fresh.rows[n - 1], 'v1') && correct(fresh.rows[n - 1], 'api'));
const errors = [];
const screenshots = [];

function validatePayload(data) {
  assert.deepEqual(Object.keys(data).sort(), ['cards','reportHash','rows','sampleHash']);
  assert.equal(data.sampleHash, fresh.file_sha256);
  assert.deepEqual(data.rows, fresh.rows);
  assert.equal(data.rows.length, 120);
  assert.equal(turns.length, 33);
  assert.deepEqual(data.rows.map(({api,v1,veto_only,...q}) => q), samples);
  assert.deepEqual(dropped, [36,68]);
  assert.equal(gained.length, 27);
  assert.deepEqual(all.filter(n => !correct(fresh.rows[n - 1], 'api')), fresh.failures);
  const expected = new Set(data.rows.flatMap(r => [r.api, r.v1, r.veto_only, ...r.ids]).filter(Boolean));
  assert.deepEqual(Object.keys(data.cards).sort(), [...expected].sort());
  for (const [id, {title, source, text}] of Object.entries(data.cards)) {
    const ref = archive.citations[id];
    assert.deepEqual([title,source,text.slice(0,220),sha(text)], [ref.title,ref.source,ref.evidence,ref.answer_sha256], id);
  }
  assert.ok(data.cards['workshop.stack'].text.length > 220);
}

async function runContext(browser, width, height, mobile, reduced) {
  const ctx = await browser.newContext({
    viewport: {width,height}, offline:true, serviceWorkers:'block', hasTouch:mobile, isMobile:mobile,
    locale:'zh-CN', reducedMotion:reduced ? 'reduce' : 'no-preference',
  });
  ctx.setDefaultTimeout(5000);
  ctx.on('request', request => { if (request.url() !== url) errors.push('unexpected request ' + request.url()); });
  await ctx.route(/^(https?|wss?):/i, route => route.abort());
  const page = await ctx.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(url);
  const $ = s => page.locator(s);
  const click = s => mobile ? $(s).tap() : $(s).click();
  const press = k => page.keyboard.press(k);
  const screenshot = async name => {
    const filename = name + '-' + width + '.png';
    await page.screenshot({path:path.join(output, filename), animations:'disabled'});
    screenshots.push(filename);
  };
  const keepLayout = async () => {
    const result = await page.evaluate(() => {
      const targets = [...document.querySelectorAll('button, input, select, summary')];
      const bad = targets.filter(el => {
        const {width, height} = el.getBoundingClientRect();
        return width > 0 && height > 0 && (width < 43.9 || height < 43.9);
      });
      const containers = [document.documentElement, ...document.querySelectorAll('dialog[open], .paper, .source, #methods, #choices, .mast')];
      return {
        small:bad.map(el => el.outerHTML.slice(0,90)),
        overflow:containers.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.tagName + '.' + el.className),
        broken: [...document.querySelectorAll('#questions button b')].some(el => el.offsetHeight > 30),
      };
    });
    assert.deepEqual(result, {small:[],overflow:[],broken:false}, 'layout at ' + page.viewportSize().width);
  };
  const numbers = () => $('#questions button').evaluateAll(buttons => buttons.map(b => +b.dataset.number));
  const openIndex = async () => { if (mobile) await click('#open-index'); };
  const clear = async () => {
    await openIndex();
    if (await $('#reset').isVisible()) await click('#reset');
    if (mobile) await click('#catalog .close');
  };
  const data = JSON.parse(await $('#material').textContent());
  validatePayload(data);
  const rawArchive = await fs.readFile(path.join(root,'docs/handbook-supported.json'), 'utf8');
  assert.equal(data.reportHash, sha(rawArchive.replace(/\r\n/g,'\n')));
  assert.equal(data.sampleHash, sha(await fs.readFile(path.join(__dirname,'lingling_blind_v10.json'))));
  await expect($('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'none'/);
  await expect($('#number')).toHaveText('第 10 题');
  await expect($('#standard')).toBeHidden();
  await expect($('#context')).toHaveText(samples[9].previous);
  await keepLayout();
  await screenshot('reader');

  if (!mobile) {
    await press('Tab');
    await expect($('#open-report')).toBeFocused();
    await press('ArrowRight');
    await expect($('#number')).toHaveText('第 11 题');
    await expect($('#prior')).toBeHidden();
    await press('ArrowLeft');
    await expect($('#query')).toBeFocused();
    await press('Tab');
    await press('Tab');
    await expect($('[data-vote=no]')).toBeFocused();
    assert.equal(await $('[data-vote=no]').evaluate(b => getComputedStyle(b).outlineStyle), 'solid');
    await press('Space');
    await press('Tab');
    await press('Tab');
    await press('Enter');
    await expect($('#verdict')).toBeFocused();
  } else {
    await click('[data-vote=no]');
    await click('#reveal');
  }
  await expect($('#feedback')).toContainText('与出题标准一致');
  await expect($('#verdict')).toContainText(labels.false_answer);
  await expect($('#criteria')).toHaveText(samples[9].criteria);
  await expect($('#references .citation')).toHaveCount(0);
  await expect($('#compare-source blockquote')).toHaveText(archive.citations['hall.tour'].evidence);
  await keepLayout();
  await screenshot('judgment');
  await click('#hide-standard');
  await expect($('#reveal')).toBeFocused();
  await click('#forward');
  await click('#previous');
  await expect($('[data-vote=no]')).toHaveAttribute('aria-pressed','true');
  await click('[data-vote=yes]');
  await click('#reveal');
  await expect($('#feedback')).toContainText('与出题标准不同');
  await click('#return');
  await click('#open-report');
  await keepLayout();
  await screenshot('overview');
  await expect($('#report')).toBeVisible();
  await expect($('#lead')).toContainText('95 次回答');
  await expect($('#lead b')).toHaveText('23 题');
  for (const [key, subset] of Object.entries(groups)) {
    await click('#report-scope [data-scope=' + key + ']');
    const table = await $('#totals tr').evaluateAll(trs => trs.map(tr => [...tr.cells].map(cell => cell.textContent)));
    const pos = subset.filter(n => samples[n - 1].ids.length).length;
    const neg = subset.length - pos;
    const rows = subset.map(n => fresh.rows[n - 1]);
    const expected = Object.entries(labels).map(([code,label]) => [label, ...methods.map(method => {
      const count = rows.filter(r => status(r, method) === code).length;
      if (key !== 'single') {
        const archived = key === 'all' ? fresh.scores : fresh.with_history;
        assert.equal(count, archived[method][code]);
      }
      return String(count) + (code === 'top1' ? '/' + pos : code === 'refused' ? '/' + neg : '');
    })]);
    assert.deepEqual(table, expected);
    await expect($('#lead b')).toHaveText(rows.filter(r => !correct(r,'api') && r.api).length + ' 题');
    await keepLayout();
  }
  await click('#report-scope [data-scope=all]');
  await click('summary');
  await expect($('#sample-hash')).toHaveText(fresh.file_sha256);
  await keepLayout();
  await press('Escape');
  await expect($('#report')).toBeHidden();
  await expect($('#open-report')).toBeFocused();
  await click('#open-report');
  await click('[data-filter=drops]');
  assert.deepEqual(await numbers(), dropped);
  await expect($('#number')).toHaveText('第 36 题');
  await expect($('#verified')).toBeHidden();
  await click('#forward');
  await expect($('#number')).toHaveText('第 68 题');
  await expect($('#forward')).toBeDisabled();
  await click('[data-vote=no]');
  await click('#reveal');
  await expect($('#change')).toHaveText('从对到错');
  await expect($('#references .citation')).toHaveAttribute('data-card','principle.k-16');
  await screenshot('regression');
  await click('[data-method=api]');
  await expect($('#compare-source .citation')).toHaveCount(0);
  await click('#return');
  await click('#open-report');
  await click('[data-filter=gains]');
  assert.deepEqual(await numbers(), gained);
  await click('#open-report');
  await click('#inspect-errors');
  assert.deepEqual(await numbers(), fresh.failures.filter(n => fresh.rows[n - 1].api));
  await clear();

  await openIndex();
  await keepLayout();
  await screenshot('catalog');
  await click('#scope [data-scope=follow]');
  assert.deepEqual(await numbers(), turns);
  await $('#find-question').fill('并不存在的题号');
  await expect($('#no-matches')).toBeVisible();
  await expect($('#previous')).toBeDisabled();
  await expect($('#forward')).toBeDisabled();
  await $('#find-question').fill('复核员。');
  assert.ok((await numbers()).includes(79));
  await $('#find-question').fill('第 079 题');
  await press('Enter');
  await expect($('#number')).toHaveText('第 79 题');
  await expect($('#forward')).toBeDisabled();
  await click('#clear-filter');
  await click('[data-vote=yes]');
  await click('#reveal');
  await expect($('#change')).toHaveText('从错到对');
  await screenshot('improvement');
  await click('#return');
  await openIndex();
  for (const [key, subset] of Object.entries(groups)) {
    await click('#scope [data-scope=' + key + ']');
    const options = await $('#filter option').evaluateAll(items => items.map(i => [i.value,i.textContent]));
    for (const [filter, label] of options) {
      const subsetFiltered = subset.filter(n => {
        const row = fresh.rows[n - 1];
        const code = status(row, 'api');
        return {
          all:true, errors:!!row.api && fresh.failures.includes(n), wrong:code==='wrong_card',
          extra:code==='false_answer', missed:code==='missing', withheld:code==='refused', hit:code==='top1',
          empty:!row.api, gains:gained.includes(n), drops:dropped.includes(n), failures:fresh.failures.includes(n),
        }[filter];
      });
      assert.ok(label.endsWith('（' + subsetFiltered.length + '）'));
      if (!subsetFiltered.length) continue;
      await $('#filter').selectOption(filter);
      assert.deepEqual(await numbers(), subsetFiltered);
    }
  }
  await click('#reset');
  if (mobile) await press('Escape');
  await expect($('#query')).toBeVisible();
  await page.reload();
  await expect($('#progress')).toHaveText('已判断 0 / 120');
  // Exercise the actual rendered controls in order, including both alternate
  // accepted cards, long answers, all 360 method responses and null responses.
  const seen = await page.evaluate(() => {
    const $ = selector => document.querySelector(selector);
    function cite(node) {
      if (!node) return null;
      return [node.dataset.card,node.querySelector('blockquote').textContent,
        node.querySelector('footer b').textContent,node.querySelector('footer span').textContent];
    }
    const result = [];
    $('#questions button').click();
    for (let i = 0; i < 120; ++i) {
      const vote = ['yes','no','maybe'][i % 3];
      $('[data-vote=' + vote + ']').click();
      const reading = {
        n:$('#number').textContent, query:$('#query').textContent, category:$('#category').textContent,
        previous:$('#prior').hidden ? '' : $('#context').textContent, api:cite($('#passage .citation')),
        vote:$('#choices [aria-pressed=true]').dataset.vote, hidden:$('#standard').hidden,
        verified:!$('#verified').hidden, firstWidth:document.documentElement.scrollWidth,
      };
      $('#reveal').click();
      const responses = {};
      for (const btn of document.querySelectorAll('#methods button')) {
        btn.click();
        responses[btn.dataset.method] = [btn.getAttribute('aria-pressed'), btn.querySelector('em').textContent,
          cite($('#compare-source .citation'))];
      }
      result.push({
        ...reading, responses, criteria:$('#criteria').textContent, verdict:$('#verdict').textContent,
        references:[...document.querySelectorAll('#references .citation')].map(cite),
        finalWidth:document.documentElement.scrollWidth,
      });
      $('#continue').click();
    }
    return result;
  });
  const cite = id => id ? [id,data.cards[id].text,data.cards[id].title,data.cards[id].source] : null;
  for (const [i, r] of fresh.rows.entries()) {
    const responses = Object.fromEntries(methods.map(method =>
      [method,['true',labels[status(r,method)],cite(r[method])]]));
    assert.deepEqual(seen[i],{
      n:'第 ' + (i + 1) + ' 题', query:r.query, category:r.category, previous:r.previous,
      api:cite(r.api), vote:['yes','no','maybe'][i % 3], hidden:true, verified:Boolean(r.api),
      firstWidth:width, responses, criteria:r.criteria, verdict:'现行结果 · ' + labels[status(r, 'api')],
      references:r.ids.map(cite), finalWidth:width,
    }, 'Q' + (i + 1) + ' at width ' + width);
  }
  await expect($('#progress')).toHaveText('已判断 120 / 120');
  await expect($('#number')).toHaveText('第 1 题');
  await expect($('#previous')).toBeDisabled();
  await expect($('[data-vote=yes]')).toHaveAttribute('aria-pressed','true');
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await page.reload();
  await expect($('#progress')).toHaveText('已判断 0 / 120');
  await ctx.close();
  console.log('Edge offline', width, '120 questions, 360 returns, all filters passed');
}

async function extraChecks(browser) {
  const page = await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width:1366,height:768}});
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (r.url() !== url) errors.push(r.url()); });
  await page.goto(url);
  const btn = page.locator('[data-vote=no]');
  for (const mode of ['no-preference','reduce']) {
    await page.emulateMedia({reducedMotion:mode});
    const box = await btn.boundingBox();
    await page.mouse.move(box.x + 16, box.y + 17);
    await page.mouse.down();
    const check = await btn.evaluate(b => ({
      count:b.querySelectorAll('.pulse').length,
      duration:getComputedStyle(b).transitionDuration,
      origin:b.querySelector('.pulse')?.getAnimations()[0]?.effect.getKeyframes()[0].transform,
    }));
    await page.mouse.up();
    if (mode === 'reduce') {
      assert.equal(check.duration,'0s');
      assert.equal(check.count,0);
    } else {
      assert.equal(check.count,1);
      assert.match(check.origin,/translate\(1[456](?:\.\d+)?px, 1[567](?:\.\d+)?px\)/);
      await expect(page.locator('.pulse')).toHaveCount(0);
    }
    await expect(btn).toHaveAttribute('aria-pressed','true');
    await page.locator('#reveal').click();
    await expect(page.locator('#verdict')).toBeInViewport();
    await expect(page.locator('#verdict')).toBeFocused();
    await page.locator('#return').click();
  }
  await page.setViewportSize({width:640,height:360});
  await page.locator('#open-index').click();
  await page.locator('#find-question').fill('64');
  await page.locator('#questions [data-number="64"]').click();
  await page.locator('#reveal').click();
  await page.locator('[data-method=veto_only]').click();
  await expect(page.locator('#compare-source .citation')).toHaveCount(0);
  await page.locator('[data-method=api]').click();
  await expect(page.locator('#compare-source .citation')).toHaveAttribute('data-card','manual.field_sheet');
  await page.locator('#continue').click();
  await expect(page.locator('#number')).toHaveText('第 64 题');
  await expect(page.locator('#active-filter')).toBeHidden();
  await page.locator('#open-index').click();
  await page.setViewportSize({width:1366,height:768});
  await expect(page.locator('#catalog')).toBeVisible();
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  for (const width of [360,430,600,768,900,901,1061,1280]) {
    await page.setViewportSize({width,height:800});
    await expect(page.locator('#open-index')).toBeVisible({visible:width <= 900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth), width);
    if (width <= 900) {
      await page.locator('#open-index').click();
      await page.keyboard.press('Escape');
      await expect(page.locator('#open-index')).toBeFocused();
    }
  }
  await page.close();
}

(async () => {
  await fs.mkdir(output, {recursive:true});
  const browser = await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  try {
    for (const [width,height] of [[1366,768],[390,844],[320,740]]) {
      await runContext(browser, width, height, width < 600, true);
    }
    await extraChecks(browser);
    assert.deepEqual(errors, []);
    const result = {
      edge:browser.version(), page:sha(await fs.readFile(new URL(url))), widths:[1366,390,320],
      rowsPerWidth:all.length, responsesPerWidth:all.length * methods.length,
      followUp:turns.length, gains:gained.length, regressions:dropped,
      exactCitations:fresh.rows.filter(r => r.api).length,
      offTopicAnswers:fresh.failures.filter(n => fresh.rows[n - 1].api).length,
      screenshots, errors,
    };
    await fs.writeFile(path.join(output, 'checks.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
