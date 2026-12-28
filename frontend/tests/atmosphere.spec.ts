import {expect, test} from '@playwright/test';

test('页面切换时保留各自的彩色山水背景，窄屏与星夜也能显示', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto('/');
  const scene = page.locator('.atmo-scene.active');
  async function checkScene(name: string, suffix = '.jpg') {
    await expect(scene).toHaveAttribute('src', '/backgrounds/bg-' + name + suffix);
    await scene.evaluate((img: HTMLImageElement) => img.decode());
    const view = await scene.evaluate(img => {
      const style = getComputedStyle(img);
      const {left, top, right, height} = img.getBoundingClientRect();
      return {
        opacity: Number(style.opacity),
        filter: style.filter,
        left, top, right, height, fit: style.objectFit,
        coversViewport: img.clientWidth === document.documentElement.clientWidth && img.clientHeight === innerHeight,
      };
    });
    expect(view.opacity).toBeGreaterThan(0.7);
    expect(view.filter).not.toMatch(/grayscale|blur/);
    if (name === 'desk') {
      // 首页画卷右对齐，给左侧题字留 18%。画卷从页顶延伸到取景区下方 5vh。
      const layout = await page.locator('.welcome-scene').evaluate(hero => ({
        width: document.documentElement.clientWidth,
        height: document.querySelector('.mast')!.getBoundingClientRect().height
          + parseFloat(getComputedStyle(hero).minHeight) + innerHeight * .05,
      }));
      expect(view.fit).toBe('cover');
      expect(view.left).toBeCloseTo(layout.width * .18, 1);
      expect(view.right).toBeCloseTo(layout.width, 1);
      expect(view.top).toBeCloseTo(0, 1);
      expect(view.height).toBeCloseTo(layout.height, 1);
    } else {
      expect(view.coversViewport).toBe(true);
    }
  }
  await checkScene('desk');
  const sidebar = page.locator('.sidebar');
  for (const [link, name] of [
    ['祈年殿案例', 'case'], ['听雨书院', 'tingyu'], ['3D 展厅', 'gallery'], ['设置', 'study'],
  ]) {
    await sidebar.getByRole('link', {name: link, exact: true}).click();
    await checkScene(name);
  }
  await page.getByRole('button', {name: /界面意境/}).click();
  await page.getByRole('button', {name: '星夜'}).click();
  await expect(page.locator('.atmo-root')).toHaveAttribute('data-time', 'night');
  await page.setViewportSize({width: 390, height: 844});
  await checkScene('study', '-night.webp');
  await sidebar.getByRole('link', {name: '照片会勘', exact: true}).click();
  await checkScene('desk', '-night.webp');
  const others = page.locator('.atmo-scene:not(.active)');
  expect(await others.evaluateAll(imgs => imgs.every(img => getComputedStyle(img).opacity === '0'))).toBe(true);
});

test('五组画卷均可切换实图，预览天气与背景分别保存', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/?settings=1');
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click();
  await click('界面意境');
  await click('落英');
  const active = page.locator('.atmo-scene.active');
  const images = new Set<string>();
  for (const [name,scene] of [['烟雨拱桥','desk'],['云岭古刹','case'],['雨打荷塘','tingyu'],['溪村茶岭','study'],['竹海古亭','gallery']]) {
    await click(name);
    for (const [label, ext] of [['晨曦','-dawn.webp'],['清昼','.jpg'],['暮霞','-dusk.webp'],['星夜','-night.webp']]) {
      await click(label);
      await expect(active).toHaveAttribute('src', '/backgrounds/bg-' + scene + ext);
      const width = await active.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        return img.naturalWidth;
      });
      expect(width).toBeGreaterThanOrEqual(1280);
      images.add((await active.getAttribute('src'))!);
    }
  }
  expect(images.size).toBe(20);
  await expect(page.locator('.atmo-root')).toHaveAttribute('data-weather','petals');
  await click('预览大图');
  const preview=page.getByRole('dialog',{name:'画卷预览'});
  await expect(preview.locator('img')).toHaveAttribute('src','/backgrounds/bg-gallery-night.webp');
  await preview.getByRole('button',{name:'飞雪'}).click();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await page.reload();
  await expect(active).toHaveAttribute('src','/backgrounds/bg-gallery-night.webp');
  await expect(page.locator('.atmo-root')).toHaveAttribute('data-weather','snow');
  await click('界面意境');
  await click('随页面');
  await expect(active).toHaveAttribute('src','/backgrounds/bg-study-night.webp');
  await click('恢复默认外观');
  await expect(active).toHaveAttribute('src','/backgrounds/bg-study.jpg');
  await expect(page.locator('.atmo-root')).toHaveAttribute('data-weather','clear');
});

test('画卷可直达，预览和背景同步使用 4K，缩略图独立加载，画质可恢复',async({page})=>{
  await page.goto('/?settings=atmosphere');
  const quality=page.getByLabel('背景画质');
  await expect(quality).toHaveValue('auto');
  const active=page.locator('.atmo-scene.active');
  const actual=()=>active.evaluate((img:HTMLImageElement)=>img.currentSrc);
  await quality.selectOption('standard');
  await expect.poll(actual).toMatch(/bg-study\.jpg$/);
  await quality.selectOption('4k');
  await expect.poll(actual).toMatch(/bg-study-4k\.webp$/);
  await page.reload();
  await expect(quality).toHaveValue('4k');
  await expect.poll(actual).toMatch(/bg-study-4k\.webp$/);
  await page.getByRole('button',{name:'星夜',exact:true}).click();
  await expect.poll(actual).toMatch(/bg-study-night-4k\.webp$/);
  await expect(page.locator('.scenery-picture img[src$="-sm.webp"]')).toHaveCount(4);
  await page.getByRole('button',{name:'预览大图'}).click();
  const preview=page.getByRole('dialog',{name:'画卷预览'});
  await expect(preview).toBeVisible();
  expect(await preview.locator('img').evaluate(async(img:HTMLImageElement)=>{
    await img.decode();
    return [img.naturalWidth,img.naturalHeight];
  })).toEqual([3840,2160]);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button',{name:'预览大图'})).toBeFocused();
  await page.getByRole('button',{name:'恢复默认外观'}).click();
  await expect(quality).toHaveValue('auto');
});

test('烟雨帧率与预览同步，跟随屏幕不跳帧，静止和低性能模式停绘',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/?settings=1');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('界面意境');
  await click('烟雨');
  await expect(page.locator('.settings-advanced')).not.toHaveAttribute('open','');
  await page.locator('.settings-advanced > summary').click();
  const rates=page.getByRole('group',{name:'天气帧率上限'});
  await expect(rates.getByRole('button',{pressed:true})).toHaveText('60 帧');
  await expect(rates.getByRole('button')).toHaveCount(6);
  await click('120 帧');
  await click('预览大图');
  const select=page.getByLabel('预览天气帧率上限');
  await expect(select).toHaveValue('120');
  await select.selectOption('0');
  await page.keyboard.press('Escape');
  await page.reload();
  await click('界面意境');
  await page.locator('.settings-advanced > summary').click();
  await expect(rates.getByRole('button',{pressed:true})).toHaveText('跟随屏幕');
  const draws=()=>page.locator('.atmo-root canvas').evaluate(async(canvas:HTMLCanvasElement)=>{
    const ctx=canvas.getContext('2d')!;
    const clear=ctx.clearRect;
    let frames=0;
    ctx.clearRect=(...args)=>{frames++;clear.apply(ctx,args);};
    try {
      for(let i=0;i<20;i++) await new Promise(requestAnimationFrame);
      return frames;
    } finally {ctx.clearRect=clear;}
  });
  expect(await draws()).toBeGreaterThanOrEqual(19);
  const low=page.getByLabel('低性能模式');
  await low.check();
  await expect(rates.getByRole('button',{pressed:true})).toBeDisabled();
  expect(await draws()).toBe(0);
  await low.uncheck();
  await page.getByLabel('动态背景').uncheck();
  await expect(page.locator('html')).toHaveAttribute('data-motion','off');
  expect(await draws()).toBe(0);
  await click('恢复默认外观');
  await expect(rates.getByRole('button',{pressed:true})).toHaveText('60 帧');
});
