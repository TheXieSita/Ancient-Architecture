import {test,expect} from '@playwright/test';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
test.use({baseURL:'http://127.0.0.1:8050'});
test('用户纠正三类流程、失败重试与刷新（受控复核器）',async({page})=>{
 test.setTimeout(90000);const photo=readFileSync('../work/feedback-photo.txt','utf8');const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const api='/api/detail-photos/'+photo+'/regions/1/followups';
 for(const type of ['位置不准确','描述不准确','可能是原有设计']){
  await page.goto('/?case='+photo+'&region=1');
  const old=await(await page.request.get(api)).json();const count=old.versions.length;
  await page.getByRole('button',{name:'纠正这条观察 · F1',exact:true}).first().click();
  await page.getByLabel('反馈类型').selectOption(type);await page.getByLabel('纠正原因').fill(type==='描述不准确'?'模拟失败后重试，核查描述。':'请核对这项判断。');
  await page.getByRole('button',{name:'保存观察纠正请求',exact:true}).click();
  if(type==='位置不准确'){
   const picker=page.getByRole('group',{name:'纠正原图框选'});await picker.scrollIntoViewIfNeeded();const b=(await picker.boundingBox())!;
   await page.mouse.move(b.x+b.width*.3,b.y+b.height*.2);await page.mouse.down();await page.mouse.move(b.x+b.width*.7,b.y+b.height*.5,{steps:8});await page.mouse.up();
  }
  await page.getByRole('button',{name:'提交证据并更新判断',exact:true}).click();
  if(type==='描述不准确'){
   await expect(page.getByRole('button',{name:'重试更新判断',exact:true})).toBeVisible();await page.reload();await expect(page.getByRole('button',{name:'重试更新判断',exact:true})).toBeVisible();
   expect((await(await page.request.get(api)).json()).versions).toHaveLength(count);
   await page.getByRole('button',{name:'重试更新判断',exact:true}).click();
  }
  await expect(page.getByRole('heading',{name:'用户纠正与复核 V'+(count+1),exact:true})).toBeVisible();await page.reload();
  await expect(page.getByRole('heading',{name:'用户纠正与复核 V'+(count+1),exact:true})).toBeVisible();
  const data=await(await page.request.get(api)).json();expect(data.versions).toHaveLength(count+1);
  const req=data.requests.at(-1);expect((await(await page.request.post(api+'/'+req.id+'/submit',{data:req.spec.form})).json()).versions).toHaveLength(count+1);
 }
 await expect(page.getByText('仍然无法判断',{exact:false}).first()).toBeVisible();
 mkdirSync('../docs/observation-feedback',{recursive:true});await page.screenshot({path:'../docs/observation-feedback/controlled-browser.png',fullPage:true});
 const result=await(await page.request.get(api)).json();writeFileSync('../work/feedback-browser-result.json',JSON.stringify(result,null,2));expect(errors).toEqual([]);
});
