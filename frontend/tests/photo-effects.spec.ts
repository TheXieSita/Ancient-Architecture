import {test, expect, type Page} from '@playwright/test';

test.use({viewport:{width:1366,height:768},serviceWorkers:'block',contextOptions:{reducedMotion:'no-preference'}});
test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
  // Never let a regression send a photo to a configured service.
  await page.route('**/api/observations',route=>route.abort());
});
const button = (page:Page,name:string)=>page.getByRole('button',{name,exact:true});

test('相机取景复用原光圈，金线上下折返，暂停后从原位继续，演示不请求观察',async({page})=>{
  let sent=0;
  page.on('request',r=>{if(r.url().endsWith('/api/observations'))sent++;});
  await page.goto('/');
  const camera=page.locator('.camera-frame');
  const line=page.locator('.camera-sweep');
  await expect(button(page,'画面')).toHaveAttribute('aria-expanded','false');
  await button(page,'画面').click();
  await expect(button(page,'相机取景')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('选择现场照片')).toHaveCount(1);
  await expect(camera.locator('.corner')).toHaveCount(4);
  await expect(camera.locator('.reticle svg')).toBeVisible();
  await expect(line).toHaveCSS('animation-play-state','running');
  await expect(line).toHaveCSS('animation-direction','alternate');
  await expect(line).toHaveCSS('animation-duration','3s');
  await expect(line).toHaveCSS('pointer-events','none');
  const position=()=>line.evaluate(el=>{
    const {height}=el.parentElement!.getBoundingClientRect();
    return new DOMMatrix(getComputedStyle(el).transform).m42/height;
  });
  await expect.poll(position,{timeout:8000,intervals:[120]}).toBeGreaterThan(.32);
  await expect.poll(position,{timeout:6000,intervals:[120]}).toBeLessThan(-.18);
  await button(page,'暂停扫线').click();
  await expect(line).toHaveCSS('animation-play-state','paused');
  await page.waitForTimeout(80);
  const paused=await position();
  await page.waitForTimeout(230);
  expect(await position()).toBeCloseTo(paused,3);
  await button(page,'线描对照').click();
  await expect(camera).toBeHidden();
  await expect(button(page,'从取景框选择照片')).toHaveCount(0);
  await expect(line).toHaveCSS('animation-play-state','paused');
  await button(page,'相机取景').click();
  await expect(camera).toBeVisible();
  await expect(button(page,'继续扫线')).toBeVisible();
  expect(await position()).toBeCloseTo(paused,3);
  await button(page,'继续扫线').click();
  await expect.poll(position).not.toBeCloseTo(paused,2);
  await button(page,'构件图解').click();
  await expect(line).toHaveCSS('animation-play-state','paused');
  await page.keyboard.press('Escape');
  await expect(line).toHaveCSS('animation-play-state','running');
  expect(sent).toBe(0);
});

test('切换效果记住选择和手动对照位置，低功耗与减少动态保留选图',async({page})=>{
  await page.goto('/');
  await button(page,'画面').click();
  await button(page,'线描对照').click();
  const slider=page.getByRole('slider',{name:'实景与线描对照'});
  await slider.press('Home');
  await slider.press('PageUp');
  await button(page,'画面').click();
  await button(page,'相机取景').click();
  await expect(slider).toBeHidden();
  await button(page,'线描对照').click();
  await expect(slider).toHaveValue('10');
  await expect(button(page,'继续扫线')).toBeVisible();
  await button(page,'相机取景').press('Enter');
  await page.reload();
  await expect(page.locator('.camera-frame')).toBeVisible();
  await page.emulateMedia({reducedMotion:'reduce'});
  await button(page,'画面').click();
  await expect(page.locator('.camera-sweep')).toBeHidden();
  await expect(button(page,'暂停扫线')).toHaveCount(0);
  await page.evaluate(()=>document.documentElement.dataset.power='low');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await expect(page.locator('.camera-sweep')).toBeHidden();
  await expect(button(page,'从取景框选择照片')).toBeEnabled();
  await page.evaluate(()=>Object.assign(document.documentElement.dataset,{power:'normal',motion:'off'}));
  await expect(page.locator('.camera-sweep')).toBeHidden();
  await button(page,'线描对照').click();
  await slider.press('End');
  await expect(slider).toHaveValue('100');
});

test('首次从相机进入，切到线描再加载参考图，刷新保留选择，直达链接只覆盖本次显示',async({page})=>{
  const frame=page.locator('.camera-frame');
  const slider=page.getByRole('slider',{name:'实景与线描对照'});
  let fetched=0;
  page.on('request',r=>{if(new URL(r.url()).pathname==='/examples/qinian/near.jpg')fetched++;});
  await page.goto('/');
  await expect(frame).toBeVisible();
  await expect(slider).toBeHidden();
  expect(fetched).toBe(0);
  await button(page,'画面').click();
  await button(page,'线描对照').click();
  await expect(slider).toBeVisible();
  await button(page,'相机取景').click();
  await button(page,'线描对照').click();
  await expect(slider).toBeVisible();
  expect(fetched).toBe(1);
  await page.reload();
  await expect(slider).toBeVisible();
  await page.goto('/?effect=camera');
  await expect(frame).toBeVisible();
  await page.goto('/');
  await expect(slider).toBeVisible();
  await button(page,'画面').click();
  await button(page,'相机取景').click();
  await page.goto('/?effect=drawing');
  await expect(slider).toBeVisible();
  await page.goto('/');
  await expect(frame).toBeVisible();
});

test('失效偏好或浏览器禁止读写偏好时回到相机，仍可当场切换',async({page})=>{
  await page.goto('/');
  await page.evaluate(()=>localStorage.setItem('gujian.photo-effect.v1','obsolete'));
  await page.goto('/?effect=obsolete');
  await expect(page.locator('.camera-frame')).toBeVisible();
  await page.addInitScript(()=>{
    for(const method of ['getItem','setItem'] as const) {
      const original=Storage.prototype[method];
      Object.defineProperty(Storage.prototype,method,{value:function(...args:string[]){
        if(args[0]==='gujian.photo-effect.v1')throw new DOMException('Storage blocked','SecurityError');
        return Reflect.apply(original,this,args);
      }});
    }
  });
  await page.goto('/');
  await expect(page.locator('.camera-frame')).toBeVisible();
  await button(page,'画面').click();
  await button(page,'线描对照').click();
  await expect(page.getByRole('slider',{name:'实景与线描对照'})).toBeVisible();
  await page.reload();
  await expect(page.locator('.camera-frame')).toBeVisible();
});

test('从光圈选图，只切换扫线样式，保留同一请求、照片、草稿选区和名称',async({page})=>{
  let finish!:()=>void;
  const waiting=new Promise<void>(ok=>finish=ok);
  let sent=0;
  await page.route('**/api/observations',async route=>{sent++;await waiting;await route.abort()});
  try {
    await page.goto('/?effect=camera');
    const picker=page.waitForEvent('filechooser');
    await button(page,'从取景框选择照片').click();
    await (await picker).setFiles('public/examples/qinian/near.jpg');
    const photo=page.locator('.original-photo');
    await expect(photo).toBeVisible();
    const bounds=await photo.boundingBox(), url=await photo.getAttribute('src');
    const sweep=page.locator('.observation-sweep');
    await expect(sweep).toHaveCount(0);
    await button(page,'开始观察').click();
    await expect(sweep).toHaveCSS('animation-name','aperture-scan');
    await expect(page.locator('.observation-corners')).toBeVisible();
    await button(page,'线描对照').click();
    await expect(sweep).toHaveCSS('animation-name','survey-sweep');
    await expect(page.locator('.observation-corners')).toBeHidden();
    expect(await photo.boundingBox()).toEqual(bounds);
    await button(page,'相机取景').click();
    await expect(sweep).toHaveCSS('animation-name','aperture-scan');
    await button(page,'框选细节').click();
    await expect(sweep).toHaveCount(0);
    const {x,y,width:w,height:h}=bounds!;
    await page.mouse.move(x+w*.29,y+h*.26);
    await page.mouse.down();
    await page.mouse.move(x+w*.60,y+h*.52,{steps:4});
    await page.mouse.up();
    const name=page.getByLabel('区域名称');
    await name.fill('檐下彩画');
    const draft=page.locator('[data-region=draft]');
    const crop=await draft.getAttribute('style');
    await button(page,'线描对照').click();
    await expect(name).toHaveValue('檐下彩画');
    await expect(draft).toHaveAttribute('style',crop!);
    await expect(photo).toHaveAttribute('src',url!);
    await button(page,'停止等待').click();
    expect(sent).toBe(1);
  } finally {finish()}
});

test('桌面与窄屏切换两种效果，主操作和取景不被遮挡',async({page})=>{
  await page.goto('/');
  await button(page,'画面').click();
  for(const [width,height] of [[1440,900],[1366,768],[1024,600],[961,640],[800,720],[390,844],[320,812]]){
    await page.setViewportSize({width,height});
    const collectionTop=()=>page.locator('.collection').evaluate(el=>el.getBoundingClientRect().top+scrollY);
    const top=await collectionTop();
    for(const [name,target] of [['相机取景','.camera-frame'],['线描对照','.rp-stage']]){
      await button(page,name).click();
      await expect(page.locator(target)).toBeInViewport({ratio:.98});
      await expect.poll(collectionTop).toBeCloseTo(top,0);
      await expect(button(page,'开始照片会勘')).toBeInViewport({ratio:1});
      await expect.poll(()=>page.evaluate(()=>{
        const root=document.documentElement;
        const tools=document.querySelector('.study-tools')!;
        const buttons=Array.from(tools.querySelectorAll('button'));
        const layers=Array.from(tools.querySelectorAll('.effect-highlight[aria-hidden=true] .effect-option'));
        const labels=Array.from(tools.querySelectorAll('button.effect-option'));
        const aligned=layers.length===2 && labels.length===2 && layers.every((item,index)=>{
          const option=labels[index], rect=option.getBoundingClientRect(), clip=item.getBoundingClientRect();
          return Math.abs(rect.x-clip.x)<1 && Math.abs(rect.y-clip.y)<1 &&
            Math.abs(rect.width-clip.width)<1 && Math.abs(rect.height-clip.height)<1 &&
            item.querySelector('[data-caption]')?.getAttribute('data-caption')===option.getAttribute('aria-label');
        });
        const clickable=buttons.every(b=>{
          const r=b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
        return {aligned,clickable,panelFits:tools.scrollWidth<=tools.clientWidth+1,
          widthFits:root.scrollWidth<=innerWidth,heightFits:innerWidth<=960||root.scrollHeight<=innerHeight+1};
      }),{message:width+' × '+height+' · '+name}).toEqual({
        aligned:true,clickable:true,panelFits:true,widthFits:true,heightFits:true,
      });
    }
  }
});
