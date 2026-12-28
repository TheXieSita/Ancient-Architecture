import {test,expect} from '@playwright/test';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8032',launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('报告进入回放，意见定位、补图独立选区、缺失状态与刷新',async({page})=>{
 const writes:string[]=[],errors:string[]=[];
 page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url());});page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/?replay=qinian#4');await page.getByRole('link',{name:'查看修缮记录',exact:true}).click();
 await expect(page.getByText('案例回放 · 已保存结果 · 无需密钥')).toBeVisible();
 await page.locator('.case-opinion').first().click();await expect(page.getByRole('dialog')).toBeVisible();
 const first=page.locator('dialog .case-box');await expect(first).toHaveCount(1);const box=await first.getAttribute('style');
 expect(box).toContain('41.5%');await expect(page.getByAltText('当时裁剪 1')).toHaveAttribute('src','/examples/qinian/wide-crop.png');
 await page.getByRole('button',{name:'关闭证据'}).click();
 await page.getByRole('button').filter({hasText:'查看两张照片各自的选区'}).first().click();
 await expect(page.locator('dialog .case-box')).toHaveCount(2);expect(await page.locator('dialog .case-box').nth(1).getAttribute('style')).not.toEqual(box);
 await expect(page.getByAltText('当时裁剪 2')).toHaveAttribute('src','/examples/qinian/near-crop.png');await page.keyboard.press('Escape');
 await expect(page.getByText('本案例尚无 3D 任务或 GLB，不使用其他案例模型补齐。')).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'祈年殿正面匾额'})).toBeVisible();
 await page.setViewportSize({width:390,height:844});await page.locator('.case-opinion').first().click();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'../work/case-detail-mobile.png'});expect(writes).toEqual([]);expect(errors).toEqual([]);
});
test('已有隔离模型固定指向存档输入，详情刷新恢复',async({page})=>{
 test.skip(!process.env.CASE_FIXTURE_URL,'需独立测试档案');
 const host=process.env.CASE_FIXTURE_URL!;
 // 旧模型来源是测试替身，绝不作为真实生成结果或内置案例。
 const photo='8378025ad2519d649d02e32bd98990db4ab572357d9f09841c2fbfbb4fefad29';
 // 调用方传入有模型的测试照片和选区。
 const id=process.env.CASE_PHOTO||photo,region=process.env.CASE_REGION||'1';
 const response=await page.request.get(host+'/api/cases/'+id+'/'+region);expect(response.ok()).toBeTruthy();const data=await response.json();
 const version=data.repairs.find((v:any)=>v.jobs.some((j:any)=>j.state==='已完成'&&j.inputs.length));expect(version).toBeTruthy();
 await page.goto(host+'/?photo='+id+'&report=1');const part=page.locator('.report-part').nth(Number(region)-1);await part.waitFor();if(await part.getAttribute('open')===null)await part.locator('summary').first().click();await part.getByRole('link',{name:'查看本部位修缮记录',exact:true}).click();
 const model=page.locator('.case-page section').filter({hasText:version.jobs[0].id}).first();
 await model.getByRole('button',{name:'查看模型及当时输入'}).click();await expect(model.getByAltText('模型实际输入 0')).toHaveAttribute('src',version.jobs[0].inputs[0].url);
 await expect(model.getByRole('button',{name:'恢复默认视角'})).toBeEnabled({timeout:30000});
 await page.reload();await expect(page.getByText('实际效果版本：'+version.id).first()).toBeVisible();
});
