import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8044',viewport:{width:1440,height:1050},launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('展示模板对照与交互稳定性',async({page})=>{
 const errors:string[]=[],writes:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
 const out='../docs/showcase-template';mkdirSync(out,{recursive:true});const cameras:any[]=[];
 await page.goto('/?viewer=sample&revision=detail');
 await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible({timeout:30000});
 for(const v of ['detail','showcase']){
  await page.getByRole('combobox').selectOption(v);await expect(page.locator('model-viewer')).toHaveAttribute('src',v==='detail'?'/examples/gray-house.glb':'/examples/gray-house-showcase.glb');
  await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible();
  // 固定绝对相机，保持相同主体角度、距离、旋转中心、光照和画幅。
  for(const [label,orbit,target] of [['whole','35deg 72deg 10.5m','0m 1.10m .15m'],['door','10deg 82deg 4m','0m .85m 1.2m']]){
   await page.locator('model-viewer').evaluate((e:any,args)=>{e.cameraOrbit=args[0];e.cameraTarget=args[1];e.fieldOfView='30deg';e.jumpCameraToGoal();},[orbit,target]);
   await page.waitForTimeout(300);await page.locator('model-viewer').screenshot({path:out+'/'+v+'-'+label+'.png'});
   cameras.push(await page.locator('model-viewer').evaluate((e:any)=>({url:e.src,orbit:e.getCameraOrbit(),target:e.cameraTarget,fov:e.getFieldOfView()})));
  }
 }
 for(const name of ['正面视角','45度全貌','屋檐近景','门窗细节','恢复默认视角']){await page.getByRole('button',{name,exact:true}).click();await page.waitForTimeout(500);}
 await page.getByRole('button',{name:'缓慢自动旋转'}).click();await page.waitForTimeout(400);
 expect(await page.locator('model-viewer').evaluate((e:any)=>Math.abs(e.turntableRotation))).toBeGreaterThan(0);
 await page.locator('model-viewer').click();await expect(page.getByRole('button',{name:'缓慢自动旋转'})).toBeVisible();
 await expect(page.locator('model-viewer')).not.toHaveAttribute('auto-rotate');
 const b=(await page.locator('model-viewer').boundingBox())!;
 const before=await page.locator('model-viewer').evaluate((e:any)=>e.getCameraOrbit().theta);
 await page.mouse.move(b.x+b.width*.5,b.y+b.height*.5);await page.mouse.down();await page.mouse.move(b.x+b.width*.65,b.y+b.height*.55,{steps:10});await page.mouse.up();await page.waitForTimeout(300);
 expect(await page.locator('model-viewer').evaluate((e:any)=>e.getCameraOrbit().theta)).not.toBeCloseTo(before,2);
 const fov=await page.locator('model-viewer').evaluate((e:any)=>e.getFieldOfView());await page.mouse.wheel(0,-150);await page.waitForTimeout(500);
 expect(await page.locator('model-viewer').evaluate((e:any)=>e.getFieldOfView())).not.toBe(fov);
 await page.getByRole('button',{name:'全屏查看'}).click();await expect(page.getByRole('button',{name:'退出全屏'})).toBeVisible();await page.getByRole('button',{name:'退出全屏'}).click();
 for(const name of ['保存当前视角截图','下载 GLB']){const d=page.waitForEvent('download');await page.getByRole(name==='下载 GLB'?'link':'button',{name,exact:true}).click();expect(await (await d).failure()).toBeNull();}
 const preserved=await page.locator('model-viewer').evaluate((e:any)=>e.getCameraOrbit().theta);
 for(let i=0;i<8;i++){await page.getByRole('combobox').selectOption(i%2?'showcase':'detail');await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible();expect(await page.locator('model-viewer').count()).toBe(1);expect(await page.locator('model-viewer').evaluate((e:any)=>e.getCameraOrbit().theta)).toBeCloseTo(preserved,4);}
 await page.reload();await expect(page.getByRole('combobox')).toHaveValue('showcase');
 await page.getByRole('button',{name:'恢复默认视角'}).click();await page.waitForTimeout(500);await page.locator('model-viewer').screenshot({path:out+'/default.png'});
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 writeFileSync(out+'/cameras.json',JSON.stringify(cameras,null,2));expect(errors).toEqual([]);expect(writes).toEqual([]);
});

test('加载失败重试与案例入口',async({page})=>{
 await page.route('**/gray-house-showcase.glb',async route=>{await route.fulfill({status:503,body:'test unavailable'});await page.unroute('**/gray-house-showcase.glb');});
 await page.goto('/?viewer=sample&revision=showcase');await expect(page.getByRole('button',{name:'重新加载模型'})).toBeVisible();
 await page.getByRole('button',{name:'重新加载模型'}).click();await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible({timeout:30000});
 await page.getByRole('link',{name:'返回照片会勘案例（独立档案）'}).click();await expect(page.getByRole('heading',{name:'演示档案完整度'})).toBeVisible();
 await page.getByRole('link',{name:'单独查看原创灰瓦屋示例模型（非本案例生成）'}).click();await expect(page.getByRole('combobox')).toHaveValue('refined');
});
