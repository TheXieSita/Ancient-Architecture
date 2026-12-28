import {expect, test} from '@playwright/test';

test('桌面和手机切换正文，前进后退与设置往返都不缩放或重建导航',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/');
  const links=page.locator('.mast');
  await expect(page.locator('.welcome')).toBeVisible();
  await page.evaluate(()=>{
    const turns:string[]=[];
    Object.assign(window,{turns});
    document.addEventListener('animationstart',event=>{
      if (event.animationName==='sheet-edge'||event.animationName==='sheet-enter')
        turns.push(document.documentElement.dataset.pageTurn||'');
    });
    document.querySelector('.mast')!.setAttribute('data-alive','yes');
  });
  async function check(name:string, direction:'forward'|'back') {
    if(name==='设置'&&page.viewportSize()!.width<=640){
      await expect(links.locator('.more-trigger')).toHaveAttribute('data-active','true');
      await expect(links.locator('.phone-tools a[aria-current=page]')).toHaveAttribute('aria-label',name);
    }else{
      await expect(links.locator('[aria-current=page]:visible')).toHaveAccessibleName(name);
    }
    await expect(links).toHaveAttribute('data-alive','yes');
    await expect(page.locator('.page-enter:visible')).toHaveCount(1);
    await expect(page.locator('.page-enter:visible')).toHaveCSS('transform','none');
    await expect.poll(()=>page.evaluate(()=>document.documentElement.dataset.pageTurn)).toBeUndefined();
    const seen=await page.evaluate(()=>(window as Window & {turns?:string[]}).turns?.splice(0));
    if (await page.evaluate(()=>typeof document.startViewTransition==='function')) expect(seen).toContain(direction);
  }
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    // A resize in the same frame can cancel a native View Transition.
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await links.getByRole('link',{name:'数字档案'}).click();
    await check('数字档案','forward');
    await page.goBack();
    await check('照片会勘','back');
    await page.goForward();
    await check('数字档案','forward');
    await links.getByRole('link',{name:'照片会勘'}).click();
    await check('照片会勘','back');
    if(width<=640)await page.getByRole('button',{name:'更多',exact:true}).click();
    await links.getByRole('link',{name:'设置',exact:true}).click();
    await check('设置','forward');
    await page.getByRole('button',{name:'返回会勘工作台'}).click();
    await check('照片会勘','back');
  }
});

test('连续导航只保留最后选择，减少动态时直接切换',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto('/?archive=1');
  await page.locator('.sidebar-nav a').evaluateAll(links=>{
    for(const i of [2,3,1,0,2,0])(links[i] as HTMLAnchorElement).click();
  });
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('.sidebar-nav a[aria-current=page]')).toHaveText('照片会勘');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('.sidebar-nav').getByText('数字档案').click();
  await expect(page.locator('.archive-book')).toBeVisible();
  await expect(page.locator('.page-enter main.page')).toHaveCSS('animation-name','none');
  expect(await page.evaluate(()=>document.documentElement.dataset.pageTurn)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('全站漫步在非首页交替散步、小跑、挥手与伸懒腰，编辑时停步',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({placement:'roam',offline:true})));
  await page.route('**/api/archives',route=>route.fulfill({json:[{
    id:'c'.repeat(64),latest:1700000000,
    regions:[{seq:1,name:'会勘样例',state:'待复核',followups:0,effects:[],models:[]}],
  }]}));
  await page.route('**/regions/*/thumbnail',route=>route.fulfill({status:204}));
  await page.goto('/?downloads=1');
  const dock=page.locator('.ll-dock');
  await expect(dock.locator('.ll-full')).toBeVisible();
  await expect(dock).toHaveAttribute('data-gait','walk',{timeout:7000});
  const cel=dock.locator('canvas.ll-cel');
  await expect(cel).toHaveAttribute('data-pose','walk-left');
  await expect(cel).toBeVisible();
  await expect(dock.locator('.ll-full > svg')).toBeHidden();
  await expect(dock).toHaveAttribute('data-action','wave',{timeout:7000});
  await expect(cel).toHaveAttribute('data-pose','wave');
  await expect(dock).toHaveAttribute('data-gait','run',{timeout:4000});
  await expect(cel).toHaveAttribute('data-pose','run-right');
  const first=await cel.evaluate((el:HTMLCanvasElement)=>el.toDataURL());
  await expect.poll(()=>cel.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).not.toBe(first);
  expect((await dock.boundingBox())!.y).toBeGreaterThan(700);
  await expect(dock).toHaveAttribute('data-action','stretch',{timeout:14000});
  await page.locator('.sidebar-nav').getByText('数字档案').click();
  await page.getByLabel('检索档案').fill('会勘');
  await page.waitForTimeout(2850);
  await expect(dock).not.toHaveAttribute('data-walk',/./);
  await page.getByLabel('检索档案').blur();
  await expect(dock).toHaveAttribute('data-walk','out',{timeout:6000});
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(dock).not.toHaveAttribute('data-walk',/./);
  await expect(dock.locator('.ll-full')).toHaveCount(0);
});
