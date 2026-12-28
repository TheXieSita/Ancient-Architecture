import { test, expect, type Page } from '@playwright/test';

// 转移给 Worker 后，页面不能再通过 getContext 取得同一块画布的 WebGL 上下文。
function useMainRenderer(page: Page) {
  return page.addInitScript(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', { value: undefined });
  });
}

test.use({
  launchOptions: {
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--enable-gpu'],
  },
});
test('网页首次进入、跳过后刷新、同一浏览器重开首页都播放完整序章', async ({ page, context }) => {
  await page.goto('/');
  const film = page.locator('.opening');
  await expect(film).toHaveAttribute('data-cut', 'full');
  await expect(film).toHaveAttribute('data-film', 'running', {timeout:10000});
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gujian-tracing-light-seen'))).toBe('1');
  await page.keyboard.press('Escape');
  await expect(page.locator('.camera-frame:not([inert])')).toBeVisible();
  await page.reload();
  await expect(film).toHaveAttribute('data-cut', 'full');
  await expect(page.locator('html')).toHaveAttribute('data-boot-film','true');
  await page.keyboard.press('Escape');
  const next = await context.newPage();
  await next.goto('/');
  await expect(next.locator('.opening')).toHaveAttribute('data-film', 'running', {timeout:10000});
  expect(await next.evaluate(()=>document.getAnimations().find(a=>a.id==='tracing-light')?.effect?.getTiming().duration)).toBe(19600);
});

test('手机旧浏览器从分享链接进入首页播放完整版，直达下载页和站内返回不弹出', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    localStorage.setItem('gujian-tracing-light-seen','1');
    sessionStorage.setItem('scroll-seen','1');
  });
  await page.goto('/index.html?from=singlemessage&isappinstalled=0&utm_source=share');
  await expect(page.locator('html')).toHaveAttribute('data-boot-film','true');
  await expect(page.locator('.opening')).toHaveAttribute('data-film','running',{timeout:10000});
  await expect(page.locator('.op-screen canvas')).toHaveAttribute('data-asset','/examples/song-hall-mobile.glb');
  await page.getByRole('button',{name:'跳过序章'}).click();
  await page.goto('/?downloads=1&from=singlemessage');
  await expect(page.getByRole('heading',{name:'下载古建修缮局客户端'})).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-boot-film','true');
  await page.getByRole('link',{name:/返回首页/}).click();
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
});

test('桌面客户端保留首次完整、之后快速的默认策略',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'desktopFiles',{value:{starting:true}}));
  await page.goto('/');
  await expect(page.locator('.opening')).toHaveAttribute('data-cut','full');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.opening')).toHaveAttribute('data-cut','quick');
});

test('已明确关闭开场的旧配置直接进入会勘', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('gujian-prologue-v1', '{"enabled":false}'));
  await page.goto('/');
  await expect(page.locator('.camera-frame:not([inert])')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('gujian-tracing-light-seen'))).toBeNull();
});

test('入口脚本延迟时夜间底色与序章一致', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('gujian-atmosphere-v2', JSON.stringify({ mode: 'manual', time: 'night' })),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/(assets\/index-[^/]+\.js|src\/main\.tsx)$/, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await page.locator('#root:empty').waitFor({ state: 'attached' });
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(16, 36, 46)');
    await expect(page.getByRole('progressbar',{name:'加载进度'})).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator('.op-world')).toHaveCSS('background-color', 'rgb(16, 36, 46)');
});

test('完整序章自然交接，共享立面可操作，无重复背景或三维请求', async ({ page }) => {
  const errors: string[] = [],
    assets: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => assets.push(r.url()));
  await page.addInitScript(() =>
    localStorage.setItem('gujian-atmosphere-v2', JSON.stringify({ mode: 'manual', time: 'night' })),
  );
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: '初明 · 古建修缮局' });
  await expect(dialog).toHaveAttribute('data-phase', 'night');
  await expect(dialog).toHaveAttribute('data-cut', 'full');
  expect(await dialog.locator('path[data-stroke]').count()).toBeGreaterThan(30);
  await expect(dialog).toHaveAttribute('data-film', 'running');
  const film = dialog.locator('canvas');
  expect(await film.evaluate((el) => el.getAnimations().find(a => a.id === 'tracing-light')?.effect?.getTiming().duration)).toBe(19600);
  await expect(page.locator('#op-curtain')).toBeHidden();
  await expect(film).toHaveAttribute('data-hall', 'loaded', { timeout: 8000 });
  await expect(film).toHaveAttribute('data-era', 'song', { timeout: 16500 });
  await expect(dialog).toHaveCount(0, { timeout: 11500 });
  await expect(page.locator('.camera-frame:not([inert])')).toBeVisible();
  await expect(page.getByRole('button', { name: '开始照片会勘' })).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.getAnimations().filter((a) => a.constructor.name === 'Animation').length,
    ),
  ).toBe(0);
  // 夜景按设备分辨率选图。仅回退手绘版时才需要额外的日景底图。
  const background = await page.locator('.atmo-scene.active').evaluate((img: HTMLImageElement) => img.currentSrc);
  expect(background).toMatch(/\/backgrounds\/bg-desk-night(-4k)?\.webp$/);
  expect(assets.filter((s) => s.includes('/backgrounds/bg-desk'))).toEqual([background]);
  expect(assets.filter((s) => s.includes('/backgrounds/bg-opening-'))).toHaveLength(1);
  expect(assets.filter((s) => s.includes('model-viewer'))).toEqual([]);
  expect(assets.filter((s) => s.endsWith('.glb'))).toEqual([
    expect.stringMatching(/\/examples\/song-hall(-mobile)?\.glb$/),
  ]);
  expect(errors).toEqual([]);
});

test('偏好保存，手动播放完整序章，回车跳过，刷新快速版和禁用', async ({ page }) => {
  await page.goto('/?settings=1');
  const dialog = page.locator('.opening');
  await expect(dialog).toHaveCount(0);
  const settings = async () => {
    await page.getByRole('button', { name: /界面意境/ }).click();
    await page.locator('.settings-advanced > summary').click();
  };
  await settings();
  await page.getByLabel('自动播放策略').selectOption('always');
  await page.getByLabel('序章版本').selectOption('quick');
  await page.getByLabel('序章跟随昼夜变化').uncheck();
  await page.getByRole('button', { name: '重新播放开场动画' }).click();
  await expect(dialog).toHaveAttribute('data-cut', 'full');
  await expect(dialog).toHaveAttribute('data-phase', 'day');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '重新播放开场动画' })).toBeFocused();
  await page.goto('/');
  await expect(dialog).toHaveAttribute('data-cut', 'quick');
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(dialog).toHaveAttribute('data-cut', 'quick');
  await page.goto('/?settings=1');
  await settings();
  await page.getByLabel('开场动画', { exact: true }).uncheck();
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test('手机旋转、轻触跳过，低性能与减少动态', async ({ browser, baseURL }) => {
  const p = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 320, height: 568 } });
  await p.goto('/');
  const skip = p.getByRole('button', { name: '跳过序章' });
  await expect(skip).toBeInViewport();
  await p.setViewportSize({ width: 812, height: 375 });
  await expect(skip).toBeInViewport();
  await skip.tap();
  await expect(p.locator('.opening')).toHaveCount(0);
  await p.evaluate(() => {
    sessionStorage.clear();
    localStorage.setItem('gujian-atmosphere-v2', JSON.stringify({ mode: 'auto', low: true }));
  });
  await p.reload();
  await expect(p.locator('.opening')).toHaveAttribute('data-cut', 'quick');
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.evaluate(() => sessionStorage.clear());
  await p.reload();
  await expect(p.locator('.welcome')).toBeVisible();
  await expect(p.locator('.opening')).toHaveCount(0);
  await p.close();
});

test('资源失败及 WAAPI 异常不拦住工作台', async ({ page }) => {
  await page.route('**/bg-desk.jpg', (r) => r.abort());
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.closest('.opening')) throw new Error('WAAPI unavailable');
      return animate.apply(this, args);
    };
  });
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
  await page.getByRole('link', { name: '3D 展厅' }).click();
  await expect(page).toHaveURL(/viewer=sample/);
});

test('时间轴被意外暂停时由超时机制解除，刷新后可再次播放并跳过', async ({ page }) => {
  await page.goto('/');
  await page.locator('.opening[data-film=running] canvas[data-hall=loaded]').waitFor();
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  await expect(page.locator('.opening')).toHaveCount(0, { timeout: 24000 });
  await page.reload();
  await expect(page.locator('.opening')).toHaveAttribute('data-cut', 'full');
  await page.keyboard.press('Escape');
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
});

test('存储受限的浏览器仍可看完整序章并跳过', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['sessionStorage','localStorage']) {
      Object.defineProperty(window, key, {
        get() { throw new DOMException('Denied', 'SecurityError'); },
      });
    }
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-boot-film','true');
  await expect(page.locator('.opening')).toHaveAttribute('data-cut', 'full');
  await page.keyboard.press('Escape');
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
});

test('公网手机模型等候超过七秒仍可放映，压缩副本缺失时回到原文件',async({page})=>{
  // 隔离服务在回环地址，模拟正式 HTTP 首页的站点标记和非安全上下文。
  await page.addInitScript(()=>Object.defineProperty(window,'isSecureContext',{value:false}));
  await page.route(url=>url.pathname==='/',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('name="gujian-http-demo" content="0"','name="gujian-http-demo" content="1"');
    await route.fulfill({response,body});
  });
  await page.setViewportSize({width:390,height:844});
  const assets:string[]=[];
  page.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(path.includes('song-hall'))assets.push(path);
  });
  const file='/examples/song-hall-mobile.glb';
  const gzip=file+'.gz';
  let missing=false;
  await page.route('**/*.glb.gz',async route=>{
    if(missing)return route.fulfill({status:404});
    await new Promise(resolve=>setTimeout(resolve,7500));
    await route.continue();
  });
  const film=page.locator('.opening');
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await expect(film).toHaveAttribute('data-film','running',{timeout:18000});
  expect(assets).toEqual([gzip]);
  await page.keyboard.press('Escape');
  missing=true;
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(film).toHaveAttribute('data-film','running',{timeout:10000});
  expect(assets).toEqual([gzip,gzip,file]);
});

test('手选首次完整策略后跳过会释放 WebGL，再开会话只加载快速版', async ({ page, context }) => {
  await useMainRenderer(page);
  await page.goto('/?settings=atmosphere');
  await page.locator('.settings-advanced > summary').click();
  await expect(page.getByLabel('自动播放策略')).toHaveValue('always');
  await expect(page.getByLabel('序章版本')).toHaveValue('full');
  await page.getByLabel('自动播放策略').selectOption('auto');
  await page.goto('/');
  const canvas = page.locator('.op-screen canvas[data-hall=loaded]');
  const gl = await canvas.evaluateHandle((el: HTMLCanvasElement) => el.getContext('webgl2'));
  await page.keyboard.press('Escape');
  await expect(page.locator('.opening')).toHaveCount(0);
  await expect.poll(() => gl.evaluate((g) => g?.isContextLost())).toBe(true);
  await gl.dispose();
  await page.getByRole('link', { name: '3D 展厅' }).click();
  await expect(page.getByRole('button', { name: '恢复默认视角' })).toBeVisible({ timeout: 22000 });
  await expect(page.locator('model-viewer')).toBeVisible();
  const next = await context.newPage();
  const assets: string[] = [];
  next.on('request', (r) => assets.push(r.url()));
  await next.goto('/');
  await expect(next.locator('.opening')).toHaveAttribute('data-cut', 'quick');
  await expect(next.locator('.opening')).toHaveCount(0);
  expect(assets.filter((url) => url.endsWith('.glb'))).toEqual([]);
});

for (const cause of ['WebGL', 'GLB', 'Worker']) {
  test(cause + ' 不可用时自动切回手绘，跳过后会勘可用', async ({ page }) => {
    if (cause === 'GLB') await page.route('**/*.glb', (r) => r.abort());
    else if (cause === 'Worker') {
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.transferControlToOffscreen = () => { throw Error('unavailable'); };
      });
    } else {
      await useMainRenderer(page);
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
          apply(target, canvas, args) {
            return args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args);
          },
        });
      });
    }
    await page.goto('/');
    await expect(page.locator('.opening')).toHaveAttribute('data-fallback', 'true');
    await expect(page.locator('.op-screen')).toBeHidden();
    await page.getByRole('button', { name: '跳过序章' }).click();
    await expect(page.locator('.opening')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '开始照片会勘' })).toBeEnabled();
  });
}
test('兼容渲染器完成预热才推进镜头，时代题签和地标同步', async ({ page }) => {
  await useMainRenderer(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*.glb', async (route) => {
    await gate;
    await route.continue();
  });
  await page.addInitScript(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = original.apply(this, args);
      if (a.id === 'tracing-light') a.pause();
      return a;
    };
  });
  await page.goto('/');
  const dialog = page.locator('.opening'),
    canvas = dialog.locator('canvas');
  try {
    await expect(dialog).toHaveAttribute('data-film', 'priming');
    await expect(canvas).not.toHaveAttribute('data-time', /.+/);
    await expect(dialog.locator('.op-skip')).toBeVisible();
  } finally {
    release();
  }
  await expect(dialog).toHaveAttribute('data-film', 'running');
  await expect(canvas).toHaveAttribute('data-prepared', 'true');
  await expect(canvas).toHaveAttribute('data-hall', 'loaded');
  await expect
    .poll(() => page.locator('.op-screen').evaluate((el) => getComputedStyle(el, '::before').opacity))
    .toBe('0');
  async function seek(ms: number) {
    await page.evaluate((t) => {
      document.getAnimations().find((a) => a.id === 'tracing-light')!.currentTime = t;
    }, ms);
    await expect(canvas).toHaveAttribute('data-time', String(ms));
  }
  for (const [ms, era, name, detail] of [
    [1500, 'city', '陆家嘴', '玻璃幕墙随塔身旋转上升'],
    [4250, 'bund', '外滩', '铜穹顶下，石柱围合门廊'],
    [7000, 'garden', '临水之榭', '月洞门借来一幅山水'],
    [10150, 'pavilion', '重檐楼阁', '斗拱层层出挑，托起飞檐'],
    [13300, 'song', '听雨轩', '榫卯相扣，梁柱相承'],
  ] as const) {
    await seek(ms);
    await expect(canvas).toHaveAttribute('data-era', era);
    await expect(dialog.locator('.op-caption strong')).toContainText(name);
    await expect(dialog.locator('.op-caption span')).toHaveText(detail);
    await expect(dialog.locator('.op-caption')).toHaveCSS('opacity', '1');
    await expect(dialog.locator('.op-caption strong')).toHaveCSS('opacity', '1');
  }
  for (const ms of [2640, 5280, 8250, 11140, 15700]) {
    await seek(ms);
    expect(await canvas.evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')!.getError())).toBe(0);
    await expect(dialog.locator('.op-caption')).toHaveCSS('opacity', '0');
  }
  await expect(canvas).toHaveAttribute('data-era', 'panorama');
  await seek(17500);
  for (const part of ['.op-heading', '.op-verse', '.op-stamp'])
    await expect(dialog.locator(part)).toHaveCSS('opacity', '1');
  const icon = page.locator('.sidebar-brand .seal');
  await expect(icon).toHaveCSS('opacity', '0');
  await seek(18500);
  await expect(canvas).toHaveAttribute('data-era', 'seal');
  await expect(dialog.locator('.op-heading')).toHaveCSS('opacity', '0');
  await expect(dialog.locator('.op-plan')).toHaveCSS('opacity', '0');
  await seek(19160);
  const opacity = await icon.evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(opacity).toBeGreaterThan(0);
  expect(opacity).toBeLessThan(1);
  await seek(19500);
  await expect(icon).toHaveCSS('opacity', '1');
  const before = await icon.boundingBox();
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.getContext('webgl2')!.getError())).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await icon.boundingBox()).toEqual(before);
  await expect(icon).toHaveCSS('opacity', '1');
});

test('设置重播按实际进度揭幕，完整时间轴从零启动，退出后销毁渲染线程', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Worker.prototype.terminate;
    Worker.prototype.terminate = function () {
      document.documentElement.dataset.terminated = 'true';
      original.call(this);
    };
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const meshes: string[] = [];
  await page.route('**/*.glb', async (route) => {
    meshes.push(route.request().url());
    await gate;
    await route.continue();
  });
  await page.goto('/?settings=1');
  await page.getByRole('button', { name: /界面意境/ }).click();
  await page.locator('.settings-advanced > summary').click();
  const replay = page.getByRole('button', { name: '重新播放开场动画' });
  const canvas = page.locator('.op-screen canvas');
  const meter = page.getByRole('progressbar', { name: '加载进度' });
  await page.evaluate(() => {
    const bar = document.querySelector('.oc-rule')!;
    const readings: number[] = [];
    const observer = new MutationObserver(() => {
      readings.push(Number(bar.getAttribute('aria-valuenow')));
      bar.setAttribute('data-log', JSON.stringify(readings));
    });
    observer.observe(bar, {attributes:true, attributeFilter:['aria-valuenow']});
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      if (a.id === 'tracing-light') {
        this.setAttribute('data-first', String(a.currentTime));
        this.setAttribute('data-behind-curtain', String(!document.getElementById('op-curtain')!.hidden));
      }
      return a;
    };
  });
  try {
    expect(meshes).toHaveLength(0);
    await replay.click();
    await expect(canvas).toHaveAttribute('data-renderer', 'worker');
    await expect(page.locator('.opening')).toHaveAttribute('data-film', 'priming');
    await expect(meter).toBeVisible();
    const current = async () => Number(await meter.getAttribute('aria-valuenow'));
    await expect.poll(current).toBeGreaterThan(20);
    expect(await current()).toBeLessThan(100);
    expect(await page.evaluate(() => document.getAnimations().some(a => a.id === 'tracing-light'))).toBe(false);
    await expect(canvas).not.toHaveAttribute('data-time', /.+/);
  } finally {
    release();
  }
  await expect(canvas).toHaveAttribute('data-prepared', 'true', { timeout: 8000 });
  await expect(page.locator('.oc-rule')).toHaveAttribute('aria-valuenow','100');
  const steps = JSON.parse((await page.locator('.oc-rule').getAttribute('data-log'))!) as number[];
  expect(steps.length).toBeGreaterThan(4);
  expect(steps).toEqual([...steps].sort((a,b) => a-b));
  await expect(canvas).toHaveAttribute('data-first', '0');
  await expect(canvas).toHaveAttribute('data-behind-curtain', 'false');
  await expect.poll(async () => Number(await canvas.getAttribute('data-time'))).toBeGreaterThan(200);
  expect(meshes).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-terminated', 'true');
  await expect(replay).toBeFocused();
  await replay.click();
  await expect(meter).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#op-curtain')).toBeHidden();
  await expect(replay).toBeFocused();
});

test('等待模型时可以直接退出并取消下载', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*.glb', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/');
    await expect(page.locator('.opening')).toHaveAttribute('data-film', 'priming');
    await expect(page.locator('.op-screen canvas')).toHaveAttribute('data-asset', '/examples/song-hall.glb');
    const poster = page.locator('.op-screen');
    for (const [width, height, layout] of [
      [1920, 1080, 'wide'],
      [768, 1024, 'tablet'],
      [390, 844, 'tall'],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          poster.evaluate((el) => {
            const css = getComputedStyle(el, '::before');
            return css.opacity === '1' ? css.backgroundImage : '';
          }),
        )
        .toContain('bg-opening-' + layout + '.jpg');
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.opening')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '开始照片会勘' })).toBeEnabled();
  } finally {
    release();
  }
});

test('进度满格时仍可跳过，下一次重播不继承旧时钟，离开前台时暂停', async ({page}) => {
  await page.goto('/?settings=1');
  await page.getByRole('button', {name:/界面意境/}).click();
  await page.locator('.settings-advanced > summary').click();
  const replay = page.getByRole('button', {name:'重新播放开场动画'});
  await replay.click();
  await page.locator('.opening[data-film=revealing] [aria-valuenow="100"]').waitFor({state:'attached'});
  await page.keyboard.press('Escape');
  await expect(page.locator('#op-curtain')).toHaveCount(1);
  await expect(page.locator('#op-curtain')).toBeHidden();
  await expect(replay).toBeFocused();
  await replay.click();
  const film = page.locator('.opening[data-film=running] canvas');
  await expect(film).toBeVisible({timeout:9000});
  const pause = await page.evaluate(async () => {
    const clock = document.getAnimations().filter(a => a.id === 'tracing-light');
    Object.defineProperty(document, 'hidden', {value:true, configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    await clock[0].ready;
    return {time:Number(clock[0].currentTime), count:clock.length};
  });
  expect(pause.count).toBe(1);
  await page.waitForTimeout(250);
  const time = await page.evaluate(() => {
    const current = Number(document.getAnimations().find(a => a.id === 'tracing-light')!.currentTime);
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    return current;
  });
  expect(time).toBe(pause.time);
  await expect.poll(async () => Number(await film.getAttribute('data-time'))).toBeGreaterThan(time + 120);
  await page.keyboard.press('Escape');
  await expect(page.locator('.opening')).toHaveCount(0);
});
