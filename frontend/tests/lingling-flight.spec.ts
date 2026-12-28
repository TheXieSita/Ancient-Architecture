import {expect, test, type Locator} from '@playwright/test';

test.use({contextOptions:{reducedMotion:'no-preference'}});

async function expectWelcomeSpace(dock: Locator) {
  await expect.poll(()=>dock.evaluate(el=>{
    const b=el.getBoundingClientRect(), lines=document.createRange();
    const clear=(r:DOMRect)=>!r.width||!r.height||b.bottom<=r.top||b.top>=r.bottom||b.right<=r.left||b.left>=r.right;
    return !el.hasAttribute('data-rest') && b.top>=0 && b.bottom<=innerHeight &&
      [...document.querySelectorAll('.welcome-intro h1,.welcome-intro p,.welcome-cta button,:is(.rp-stage,.camera-frame):not([inert]),.mast')].every(item=>{
        if (!item.matches('h1,p')) return clear(item.getBoundingClientRect());
        lines.selectNodeContents(item);
        return [...lines.getClientRects()].every(clear);
      });
  })).toBe(true);
}

test('同侧起跳不出界，展厅工具延迟载入时预留下载位置',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/examples/song-hall*.glb',async route=>{await held;await route.continue();});
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({placement:'roam',offline:true})));
  await page.goto('/?story=qinian');
  const dock=page.locator('.ll-dock');
  await expect(dock.locator('.ll-full')).toBeVisible();
  try{
    await page.locator('.sidebar-nav').getByText('3D 展厅').click();
    await expect.poll(() => page.evaluate(()=>{
      const el=document.querySelector('.ll-dock[data-flight=ball]');
      const jump=el?.getAnimations().find(a=>(a.effect as KeyframeEffect).getKeyframes().length>10);
      if(!jump)return false;
      jump.pause();
      jump.currentTime=0;
      return true;
    }), {intervals:[16,32,50]}).toBe(true);
    const right=await dock.evaluate(el=>{
      const edge=el.querySelector('.ll-orb')!.getBoundingClientRect().right;
      el.getAnimations().forEach(a=>a.play());
      return edge;
    });
    expect(right).toBeLessThanOrEqual(1440);
    await expect(page.locator('.viewer-poster')).toBeVisible();
    await expect(dock).not.toHaveAttribute('data-flight',/./);
    const button=page.locator('.viewer-tools a');
    await expect(button).toBeHidden();
    const bounds=await button.evaluate(el=>el.getBoundingClientRect().toJSON());
    expect(bounds.width).toBeGreaterThan(30);
    const rect=(await dock.boundingBox())!;
    expect(rect.x+rect.width<=bounds.left||rect.y>=bounds.bottom||rect.y+rect.height<=bounds.top).toBeTruthy();
  }finally{release();}
  await expect(page.locator('.viewer-tools a')).toBeVisible({timeout:15000});
});

test('灵灵跨页变球、落地、转身小跑，连续切页从当前位置接力',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({placement:'roam',offline:true})));
  await page.goto('/?lingling=1');
  const dock=page.locator('.ll-dock');
  await expect(dock.locator('.ll-full')).toBeVisible();
  await expectWelcomeSpace(dock);
  const links=page.locator('.sidebar-nav');
  await links.getByText('数字档案').click();
  // Seek to the top of the arc, then interrupt it with one more navigation.
  // This checks the actual composited position rather than the CSS end point.
  await expect.poll(() => page.evaluate(()=>{
    const el=document.querySelector('.ll-dock[data-flight=ball]');
    const flight=el?.getAnimations().find(a=>(a.effect as KeyframeEffect).getKeyframes().some(k=>'transform' in k));
    const end=flight?.effect?.getComputedTiming().endTime;
    if(!flight || typeof end!=='number' || !Number.isFinite(end) || end<=0)return false;
    flight.pause();
    flight.currentTime=end*.395;
    return true;
  }), {intervals:[16,32,50]}).toBe(true);
  const jump=await dock.evaluate(async el=>{
    const orb=el.querySelector('.ll-orb')!;
    orb.getAnimations().forEach(animation=>animation.finish());
    const before=orb.getBoundingClientRect();
    const alpha=Number(getComputedStyle(orb).opacity);
    document.querySelector<HTMLAnchorElement>('.sidebar-nav a')!.click();
    await Promise.resolve();
    const after=orb.getBoundingClientRect();
    return {width:before.width,height:before.height,alpha,delta:Math.hypot(before.x-after.x,before.y-after.y)};
  });
  expect(jump.width).toBeGreaterThan(42);
  expect(jump.height).toBeCloseTo(jump.width,0);
  expect(jump.alpha).toBeGreaterThan(.95);
  expect(jump.delta).toBeLessThan(3);
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(dock).not.toHaveAttribute('data-flight',/./);
  await expect(dock.locator('.ll-full')).toHaveCSS('opacity','1');
  await expect(dock.locator('.ll-orb')).toHaveCSS('opacity','0');
  // Observe in the page. A busy machine can skip an entire 580 ms run between two driver polls.
  // Do not splice together trips: any new outbound run starts a new sequence.
  const sequence = await dock.evaluate(el => new Promise<string[]>(resolve => {
    const dataset = (el as HTMLElement).dataset;
    let stages:string[] = [];
    function sample() {
      const {walk, facing, gait, action} = dataset;
      if (walk==='out' && facing==='out' && gait==='run') stages=['run out'];
      else if (stages.length===1 && action==='stretch' && !facing) stages.push('stretch');
      else if (stages.length===2 && walk==='return' && facing==='return' && gait==='walk') {
        stages.push('walk back');
        finish();
      }
    }
    const observer = new MutationObserver(sample);
    const timer = setTimeout(finish, 12000);
    function finish() {
      observer.disconnect();
      clearTimeout(timer);
      resolve(stages);
    }
    observer.observe(el, {attributes:true,attributeFilter:['data-walk','data-facing','data-gait','data-action']});
    sample();
  }));
  expect(sequence).toEqual(['run out','stretch','walk back']);
});

test('手机切页后恢复全身，系统减少动态中断飞行后不会卡在球形',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const key='gujian.lingling.v1';
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({placement:'dock'}));
  });
  await page.goto('/?lingling=1');
  await expect(page.locator('.ll-dock')).toHaveAttribute('data-docked','true');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'灵灵漫步',exact:true}).click();
  const dock=page.locator('.ll-dock');
  await expect(dock.locator('.ll-full')).toBeVisible();
  await expectWelcomeSpace(dock);
  const links=page.locator('.sidebar-nav');
  await links.getByText('数字档案').click();
  await expect(dock).toHaveAttribute('data-flight','ball');
  await expect(dock).not.toHaveAttribute('data-flight',/./);
  await expect(dock.locator('.ll-full')).toBeInViewport({ratio:.99});
  await links.getByText('照片会勘').click();
  await expect(dock).toHaveAttribute('data-flight','ball');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(dock).not.toHaveAttribute('data-flight',/./);
  await expect(dock.locator('.ll-orb')).toHaveCount(0);
  await expect(dock.getByRole('button')).toBeVisible();
});
