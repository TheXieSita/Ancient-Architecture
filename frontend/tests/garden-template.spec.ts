import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8044',viewport:{width:1440,height:1050},launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('庭院版与上一版同机位比较及回放',async({page})=>{
 const out='../docs/garden-template';mkdirSync(out,{recursive:true});
 const errors:string[]=[],writes:string[]=[],cameras:any[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
 await page.goto('/?viewer=sample&revision=garden');await expect(page.getByRole('combobox')).toHaveValue('garden');
 for(const version of ['showcase','garden']){
  await page.getByRole('combobox').selectOption(version);
  await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible({timeout:30000});
  await page.locator('model-viewer').evaluate((e:any)=>{e.cameraOrbit='35deg 67deg 12.5m';e.cameraTarget='0m 1.1m .4m';e.fieldOfView='30deg';e.jumpCameraToGoal();});
  await page.waitForTimeout(500);
  await page.locator('model-viewer').screenshot({path:out+'/'+version+'.png'});
  cameras.push(await page.locator('model-viewer').evaluate((e:any)=>({url:e.src,orbit:e.getCameraOrbit(),target:e.cameraTarget,fov:e.getFieldOfView(),dimensions:e.getDimensions()})));
 }
 for(const name of ['门窗细节','屋檐近景','恢复默认视角']){
  await page.getByRole('button',{name,exact:true}).click();await page.waitForTimeout(700);
  await page.locator('model-viewer').screenshot({path:out+'/'+name+'.png'});
 }
 const dl=page.waitForEvent('download');await page.getByRole('link',{name:'下载 GLB',exact:true}).click();expect(await (await dl).failure()).toBeNull();
 await expect(page.getByRole('link',{name:'下载 GLB',exact:true})).toHaveAttribute('href','/examples/gray-house-garden.glb');
 await page.reload();await expect(page.getByRole('combobox')).toHaveValue('garden');await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:out+'/mobile.png',fullPage:true});
 expect(errors).toEqual([]);expect(writes).toEqual([]);writeFileSync(out+'/cameras.json',JSON.stringify(cameras,null,2));
});
