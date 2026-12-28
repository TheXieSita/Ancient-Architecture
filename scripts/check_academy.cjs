// node scripts/check_academy.cjs [听雨书院推演课.html]
// Walk every public branch through actual Edge controls, with networking disabled.
// Recalculate checks at the selected integer reserves using the Python solver
// directly. This test never imports the application server or opens a session.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {chromium, expect} = require('../frontend/node_modules/@playwright/test');
const {destination, teachingPages, reportPath} = require('./render_academy.cjs');

const root = path.resolve(__dirname, '..');
const home = path.resolve(process.argv[2] || destination);
const qa = path.join(root, 'work/round3/academy-qa');
const yuan = n => '¥' + n.toLocaleString('zh-CN');
const key = ids => ids.join('/') || 'opening';
const at = (page, name) => page.getByRole('button', {name, exact: true});
const amount = page => page.getByLabel('应急预留（元）');
const confirmed = page => at(page, '确认这一步');
const view = (page, n) => page.locator('.switch button').nth(n);
const go = (page, id) => page.locator('[data-action="' + id + '"]').click();
const numbers = page => page.locator('[data-value]').allTextContents();
const widths = [1440, 1366, 1024, 900, 768, 430, 390, 375, 360, 320];
const viewport = width => ({width, height: width > 900 ? 850 : 844});

function directSolver(pages) {
  // Probe immediately before and after each path or action ceases to fit,
  // plus the midpoint of each open interval and the maximum valid reserve.
  const cases = {};
  for (const [id, p] of Object.entries(pages)) {
    if (p.state.acceptance.passed) continue;
    const max = p.state.remaining;
    const points = new Set([0, max]);
    for (const a of p.actions.filter(a => a.legal)) points.add(max - a.cost);
    for (const a of p.presets || []) points.add(a.remaining);
    for (const [start] of p.routes) points.add(start - 1);
    const borders = [...points].sort((a, b) => a - b);
    for (const [i, n] of borders.entries()) {
      points.add(n + 1);
      if (i) points.add(Math.floor((n + borders[i - 1]) / 2));
    }
    cases[id] = [...points].filter(n => n >= 0 && n <= max).sort((a, b) => a - b);
  }
  const python = path.join(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const code = [
    'import json, sys',
    'from backend import engine, plan_search',
    'results={}',
    'for key, values in json.load(sys.stdin).items():',
    '    state=engine.initial()',
    '    for action in (key.split("/") if key!="opening" else []):',
    '        state,_=engine.execute(state,action)',
    '    results[key]=[]',
    '    for amount in values:',
    '        state["reserve"]=amount',
    '        results[key].append(dict(reserve=amount, check=plan_search.routes(state),',
    '            legal=[a["id"] for a in engine.action_catalog(state) if a["legal"]],',
    '            presets=[p["preview"]["legal"] for p in engine.plans(state)] if state["surveyed"] else []))',
    'print(json.dumps(results))',
  ].join('\n');
  return JSON.parse(execFileSync(python, ['-B', '-c', code], {
    cwd: root, env: {...process.env, PYTHONUTF8: '1'}, encoding: 'utf8', input: JSON.stringify(cases),
    maxBuffer: 8 * 1024 * 1024, windowsHide: true,
  }));
}

async function capture(page, name) {
  const modal = await page.locator('dialog[open]').count();
  await page.screenshot({path: path.join(qa, name + '.png'), fullPage: !modal, animations: 'disabled'});
}

async function layout(page, values = widths) {
  for (const width of values) {
    await page.setViewportSize(viewport(width));
    const result = await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]');
      const surface = dialog || document.body;
      const targets = [...surface.querySelectorAll('button, input, summary, .jump')].filter(el => el.getClientRects().length);
      return {
        page: document.documentElement.scrollWidth,
        sheetOverflow: surface.scrollWidth - surface.clientWidth,
        narrow: targets.filter(t => {
          const box = t.getBoundingClientRect();
          return box.height < 43.9 || box.width < 43.9 || box.left < 0 || box.right > innerWidth + 1;
        }).map(t => t.innerText),
      };
    });
    assert.equal(result.page, width, '横向溢出 ' + width);
    assert.ok(result.sheetOverflow <= 1, '弹窗溢出 ' + width);
    assert.deepEqual(result.narrow, [], '操作目标过窄 ' + width);
  }
}

async function walk(page, data, solver) {
  const visited = new Set();
  const stats = {states: 0, accepted: 0, actions: 0, reserves: 0, routes: 0, pending: 0, blocked: 0};
  async function walkState(id) {
    assert.ok(!visited.has(id), '重复访问 ' + id);
    visited.add(id);
    stats.states++;
    const p = data[id], s = p.state;
    const totals = [yuan(s.remaining), s.day + ' / ' + s.deadline + ' 天', yuan(s.spent)];
    assert.deepEqual(await numbers(page), totals, id);
    const scene = await page.evaluate(() => {
      const has = selector => !!document.querySelector(selector);
      return {
        repaired: has('.restored-roof'), protected: has('.roof-tarpaulin'),
        wall: has('.restored-wall'), damaged: has('.weather-bar.damaged'),
        surveyed: has('.pathology-timber-surveyed'), unknown: has('.pathology-timber-unknown'),
        last: document.querySelector('.receipt')?.textContent || '',
        complete: has('.completed'), valid: !has('[aria-invalid=true]'), replay: has('.replay-link'),
        buttons: [...document.querySelectorAll('[data-action]')].map(el => el.dataset.action),
      };
    });
    assert.equal(scene.repaired, s.roof_fixed, id);
    assert.equal(scene.protected, s.protected && !s.roof_fixed, id);
    assert.equal(scene.wall, s.wall_fixed, id);
    assert.equal(scene.damaged, s.rain_damage, id);
    assert.equal(scene.surveyed, s.surveyed && !s.timber_fixed, id);
    assert.equal(scene.unknown, !s.surveyed, id);
    assert.equal(scene.complete, s.acceptance.passed, id);
    assert.equal(scene.replay, s.surveyed && !s.acceptance.passed, id);
    assert.equal(scene.valid, true, id);
    if (p.last) {
      assert.ok(scene.last.includes(p.last.name) && scene.last.includes(yuan(p.last.cost)), id);
      for (const e of p.last.events) assert.ok(scene.last.includes(e.message), id);
    }
    if (s.acceptance.passed) {
      stats.accepted++;
      assert.deepEqual(scene.buttons, [], '验收后不能继续 ' + id);
      await expect(amount(page)).toBeDisabled();
      await expect(page.locator('.completed')).toContainText('保留 ' + s.acceptance.retained + ' 件');
      return;
    }
    assert.deepEqual(scene.buttons, p.actions.filter(a => a.legal).map(a => a.id), id);
    if (!s.surveyed) {
      await page.locator('.pin-timber').click();
      assert.doesNotMatch(await page.locator('#lesson').textContent(), /两件原构件|2 件局部受损|两处节点|保留 8 件|局部调查记录/);
    }
    // Input through the real field, then inspect the displayed result and all
    // currently enabled actions. No page globals or test-only hooks are used.
    for (const c of solver[id]) {
      await amount(page).fill(String(c.reserve));
      const permitted = await page.locator('[data-action]').evaluateAll(els => els.map(el => el.dataset.action));
      assert.deepEqual(permitted, c.legal, id + ' ' + c.reserve);
    }
    await view(page, 1).click();
    for (const c of solver[id]) {
      const context = id + '　' + c.reserve;
      const check = c.check;
      stats.reserves++;
      await amount(page).fill(String(c.reserve));
      const out = await page.evaluate(() => {
        const read = selector => document.querySelector(selector)?.textContent || '';
        return {
          available: read('[data-value=available]'), summary: read('.route-check > summary'), note: read('.route-note'),
          options: [...document.querySelectorAll('.route-paths article')].map(el => el.textContent),
          presets: [...document.querySelectorAll('.preset button')].map(el => !el.disabled),
        };
      });
      assert.equal(out.available, yuan(s.remaining - c.reserve), context);
      assert.deepEqual(out.presets, c.presets, context);
      if (check.status === 'pending') {
        stats.pending++;
        assert.match(out.note, /完成局部调查后/);
        assert.deepEqual(out.options, [], context);
      } else if (check.status === 'blocked') {
        stats.blocked++;
        assert.ok(out.note.includes(check.gap === null ? '已无可验收' : '还差 ' + yuan(check.gap) + '。'), context);
        assert.deepEqual(out.options, [], context);
      } else {
        stats.routes++;
        assert.ok(out.summary.includes(check.feasible + ' 种顺序 · ' + check.outcomes + ' 种结果'), context);
        assert.equal(out.options.length, check.options.length, context);
        for (const [index, row] of check.options.entries()) {
          for (const text of ['保留 ' + row.retained + ' 件', '共 ' + row.day + ' 天', yuan(row.spent),
            row.rain_damage ? '有雨损' : '避开雨损', '扣除预留后可用 ' + yuan(row.available),
            '同结果 ' + row.count + ' 种']) assert.ok(out.options[index].includes(text), context + '　' + text);
        }
      }
    }
    await amount(page).fill('0');
    await view(page, 0).click();
    for (const a of p.actions.filter(a => a.legal)) {
      await go(page, a.id);
      await expect(page.locator('dialog h2')).toHaveText(a.name);
      assert.deepEqual(await numbers(page), totals, '确认前不可执行 ' + id);
      if (!s.surveyed) assert.doesNotMatch(await page.locator('dialog').innerText(), /两处节点|2 件局部受损|保留 8 件/);
      await confirmed(page).click();
      stats.actions++;
      await walkState(key([...s.done, a.id]));
      await at(page, '撤销').click();
      assert.deepEqual(await numbers(page), totals, '撤销 ' + id);
    }
  }
  await walkState('opening');
  assert.equal(visited.size, Object.keys(data).length);
  assert.equal(stats.states, 68);
  assert.equal(stats.accepted, 24);
  return stats;
}

async function step(page, id) {
  await go(page, id);
  await confirmed(page).click();
}

async function demonstration(page) {
  await layout(page);
  await page.setViewportSize({width: 1366, height: 800});
  await capture(page, 'desktop-open');
  await page.locator('.pin-timber').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.observations')).toContainText('范围尚不明确');
  await page.locator('.pin-wall').click();
  await expect(page.locator('.observations')).toContainText('墙体潮湿');
  await page.locator('.pin-roof').click();
  await at(page, '教学验收 2 / 7 项').click();
  await expect(page.locator('dialog .criteria li')).toHaveCount(7);
  await page.keyboard.press('Escape');
  for (const invalid of ['', '-1', '0.5', '200001', '1e3', '5,000', ' 2']) {
    await amount(page).fill(invalid);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('[data-action]')).toHaveCount(0);
    await expect(at(page, '记录与对照')).toBeDisabled();
  }
  await amount(page).fill('0');
  await go(page, 'survey');
  await expect(page.locator('dialog')).toContainText('公开范围');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-action=survey]')).toBeFocused();
  await step(page, 'survey');
  await expect(page.locator('.observations')).toContainText('2 件局部受损');
  await at(page, '试留 55,000 元').click();
  await expect(amount(page)).toHaveValue('55000');
  await at(page, '多留 1 元').click();
  await expect(amount(page)).toHaveValue('55001');
  await expect(page.locator('.route-note')).toContainText('还差 ¥1。');
  await capture(page, 'reserve-55001');
  await at(page, '少留 1 元').click();
  await expect(amount(page)).toHaveValue('55000');
  await expect(page.locator('.preset button:disabled')).toHaveCount(2);
  await expect(page.locator('.route-paths article')).toHaveCount(1);
  const route = page.locator('.route-paths article');
  await expect(route).toContainText('临时防护 → 屋面处理 → 局部替换 → 墙体处理');
  await expect(route).toContainText('扣除预留后可用 ¥0');
  await expect(route).toContainText('共 19 天');
  await layout(page);
  await page.setViewportSize(viewport(1366));
  await capture(page, 'reserve-55000');
  await route.getByRole('button').click();
  await expect(page.locator('dialog h2')).toHaveText('临时防护');
  assert.deepEqual(await numbers(page), ['¥130,000', '3 / 30 天', '¥15,000']);
  await at(page, '取消').click();
  await route.getByRole('button').click();
  await confirmed(page).click();
  await step(page, 'roof');
  await expect(page.locator('.weather-bar')).toContainText('安然度汛');
  await step(page, 'timber_replace');
  await step(page, 'wall');
  assert.deepEqual(await numbers(page), ['¥0', '19 / 30 天', '¥145,000']);
  await expect(page.locator('.completed')).toContainText('保留 8 件');
  await capture(page, 'desktop-end');
  await at(page, '留作对照').click();
  await at(page, '重置').click();
  await at(page, '取消').click();
  await expect(page.locator('.completed')).toBeVisible();
  await at(page, '重置').click();
  await at(page, '确认重置').click();
  await expect(amount(page)).toHaveValue('0');
  await expect(page.locator('.observations')).not.toContainText('两处节点');
  await at(page, '记录与对照').click();
  await expect(page.locator('dialog')).toContainText('完成本轮局部调查后');
  assert.doesNotMatch(await page.locator('dialog').textContent(), /两处节点|2 件局部受损|8 \/ 10 件/);
  await page.keyboard.press('Escape');
  for (const id of ['survey', 'protect', 'roof', 'timber_repair', 'wall']) await step(page, id);
  await at(page, '更新对照').click();
  await page.keyboard.press('Escape');
  await at(page, '记录与对照').click();
  const dialog = page.locator('dialog');
  await expect(dialog).toContainText('多 25,000 元');
  await expect(dialog).toContainText('多 5 天');
  await expect(dialog).toContainText('多 2 件');
  await capture(page, 'desktop-compare');
  await layout(page);
  await page.setViewportSize(viewport(390));
  await capture(page, 'phone-compare');
  const [download] = await Promise.all([page.waitForEvent('download'), at(page, '导出对照').click()]);
  assert.equal(download.suggestedFilename(), '听雨书院-方案对照.txt');
  const record = await fs.readFile(await download.path(), 'utf8');
  for (const text of ['保留方案', '当前方案', '¥145,000', '¥170,000', '第 19 天', '第 24 天',
    '局部调查记录', '8 / 10 件', '10 / 10 件', '不能作为施工依据']) assert.ok(record.includes(text), text);
  await fs.writeFile(path.join(qa, 'sample-comparison.txt'), record);
  await page.keyboard.press('Escape');
  await at(page, '更新对照').click();
  await at(page, '确认替换').click();
  await expect(at(page, '已保留')).toBeDisabled();
}

async function mobile(page) {
  // With normal motion, clicks at the same point must not cross the dialog
  // boundary and select another action under the disappearing sheet.
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.goto(pathToFileURL(home).href);
  const proposal = page.locator('[data-action=survey]');
  for (let i = 0; i < 4; i++) {
    await proposal.click();
    await page.keyboard.press('Escape');
  }
  await proposal.dblclick();
  await expect(page.locator('dialog')).toHaveCount(1);
  await expect(page.locator('[data-value=spent]')).toHaveText('¥0');
  await confirmed(page).dblclick();
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(page.locator('[data-value=spent]')).toHaveText('¥15,000');
  await at(page, '试留 55,000 元').click();
  for (let i = 0; i < 10; i++) await page.locator('.experiment button').click();
  await expect(amount(page)).toHaveValue('55000');
  await expect(page.locator('.route-paths article')).toHaveCount(1);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto(pathToFileURL(home).href);
  await capture(page, 'phone-open');
  await page.locator('.pin-timber').tap();
  await expect(page.locator('.observations')).toContainText('范围尚不明确');
  await page.locator('.jump').tap();
  await expect(page.locator('[data-action=survey]')).toBeInViewport();
  await page.locator('[data-action=survey]').tap();
  await layout(page, [320, 360, 390, 430, 768, 1366, 390]);
  await confirmed(page).tap();
  await view(page, 1).tap();
  await amount(page).fill('55000');
  await capture(page, 'phone-55000');
  await amount(page).fill('0');
  await page.locator('.preset button').nth(1).tap();
  await expect(page.locator('dialog h2')).toHaveText('屋面处理');
  await expect(page.locator('dialog')).toContainText('15,000 元和 2 天');
  await capture(page, 'phone-confirm');
  await confirmed(page).tap();
  await expect(page.locator('.weather-bar.damaged')).toBeVisible();
  await expect(page.locator('.receipt')).toContainText('增加 15000 元、2 天');
  await step(page, 'timber_replace');
  await expect(page.locator('[data-action=wall]')).toContainText('¥40,000');
  await step(page, 'wall');
  assert.deepEqual(await numbers(page), ['¥50,000', '20 / 30 天', '¥150,000']);
  await capture(page, 'phone-end-rain');
  await page.setViewportSize({width: 844, height: 390});
  await at(page, '记录与对照').tap();
  const [download] = await Promise.all([page.waitForEvent('download'), at(page, '导出本轮记录').tap()]);
  const text = await fs.readFile(await download.path(), 'utf8');
  assert.match(text, /墙体处理增加 15000 元、2 天/);
  assert.doesNotMatch(text, /保留方案/);
}

async function checkReplays(page, phone) {
  await page.setViewportSize(viewport(1366));
  const {config, results} = JSON.parse(await fs.readFile(reportPath, 'utf8'));
  const {cases, model} = config.baseline_config;
  const button = page.locator('.replay-link');
  const panel = page.locator('dialog .replay');
  let reviewed = 0;
  for (const [index, [ids, reserve]] of cases.entries()) {
    await page.reload();
    await expect(button).toHaveCount(0);
    for (const id of ids) await step(page, id);
    await amount(page).fill(String(reserve));
    await expect(button).toContainText('本局有实测');
    const initial = await numbers(page);
    if (!index) await capture(page, 'desktop-replay-entry');
    await button.click();
    await expect(panel).toContainText('本机模型实测回放，非实时');
    await expect(panel).toContainText(model);
    await expect(panel).toContainText('8 次会商完成 0 次');
    await expect(panel.locator('.current-run')).toContainText('预留 ' + yuan(reserve));
    for (const guidance of [true, false]) {
      const row = results.find(r => r.actions.join('/') === ids.join('/') && r.reserve === reserve && r.guidance === guidance);
      assert.ok(row && row.error === '');
      const condition = at(page, guidance ? '给出搜索结果' : '未给搜索结果');
      await condition.click();
      await expect(condition).toHaveAttribute('aria-pressed', 'true');
      const q = row.opinions.at(-1).questions[0];
      await expect(panel.locator('blockquote')).toHaveText(q);
      const repetitions = row.opinions.flatMap(op => op.questions).filter(value => value === q).length;
      await expect(panel).toContainText('同一句问了 ' + repetitions + ' 次');
      if (guidance && row.plans.every(p => p.preview.legal)) {
        const count = results.filter(r => r.guidance && r.opinions.at(-1).questions[0] === q).length;
        await expect(panel).toContainText(count + ' 个可验收案例的最后一问完全相同');
      }
      const items = panel.locator('.replay-plans li');
      await expect(items).toHaveCount(row.plans.length);
      for (const [i, plan] of row.plans.entries()) {
        const item = items.nth(i);
        const p = plan.preview, verdict = plan.constraint_check;
        await expect(item.locator('b')).toHaveText(plan.title.split(' · ')[0]);
        if (!p.legal) {
          assert.equal(verdict.result, 'invalid');
          await expect(item.locator('.replay-metrics')).toHaveCount(0);
          await expect(item).toContainText(p.errors[0]);
          await expect(panel).toContainText('最少还差 ¥5,000');
          assert.ok(!(await panel.innerText()).includes('支出 ' + yuan(p.cost)));
        } else {
          assert.ok(p.acceptance.passed);
          const stats = await item.locator('.replay-metrics').innerText();
          for (const label of ['保留 ' + p.acceptance.retained + ' 件', '共 ' + p.end_day + ' 天',
            '支出 ' + yuan(200000 - p.remaining), '可用 ' + yuan(p.remaining - reserve)]) assert.ok(stats.includes(label), label);
          if (verdict.result === 'alternative') await expect(item).toContainText('省 ' + yuan(verdict.savings));
        }
      }
      await layout(page);
      await page.setViewportSize(viewport(1366));
      if (index === 0 || (index === 2 && guidance)) {
        await capture(page, 'replay-' + (index + 1) + (guidance ? '-search' : '-plain'));
      }
      const extra = panel.locator('.replay-other');
      await extra.locator('summary').click();
      for (const question of new Set(row.opinions.flatMap(op => op.questions))) await expect(panel).toContainText(question);
      const attempt = row.tools.find(t => t.role === '预算员');
      if (attempt.result.errors.length) await expect(extra).toContainText(attempt.result.errors[0]);
      if (index === 3 && !guidance) {
        await extra.scrollIntoViewIfNeeded();
        await capture(page, 'replay-4-budget');
      }
      await layout(page, [320, 390, 1366]);
      reviewed++;
    }
    await at(page, '返回推演').click();
    assert.deepEqual(await numbers(page), initial);
    await expect(amount(page)).toHaveValue(String(reserve));
    // Off by one, same actions in a different order, and the familiar 55,000
    // budget exercise without the roof step have no matching recording.
    for (const mismatch of [reserve + 1, ...(!index || index === 1 ? [55000] : index === 2 ? [35000] : [])]) {
      await amount(page).fill(String(mismatch));
      await expect(button).toContainText('查看复现条件');
      await button.click();
      await expect(panel).toContainText('没有与本轮顺序和预留完全相同的实测记录');
      await expect(panel.locator('blockquote, .replay-turn, .replay-plans')).toHaveCount(0);
      await expect(panel.locator('.case-directions li')).toHaveCount(4);
      await layout(page, [320, 390, 1366]);
      if (index === 0 && mismatch === 55000) await capture(page, 'replay-unmatched');
      await page.keyboard.press('Escape');
      await expect(button).toBeFocused();
      await expect(amount(page)).toHaveValue(String(mismatch));
    }
  }
  await phone.setViewportSize(viewport(390));
  await phone.reload();
  await step(phone, 'survey');
  await phone.locator('.replay-link').tap();
  await capture(phone, 'phone-replay');
  await at(phone, '未给搜索结果').tap();
  await expect(phone.locator('dialog .replay-plans')).toContainText('省 ¥5,000');
  await at(phone, '返回推演').tap();
  await at(phone, '撤销').tap();
  await expect(phone.locator('.replay-link, .replay')).toHaveCount(0);
  assert.equal(reviewed, 8);
  return {replayCases: cases.length, recordings: reviewed, trace: config.trace};
}

async function main() {
  await fs.mkdir(qa, {recursive: true});
  const pages = teachingPages(), checks = directSolver(pages);
  const bytes = await fs.readFile(home);
  const markup = bytes.toString('utf8');
  assert.doesNotMatch(markup, /<script\s+src|<link\s+rel|两处节点|2 件局部受损/);
  assert.match(markup, /connect-src 'none'/);
  const browser = await chromium.launch({headless: true, channel: 'msedge', args: ['--disable-background-networking']});
  const errors = [];
  try {
    async function create(mobile = false) {
      const ctx = await browser.newContext({
        offline: true, serviceWorkers: 'block', acceptDownloads: true, reducedMotion: 'reduce',
        hasTouch: mobile, isMobile: mobile, viewport: viewport(mobile ? 390 : 1366),
      });
      ctx.setDefaultTimeout(4500);
      ctx.on('request', r => {
        if (!/^(file:|blob:|data:)/i.test(r.url())) errors.push('外部请求 ' + r.url().slice(0,100));
      });
      await ctx.route(/^https?:/i, r => r.abort());
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => {if (m.type() === 'error') errors.push(m.text().slice(0, 200));});
      return page;
    }
    const desk = await create();
    await desk.goto(pathToFileURL(home).href);
    await expect(desk.locator('h1')).toHaveText('听雨书院推演课');
    await demonstration(desk);
    const phone = await create(true);
    await mobile(phone);
    const replays = await checkReplays(desk, phone);
    console.log('桌面、手机、预留边界、操作确认、雨损、对照和下载已通过，开始全分支核验。');
    await desk.setViewportSize(viewport(1366));
    await desk.reload();
    const stats = await walk(desk, pages, checks);
    for (const page of [desk, phone]) {
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    }
    assert.deepEqual(errors, []);
    const report = {edge: browser.version(), file: path.basename(home), bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), widths, ...stats, ...replays,
      networkRequests: 0, browserErrors: 0, webStorageKeys: 0};
    await fs.writeFile(path.join(qa, 'checks.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(report);
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
