import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
test.use({baseURL:'http://127.0.0.1:8054'});
test('清除恢复刷新及换照片隔离（真实API，无模型调用）',async({page,request})=>{
 const files=['public/examples/jintang/original.jpg','public/examples/qinian/wide.jpg'];const ids:string[]=[];
 for(let i=0;i<2;i++){
  const raw=readFileSync(resolve(files[i]));const id=createHash('sha256').update(raw).digest('hex');ids.push(id);
  expect((await request.put('/api/detail-photos/'+id,{data:raw,headers:{'Content-Type':'image/jpeg'}})).ok()).toBe(true);
  const root='/api/detail-photos/'+id;
  const old=await(await request.get(root+'/regions')).json();
  if(old.length)await request.put(root+'/region-visibility',{data:{numbers:old.map((c:any)=>c.number),hidden:true}});
  expect((await request.post(root+'/regions',{data:{key:randomUUID(),name:i?'祈年殿测试卡':'金塘旧屋测试卡',box:{left:.2,top:.2,right:.6,bottom:.6}}})).ok()).toBe(true);
 }
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/?photo='+ids[0]);const list=page.getByRole('region',{name:'局部观察卡',exact:true});
 await expect(list.getByText('金塘旧屋测试卡',{exact:true})).toBeVisible();
 await list.getByRole('button',{name:'清除这张观察卡',exact:true}).click();
 await expect(list.getByText('金塘旧屋测试卡',{exact:true})).toHaveCount(0);await page.reload();
 await expect(page.getByText('当前照片暂无显示中的观察卡，可以重新框选或恢复已清除卡片。',{exact:true})).toBeVisible();
 await list.getByRole('button',{name:/查看已清除/}).click();await expect(list.getByText('金塘旧屋测试卡',{exact:true}).first()).toBeVisible();
 await list.getByRole('button',{name:'恢复观察卡',exact:true}).last().click();await list.getByRole('button',{name:'返回当前观察卡'}).click();
 await expect(list.getByText('金塘旧屋测试卡',{exact:true})).toBeVisible();
 await page.getByLabel('选择现场照片').setInputFiles(resolve(files[1]));
 await expect(list.getByText('祈年殿测试卡',{exact:true})).toBeVisible();await expect(page.getByText('金塘旧屋测试卡',{exact:true})).toHaveCount(0);
 await list.getByRole('button',{name:'清除当前照片全部卡片'}).click();await expect(list.locator('article')).toHaveCount(0);
 await page.getByLabel('选择现场照片').setInputFiles(resolve(files[0]));await expect(list.getByText('金塘旧屋测试卡',{exact:true})).toBeVisible();
 await page.route('**/region-visibility',r=>r.fulfill({status:500,json:{detail:'测试清除失败'}}));await list.getByRole('button',{name:'清除这张观察卡',exact:true}).click();await expect(list.getByRole('alert')).toHaveText('测试清除失败');await expect(list.getByText('金塘旧屋测试卡',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
