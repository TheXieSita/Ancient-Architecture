import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

test('开场可跳过，会话仅播放一次，设置重播与偏好恢复',async({page})=>{
  await page.addInitScript(()=>{
    const key='gujian-prologue-v1';
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({enabled:true,policy:'session'}));
  });
  await page.goto('/');
  const opening=page.locator('.opening');
  await expect(opening).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opening).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(opening).toHaveCount(0);
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'折叠导航'}).click();
  await page.locator('#desk-settings').click();
  await page.getByRole('button',{name:/界面意境/}).click();
  await page.locator('.settings-advanced > summary').click();
  await page.getByRole('button',{name:'星夜'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-time','night');
  await page.getByRole('button',{name:'薄雾'}).click();
  await page.getByLabel('低性能模式').check();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-power','low');
  await expect(page.locator('html')).toHaveAttribute('data-weather','mist');
  await page.getByRole('button',{name:/界面意境/}).click();
  await page.locator('.settings-advanced > summary').click();
  await page.getByRole('button',{name:'恢复默认外观'}).click();
  await page.getByRole('button',{name:'重新播放开场动画'}).click();
  await opening.click({position:{x:35,y:35}});
  await expect(opening).toHaveCount(0);
  await page.goBack();
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await expect(page.getByRole('button',{name:'展开导航'})).toBeVisible();
});

test('主导航选中标记跟随栏目，折叠偏好跨刷新和窄屏保留',async({page})=>{
  await page.setViewportSize({width:1280,height:850});
  await page.goto('/?archive=1');
  const sidebar=page.locator('.sidebar');
  const nav=sidebar.getByRole('navigation',{name:'主导航'});
  const fold=sidebar.locator('.nav-fold');
  const link=(name:string)=>nav.getByRole('link',{name,exact:true});
  const aligned=async (name:string)=>{
    await expect(link(name)).toHaveAttribute('aria-current','page');
    await expect.poll(()=>nav.evaluate(el=>{
      const current=el.querySelector('a[aria-current="page"]');
      const mark=current?.querySelector('.nav-marker')?.getBoundingClientRect();
      if(!mark || !current || !mark.width || !mark.height)return Infinity;
      const item=current.getBoundingClientRect();
      const fraction = matchMedia('(max-width:640px)').matches ? .62 : .80;
      return Math.max(Math.abs(mark.bottom-item.bottom),
        Math.abs(mark.left+mark.width/2-item.left-item.width/2),
        Math.abs(mark.width-item.width*fraction));
    })).toBeLessThan(1);
  };
  await aligned('数字档案');
  await link('祈年殿案例').click();
  await aligned('祈年殿案例');
  const fullWidth=(await link('祈年殿案例').boundingBox())!.width;
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await sidebar.getByRole('button',{name:'折叠导航'}).click();
  await expect(fold).toHaveAttribute('aria-expanded','false');
  await expect.poll(async()=>(await link('祈年殿案例').boundingBox())!.width).toBeLessThan(fullWidth);
  await page.reload();
  await expect(fold).toHaveAttribute('aria-expanded','false');
  await aligned('祈年殿案例');
  await page.setViewportSize({width:360,height:800});
  await expect(fold).toBeHidden();
  await aligned('祈年殿案例');
  await link('照片会勘').click();
  await aligned('照片会勘');
  await page.setViewportSize({width:1280,height:850});
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await sidebar.getByRole('button',{name:'展开导航'}).click();
  await expect(fold).toHaveAttribute('aria-expanded','true');
  await expect(link('祈年殿案例').locator('[data-short]')).toBeVisible();
  await expect.poll(async()=>(await link('祈年殿案例').boundingBox())!.width).toBeGreaterThan(fullWidth*.9);
  await aligned('照片会勘');
  await sidebar.getByRole('link',{name:'设置',exact:true}).click();
  await expect(nav.locator('.nav-marker')).toBeHidden();
});

test('直达与减少动态偏好、移动端真实触摸框选、跨页返回',async({browser})=>{
  const page=await browser.newPage({baseURL:process.env.BASE_URL||'http://127.0.0.1:8194',hasTouch:true,viewport:{width:375,height:812}});
  await page.goto('/?story=qinian');
  await expect(page.locator('.story-stage')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.opening')).toHaveCount(0);
  await page.getByRole('button',{name:'画面',exact:true}).click();
  await page.getByRole('button',{name:'相机取景',exact:true}).tap();
  await page.getByRole('button',{name:'画面',exact:true}).click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'从取景框选择照片'}).tap()]);
  await chooser.setFiles(resolve('public/examples/qinian/wide.jpg'));
  await page.getByRole('button',{name:'框选细节'}).tap();
  const plane=page.locator('.detail-plane');
  await plane.scrollIntoViewIfNeeded();
  const r=(await plane.boundingBox())!;
  const cdp=await page.context().newCDPSession(page);
  // 分段拖动并在终点减速，避免 Chromium 把瞬间位移当成快速甩动，吞掉下一次点击。
  for(const [type,k] of [['touchStart',.25],['touchMove',.32],['touchMove',.42],['touchMove',.55],['touchMove',.58],['touchEnd',.58]] as const){
    await page.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:r.x+r.width*k,y:r.y+r.height*k}]});
  }
  await page.getByLabel('区域名称').fill('测试草稿');
  const box=page.locator('[data-region=draft]');
  await expect(box).toBeVisible();
  const saved=await box.getAttribute('style');
  // 手机编辑时让出底栏空间，收起输入后再切换档案。
  await expect(page.locator('.sidebar-nav')).toBeHidden();
  await page.getByLabel('区域名称').blur();
  await expect(page.locator('.sidebar-nav')).toBeVisible();
  await page.getByRole('link',{name:'数字档案'}).tap();
  await expect(page.getByRole('heading',{name:'古建数字档案馆'})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button',{name:'相机取景',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('区域名称')).toHaveValue('测试草稿');
  await expect(box).toHaveAttribute('style',saved!);
  await page.getByRole('button',{name:'查看大图'}).tap();
  await page.getByRole('button',{name:'放大',exact:true}).tap();
  await expect(page.locator('.lens output')).toHaveText('150%');
  await page.close();
});

test('本机档案与报告导出、对照交互（仅用同一张原图作几何测试）',async({page,request})=>{
  test.skip(process.env.GUJIAN_ISOLATED!=='1','仅限独立测试数据库');
  const file=resolve('public/examples/qinian/wide.jpg');
  const bytes=readFileSync(file);
  const id=createHash('sha256').update(bytes).digest('hex');
  const api='/api/detail-photos/'+id;
  const name='匾额定位 '+randomUUID().slice(0,6);
  expect((await request.put(api,{data:bytes,headers:{'Content-Type':'image/jpeg'}})).ok()).toBeTruthy();
  const box={left:.415,top:.196,right:.588,bottom:.312};
  const r=await request.post(api+'/regions',{data:{name,box,key:randomUUID()}});
  expect(r.ok()).toBeTruthy();
  const seq=(await r.json()).number;
  await page.goto('/?archive=1');
  await page.getByLabel('检索档案').fill(name);
  await expect(page.locator('.archive-item')).toHaveCount(1);
  const dl=page.waitForEvent('download');
  await page.getByRole('button',{name:/更多操作/}).click();
  await page.getByText('导出报告 JSON',{exact:true}).click();
  expect(JSON.parse(readFileSync((await (await dl).path())!,'utf8')).photo_id).toBe(id);
  await page.route('**/api/repair/photos/**/versions',r=>r.fulfill({json:[1,2].map(n=>({id:'geometry-'+n,created:3-n,prompt:'对照交互测试 · 原图复用',audit:null,views:[],jobs:[],box}))}));
  await page.route('**/api/repair/versions/geometry-*/effect.png',r=>r.fulfill({path:file,contentType:'image/jpeg'}));
  await page.goto('/?photo='+id+'&region='+seq+'&repair='+seq);
  const slider=page.getByRole('slider',{name:'原始照片占比'});
  await slider.focus();
  await slider.press('ArrowLeft');
  await expect(slider).toHaveValue('49');
  const rect=(await slider.boundingBox())!;
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await page.mouse.down();await page.mouse.move(rect.x+88,rect.y+rect.height/2,{steps:5});await page.mouse.up();
  expect(Number(await slider.inputValue())).toBeGreaterThan(50);
  await page.locator('.lens').getByRole('button',{name:'放大',exact:true}).click();
  const transforms=await page.locator('.lens img').evaluateAll(els=>els.map(el=>getComputedStyle(el).transform));
  expect(transforms[0]).toEqual(transforms[1]);
  await page.getByLabel('已保存的效果版本').selectOption('geometry-2');
  await expect(slider).toHaveValue('50');
  await page.setViewportSize({width:320,height:568});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('宋式模型视角、材质、截图与源文件一致性',async({page})=>{
  test.setTimeout(90000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/?viewer=sample');
  const btn=(name:string)=>page.getByRole('button',{name,exact:true});
  await btn('俯视图').click();
  await btn('轴测视角').click();
  await btn('朱漆梁柱').click();
  await expect(btn('朱漆梁柱')).toHaveAttribute('aria-pressed','true');
  await btn('宣纸背景').click();
  await btn('全屏查看').click();
  await btn('退出全屏').click();
  await page.locator('.viewer-bar summary').click();
  const shot=page.waitForEvent('download');
  await btn('保存当前视角截图').click();
  expect(readFileSync((await (await shot).path())!).subarray(1,4).toString()).toBe('PNG');
  const glb=page.waitForEvent('download');
  await page.getByRole('link',{name:'下载 GLB'}).click();
  expect(readFileSync((await (await glb).path())!).equals(readFileSync('public/examples/song-hall.glb'))).toBe(true);
  expect(errors).toEqual([]);
});
