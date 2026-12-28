import {test,expect} from '@playwright/test';

test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8035'});

for(const [id,version] of [['retake-clear',2],['retake-blur',3]] as const){
 test(`${id} 回放保留历史、两组选区及质量限制，刷新不调用模型`,async({page})=>{
  const writes:string[]=[],errors:string[]=[];
  page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url());});
  page.on('pageerror',e=>errors.push(e.message));
  const response=await page.request.get('/examples/retake/'+id+'.json');
  const record=await response.json();const latest=record.follow.versions.at(-1);
  await page.goto('/?case='+id);
  await expect(page.getByText(/受控测试：初图人为遮挡/)).toBeVisible();
  const review=page.locator('#case-event-复核员');
  const original=review.getByText(record.survey.reviewer.checks[0].basis,{exact:true});
  await expect(original).toBeHidden();
  await review.getByText('查看 F1 复核全文').click();
  await expect(original).toBeVisible();
  const section=page.locator('section').filter({has:page.getByRole('heading',{name:'补图与更新判断 V'+version,exact:true})});
  await expect(section.getByText(/未说明补图新增线索/)).toBeVisible();
  await section.getByRole('button').filter({hasText:'查看两张照片各自的选区'}).first().click();
  await expect(page.locator('dialog .case-box')).toHaveCount(2);
  for(let i=0;i<2;i++){
   await expect(page.getByAltText('当时裁剪 '+(i+1))).toHaveAttribute('src',latest.images[i].crop);
   const box=page.locator('dialog .case-box').nth(i);
   const left=await box.evaluate(e=>parseFloat((e as HTMLElement).style.left));
   expect(left).toBeCloseTo(latest.images[i].box.left*100,3);
  }
  await page.screenshot({path:'../work/retake-real/'+id+'-desktop.png'});
  await page.keyboard.press('Escape');await page.reload();
  await expect(page.getByRole('heading',{name:'补图与更新判断 V'+version,exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const tools=page.getByRole('button',{name:'更多案例操作'});
  await tools.click();
  await expect(page.getByRole('link',{name:'下载本案例记录 JSON'})).toHaveAttribute('href','/examples/retake/'+id+'.json');
  await page.keyboard.press('Escape');
  await expect(tools).toHaveAttribute('aria-expanded','false');
  const jumps=page.getByRole('navigation',{name:'定位记录'});
  for(const name of ['复核','补图 V'+version]) {
   await jumps.getByRole('button',{name,exact:true}).click();
   await expect(jumps.locator('[aria-current="location"]')).toHaveText(name);
  }
  await section.getByRole('button').filter({hasText:'查看两张照片各自的选区'}).first().click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await page.locator('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  await page.screenshot({path:'../work/retake-real/'+id+'-mobile.png'});
  expect(writes).toEqual([]);expect(errors).toEqual([]);
 });
}

test('真实存档刷新恢复三版，重复原图只展示一次',async({page})=>{
 const photo=process.env.RETAKE_PHOTO;
 test.skip(!photo,'需本机真实会勘数据库');
 const data=await (await page.request.get('/api/cases/'+photo+'/1')).json();
 await page.goto('/?case='+photo+'&region=1');
 await page.reload();await expect(page.getByRole('heading',{name:'补图与更新判断 V3',exact:true})).toBeVisible();
 if(data.follow.requests.at(-1)?.state==='失败'){
  await expect(page.getByRole('heading',{name:'补拍请求 · 失败',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'重试更新判断',exact:true})).toBeEnabled();
 }
 for(const v of data.follow.versions.slice(1)){
  const section=page.locator('section').filter({has:page.getByRole('heading',{name:'补图与更新判断 V'+v.version,exact:true})});
  await section.getByRole('button').filter({hasText:'查看两张照片各自的选区'}).first().click();
  await expect(page.locator('dialog .case-box')).toHaveCount(2);
  await expect(page.getByAltText('当时裁剪 2')).toHaveAttribute('src',v.images[1].crop);
  await page.keyboard.press('Escape');
 }
});

test('证据不足定位并针对该意见保存请求（界面隔离测试）',async({page})=>{
 const saved=await (await page.request.get('/examples/retake/retake-clear.json')).json();
 const first=saved.follow.versions[0];const photo=saved.photo;
 const archive={versions:[first],requests:[] as any[]};
 let sent:any;
 await page.route('**/api/cases/'+photo+'/1',r=>r.fulfill({json:{...saved,follow:archive}}));
 await page.route('**/api/detail-photos/'+photo+'/regions/1/followups',r=>{
  if(r.request().method()==='POST'){
   sent=r.request().postDataJSON();
   archive.requests=[{id:'browser-fixture',base:1,mode:'补图',reason:sent.reason,state:'待提交',spec:null}];
  }
  return r.fulfill({json:archive});
 });
 await page.goto('/?case='+photo+'&region=1');
 await page.getByRole('button',{name:'针对 F1 上传补拍照片'}).click();
 await expect(page.getByLabel('补图目的或拍摄建议')).toHaveValue(/地面安全位置/);
 await page.getByRole('button',{name:'保存补图请求',exact:true}).click();
 await expect(page.getByLabel('选择补充照片')).toBeVisible();
 expect(sent.target_claim_id).toBe('F1');expect(sent.base_version).toBe(1);
});
