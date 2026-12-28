import {test, expect, type Page} from '@playwright/test';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';

// Exercise the actual UI while keeping every analysis request inside the browser.
test.use({serviceWorkers:'block', viewport:{width:1280,height:720}, contextOptions:{reducedMotion:'no-preference'}});
test.beforeEach(async ({page,baseURL}) => {
  // 文件选择器可由测试直接写入。先进入会勘，避免在序章遮罩下操作被禁用的页面。
  await page.addInitScript(() => localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
  const origin = new URL(baseURL!).origin;
  const dist = process.env.SURVEY_UI_DIST && resolve(process.env.SURVEY_UI_DIST);
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || url.origin !== origin) return route.abort();
    if (dist && !url.pathname.startsWith('/api/')) {
      const file = resolve(dist, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (file.startsWith(dist) && existsSync(file)) return route.fulfill({path:file});
    }
    return route.continue();
  });
});

async function loadPhoto(page: Page) {
  await page.goto('/');
  await page.getByLabel('选择现场照片').setInputFiles(resolve('public/examples/qinian/near.jpg'));
  await expect(page.locator('.original-photo')).toBeVisible();
}

async function observe(page: Page) {
  let release!: () => void;
  const pending = new Promise<void>(resolve => {release = resolve;});
  await page.route('**/api/observations', async route => {
    await pending;
    await route.abort();
  });
  const sent = page.waitForRequest('**/api/observations');
  await page.getByRole('button', {name:'开始观察',exact:true}).click();
  await sent;
  return release;
}

test('等待读图时才扫描，扫线在原图内往返，停止后消失且取景不变', async ({page}) => {
  await loadPhoto(page);
  const sweep = page.locator('.observation-sweep');
  const photo = page.locator('.original-photo');
  const plane = page.locator('.detail-plane');
  const initial = await photo.boundingBox();
  await expect(sweep).toHaveCount(0);
  const release = await observe(page);
  try {
    await expect(sweep).toBeVisible();
    await expect(page.locator('.workflow [role=status]')).toContainText('正在等待观察结果');
    await expect(page.getByRole('progressbar',{name:'等待观察结果'})).not.toHaveAttribute('value',/.+/);
    await expect(page.locator('.finding-skeleton')).toHaveCount(3);
    await expect(page.locator('.observation-wait [aria-current=step]')).toHaveText('等待模型返回');
    await expect(page.locator('.observation-wait')).not.toContainText('上传完成');
    expect(await sweep.evaluate(el => {
      const style = getComputedStyle(el);
      const frame = el.closest('.detail-plane')!;
      return [style.animationDirection, style.animationIterationCount, style.pointerEvents, getComputedStyle(frame).overflow];
    })).toEqual(['alternate','infinite','none','hidden']);
    const matrix = () => sweep.evaluate(el => getComputedStyle(el).transform);
    const start = await matrix();
    await expect.poll(matrix).not.toBe(start);
    expect(await plane.boundingBox()).toEqual(initial);
    await page.getByRole('button', {name:'停止等待'}).click();
    await expect(sweep).toHaveCount(0);
    await expect(page.getByText('已停止等待', {exact:true})).toBeVisible();
    await expect(page.locator('.workflow [role=status]')).toContainText('重新观察会再次提交原图');
    expect(await photo.boundingBox()).toEqual(initial);
  } finally {release();}
});

test('手机收起流程并保留七步，费用在操作上方，改走框选不会发请求或丢草稿',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/provider-settings',route=>route.fulfill({json:{
    视觉复核:{model:'',configured:false},文字会商:{model:'',configured:false},
  }}));
  let sent=0;
  page.on('request',r=>{if(r.url().endsWith('/api/observations'))sent++;});
  await loadPhoto(page);
  const toggle=page.getByRole('button',{name:/第 2 \/ 7 步 · 观察/});
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('.workflow-track')).toBeHidden();
  await expect(page.getByRole('link',{name:'去设置',exact:true})).toHaveAttribute('href','/?settings=vision');
  await expect(page.getByText('去设置',{exact:true})).toBeInViewport();
  await expect(page.locator('.photo-foot button .effect-label')).toHaveText(['线描对照','相机取景']);
  const matches=()=>page.evaluate(()=>{
    const rect=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
    const action=rect('.observation-submit button'),cost=rect('#observation-cost');
    const nav=rect('.sidebar-nav');
    return cost.top>0 && cost.bottom<=action.top && action.bottom<=nav.top &&
      document.elementFromPoint(action.left+action.width/2,action.top+action.height/2)?.closest('button')?.textContent==='开始观察';
  });
  await expect.poll(matches).toBe(true);
  await toggle.click();
  const steps=page.getByRole('list',{name:'会勘操作流程'});
  await expect(steps.getByRole('button')).toHaveCount(7);
  await steps.getByRole('button',{name:/报告/}).click();
  await expect(page.locator('.workflow [role=status]')).toContainText('保存选区后可打开报告');
  await expect.poll(matches).toBe(true);
  await toggle.click();
  await page.getByRole('button',{name:'更多照片操作'}).click();
  await expect(page.locator('.photo-options .file-details')).toContainText('MiB');
  await expect(page.getByRole('button',{name:'更换照片',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'更多照片操作'})).toBeFocused();
  await page.getByRole('button',{name:/或者先框选/}).click();
  const input=page.getByLabel('区域名称');
  await input.fill('檐下局部');
  await expect(page.locator('.observation-submit')).toBeHidden();
  await page.locator('.workflow-toggle').click();
  await steps.getByRole('button',{name:/观察/}).click();
  await page.getByRole('button',{name:/继续编辑已框选/}).click();
  await expect(input).toHaveValue('檐下局部');
  expect(sent).toBe(0);
});

test('短屏和平板的费用、操作和停止等待均可见，按钮下沿不被底栏压住',async({page})=>{
  const screens=[[320,568],[390,640],[641,640],[768,820],[768,1024]];
  async function withinScreen(selector:string) {
    for(const [width,height] of screens) {
      await page.setViewportSize({width,height});
      await expect.poll(()=>page.evaluate(selector=>{
        const nav=document.querySelector('.sidebar-nav')?.getBoundingClientRect();
        const bottom=innerWidth<=640 && nav ? nav.top : innerHeight;
        const controls=Array.from(document.querySelectorAll(selector));
        return controls.length>0 && controls.every(control=>{
          const box=control.getBoundingClientRect();
          return box.top>=0 && box.bottom<=bottom && box.width>0 &&
            control.contains(document.elementFromPoint(box.left+box.width/2,box.bottom-3));
        });
      },selector),{message:width+' × '+height+' / '+selector}).toBe(true);
    }
  }
  await loadPhoto(page);
  await withinScreen('#observation-cost, .observation-submit button');
  const release=await observe(page);
  try {
    await withinScreen('.stop-observation, .observation-wait [role=timer]');
    await page.setViewportSize({width:320,height:568});
    await page.getByRole('button',{name:'停止等待'}).click();
    await expect(page.getByText('已停止等待',{exact:true})).toBeVisible();
    await withinScreen('#observation-cost, .observation-submit button');
  } finally {release();}
});

test('仅同一接口可复用文字配置，提示随设置更新，预览不提交原图',async({page})=>{
  const shared='https://text.example.invalid/v1';
  let address='https://vision.example.invalid/v1';
  let submitted=0;
  page.on('request',request=>{if(request.method()==='POST')submitted++;});
  await page.route('**/api/provider-settings',route=>route.fulfill({json:{
    视觉复核:{base_url:address,model:'',configured:false},
    文字会商:{base_url:shared,model:'example',configured:true},
  }}));
  await loadPhoto(page);
  const shortcut=page.getByRole('link',{name:'去设置',exact:true});
  await expect(shortcut).toBeVisible();
  address=shared+'/';
  await page.evaluate(()=>window.dispatchEvent(new Event('desksettings')));
  await expect(shortcut).toHaveCount(0);
  await expect(page.locator('#observation-cost')).toContainText('可能产生费用');
  expect(submitted).toBe(0);
});

test('低功耗、减弱动作及关闭动效下保留文字等待，连接失败后可重试', async ({page}) => {
  await loadPhoto(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  const release = await observe(page);
  try {
    const sweep = page.locator('.observation-sweep');
    await expect(sweep).toBeHidden();
    await expect(page.getByText('等待模型返回',{exact:true})).toBeVisible();
    await page.evaluate(() => {document.documentElement.dataset.power='low';});
    await page.emulateMedia({reducedMotion:'no-preference'});
    await expect(sweep).toBeHidden();
    await page.evaluate(() => {Object.assign(document.documentElement.dataset,{motion:'off',power:'normal'});});
    await expect(sweep).toBeHidden();
  } finally {release();}
  await expect(page.locator('.observation-sweep')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'重试观察'})).toBeEnabled();
});

test('桌面和手机均可看到原图、工具及观察按钮，窄屏按需展开观察项', async ({page}) => {
  await loadPhoto(page);
  for (const [width,height] of [[1024,600],[1280,620],[1280,720],[1366,768],[1024,660],[360,800],[390,844],[430,920]]) {
    await page.setViewportSize({width,height});
    await expect(page.locator('.original-photo')).toBeInViewport({ratio:.99});
    await expect(page.getByRole('button',{name:'框选细节'})).toBeInViewport({ratio:.99});
    await expect(page.getByRole('button',{name:'开始观察',exact:true})).toBeInViewport({ratio:.99});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.getByRole('button',{name:'观察项'}).click();
  await expect(page.locator('.finding-copy')).toHaveCount(3);
  await expect(page.locator('.finding-copy').last()).toBeVisible();
  await page.getByRole('button',{name:'观察项'}).click();
  await expect(page.locator('.finding-copy').first()).toBeHidden();
});
