import {test,expect} from '@playwright/test';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8036',launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('固定视角真实截图与参数下载，不发起生成',async({page},testInfo)=>{
 const writes:string[]=[],errors:string[]=[];
 page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/?viewer=sample&revision=plain');
 await expect(page.getByRole('button',{name:'正面视角'})).toBeVisible({timeout:30000});
 await page.locator('.viewer-bar summary').click();
 for(const [label,file] of [['正面视角','front'],['侧面视角','side'],['屋檐近景','eave']]){
  await page.getByRole('button',{name:label,exact:true}).click();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const shot=page.waitForEvent('download');await page.getByRole('button',{name:'保存当前视角截图'}).click();
  await (await shot).saveAs(testInfo.outputPath(file+'.png'));
  const params=page.waitForEvent('download');await page.getByRole('button',{name:'保存视角参数'}).click();
  await (await params).saveAs(testInfo.outputPath(file+'.json'));
 }
 await page.getByRole('button',{name:'恢复默认视角'}).click();
 expect(writes).toEqual([]);expect(errors).toEqual([]);
});
