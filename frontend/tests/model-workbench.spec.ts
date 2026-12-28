import {test,expect} from '@playwright/test';
const job=process.env.MODEL_WORKBENCH_JOB;
test.use({...(process.env.MODEL_WORKBENCH_CHROMIUM==='1'?{launchOptions:{executablePath:process.env.PLAYWRIGHT_BROWSERS_PATH+'/chromium_headless_shell-1161/chrome-win/headless_shell.exe'}}:{}),baseURL:process.env.MODEL_WORKBENCH_URL||'http://127.0.0.1:8055'});
test('真实模型、证据定位与刷新恢复，不提交生成',async({page})=>{
 test.skip(!job,'需指定本地已完成任务');test.setTimeout(150000);
 const errors:string[]=[];const writes:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname)});
 const board=await(await page.request.get('/api/repair/jobs/'+job+'/workbench')).json();
 await page.goto('/?photo='+board.version.photo+'&region='+board.version.region+'&repair='+board.version.region+'&effect='+board.version.id);
 const entry=page.locator('a[href="/?modelProject='+job+'"]');await entry.scrollIntoViewIfNeeded();await entry.click();
 await expect(page.getByRole('heading',{name:'3D 修缮工作台',exact:true})).toBeVisible();
 const create=page.getByRole('button',{name:'使用当前照片与复核记录创建',exact:true});if(await create.isVisible())await create.click();
 await expect(page.getByRole('heading',{name:'02 · 四位专家会商'})).toBeVisible();
 await page.locator('model-viewer').scrollIntoViewIfNeeded();await expect(page.getByRole('button',{name:'恢复默认视角',exact:true})).toBeVisible({timeout:90000});
 expect(await page.locator('model-viewer').getAttribute('src')).toContain(board.model);
 await page.getByText(/核对模型实际输入与效果版本/).click();expect(await page.locator('.model-source img').last().getAttribute('src')).toBe(board.effect);
 await page.getByText(/核对模型实际输入与效果版本/).click();
 const first=board.evidence[0];await page.locator('.model-findings button').first().click();await expect(page.getByRole('dialog')).toBeVisible();
 expect(await page.locator('.model-evidence-image>div>img').first().getAttribute('src')).toBe(first.images[0].original);
 const left=await page.locator('.model-evidence-image>div>span').first().evaluate(e=>(e as HTMLElement).style.left);expect(parseFloat(left)).toBeCloseTo(first.images[0].box.left*100);
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'02 · 四位专家会商'})).toBeVisible();await page.locator('model-viewer').scrollIntoViewIfNeeded();await expect(page.getByRole('button',{name:'恢复默认视角',exact:true})).toBeVisible({timeout:90000});
 await page.screenshot({path:'../work/model-workbench.png',fullPage:true});await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'../work/model-workbench-mobile.png',fullPage:true});expect(writes.every(p=>/^\/api\/photo-projects\/[^/]+$/.test(p))).toBe(true);expect(errors).toEqual([]);
});

