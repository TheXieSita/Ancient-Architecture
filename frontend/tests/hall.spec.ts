import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { ModelElement } from '../src/features/viewer/viewerState';

type HallScene = {
  nodes: { name: string }[];
  animations: { name: string }[];
  meshes: { primitives: { indices: number }[] }[];
  accessors: { count: number }[];
};

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

test('开场模型传输压缩后，浏览器解码的两份 GLB 与原档一致', async ({page,baseURL}) => {
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''), '仅本地构建服务');
  await page.goto('/api/health');
  for(const name of ['song-hall','song-hall-mobile']){
    const meta=JSON.parse(readFileSync('public/examples/'+name+'-case.json','utf8'));
    const result=await page.evaluate(async name=>{
      const response=await fetch('/examples/'+name+'.glb',{cache:'no-store'});
      const data=await response.arrayBuffer();
      const hash=await crypto.subtle.digest('SHA-256',data);
      return {encoding:response.headers.get('content-encoding'), vary:response.headers.get('vary'),
        bytes:Number(response.headers.get('content-length')), decoded:data.byteLength,
        digest:Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')};
    },name);
    expect(result.encoding).toBe('br');
    expect(result.vary).toContain('Accept-Encoding');
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.bytes).toBeLessThan(result.decoded);
    expect(result.digest).toBe(meta.sha256);
  }
});

for (const suffix of ['-mobile', '', '-ultra']) {
  test('听雨轩 · 文件结构和摘要 ' + (suffix || 'standard'), () => {
    const base = 'public/examples/song-hall' + suffix;
    const glb = readFileSync(base + '.glb');
    const meta = JSON.parse(readFileSync(base + '-case.json', 'utf8'));
    expect(glb.toString('ascii', 0, 4)).toBe('glTF');
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    expect(createHash('sha256').update(glb).digest('hex')).toBe(meta.sha256);
    const scene: HallScene = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    expect(scene.nodes.map((n) => n.name)).toEqual(
      expect.arrayContaining([
        'Roof',
        'Dougong',
        'ColumnSets',
        'CornerSets',
        'DoorLeft',
        'DoorRight',
        'Interior',
        'Desk',
        'Garden',
        'Rockery',
      ]),
    );
    expect(scene.animations[0].name).toBe('Study');
    const triangles = scene.meshes
      .flatMap((m) => m.primitives)
      .reduce((t, p) => t + scene.accessors[p.indices].count / 3, 0);
    const [min, max] = suffix === '-mobile' ? [50000, 100000] : suffix ? [300000, 600000] : [120000, 250000];
    expect(triangles).toBeGreaterThan(min);
    expect(triangles).toBeLessThan(max);
  });
}

test('展厅 · 首屏先显示原机位预览，加载中换精度可正常接管', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let requests = 0;
  await page.route('**/examples/song-hall.glb', async (route) => {
    ++requests;
    await held;
    await route.continue();
  });
  await page.goto('/?viewer=sample&quality=standard', { waitUntil: 'domcontentloaded' });
  const poster = page.locator('.viewer-poster');
  const model = page.locator('.viewer-host model-viewer');
  const tools = page.getByRole('group', { name: '展厅工具' });
  try {
    await expect(poster).toBeVisible();
    await poster.evaluate((image: HTMLImageElement) => image.decode());
    await expect(model).toHaveAttribute('src', '/examples/song-hall.glb');
    await expect(tools).toHaveCount(0);
    await page.getByLabel('模型精度').selectOption('-mobile');
    await expect(model).toHaveAttribute('src', '/examples/song-hall-mobile.glb');
  } finally {
    release();
  }
  await expect(tools).toBeVisible({ timeout: 25000 });
  await expect(poster).toHaveCount(0);
  await expect(model).toHaveAttribute('src', '/examples/song-hall-mobile.glb');
  expect(requests).toBe(1);
  expect(errors).toEqual([]);
});

test('展厅 · 构件、分层、环境、导览暂停和拖动中止', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(r.url());
  });
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/?viewer=sample');
  const model = page.locator('model-viewer');
  await btn('恢复默认视角').waitFor({ timeout: 50000 });
  await btn('构件热点').click();
  await expect(page.locator('.hall-pin')).toHaveCount(12);
  await btn('观察正脊').click();
  await expect(page.locator('.hall-note')).toContainText('正脊');
  await btn('斗拱特写').click();
  await expect
    .poll(() =>
      model.evaluate(
        (m: ModelElement) =>
          m.model?.materials.filter((x) => x.name.startsWith('铺作·') && x.emissiveFactor[0] > 0).length ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  await btn('放大').click();
  await btn('缩小').click();
  for (const [i, label] of ['完整建筑', '室内书斋', '揭顶', '结构分解', '独看斗拱'].entries()) {
    await btn(label).click();
    await expect.poll(() => model.evaluate((m: ModelElement) => Math.round(m.currentTime)), { timeout: 10000 }).toBe(i);
  }
  await page.getByLabel('展陈环境').selectOption('night');
  await expect(model).toHaveAttribute('environment-image', /night\.hdr/);
  await btn('沉浸式导览').click();
  await page.getByRole('button', { name: /^暂停 · / }).click();
  await page.getByRole('button', { name: /^继续 · / }).click();
  await model.dragTo(model, { sourcePosition: { x: 120, y: 130 }, targetPosition: { x: 210, y: 160 } });
  await expect(btn('沉浸式导览')).toBeVisible();
  await page.getByLabel('模型精度').selectOption('-mobile');
  await expect(model).toHaveAttribute('src', /song-hall-mobile\.glb/);
  await btn('恢复默认视角').waitFor({ timeout: 45000 });
  await page.setViewportSize({ width: 320, height: 568 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});


test('手机版展厅 · 版本收起，视角选择和全屏返回可用',async({page})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/?viewer=sample&quality=mobile');
  const toggle=page.getByRole('button',{name:'版本与精度'});
  const model=page.locator('model-viewer');
  const full=page.getByRole('button',{name:'全屏查看'});
  await expect(full).toBeVisible({timeout:50000});
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(page.getByLabel('模型精度')).toBeHidden();
  expect((await model.boundingBox())!.y).toBeLessThan(150);
  await toggle.click();
  await expect(page.getByLabel('模型精度')).toHaveValue('-mobile');
  await page.getByLabel('示例版本').focus();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await page.getByLabel('切换视角').selectOption('front');
  await expect(page.locator('.hall-views button[aria-label=正面视角]')).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('构件特写',{exact:true}).selectOption('4');
  await expect(page.locator('.hall-note')).toContainText('斗拱');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(model).toHaveAttribute('interpolation-decay','0');
  // The canvas and the camera strip must stay clear of both navigation bars
  // when the reader scrolls down to operate the layer and material controls.
  for (const [width,height] of [[390,844],[844,390],[568,320],[320,568]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
    await page.locator('.viewer-reading').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    const lid=page.getByRole('button',{name:'揭顶',exact:true});
    await lid.focus();
    await page.keyboard.press('Enter');
    await expect(lid).toBeFocused();
    await expect(lid).toHaveAttribute('aria-pressed','true');
    await expect.poll(()=>model.evaluate((el:ModelElement)=>Math.round(el.currentTime))).toBe(2);
    await expect(model).toBeInViewport({ratio:.99});
    const frame = await model.boundingBox();
    await page.getByRole('button',{name:'朱漆梁柱',exact:true}).click();
    await expect(page.getByRole('button',{name:'朱漆梁柱',exact:true})).toHaveAttribute('aria-pressed','true');
    expect(await model.boundingBox()).toEqual(frame);
    const visible = await page.evaluate(()=>{
      const top=document.querySelector('.mast')!.getBoundingClientRect().bottom;
      const nav=document.querySelector('.sidebar-nav')!;
      const bottom=getComputedStyle(nav).position==='fixed'?nav.getBoundingClientRect().top:innerHeight;
      return ['model-viewer','.hall-tools'].every(selector=>{
        const box=document.querySelector(selector)!.getBoundingClientRect();
        return box.top>=top-1 && box.bottom<=bottom+1;
      });
    });
    expect(visible,`${width} × ${height} 画布与相机栏`).toBeTruthy();
  }
  await page.setViewportSize({width:320,height:568});
  await full.click();
  const exit=page.getByRole('button',{name:'退出全屏'});
  await expect(exit).toBeVisible();
  await expect(model).toHaveAttribute('touch-action','none');
  const box=(await exit.boundingBox())!;
  expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(48);
  await exit.click();
  await expect(full).toBeVisible();
  await expect(model).toHaveAttribute('touch-action','pan-y');
  expect(await page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
  await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible();
});
