import {expect, test} from '@playwright/test';

const sample = ['a', 'b', 'c', 'd', 'e'].map((key, i) => ({
  id:key.repeat(64), latest:1700000000 - i,
  regions:[
    {seq:2, name:`第${i + 1}卷正脊`, state:'已完成', followups:0, effects:[], models:[]},
    {seq:9, name:`第${i + 1}卷柱础`, state:'待复核', followups:1, effects:['v1','v2'], models:['model']},
  ],
}));

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
  await page.route('**/api/archives', route=>route.fulfill({json:sample}));
  await page.route('**/regions/*/thumbnail', route=>route.fulfill({status:204}));
});

test('卷内时间跟随选区，证据与历史只显示已归档的时间', async ({page}) => {
  const registered = 1750000000.25, saved = registered + 120;
  const record = {...sample[0], photo_registered_at:registered, latest:saved,
    regions:sample[0].regions.map((r,i) => ({...r, region_saved_at:i ? saved : null}))};
  const iso = (seconds:number) => new Date(seconds * 1000).toISOString();
  await page.route('**/api/archives', route => route.fulfill({json:[record]}));
  await page.route('**/api/cases/' + record.id + '/9', route => route.fulfill({json:{
    name:record.regions[1].name, photo:record.id, region:9, survey:null,
    follow:{versions:[], requests:[]}, repairs:[],
    source:{photo_id:record.id, original:'/examples/qinian/wide.jpg', crop:'/examples/qinian/wide.jpg',
      pixels:[0,0,3000,2000], box:{left:0,top:0,right:1,bottom:1}, photo_registered_at:registered, region_saved_at:saved},
  }}));
  await page.goto('/?archive=1');
  await page.getByRole('button',{name:'卷内记录',exact:true}).click();
  const reader = page.locator('.reader-detail');
  await expect(reader).toContainText(/选区首次保存\s*未存档/);
  await expect(reader.locator('time')).toHaveAttribute('datetime',iso(registered));
  await page.getByRole('button',{name:'下一处选区'}).click();
  await expect(reader.locator('time').nth(1)).toHaveAttribute('datetime',iso(saved));
  await expect(reader).toContainText('不代表拍摄时间');
  await reader.getByRole('link',{name:'证据详情与历史版本'}).click();
  const timeline = page.getByRole('region',{name:'会勘时间线'});
  await expect(timeline.getByRole('heading')).toHaveText(['原图首次登记','选区首次保存']);
  await expect(page.locator('a[data-id="archive"]')).toHaveAttribute('aria-current','page');
  await expect(page.locator('a[data-id="case"]')).not.toHaveAttribute('aria-current','page');
  await expect(timeline.locator('time').first()).toHaveAttribute('datetime',iso(registered));
  await expect(timeline.locator('time').last()).toHaveAttribute('datetime',iso(saved));
  await expect(page.locator('.case-plate')).not.toContainText('未存档');
  await page.getByRole('button',{name:'放大原图与选区'}).click();
  const detail = page.getByRole('dialog',{name:'当时的照片与选区'});
  await expect(detail.locator('time').last()).toHaveAttribute('datetime',iso(saved));
  await expect(detail).toContainText('不代表拍摄时间');
});

test('多卷分页，切换选区后证据、修复预览和模型链接对应同一处', async ({page}) => {
  await page.goto('/?archive=1');
  await expect(page.locator('.archive-item')).toHaveCount(2);
  await page.getByRole('button',{name:'下一页',exact:true}).click();
  await expect(page.getByRole('heading',{name:'第3卷正脊'})).toBeVisible();
  await page.getByLabel('卷宗页码').selectOption('2');
  await expect(page.locator('.archive-item')).toHaveCount(1);
  await page.getByLabel('会勘状态').selectOption('有修复版本');
  await expect(page.getByLabel('卷宗页码')).toHaveValue('0');
  await page.getByLabel('检索档案').fill('第3卷');
  await page.getByRole('button',{name:'卷内记录',exact:true}).click();
  const reader = page.getByRole('dialog',{name:'卷内记录'});
  await expect(reader.getByRole('heading',{name:'第3卷柱础'})).toBeVisible();
  await expect(reader.getByRole('link',{name:'修复 V2'})).toHaveAttribute('href',`/?photo=${sample[2].id}&region=9&repair=9&effect=v2`);
  await expect(reader.getByRole('link',{name:'3D 修缮工作台 1'})).toHaveAttribute('href','/?modelProject=model');
  await reader.getByLabel('上一处选区').click();
  await expect(reader.getByRole('link',{name:'证据详情与历史版本'})).toHaveAttribute('href',`/?case=${sample[2].id}&region=2`);
  await expect(reader.getByRole('link',{name:'修复 V2'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);
  await expect(page.getByRole('link',{name:'继续会勘'})).toHaveAttribute('href',`/?photo=${sample[2].id}&region=9`);
  await page.getByLabel('检索档案').fill('不匹配任何名称');
  await expect(page.getByRole('heading',{name:'未找到匹配的卷宗'})).toBeVisible();
  await expect(page.getByLabel('会勘状态')).toBeVisible();
  await page.getByRole('button',{name:'清空检索'}).click();
  await expect(page.locator('.archive-item')).toHaveCount(2);
});

test('档案首屏容纳两卷与三组公开入口，清晰对比支持键盘及放大', async ({page}) => {
  await page.goto('/?archive=1');
  await expect(page.locator('.archive-item')).toHaveCount(2);
  await expect(page.locator('.archive-plate')).toHaveCount(3);
  await expect(page.locator('.archive-plate small')).toHaveCount(3);
  await expect(page.locator('.archive-plate img')).toHaveCount(3);
  await expect(page.locator('.plate-comparison .plate-label')).toHaveText(['清晰原图','模拟模糊']);
  for (const [width,height] of [[1024,600],[1280,620],[1280,720],[1366,768],[1440,900]]) {
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
    await expect(page.locator('.archive-plate').last()).toBeInViewport({ratio:1});
  }
  const slider = page.getByRole('slider',{name:'清晰补图显示比例'});
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow','55');
  await page.getByRole('button',{name:'放大对照'}).click();
  await expect(page.getByRole('dialog').getByRole('slider')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(slider).toHaveAttribute('aria-valuenow','55');
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.route('**/api/archives',route=>route.fulfill({json:[]}));
  await page.reload();
  await expect(page.getByRole('heading',{name:'还没有保存的选区'})).toBeVisible();
  await expect(page.locator('.archive-search')).toHaveCount(0);
  await expect(page.getByRole('link',{name:'开始照片会勘'})).toHaveAttribute('href','/');
  await expect(page.getByRole('link',{name:'先看看示例档案'})).toHaveAttribute('href','/?story=qinian');
});
test('卷面只保留常用项，更多操作支持键盘、外部点击与正确的报告链接',async ({page})=>{
  await page.goto('/?archive=1');
  const list=page.locator('.archive-list');
  const first=list.locator('.archive-item').first();
  const more=first.getByRole('button',{name:/更多操作/});
  await expect(first.getByText('照片编号')).toHaveCount(0);
  await expect(first.getByRole('link',{name:'查看报告'})).toHaveCount(0);
  await more.press('Enter');
  const options=page.getByRole('group',{name:'卷宗操作'});
  await expect(options.getByRole('link',{name:'查看报告'})).toHaveAttribute('href','/?photo='+sample[0].id+'&report=1');
  await expect(options.getByRole('button',{name:'导出报告 JSON'})).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(options.getByRole('link')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(options).toHaveCount(0);
  await more.click();
  await page.getByRole('searchbox').click();
  await expect(options).toHaveCount(0);
  await first.getByRole('button',{name:'卷内记录',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'卷内记录'});
  await expect(dialog).toContainText(sample[0].id);
  await expect(dialog).toContainText('最近活动');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1024,height:600});
  const second=list.locator('.archive-item').last();
  await second.getByRole('button',{name:/更多操作/}).click();
  await expect(options).toBeInViewport({ratio:1});
  await expect(options.getByRole('link')).toHaveAttribute('href','/?photo='+sample[1].id+'&report=1');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:320,height:812});
  await second.getByRole('button',{name:/更多操作/}).click();
  await expect(options).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});
