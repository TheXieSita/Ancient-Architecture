import { test, expect, type Locator, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const output = process.env.SHOWCASE_QA_DIR;
test.use({baseURL: process.env.SHOWCASE_QA_URL || 'http://127.0.0.1:8194'});
test.skip(!output, '需要隔离验收服务、真实本机视觉模型和外部实拍文件');
test.describe.configure({mode:'default',timeout:240000});

function save(name:string, data:unknown) {
  writeFileSync(resolve(output!,name+'.json'),JSON.stringify(data,null,2));
}
async function box(page:Page,plane:Locator,edges:number[]) {
  await plane.scrollIntoViewIfNeeded();
  const r=(await plane.boundingBox())!;
  await page.mouse.move(r.x+r.width*edges[0],r.y+r.height*edges[1]);
  await page.mouse.down();
  await page.mouse.move(r.x+r.width*edges[2],r.y+r.height*edges[3],{steps:10});
  await page.mouse.up();
}
async function initial(page:Page,file:string,name:string,edges:number[]) {
  await page.goto('/');
  await page.getByLabel('选择现场照片').setInputFiles(file);
  await page.getByRole('button',{name:'框选细节',exact:true}).click();
  await box(page,page.locator('.detail-plane'),edges);
  await page.getByLabel('区域名称').fill(name);
  const posted=page.waitForResponse(r=>r.url().endsWith('/regions')&&r.request().method()==='POST');
  const result=surveyReply(page);
  await page.getByRole('button',{name:'观察这里',exact:true}).click();
  const card=await (await posted).json();
  return {card,run:await (await result).json(),panel:page.locator('article[data-number="'+card.number+'"]')};
}
function surveyReply(page:Page) {
  return page.waitForResponse(r=>r.url().endsWith('/survey')&&r.request().method()==='POST',{timeout:150000});
}

for (const [tag,file] of [['building','courtyard.jpg'],['flower','flower.jpg']]) {
  test('外部实拍全图 · '+tag,async({page})=>{
    await page.goto('/');
    await page.getByLabel('选择现场照片').setInputFiles(resolve('../work/photo-check',file));
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/observations'),{timeout:80000});
    await page.getByRole('button',{name:'开始观察'}).click();
    const reply=await pending;
    expect(reply.status()).toBe(200);
    await expect(page.getByText('模型已返回',{exact:true})).toBeVisible();
    const [visible,details,uncertain]=await page.locator('.findings article p').allTextContents();
    expect(visible).toMatch(tag==='flower'?/花/:/楼|屋|建筑|亭|阁/);
    expect(details.trim() && uncertain.trim()).toBeTruthy();
    save(tag,{visible,details,uncertain});
  });
}

test('遮挡实拍 · 复核服务故障后刷新并从原初审续跑',async({page})=>{
  const {run,panel,card}=await initial(page,resolve('../work/photo-check/trees.jpg'),'枝叶间的屋面',[.60,.454,.76,.702]);
  save('retry-before',run);
  expect(run.error).toContain('503');
  expect(run.observer.call_id).toBeTruthy();
  await page.reload();
  await expect(panel.getByRole('alert')).toContainText('503');
  let finished=run;
  for(let i=0;i<3 && finished.state==='失败';i++){
    const attempt=surveyReply(page);
    await panel.getByRole('button',{name:'继续复核'}).click();
    finished=await(await attempt).json();
  }
  save('occluded',{card,run:finished});
  expect(finished.state,finished.error).toBe('已完成');
  expect(finished.observer.call_id).toBe(run.observer.call_id);
  expect(finished.calls.filter((c:{role:string})=>c.role==='看图员')).toHaveLength(1);
  await panel.getByRole('button',{name:'复核定位'}).click();
  await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region',String(card.number));
});

test('祈年殿 · 两张实拍分别框选匾额并生成可归档报告',async({page,request})=>{
  const photos=resolve('public/examples/qinian');
  const {run,panel,card}=await initial(page,resolve(photos,'wide.jpg'),'正面上层檐下匾额及边缘',[.415,.196,.588,.312]);
  save('qinian-first',run);
  expect(run.state,run.error).toBe('已完成');
  await panel.getByRole('button',{name:'请求补图',exact:true}).click();
  await panel.getByLabel('补图目的或拍摄建议').fill('从正面较近处核对上层檐下匾额的外框、底色及字形可见程度。');
  await panel.getByRole('button',{name:'保存补图请求'}).click();
  await page.reload();
  await panel.getByLabel('选择补充照片').setInputFiles(resolve(photos,'near.jpg'));
  const plane=panel.getByRole('group',{name:'补充照片独立框选'});
  await expect(plane.locator('.detail-highlight')).toHaveCount(0);
  await box(page,plane,[.375,.097,.65,.322]);
  const submit=panel.getByRole('button',{name:'提交证据并更新判断'});
  await expect(submit).toBeDisabled();
  await panel.getByRole('group',{name:'同一处确认'}).getByRole('button',{name:'同一处',exact:true}).click();
  const pending=page.waitForResponse(r=>r.url().endsWith('/submit'),{timeout:90000});
  await submit.click();
  const history=await(await pending).json();
  save('qinian-history',history);
  expect(history.versions,history.requests?.at(-1)?.error).toHaveLength(2);
  await page.reload();
  await panel.getByRole('button',{name:'V1 · 初次观察'}).click();
  await panel.getByRole('button',{name:'V2 · 补图'}).click();
  await expect(panel.locator('.version-body')).toContainText('新证据');
  await page.getByRole('button',{name:'生成本次会勘报告'}).click();
  await expect(page.locator('.report-body')).toContainText(card.name);
  const root='/api/detail-photos/'+card.photo_id;
  const report=await(await request.get(root+'/report')).json();
  const rid=history.versions[1].request_id;
  const calls=await(await request.get(root+'/regions/'+card.number+'/followups/'+rid+'/calls')).json();
  save('qinian',{card,survey:run,history,calls,report});
});
