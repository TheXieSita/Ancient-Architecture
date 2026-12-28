import {test, expect} from '@playwright/test';

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
});

test('立面读图支持锁定及退出，上传区仅在拖入时亮起，减少动态时保留文字反馈', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/?lingling=1');
  await page.getByRole('button',{name:'构件图解'}).click();
  const part = page.getByRole('button', {name:'斗拱', exact:true});
  await part.click();
  await page.mouse.move(1, 1);
  await expect(part).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#part-detail')).toContainText('柱头');
  await part.press('Escape');
  await expect(page.locator('#part-detail')).toContainText('正立面');
  await page.keyboard.press('Escape');
  await expect(page.locator('.plate-modal')).toHaveCount(0);
  const stage = page.locator('.welcome');
  const dragPhoto = async()=>stage.evaluate(el=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File(['photo'],'public.jpg',{type:'image/jpeg'}));
    el.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  });
  const action = page.getByRole('button', {name:'开始照片会勘'});
  const press = () => action.dispatchEvent('pointerdown',{pointerType:'mouse',button:0,isPrimary:true});
  const edge = () => stage.evaluate(el => {
    const overlay=el.querySelector('.file-drag');
    return overlay ? getComputedStyle(overlay,'::after').animationName : 'none';
  });
  await press();
  await expect(action).toHaveAttribute('data-press','a');
  await dragPhoto();
  await expect.poll(edge).toBe('light-edges');
  await page.evaluate(() => { document.documentElement.dataset.power = 'low'; });
  await expect.poll(edge).toBe('none');
  await page.evaluate(() => { delete document.documentElement.dataset.power; });
  await expect.poll(edge).toBe('light-edges');
  await stage.dispatchEvent('dragleave');
  await expect.poll(edge).toBe('none');
  await page.emulateMedia({reducedMotion:'reduce'});
  await press();
  await expect(action).toHaveAttribute('data-press','a');
  await dragPhoto();
  await expect(stage).toContainText('松开鼠标');
  await expect.poll(edge).toBe('none');
});

test('图录的封面、续办与状态检索命中同一选区，清空后焦点回到检索框', async ({page}) => {
  const id = 'a'.repeat(64);
  const region = {followups:0, effects:[], models:[]};
  await page.route('**/api/archives', route => route.fulfill({json:[{id,latest:null,regions:[
    {...region,seq:1,name:'正脊',state:'已完成'},
    {...region,seq:2,name:'柱础',state:'待复核'},
  ]}]}));
  await page.route('**/regions/*/thumbnail', route => route.fulfill({status:204}));
  await page.goto('/?archive=1');
  await expect(page.locator('.archive-plate')).toHaveCount(3);
  const input = page.getByRole('searchbox');
  await input.fill('柱础');
  await expect(page.locator('.archive-mount img')).toHaveAttribute('src',/regions\/2\/thumbnail$/);
  await expect(page.getByRole('link',{name:'继续会勘'})).toHaveAttribute('href','/?photo=' + id + '&region=2');
  await page.getByLabel('会勘状态').selectOption('已复核');
  await expect(page.locator('.archive-count')).toContainText('匹配 0 / 1');
  await page.getByRole('button',{name:'清空检索'}).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await expect(page.locator('.archive-item')).toHaveCount(1);
});

test('祈年殿的三处局部入口各自打开对应取景，关掉大图仍停在原步骤', async ({page}) => {
  await page.goto('/?story=qinian');
  const inspect = async (name:string, width:number) => {
    const link = page.getByRole('button',{name,exact:true});
    const preview = link.locator('img');
    await expect(preview).toHaveAttribute('width',String(width));
    const src = await preview.getAttribute('src');
    await link.click();
    const dialog = page.locator('dialog[open]');
    const image = dialog.locator('.zoom-viewport img');
    await expect(image).toHaveAttribute('src',src!);
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(width);
    await dialog.getByRole('button',{name:'关闭',exact:true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(link).toBeVisible();
    return src;
  };
  const overview = await inspect('查看远景局部',519);
  await page.getByRole('button',{name:/认识好了，去看初图局部/}).click();
  await page.getByRole('radio',{name:/匾面被遮住/}).click();
  await page.getByRole('button',{name:'确认我的判断'}).click();
  await page.getByRole('button',{name:/进入双图对照/}).click();
  const first = await inspect('放大查看初图选区',519);
  const second = await inspect('放大查看补图选区',1070);
  expect(new Set([overview,first,second]).size).toBe(3);
});

test('书院页签可用方向键、Home 和 End 切换，焦点与当前页同步', async ({page}) => {
  await page.goto('/?scene=tingyu');
  const tabs = page.locator('.tingyu-switch button');
  await tabs.first().focus();
  for (const [key,index] of [['ArrowRight',1],['End',2],['ArrowRight',0],['ArrowLeft',2],['Home',0]] as const) {
    await page.keyboard.press(key);
    await expect(tabs.nth(index)).toBeFocused();
    await expect(tabs.nth(index)).toHaveAttribute('aria-current','page');
  }
});

test('窄屏导览显示八个站点，暂停、恢复及退出同步，灵灵让开说明', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/?viewer=sample');
  const view = page.locator('.hall-scene:not([inert])');
  await view.getByRole('button',{name:'沉浸式导览'}).click({timeout:22000});
  await expect(page.locator('.hall-tour-track > span')).toHaveCount(8);
  await view.getByRole('button',{name:/^暂停 ·/}).click();
  await expect(page.locator('.hall-tour-status')).toHaveText('已暂停');
  await expect(page.locator('.ll-launch')).toBeVisible();
  await expect.poll(async () => {
    const [a,b] = await Promise.all([page.locator('.ll-launch').boundingBox(),page.locator('.hall-placard').boundingBox()]);
    return a && b && (a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y);
  }).toBe(true);
  await view.getByRole('button',{name:/^继续 ·/}).click();
  await expect(page.locator('.hall-tour-status')).toContainText('下站');
  await view.getByRole('button',{name:'退出导览'}).click();
  await expect(page.locator('.hall-tour-track')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
