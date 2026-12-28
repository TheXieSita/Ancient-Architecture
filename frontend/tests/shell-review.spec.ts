import {expect,test,type Page} from '@playwright/test';
test.use({serviceWorkers:'block',contextOptions:{reducedMotion:'reduce'}});
const more=(page:Page)=>page.getByRole('button',{name:'更多',exact:true});
const nav=(page:Page)=>page.getByRole('navigation',{name:'主导航'});
const drawer=(page:Page)=>page.getByRole('group',{name:'更多工具'});

test('公开网页在手机和电脑提供 Agent 下载指引，不访问本机协作接口',async({page})=>{
  const requests:string[]=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/agent/')||path.startsWith('/api/client-download/'))requests.push(path);
  });
  // 复现匿名站在返回首页时设置的标记，仍使用隔离服务的真实构建和 CSP。
  await page.route(url=>url.pathname==='/',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('name="gujian-http-demo" content="0"','name="gujian-http-demo" content="1"');
    await route.fulfill({response,body});
  });
  await page.goto('/');
  const entry=page.getByRole('button',{name:'调用 Agent',exact:true});
  const dialog=page.getByRole('dialog',{name:'接入你的 Agent'});
  await expect(nav(page).getByRole('link',{name:'Agent 协作中心'})).toHaveCount(0);
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:844});
    await expect(entry).toBeInViewport();
    await entry.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Windows');
    await expect(dialog.getByRole('link',{name:'前往下载页'})).toBeInViewport();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeFocused();
  }
  await entry.click();
  await dialog.getByRole('link',{name:'前往下载页'}).click();
  await expect(page).toHaveURL(/\?downloads=1$/);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'下载古建修缮局客户端'})).toBeVisible();
  expect(requests).toEqual([]);
});

test('页头和底栏 · 320 到大屏保留入口，键盘关菜单，设置可返回',async({page})=>{
  await page.goto('/');
  await expect(page.locator('.ll-dock')).toHaveAttribute('data-docked','true');
  await expect(nav(page).getByRole('link',{name:'Agent 协作中心'})).toBeVisible();
  for(const width of [1920,1440,1380,1366,1280,1279,1152,1139,1024,961,960,820,768,641,640,511,390,360,320]){
    const phone=width<=640;
    await page.setViewportSize({width,height:844});
    await expect(nav(page).getByRole('link')).toHaveCount(phone?5:6);
    const result=await page.evaluate(()=>{
      const r=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
      const brand=r('.sidebar-brand'),mast=r('.mast'),nav=r('.sidebar-nav');
      const tools=r('.sidebar-tools'),dock=r('.ll-dock');
      const clear=(a:DOMRect,b:DOMRect)=>a.right<=b.left+.5||a.left>=b.right-.5||a.top>=b.bottom-.5||a.bottom<=b.top+.5;
      return {fits:document.documentElement.scrollWidth<=innerWidth && tools.right<=innerWidth&&
        nav.left>=0&&nav.right<=innerWidth+.5&&dock.right<=innerWidth,
        clear:clear(brand,nav)&&clear(tools,nav)&&clear(tools,dock)&&clear(dock,nav)&&clear(brand,tools),
        phoneBar:nav.bottom>=innerHeight-1&&mast.height<=60,
        linksFit:[...document.querySelectorAll('.sidebar-nav a')].every(a=>a.scrollWidth<=a.clientWidth+1)};
    });
    expect(result,String(width)).toEqual({fits:true,clear:true,phoneBar:phone,linksFit:true});
  }
  await more(page).focus();
  await page.keyboard.press('Enter');
  await expect(drawer(page)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(drawer(page).getByRole('button',{name:'调用 Agent'})).toBeFocused();
  for(const name of ['Agent 协作中心','设置','界面意境设置','下载客户端']){
    await expect(drawer(page).getByRole('link',{name,exact:true})).toBeInViewport();
  }
  await page.keyboard.press('Escape');
  await expect(more(page)).toBeFocused();
  await expect(drawer(page)).toBeHidden();
  await more(page).click();
  await page.locator('.welcome-intro h1').click({position:{x:3,y:6}});
  await expect(drawer(page)).toBeHidden();
  await more(page).click();
  await drawer(page).getByRole('link',{name:'设置',exact:true}).click();
  await expect(page).toHaveURL(/settings=1/);
  await expect(drawer(page)).toBeHidden();
  const field=page.locator('.settings-form input:not([type=hidden]):visible').first();
  await field.focus();
  await expect(nav(page)).toBeHidden();
  await field.blur();
  await expect(nav(page)).toBeVisible();
  await page.getByRole('button',{name:'返回会勘工作台'}).click();
  await expect(page.locator('.welcome')).toBeVisible();
});

test('灵灵默认停靠 · 初审时间、复核原文和交互控件在阅读时不被挡住',async({page})=>{
  test.setTimeout(90000);
  await page.emulateMedia({reducedMotion:'no-preference'});
  for(const query of ['case=retake-clear','replay=qinian','story=qinian','archive=1','settings=1','agents=1','scene=tingyu']){
    await page.goto('/?'+query);
    await expect(page.locator('.ll-dock')).toHaveAttribute('data-docked','true');
    await expect(page.locator('.route-loading')).toHaveCount(0);
    await expect(page.locator('.app-main h1').first()).toBeVisible();
    if(query==='case=retake-clear')await expect(page.locator('.app-main time').first()).toBeVisible();
    for(const width of [1440,1280,1024,768,390,320]){
      await page.setViewportSize({width,height:900});
      const report=await page.evaluate(async()=>{
        const bad:string[]=[];
        for(const fraction of [0,.5,1]){
          window.scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*fraction,behavior:'instant'});
          await new Promise(requestAnimationFrame);
          const b=document.querySelector('.ll-dock')!.getBoundingClientRect();
          const mast=document.querySelector('.mast')!.getBoundingClientRect();
          // Narrow layouts put the launcher inside the opaque, sticky mast.
          // Text scrolled behind that mast is not part of the visible reading area.
          const onMast=b.top>=mast.top && b.bottom<=mast.bottom;
          if(onMast && b.top<0)bad.push('launcher outside viewport');
          for(const el of document.querySelectorAll('.app-main :is(button,a[href],input,select,p,summary,time,.sheet,[data-avoid])')){
            const r=el.getBoundingClientRect();
            if(r.width&&r.height&&b.left<r.right&&b.right>r.left&&b.top<r.bottom&&b.bottom>Math.max(r.top,mast.bottom))
              bad.push(el.tagName+'.'+el.className);
          }
        }
        window.scrollTo({top:0,behavior:'instant'});
        return bad;
      });
      expect(report,query+' at '+width).toEqual([]);
    }
  }
});

test('手机会勘 · 未确认不发照片，等候可中止且无编造的百分比',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let calls=0,release!:()=>void;
  const pending=new Promise<void>(r=>release=r);
  await page.route('**/api/observations',async route=>{
    calls++;
    await pending;
    await route.abort().catch(()=>{});
  });
  try{
    await page.goto('/');
    await page.getByLabel('选择现场照片').setInputFiles('public/examples/qinian/near.jpg');
    const start=page.getByRole('button',{name:'开始观察',exact:true});
    await expect(start).toBeEnabled();
    const warning=page.getByText(/可能产生费用/).first();
    await expect(warning).toBeVisible();
    await expect(start).toBeInViewport();
    expect(calls).toBe(0);
    await start.click();
    await expect.poll(()=>calls).toBe(1);
    const progress=page.getByRole('progressbar',{name:'等待观察结果'});
    await expect(progress).toBeVisible();
    expect(await progress.getAttribute('value')).toBeNull();
    await expect(page.getByRole('timer')).toContainText(/已等待 [1-9]/);
    const stop=page.getByRole('button',{name:'停止等待',exact:true});
    await stop.click();
    await expect(progress).toBeHidden();
    await expect(start).toBeEnabled();
    expect(calls).toBe(1);
    await page.getByRole('button',{name:'查看大图'}).click();
    await expect(nav(page)).toBeHidden();
    await page.getByRole('button',{name:'关闭大图'}).click();
    await expect(nav(page)).toBeVisible();
    await expect(page.getByAltText('上传的原图：near.jpg')).toBeVisible();
  } finally {release()}
});
