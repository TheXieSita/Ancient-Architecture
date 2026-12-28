// Build the public, deterministic teaching exercise. This never opens a session.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {build} = require('../frontend/node_modules/esbuild');

const root = path.resolve(__dirname, '..');
const destination = path.join(root, 'work/round3/听雨书院推演课.html');
const digest = text => createHash('sha256').update(text).digest('base64');

function teachingPages() {
  const python = path.join(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const pages = JSON.parse(execFileSync(python, ['-B', path.join(__dirname, 'academy_states.py')], {
    cwd: root, env: {...process.env, PYTHONUTF8: '1'}, encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024, windowsHide: true,
  }));
  assert.equal(Object.keys(pages).length, 68, '教学规则变化，请重新核对可达范围');
  for (const [id, page] of Object.entries(pages)) {
    const {state, actions, routes} = page;
    assert.equal(id, state.done.join('/') || 'opening');
    assert.equal(routes[0][0], 0);
    if (!state.surveyed) {
      // The catalogue's static replacement explanation names the number of
      // parts. Use its public conditional quote until the survey is confirmed.
      for (const a of actions) if (a.id.startsWith('timber_')) a.explanation = a.impact;
      assert.doesNotMatch(JSON.stringify(page), /e-survey|两件原构件|两处节点|2 件局部受损/);
    }
    if (!state.acceptance.passed) {
      for (const a of actions) if (a.legal) assert.ok(pages[[...state.done, a.id].join('/')]);
    }
  }
  return pages;
}

// Read only the final public report. The file pin is also a change detector
// for metrics and questions, not a signature or a claim about model provenance.
const reportPath = path.join(root, 'docs/council-adapter.json');
const sealedHash = '8efa8194bb8b2be78275019ec7a90dcb81c55bd4e199162be62354aef2568a1f';

async function publicReplays(pages) {
  const raw = (await fs.readFile(reportPath, 'utf8')).replace(/\r\n?/g, '\n');
  assert.equal(createHash('sha256').update(raw).digest('hex'), sealedHash,
    '会商报告与核对过的公开记录不同，请先复算并核对原问和展示范围');
  const {config, results, baseline_metrics: old} = JSON.parse(raw);
  const {model, cases} = config.baseline_config;
  assert.equal(cases.length, 4);
  assert.equal(results.length, 8);

  function replay(done, reserve, guidance) {
    const matches = results.filter(r => r.guidance === guidance && r.reserve === reserve && r.actions.join('/') === done);
    assert.equal(matches.length, 1);
    const {opinions, plans, tools, error} = matches[0];
    assert.equal(error, '', '未完成的会商不能展示为成功记录');
    const coordinator = opinions.at(-1);
    assert.equal(coordinator.role, '施工协调员');
    const question = coordinator.questions[0];
    const all = opinions.flatMap(op => op.questions.map(text => ({
      role: op.role, text, source: op.evidence_ids.length ? op.short_rationale.split(' · ')[0] : '',
    })));
    const others = all.filter((q, i) => q.text !== question && all.findIndex(other => other.text === q.text) === i);
    const state = pages[done].state;
    assert.ok(state.surveyed && !state.acceptance.passed && reserve >= 0 && reserve <= state.remaining);
    const [, space] = pages[done].routes.filter(([start]) => start <= reserve).at(-1);
    assert.equal(plans.length, 2);
    const proposals = plans.map(({preview: p, constraint_check: c, title}, i) => {
      const ids = p.action_ids;
      assert.deepEqual(ids, coordinator.plans[i].action_ids);
      const name = title.split(' · ')[0];
      if (c.result === 'invalid') {
        assert.equal(p.legal, false);
        assert.equal(space.status, 'blocked');
        // Partial cost and duration before a rejected step are not a quote.
        return {name, ids, status: c.result, problems: p.errors};
      }
      assert.ok(p.legal && p.acceptance.passed && !p.unknowns.length);
      const end = pages[[done, ...ids].join('/')].state;
      assert.ok(end.acceptance.passed && end.remaining >= reserve);
      assert.equal(end.spent, state.spent + p.cost);
      assert.equal(end.remaining, p.remaining);
      assert.equal(end.day, p.end_day);
      assert.equal(end.acceptance.retained, p.acceptance.retained);
      assert.equal(space.status, 'ready');
      const match = path => space.options.some(o => o.actions.join('/') === path.join('/'));
      if (c.result === 'alternative') {
        assert.ok(!guidance && match(c.actions));
        const better = pages[[done, ...c.actions].join('/')].state;
        assert.equal(c.savings, end.spent - better.spent);
        assert.equal(c.days, end.day - better.day);
        return {name, ids, status: c.result, savings: c.savings, days: c.days};
      }
      assert.equal(c.result, 'frontier');
      assert.ok(match(ids));
      return {name, ids, status: c.result};
    });
    const attempts = tools.filter(t => t.role === '预算员');
    assert.equal(attempts.length, 1);
    const attempt = attempts[0];
    const budget = {ids: attempt.arguments.action_ids, passed: !!attempt.result.acceptance?.passed,
      problems: attempt.result.errors};
    return {question, mentions: all.filter(q => q.text === question).length, others, proposals, budget};
  }
  // No pilots, prompts, paths, model calls or raw tool traces in the classroom file.
  return {
    model, oldCases: old.search.count + old.plain.count, oldComplete: old.search.complete + old.plain.complete,
    cases: cases.map(([actions, reserve]) => ({
      actions, reserve,
      search: replay(actions.join('/'), reserve, true),
      plain: replay(actions.join('/'), reserve, false),
    })),
  };
}

async function render() {
  const pages = teachingPages();
  const recordings = await publicReplays(pages);
  // An offline file necessarily contains every branch. Keep future screens
  // out of the document and search results. This is not a security boundary.
  const packed = Buffer.from(JSON.stringify({pages, recordings})).toString('base64');
  const result = await build({
    entryPoints: [path.join(root, 'frontend/src/features/tingyu/AcademyLesson.tsx')],
    outdir: path.dirname(destination), write: false, bundle: true, minify: true,
    legalComments: 'inline', charset: 'utf8', target: 'es2022', jsx: 'automatic',
    define: {'process.env.NODE_ENV': '"production"', __ACADEMY_DATA__: JSON.stringify(packed)},
  });
  const bundle = ext => result.outputFiles.find(f => f.path.endsWith(ext)).text.replace(/\r\n?/g, '\n');
  const css = bundle('.css'), js = bundle('.js');
  assert.doesNotMatch(css, /<\/style|@import|url\(\s*['"]?(?:https?:|\/\/)/i);
  assert.doesNotMatch(js, /<\/script/i);
  const csp = `default-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${digest(css)}'; script-src 'sha256-${digest(js)}'`;
  const html = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>听雨书院推演课 · 古建修缮局</title><style>${css}</style></head>
<body><div id="lesson"></div><noscript>请用启用了 JavaScript 的浏览器打开此离线推演课。</noscript>
<script>${js}</script></body></html>`;
  await fs.mkdir(path.dirname(destination), {recursive: true});
  await fs.writeFile(destination, html);
  console.log(`已生成 ${destination}（${Object.keys(pages).length} 个教学状态，${Buffer.byteLength(html)} 字节）`);
}

module.exports = {teachingPages, publicReplays, reportPath, destination};
if (require.main === module) render().catch(error => {console.error(error); process.exitCode = 1;});
