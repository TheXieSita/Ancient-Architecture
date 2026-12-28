import {expect,test,type Page} from '@playwright/test';

test.use({viewport:{width:1366,height:768},serviceWorkers:'block',contextOptions:{reducedMotion:'no-preference'}});
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
});
const dock=(page:Page)=>page.locator('.ll-dock');
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});

test('祈年殿扫线往返，支持暂停、拖动、键盘和继续，示意不发起观察',async({page})=>{
  let requests=0;
  await page.route('**/api/observations',route=>{requests++;return route.abort();});
  await page.goto('/');
  await page.getByRole('button',{name:'画面',exact:true}).click();
  await button(page,'线描对照').click();
  const slider=page.getByRole('slider',{name:'实景与线描对照'});
  const ratio=async()=>Number(await slider.inputValue());
  await expect(slider).toBeVisible();
  await expect.poll(ratio,{timeout:9000}).toBeGreaterThan(76);
  await expect.poll(ratio,{timeout:9000}).toBeLessThan(60);
  await button(page,'暂停扫线').click();
  const paused=await ratio();
  await page.waitForTimeout(350);
  expect(await ratio()).toBe(paused);
  await slider.press('ArrowLeft');
  expect(await ratio()).toBe(paused-1);
  const r=(await slider.boundingBox())!;
  await page.mouse.move(r.x+r.width*.52,r.y+r.height*.5);
  await page.mouse.down();
  await page.mouse.move(r.x+r.width*.22,r.y+r.height*.6,{steps:6});
  await page.mouse.up();
  expect(Math.abs(await ratio()-22)).toBeLessThan(3);
  await slider.press('Home');
  expect(await ratio()).toBe(0);
  await page.getByRole('button',{name:'画面',exact:true}).click();
  await button(page,'继续扫线').click();
  await expect.poll(ratio,{timeout:6000}).toBeGreaterThan(28);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(button(page,'暂停扫线')).toHaveCount(0);
  await slider.press('End');
  await page.waitForTimeout(320);
  expect(await ratio()).toBe(100);
  expect(requests).toBe(0);
});

test('旧版未记录位置的偏好在首页自动漫步，拖出和停靠能记住',async({page})=>{
  await page.addInitScript(()=>{
    const k='gujian.lingling.v1';
    if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify({walk:false,offline:true}));
  });
  await page.goto('/');
  const actor=dock(page);
  await expect(actor).toHaveAttribute('data-roam','true');
  await expect(actor).toHaveAttribute('data-walk','out',{timeout:9000});
  const before=(await actor.boundingBox())!;
  await expect.poll(async()=>(await actor.boundingBox())!.x).toBeLessThan(before.x-7);
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'灵灵漫步',exact:true}).click();
  await page.reload();
  await expect(actor).toHaveAttribute('data-docked','true');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'灵灵漫步',exact:true}).click();
  await expect(actor).toHaveAttribute('data-roam','true');
  await button(page,'与灵灵对话').click();
  const chat=page.getByRole('dialog',{name:'灵灵助手'});
  await chat.getByRole('button',{name:'停靠灵灵'}).click();
  await expect(chat).toHaveCount(0);
  await expect(actor).toHaveAttribute('data-docked','true');
  await actor.hover();
  await page.mouse.down();
  await page.mouse.move(530,390,{steps:8});
  await page.mouse.up();
  await expect(actor).toHaveAttribute('data-pinned','true');
  await actor.hover();
  await page.mouse.down();
  await page.mouse.move(900,20,{steps:9});
  await page.mouse.up();
  await expect(actor).toHaveAttribute('data-docked','true');
  await page.reload();
  await expect(actor).toHaveAttribute('data-docked','true');
});

test('主导航按会勘和教学分组，键盘越过分隔线，未启用协作时保持教学入口',async({page})=>{
  const nav=page.getByRole('navigation',{name:'主导航'});
  const names=()=>nav.getByRole('link').evaluateAll(links=>links.map(a=>a.getAttribute('aria-label')));
  const teaching=['祈年殿案例','听雨书院','3D 展厅'];
  const work=['照片会勘','数字档案'];
  const instance='**/api/agent/instance';
  await page.route(instance,route=>route.fulfill({json:{
    integrated:true,instance:'a'.repeat(40),port:Number(new URL(route.request().url()).port),
  }}));
  await page.goto('/');
  await expect.poll(names).toEqual([...work,'Agent 协作中心',...teaching]);
  await expect(nav.locator('[data-group-start]')).toHaveAttribute('aria-label',teaching[0]);
  await nav.getByRole('link',{name:'Agent 协作中心'}).press('Tab');
  await expect(nav.getByRole('link',{name:teaching[0]})).toBeFocused();
  for (const width of [1601,1351,1301,1241,1211,1031,961,511,390,320]) {
    await page.setViewportSize({width,height:800});
    await expect.poll(()=>nav.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  }
  await page.unroute(instance);
  await page.route(instance,route=>route.fulfill({status:404}));
  await page.reload();
  await expect.poll(names).toEqual([...work,...teaching]);
  await expect(nav.locator('[data-group-start]')).toHaveAttribute('aria-label',teaching[0]);
});

test('从首页打开现场照片后灵灵让出照片和工具，紧凑导航没有横向滚动',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({placement:'roam',offline:true})));
  await page.goto('/');
  await expect(dock(page)).toHaveAttribute('data-study','true');
  for (const [width,height] of [[961,640],[1024,600],[1152,648],[1280,620],[1920,680],[1366,768]]) {
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
    await expect.poll(()=>dock(page).evaluate(el=>{
      const frame=document.querySelector('.camera-frame')!.getBoundingClientRect();
      return frame.left-el.getBoundingClientRect().right;
    })).toBeGreaterThanOrEqual(width===1366?36:15);
    await expect(page.locator('.collection footer')).toBeInViewport({ratio:.99});
    await expect.poll(()=>page.evaluate(()=>{
      const top=document.querySelector('.welcome-scene')!.getBoundingClientRect().top;
      const switcher=document.querySelector('.study-trigger')!.getBoundingClientRect();
      return [...document.querySelectorAll('.rp-labels text,.reading-plate figcaption')].every(item=>{
        const b=item.getBoundingClientRect();
        return b.top>=top && (b.bottom<=switcher.top||b.top>=switcher.bottom||
          b.right<=switcher.left||b.left>=switcher.right);
      });
    })).toBe(true);
  }
  await page.getByLabel('选择现场照片').setInputFiles('public/examples/qinian/near.jpg');
  await expect(button(page,'开始观察')).toBeEnabled();
  await expect(dock(page)).not.toHaveAttribute('data-study','true');
  await expect.poll(()=>dock(page).evaluate(el=>{
    const a=el.getBoundingClientRect();
    return [...document.querySelectorAll('.detail-plane,.survey-desk button,.survey-desk input,.photo-meta')].every(item=>{
      const b=item.getBoundingClientRect();
      return !b.width||!b.height||a.bottom<=b.top||a.top>=b.bottom||a.left>=b.right||a.right<=b.left;
    });
  })).toBe(true);
  for (const width of [510,390,360,320]) {
    await page.setViewportSize({width,height:844});
    if(width===510){
      await page.getByRole('button',{name:'更多',exact:true}).click();
      await page.getByRole('button',{name:'灵灵漫步',exact:true}).click();
    }
    await expect(dock(page)).toHaveAttribute('data-docked','true');
    const nav=page.getByRole('navigation',{name:'主导航'});
    await expect.poll(()=>nav.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
    await expect(nav.getByRole('link',{name:'数字档案'})).toBeInViewport({ratio:1});
    await expect(nav.locator('a').last()).toBeInViewport({ratio:1});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('关闭动效保留手动对照，安静模式和低功耗不自动漫步',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({quiet:true,offline:true})));
  await page.goto('/');
  await expect(dock(page)).toHaveAttribute('data-docked','true');
  await page.evaluate(()=>document.documentElement.dataset.power='low');
  await page.getByRole('button',{name:'画面',exact:true}).click();
  await button(page,'线描对照').click();
  const slider=page.getByRole('slider',{name:'实景与线描对照'});
  await expect(slider).toBeVisible();
  await expect(button(page,'暂停扫线')).toHaveCount(0);
  await slider.press('Home');
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await button(page,'灵灵移到工作台').click();
  await expect(dock(page)).not.toHaveAttribute('data-gait',/./);
  await expect(dock(page).locator('.ll-orb')).toHaveCount(0);
});
