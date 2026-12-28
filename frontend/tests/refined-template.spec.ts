import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8044',viewport:{width:1440,height:1050},launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('精修版同机位细节与交互',async({page},testInfo)=>{
 test.setTimeout(60000);
 const out=testInfo.outputPath('refined-template');mkdirSync(out,{recursive:true});
 const errors:string[]=[],writes:string[]=[],views:any[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
 await page.goto('/?viewer=sample&revision=refined');await expect(page.getByRole('combobox',{name:/示例版本/})).toHaveValue('refined');
 for(const version of ['garden','refined']){
  await page.getByRole('combobox',{name:/示例版本/}).selectOption(version);await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible({timeout:30000});
  for(const [name,orbit,target] of [
   ['whole','35deg 67deg 12.5m','0m 1.1m .4m'],
   ['stone','25deg 60deg 4.8m','-1.5m -.05m 2.1m'],
   ['plant','20deg 70deg 2.9m','-2.62m .4m 1.25m'],
   ['door','0deg 82deg 4.1m','0m .85m 1.25m']]){
   await page.locator('model-viewer').evaluate((e:any,args)=>{e.cameraOrbit=args[0];e.cameraTarget=args[1];e.fieldOfView='30deg';e.jumpCameraToGoal();},[orbit,target]);
   await page.waitForTimeout(450);await page.locator('model-viewer').screenshot({path:out+'/'+version+'-'+name+'.png'});
   views.push(await page.locator('model-viewer').evaluate((e:any)=>({model:e.src,orbit:e.getCameraOrbit(),target:e.cameraTarget,fov:e.getFieldOfView()})));
  }
 }
 await page.getByRole('button',{name:'恢复默认视角'}).click();
 await page.getByRole('button',{name:'缓慢自动旋转'}).click();await page.waitForTimeout(400);
 expect(await page.locator('model-viewer').evaluate((e:any)=>Math.abs(e.turntableRotation))).toBeGreaterThan(0);
 await page.locator('model-viewer').click();await expect(page.locator('model-viewer')).not.toHaveAttribute('auto-rotate');
 for(const name of ['全屏查看','退出全屏'])await page.getByRole('button',{name,exact:true}).click();
 const download=page.waitForEvent('download');await page.getByRole('link',{name:'下载 GLB',exact:true}).click();
 const d=await download;await d.saveAs(out+'/refined-download.glb');
 const hash=(p:string)=>createHash('sha256').update(readFileSync(p)).digest('hex');
 expect(hash(out+'/refined-download.glb')).toBe(hash('public/examples/gray-house-refined.glb'));
 await page.reload();await expect(page.getByRole('combobox',{name:/示例版本/})).toHaveValue('refined');await expect(page.getByRole('button',{name:'45度全貌'})).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:out+'/mobile.png',fullPage:true});
 expect(errors).toEqual([]);expect(writes).toEqual([]);writeFileSync(out+'/cameras.json',JSON.stringify(views,null,2));
});
