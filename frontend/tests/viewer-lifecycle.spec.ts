import { test, expect, type Page } from '@playwright/test';
import type { ModelViewerElement } from '@google/model-viewer/lib/model-viewer.js';
import { TOUR_STOP_MS, type ModelElement } from '../src/features/viewer/viewerState';

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

async function openHall(page: Page) {
  const errors: string[] = [];
  const glbs: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('.glb')) glbs.push(path);
    if (request.method() !== 'GET') errors.push(request.method() + ' ' + path);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?viewer=sample&quality=mobile');
  const model = page.locator('.gallery-host model-viewer');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const ready = button('恢复默认视角');
  await expect(ready).toBeVisible({ timeout: 50000 });
  await expect(model).toHaveAttribute('interpolation-decay', '0');
  return { model, button, ready, errors, glbs };
}

test('构件热点开关保留镜头和分层，标记跟随揭顶、分解和独看斗拱', async ({ page }) => {
  test.setTimeout(90000);
  const { model, button, errors, glbs } = await openHall(page);
  const toggle = button('构件热点');
  const pins = model.locator('.hall-pin');
  const view = () => model.evaluate((m: ModelElement) => ({
    orbit: m.getCameraOrbit(), target: m.getCameraTarget(), fov: m.getFieldOfView(), time: m.currentTime,
  }));
  const heights = () => model.evaluate((m: ModelViewerElement) =>
    Array.from(m.querySelectorAll('.hall-pin'), pin => m.queryHotspot(pin.slot)?.position.y));
  await button('揭顶').click();
  await expect.poll(async () => (await view()).time).toBe(2);
  await button('朱漆梁柱').click();
  const roofless = await view();
  await toggle.click();
  await expect(button('揭顶')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('朱漆梁柱')).toHaveAttribute('aria-pressed', 'true');
  await expect(pins).toHaveCount(8);
  expect(await pins.allTextContents()).toEqual(['05', '06', '07', '08', '09', '10', '11', '12']);
  expect(await view()).toEqual(roofless);
  await toggle.click();
  await expect(pins).toHaveCount(0);
  expect(await view()).toEqual(roofless);

  await button('结构分解').click();
  await expect.poll(async () => (await view()).time).toBe(3);
  const exploded = await view();
  await button('打开灵灵助手').click();
  const input = page.getByLabel('询问灵灵');
  await input.fill('显示热点');
  await input.press('Enter');
  await expect(pins).toHaveCount(12);
  await button('最小化灵灵').click();
  await expect.poll(async () => (await heights()).slice(0, 6)).toEqual([6.35, 5.57, 4.53, 4.91, 3.73, 2.6]);
  expect(await view()).toEqual(exploded);
  await button('独看斗拱').click();
  await toggle.click();
  await expect(pins).toHaveCount(1);
  await expect(button('观察斗拱')).toBeVisible();
  expect(await heights()).toEqual([2.99]);
  await button('观察斗拱').click();
  await expect(page.locator('.hall-note')).toContainText('斗拱');
  await expect(pins).toHaveCount(0);

  await button('正面视角').click();
  const front = await view();
  await model.dragTo(model, { sourcePosition: { x: 120, y: 130 }, targetPosition: { x: 210, y: 160 } });
  await expect.poll(async () => (await view()).orbit).not.toEqual(front.orbit);
  const adjusted = await view();
  await toggle.click();
  await expect(pins).toHaveCount(12);
  expect(await view()).toEqual(adjusted);
  await toggle.click();
  expect(await view()).toEqual(adjusted);
  expect(glbs).toEqual(['/examples/song-hall-mobile.glb']);
  expect(errors).toEqual([]);
});

test('窄屏点选热点只滚动阅读区，键盘再次选择同一构件也能读到讲解', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  const { model, button, errors, glbs } = await openHall(page);
  const reading = page.locator('.viewer-reading');
  const note = reading.locator('.hall-note');
  const pin = button('观察斗拱');
  const scrollDown = () => reading.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const position = () => page.evaluate(() => [window.scrollY, document.querySelector('.app-main')!.scrollTop]);
  const frame = await model.boundingBox();
  const outer = await position();
  await scrollDown();
  await button('结构分解').click();
  await expect.poll(() => model.evaluate((m: ModelElement) => m.currentTime)).toBe(3);
  await expect(reading.locator('.hall-placard')).not.toBeInViewport({ ratio: 1 });
  await scrollDown();
  await button('构件热点').click();
  await expect(pin).toHaveText('05');
  await pin.click();
  await expect(note).toContainText('斗拱');
  await expect(note).toBeInViewport({ ratio: 1 });
  const view = () => model.evaluate((m: ModelElement) => ({
    orbit: m.getCameraOrbit(), target: m.getCameraTarget(), fov: m.getFieldOfView(),
  }));
  const closeUp = await view();
  expect(closeUp.target.y).toBeCloseTo(2.99);
  expect(closeUp.orbit.radius).toBeCloseTo(2.15);

  await button('独看斗拱').click();
  await scrollDown();
  await button('构件热点').click();
  await expect(pin).toBeVisible();
  await expect(reading.locator('.hall-placard')).not.toBeInViewport();
  await pin.press('Enter');
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(button('关闭讲解')).toBeFocused();
  expect(await view()).toEqual(closeUp);
  expect(await model.boundingBox()).toEqual(frame);
  expect(await position()).toEqual(outer);
  expect(glbs).toEqual(['/examples/song-hall-mobile.glb']);
  expect(errors).toEqual([]);
});

test('展陈光照、材质与动态偏好原位更新，只有切换精度才替换模型', async ({ page }) => {
  test.setTimeout(120000);
  const { model, button, ready, glbs, errors } = await openHall(page);
  const first = await model.elementHandle();
  const emission = (name: string) => model.evaluate((node, suffix) =>
    (node as ModelElement).model?.materials.find(m => m.name.endsWith(suffix))?.emissiveFactor[0], name);
  await button('揭顶').click();
  await expect.poll(() => model.evaluate(node => (node as ModelElement).currentTime)).toBeCloseTo(2);
  const original = await emission('朱漆梁柱');
  const daylight = await emission('朱砂灯绢');
  expect(original).toBeDefined();
  expect(daylight).toBeDefined();
  await button('朱漆梁柱').click();
  await expect.poll(() => emission('朱漆梁柱')).toBeGreaterThan(original!);
  await page.getByLabel('展陈环境').selectOption('night');
  await expect.poll(() => emission('朱砂灯绢')).toBeGreaterThan(daylight!);
  await expect(button('朱漆梁柱')).toHaveAttribute('aria-pressed', 'true');
  await button('朱漆梁柱').click();
  await expect.poll(() => emission('朱漆梁柱')).toBe(original);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(model).toHaveAttribute('interpolation-decay', '100');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(model).toHaveAttribute('interpolation-decay', '0');
  await expect(button('揭顶')).toHaveAttribute('aria-pressed', 'true');
  expect(await model.evaluate((node, saved) => node === saved, first)).toBe(true);
  expect(glbs).toEqual(['/examples/song-hall-mobile.glb']);

  await page.getByLabel('模型精度').selectOption({ label: '标准' });
  await expect(model).toHaveAttribute('src', '/examples/song-hall.glb');
  await expect(ready).toBeVisible({ timeout: 50000 });
  await expect(model).toHaveCount(1);
  expect(await first!.evaluate(node => node.isConnected)).toBe(false);
  await expect(model).toHaveAttribute('environment-image', '/examples/hall-night.hdr');
  await expect.poll(() => emission('朱砂灯绢')).toBeGreaterThan(daylight!);
  expect(errors).toEqual([]);
});

test('减少动态时，导览暂停保留本站余时，退出重开从完整时长开始', async ({ page }) => {
  test.setTimeout(90000);
  const start = Date.UTC(2026, 0, 1, 8);
  await page.clock.install({ time: start });
  const { button, model, errors } = await openHall(page);
  // Freeze after the real model has loaded. Advance virtual time only for the tour.
  await page.clock.pauseAt(start + 120000);
  const half = TOUR_STOP_MS / 2;
  const stop = page.locator('.hall-placard strong');
  await button('沉浸式导览').click();
  await expect(stop).toHaveText('庭前听雨');
  await page.clock.fastForward(half);
  await button('暂停 · 庭前听雨').click();
  await expect(page.locator('.hall-tour-status')).toHaveText('已暂停');
  await page.clock.fastForward(TOUR_STOP_MS * 2);
  await expect(stop).toHaveText('庭前听雨');
  await button('继续 · 庭前听雨').click();
  await page.clock.fastForward(half - 1);
  await expect(stop).toHaveText('庭前听雨');
  await page.clock.fastForward(2);
  await expect(stop).toHaveText('歇山轮廓');

  await page.clock.fastForward(half);
  await button('退出导览').click();
  await expect(button('完整建筑')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => model.evaluate(node => (node as ModelElement).currentTime)).toBe(0);
  await button('沉浸式导览').click();
  await page.clock.fastForward(TOUR_STOP_MS - 1);
  await expect(stop).toHaveText('庭前听雨');
  await page.clock.fastForward(2);
  await expect(stop).toHaveText('歇山轮廓');
  expect(errors).toEqual([]);
});
