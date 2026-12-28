// No dev server, credentials, real workstation, or API. Test the final bytes with installed Edge.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { resolve, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('../frontend/node_modules/@playwright/test');
const { PNG } = require('../frontend/node_modules/pngjs');
const { inputs, output } = require('./render_hall_lesson.cjs');
const file = resolve(process.argv[2] || output);
const qa = resolve(process.argv[3] || join(__dirname, '../work/round3/hall-qa/proof'));
const url = pathToFileURL(file).href;
const hash = (bytes, format = 'hex') => createHash('sha256').update(bytes).digest(format);
const issues = [];
const results = [];
const comparisons = [];
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' });

async function verifyPackage() {
  const html = await readFile(file, 'utf8');
  const payload = html.match(/<script id="hall-files" type="application\/json">([^<]+)<\/script>/)[1];
  const files = JSON.parse(payload);
  assert.deepEqual(Object.keys(files), Object.keys(inputs));
  for (const [name, expected] of Object.entries(inputs)) assert.equal(hash(Buffer.from(files[name], 'base64')), expected);
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /^default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; img-src blob:;/);
  assert.doesNotMatch(csp, /unsafe|https?:|data:|'self'/);
  const js = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(csp.includes("script-src 'sha256-" + hash(js, 'base64') + "'"));
  assert.ok(js.includes(hash(payload)));
  assert.equal((html.replace(js, '').match(/<script[ >]/g) || []).length, 2);
  assert.doesNotMatch(js, /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/i);
  const damage = html.replace(payload, (payload[0] === '{' ? '!' : '{') + payload.slice(1));
  const damagedPath = join(qa, '校验异常测试.html');
  try { await writeFile(damagedPath, damage, { flag: 'wx' }); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    assert.equal(hash(await readFile(damagedPath)), hash(damage), '请改用新的 QA 输出目录');
  }
  return { hash: hash(html), bytes: Buffer.byteLength(html), damagedUrl: pathToFileURL(damagedPath).href };
}

async function open(browser, width, height, target = url, motion = 'reduce') {
  const touch = width <= 960;
  const context = await browser.newContext({
    viewport: { width, height }, locale: 'zh-CN', offline: true, serviceWorkers: 'block',
    hasTouch: touch, isMobile: touch, acceptDownloads: true, reducedMotion: motion,
  });
  const metrics = { width, height, document: 0, localImages: 0, network: 0 };
  results.push(metrics);
  context.setDefaultTimeout(10000);
  context.on('request', req => {
    if (req.method() === 'GET' && req.url() === target) metrics.document++;
    else if (req.method() === 'GET' && req.url().startsWith('blob:')) metrics.localImages++;
    else {
      metrics.network++;
      issues.push(req.method() + ' ' + req.url().slice(0, 80));
    }
  });
  await context.route(/^https?:/i, route => route.abort());
  await context.addInitScript(() => {
    window.lessonViolations = [];
    document.addEventListener('securitypolicyviolation', event => window.lessonViolations.push(event.violatedDirective));
  });
  const p = await context.newPage();
  p.on('pageerror', error => issues.push(error.message));
  p.on('console', m => { if (m.type() === 'error') issues.push(m.text().slice(0, 300)); });
  p.on('websocket', () => issues.push('WebSocket'));
  p.on('popup', () => issues.push('意外弹窗'));
  const start = Date.now();
  await p.goto(target);
  async function loaded() {
    await expect(button(p, '恢复默认视角')).toBeVisible({ timeout: 35000 });
    const model = p.locator('model-viewer');
    const facts = await model.evaluate(m => ({
      loaded: m.loaded, visible: m.modelIsVisible, materials: m.model.materials.length,
      animations: m.availableAnimations, count: document.querySelectorAll('model-viewer').length,
    }));
    assert.deepEqual(facts, { loaded: true, visible: true, materials: 58, animations: ['Study'], count: 1 });
    await expect(button(p, /观察单 0\/3/)).toBeEnabled();
    metrics.readyMs ??= Date.now() - start;
  }
  async function finish() {
    const state = await p.evaluate(() => ({
      policy: window.lessonViolations, persistent: localStorage.length, session: sessionStorage.length,
      external: [...document.links].some(a => !a.href.startsWith('blob:')),
      unexpected: document.querySelectorAll('iframe,script[src],link[rel=preload],video,audio').length,
    }));
    assert.deepEqual(state, { policy: [], persistent: 0, session: 0, external: false, unexpected: 0 });
    await context.close();
    assert.deepEqual(issues, []);
  }
  return { p, loaded, finish };
}

async function snap(p, name, fullPage = false) {
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  const layout = await p.evaluate(() => ({
    viewport: innerWidth, page: document.documentElement.scrollWidth,
    dialog: [...document.querySelectorAll('dialog[open]')].some(d => d.scrollWidth > d.clientWidth + 1),
    controls: [...document.querySelectorAll('.hall-mast button, .hall-views, .hall-tools, .hall-parts, .hall-assignment')]
      .some(el => el.scrollWidth > el.clientWidth + 2),
  }));
  assert.ok(layout.page <= layout.viewport + 1 && !layout.dialog && !layout.controls,
    name + ' ' + JSON.stringify(layout));
  await p.screenshot({ path: join(qa, name + '.png'), fullPage, animations: 'disabled' });
}

async function download(p, trigger, expected) {
  const [item] = await Promise.all([p.waitForEvent('download'), trigger.click()]);
  assert.equal(item.suggestedFilename(), expected);
  const chunks = [];
  for await (const chunk of await item.createReadStream()) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  assert.ok(bytes.length > 100);
  return bytes;
}

// Read pixels from the actual renderer independently, then compare them to the
// classroom confirmation image. Neither side reads the decorative page chrome.
async function pixels(p, selector) {
  return p.locator(selector).evaluate(async el => {
    const live = el.tagName === 'MODEL-VIEWER';
    const image = live ? new Image() : el;
    if (live) image.src = URL.createObjectURL(await el.toBlob({ mimeType: 'image/png' }));
    try {
      await image.decode();
      const cv = document.createElement('canvas');
      cv.width = image.naturalWidth;
      cv.height = image.naturalHeight;
      const ctx = cv.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let visible = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 120) visible++;
      const digest = await crypto.subtle.digest('SHA-256', data);
      if (live) window.referencePixels = data;
      const reference = window.referencePixels;
      let diff = 0;
      if (reference.length !== data.length) throw Error('模型和预览尺寸不一致');
      for (let i = 0; i < data.length; i++) diff += Math.abs(data[i] - reference[i]);
      return { pixels: visible, digest: Array.from(new Uint8Array(digest)).join('.'), meanDelta: diff / data.length };
    } finally {
      if (live) URL.revokeObjectURL(image.src);
    }
  });
}

async function move(p, index) {
  if (index === 2) await p.getByLabel('构件讲解').selectOption('7');
  else await button(p, index ? '独看斗拱' : '揭顶').click();
  await expect.poll(() => p.locator('model-viewer').evaluate(m => Math.round(m.currentTime))).toBe([2, 4, 0][index]);
  await p.waitForTimeout(380);
  await expect(p.locator('.hall-assignment .primary')).toBeVisible();
  await expect(p.locator('model-viewer')).toBeInViewport({ ratio: .99 });
}

async function mobileReading(p, width) {
  const model = p.locator('model-viewer');
  const panel = p.locator('.viewer-reading');
  const reveal = button(p, '揭顶');
  const checkCanvas = async () => {
    await expect(model).toBeInViewport({ ratio: .99 });
    const canvas = await model.boundingBox();
    assert.ok(canvas.height >= 128 && canvas.width >= 240, JSON.stringify(canvas));
    assert.ok(await model.evaluate(m => {
      const r = m.getBoundingClientRect();
      return m.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), '检查面板不能遮挡模型');
    await expect(button(p, '快速截图')).toBeInViewport({ ratio: .99 });
  };
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await panel.evaluate(e => { e.scrollTop = e.scrollHeight; });
  await reveal.tap();
  await expect.poll(() => model.evaluate(m => Math.round(m.currentTime))).toBe(2);
  await checkCanvas();
  await expect(reveal).toBeInViewport({ ratio: .99 });
  await snap(p, 'pinned-roof-' + width);
  const base = await model.boundingBox();
  const material = button(p, '朱漆梁柱');
  await material.tap();
  await expect(material).toHaveAttribute('aria-pressed', 'true');
  await checkCanvas();
  await snap(p, 'pinned-material-' + width);
  await p.getByLabel('构件讲解').selectOption('7');
  await expect(p.locator('.hall-note')).toContainText('柱础');
  await checkCanvas();
  await reveal.focus();
  await p.keyboard.press('Enter');
  await expect(reveal).toBeFocused();
  await expect(reveal).toHaveAttribute('aria-pressed', 'true');
  await expect(reveal).toBeInViewport({ ratio: .99 });
  await checkCanvas();
  assert.deepEqual(await model.boundingBox(), base, '连续选择不应移动画布');
  await panel.evaluate(e => { e.scrollTop = 0; });
  await p.getByLabel('切换视角').selectOption('front');
  await checkCanvas();
  await button(p, '恢复默认视角').click();
}

async function worksheet(p, tag) {
  const seen = new Set();
  await button(p, '观察单 0/3').click();
  await snap(p, tag + '-sheet');
  for (const [i, name] of ['揭顶看梁架', '独看斗拱', '找柱础'].entries()) {
    await button(p, '去观察' + name).click();
    if (p.viewportSize().width <= 960) {
      const target = i === 2 ? p.getByLabel('构件讲解') : button(p, i ? '独看斗拱' : '揭顶');
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport({ ratio: .99 });
      await expect(p.locator('.hall-assignment .primary')).toHaveCount(0);
    }
    if (!i) {
      await button(p, '取景').click();
      await expect(p.locator('.hall-assignment')).toContainText('还不符合');
    }
    await move(p, i);
    await snap(p, tag + '-study-' + (i + 1), true);
    const live = await pixels(p, 'model-viewer');
    assert.ok(live.pixels > 3000);
    await button(p, '取景').click();
    await expect(p.locator('.hall-shot img')).toBeVisible();
    let captured = await pixels(p, '.hall-shot img');
    // Re-rendering the same scene can change individual antialiased edges.
    // Bound channel error to 0.1 out of 255, then require the stored image
    // and confirmed preview to match exactly, byte for byte.
    comparisons.push({ tag, sequence: i + 1, meanDelta: captured.meanDelta });
    assert.ok(captured.meanDelta < 0.1 && Math.abs(live.pixels - captured.pixels) < 20,
      '预览必须是取景时的模型画面 ' + JSON.stringify(comparisons));
    seen.add(captured.digest);
    if (!i) {
      await button(p, '取消并重拍').click();
      await expect(button(p, '观察单 0/3')).toBeVisible();
      await button(p, '取景').click();
      captured = await pixels(p, '.hall-shot img');
    }
    await p.locator('.hall-shot input').fill(['可见平行横梁。', '转角的构件朝相邻两面伸出。', '木柱下方有石础，还要看另一侧。'][i]);
    await snap(p, tag + '-confirm-' + (i + 1));
    await button(p, '收进观察单').click();
    await expect(p.locator('.hall-sheet img')).toHaveCount(i + 1);
    assert.deepEqual(await pixels(p, '.hall-sheet section:nth-of-type(' + (i + 1) + ') img'), captured);
  }
  assert.equal(seen.size, 3);
  const save = p.getByRole('link', { name: '下载观察单 PNG' });
  const sheet = await download(p, save, '听雨轩-观察单.png');
  const decoded = PNG.sync.read(sheet);
  assert.deepEqual([decoded.width, decoded.height], [1500, 1960]);
  for (let i = 0; i < 3; i++) {
    let dark = 0;
    for (let y = 300 + i * 485; y < 735 + i * 485; y++)
      for (let x = 65; x < 839; x++) if (decoded.data[(y * 1500 + x) * 4] < 150) dark++;
    assert.ok(dark > 2000, '观察单图像内容不足');
  }
  await writeFile(join(qa, tag + '-观察单.png'), sheet);
  await snap(p, tag + '-complete');
  await button(p, '更换揭顶看梁架').click();
  await button(p, '取消本次取景').click();
  await button(p, '观察单 3/3').click();
  assert.equal(hash(await download(p, save, '听雨轩-观察单.png')), hash(sheet), '取消替换不应改变原图');
  await button(p, '更换揭顶看梁架').click();
  await move(p, 0);
  await button(p, '缩小').click();
  await p.waitForTimeout(450);
  await button(p, '取景').click();
  await button(p, '确认更换').click();
  assert.notEqual(hash(await download(p, save, '听雨轩-观察单.png')), hash(sheet));
  await p.keyboard.press('Escape');
  await expect(p.locator('dialog')).toHaveCount(0);
}

async function features(p) {
  const viewer = p.locator('model-viewer');
  const click = name => button(p, name).click();
  await click('模型说明');
  await p.locator('.hall-about summary').click();
  await expect(p.locator('.hall-about pre')).toContainText('@google/model-viewer 4.1.0');
  await p.keyboard.press('Escape');
  const glb = await download(p, p.locator('.hall-download'), 'song-hall-mobile.glb');
  assert.equal(hash(glb), inputs['song-hall-mobile.glb']);
  for (let round = 0; round < 3; round++) {
    await click('构件热点');
    await expect(p.locator('.hall-pin')).toHaveCount(12);
    await click('观察正脊');
    await expect(p.locator('.hall-pin')).toHaveCount(0);
    await expect(p.locator('.hall-note')).toContainText('正脊');
  }
  await click('恢复默认视角');
  await click('构件热点');
  await snap(p, 'desktop-pins');
  await click('构件热点');
  for (let i = 0; i < 12; i++) {
    await p.getByLabel('构件讲解').selectOption(String(i));
    await expect(p.locator('.hall-note-no')).toContainText(String(i + 1).padStart(2, '0'));
  }
  await click('斗拱特写');
  assert.ok(await viewer.evaluate(m =>
    m.model.materials.some(t => t.name.startsWith('铺作·') && t.emissiveFactor[0] > 0)));
  await click('正面视角');
  await expect(button(p, '正面视角')).toHaveAttribute('aria-pressed', 'true');
  for (const [i, label] of ['完整建筑', '室内书斋', '揭顶', '结构分解', '独看斗拱'].entries()) {
    await click(label);
    await expect.poll(() => viewer.evaluate(m => Math.round(m.currentTime))).toBe(i);
    if (i === 3) await snap(p, 'desktop-exploded');
  }
  await click('恢复默认视角');
  const scenes = new Set();
  for (const scene of ['paper', 'mist', 'dusk', 'night', 'ink']) {
    await p.getByLabel('展陈环境').selectOption(scene);
    await expect(viewer).toHaveAttribute('environment-image', '/examples/hall-' + scene + '.hdr');
    await p.waitForTimeout(230);
    scenes.add((await pixels(p, 'model-viewer')).digest);
    if (scene === 'night') await snap(p, 'desktop-night');
  }
  assert.equal(scenes.size, 5);
  await click('朱漆梁柱');
  await expect(button(p, '朱漆梁柱')).toHaveAttribute('aria-pressed', 'true');
  const transparent = PNG.sync.read(await download(p, button(p, '快速截图'), '建筑视角.png'));
  assert.equal(transparent.data[3], 0);
  await p.locator('.hall-export summary').click();
  await p.locator('.hall-export input').check();
  const opaque = PNG.sync.read(await download(p, button(p, '保存当前视角截图'), '建筑视角.png'));
  assert.deepEqual([...opaque.data.slice(0, 4)], [238, 237, 232, 255]);
  const params = JSON.parse(await download(p, button(p, '保存视角参数'), '建筑视角参数.json'));
  assert.equal(params.highlightedMaterial, '朱漆梁柱');
  assert.equal(params.sha256, inputs['song-hall-mobile.glb']);
  assert.equal(params.model, 'song-hall-mobile.glb');
  await p.locator('.hall-export summary').click();
  await click('沉浸式导览');
  await click(/^暂停 · /);
  await expect(p.locator('.hall-tour-status')).toContainText('已暂停');
  await click(/^继续 · /);
  await click('退出导览');
  await click('缓慢自动旋转');
  await expect(viewer).toHaveAttribute('auto-rotate', '');
  await click('暂停旋转');
  const before = await viewer.evaluate(m => m.getCameraOrbit().theta);
  await viewer.dragTo(viewer, { sourcePosition: { x: 140, y: 150 }, targetPosition: { x: 280, y: 175 } });
  await expect.poll(() => viewer.evaluate(m => m.getCameraOrbit().theta)).not.toBe(before);
  await click('恢复默认视角');
}

async function run() {
  await mkdir(qa, { recursive: true });
  const facts = await verifyPackage();
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-networking'] });
  const version = browser.version();
  try {
    for (const [width, height] of [[1366, 768], [390, 844], [320, 640], [844, 390], [568, 320], [768, 1024], [1024, 768]]) {
      const { p, loaded, finish } = await open(browser, width, height);
      await loaded();
      await snap(p, 'ready-' + width, true);
      console.log('进入离线课堂', width, height);
      if (width === 1366) await features(p);
      if (width <= 960) {
        await mobileReading(p, width);
        await p.getByLabel('切换视角').selectOption('front');
        await p.getByLabel('构件特写', { exact: true }).selectOption('4');
        await expect(p.locator('.hall-note')).toContainText('斗拱');
        await button(p, '恢复默认视角').click();
      }
      if ([1366, 390, 320].includes(width)) {
        await button(p, '全屏查看').click();
        await expect(p.locator('model-viewer')).toHaveAttribute('touch-action', 'none');
        await button(p, '退出全屏').click();
        await expect(p.locator('model-viewer')).toHaveAttribute('touch-action', 'pan-y');
        await worksheet(p, 'view-' + width);
        await p.reload();
        await loaded();
      }
      await finish();
    }
    {
      const { p, loaded, finish } = await open(browser, 1440, 900, url, 'no-preference');
      await loaded();
      await button(p, '沉浸式导览').click();
      await expect(p.locator('.hall-placard strong')).toHaveText('歇山轮廓', { timeout: 12000 });
      await button(p, '退出导览').click();
      await finish();
    }
    {
      const { p, finish } = await open(browser, 390, 844, facts.damagedUrl);
      await expect(p.getByRole('alert')).toContainText('校验失败');
      await expect(p.locator('model-viewer')).toHaveCount(0);
      await snap(p, 'damaged');
      await finish();
    }
  } finally { await browser.close(); }
  const disabled = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-webgl', '--disable-background-networking'] });
  try {
    const { p, finish } = await open(disabled, 390, 844);
    await expect(p.getByRole('alert')).toContainText('WebGL 2');
    await expect(p.locator('model-viewer')).toHaveCount(0);
    await snap(p, 'no-webgl');
    await Promise.all([p.waitForEvent('load'), button(p, '重新载入本页').click()]);
    await expect(p.getByRole('alert')).toContainText('WebGL 2');
    await finish();
  } finally { await disabled.close(); }
  const summary = { version, htmlSHA256: facts.hash, bytes: facts.bytes, results, comparisons, issues };
  await writeFile(join(qa, '验收.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(summary);
}
run().catch(error => { console.error(error, issues); process.exitCode = 1; });
