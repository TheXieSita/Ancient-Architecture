import {test,expect,type Request} from '@playwright/test';
test.use({baseURL:process.env.CASE_URL||process.env.BASE_URL||'http://127.0.0.1:8040',serviceWorkers:'block',launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('无密钥交付：首页、旧新证据、刷新、独立示例GLB',async({page,baseURL})=>{
 const origin=new URL(baseURL!).origin;
 expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
 const errors:string[]=[],blocked:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 const violation=(request:Request)=>{
  const url=new URL(request.url());
  if(request.method()!=='GET')return '非只读请求 '+request.method();
  if(url.protocol!=='data:'&&url.origin!==origin)return '跨源请求 '+url.origin;
  // The local app checks whether an integrated collaboration service is present.
  if(url.pathname.startsWith('/api/')&&(url.pathname!=='/api/agent/instance'||url.search))return '非公开接口 '+url.pathname;
 };
 page.context().on('request',r=>{const reason=violation(r);if(reason)blocked.push(reason);});
 await page.context().route('**/*',r=>violation(r.request())?r.abort():r.continue());
 await page.goto('/');
 const entry=page.getByRole('link',{name:'完整档案',exact:true});
 await expect(entry).toHaveAttribute('href','/?case=retake-clear');
 await entry.click();
 await expect(page.getByRole('heading',{name:'演示档案完整度'})).toBeVisible();
 await page.getByRole('button',{name:'定位旧结论证据',exact:true}).first().click();
 await expect(page.locator('dialog .case-box')).toHaveCount(1);
 const original=await page.getByAltText('证据原图 1').getAttribute('src');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'定位补拍新证据',exact:true}).first().click();
 await expect(page.locator('dialog .case-box')).toHaveCount(1);
 expect(await page.getByAltText('证据原图 1').getAttribute('src')).not.toBe(original);
 await page.keyboard.press('Escape');await page.reload();
 await expect(page.getByRole('heading',{name:'补图与更新判断 V2'})).toBeVisible();
 await expect(page.getByText('本案例尚无 3D 任务或 GLB，不使用其他案例模型补齐。')).toBeVisible();
 await page.getByRole('link',{name:'单独查看原创灰瓦屋示例模型（非本案例生成）'}).click();
 await expect(page.getByRole('button',{name:'恢复默认视角'})).toBeEnabled({timeout:30000});
 const download=page.waitForEvent('download');await page.getByRole('link',{name:'下载 GLB',exact:true}).click();
 expect((await download).suggestedFilename()).toMatch(/\.glb$/);
 await page.screenshot({path:'../work/delivery-model.png'});
 expect(errors).toEqual([]);expect(blocked).toEqual([]);
});
