import {test,expect,type Page,type Locator} from '@playwright/test';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';

async function rectangle(page:Page,plane:Locator,b:number[]) {
  await plane.scrollIntoViewIfNeeded();
  const rect=(await plane.boundingBox())!;
  await page.mouse.move(rect.x+rect.width*b[0],rect.y+rect.height*b[1]);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width*b[2],rect.y+rect.height*b[3],{steps:8});
  await page.mouse.up();
}

test('实拍角楼补图：独立重新框选、用户确认、四图复核、刷新后版本与报告',async({page,request})=>{
  test.skip(!process.env.FOLLOWUP_QA_DIR,'需要本机视觉模型及两个不同机位的验收照片');
  test.setTimeout(240000);
  const dir=process.env.FOLLOWUP_QA_DIR!;
  await page.goto('/');
  await page.getByLabel('选择现场照片').setInputFiles(join(dir,'100_7101.JPG'));
  await page.getByRole('button',{name:'框选细节',exact:true}).click();
  await rectangle(page,page.locator('.detail-plane'),[.70,.25,.905,.50]);
  const name='右端角楼的坡屋面与顶窗';
  await page.getByLabel('区域名称').fill(name);
  const saved=page.waitForResponse(r=>r.url().endsWith('/regions')&&r.request().method()==='POST');
  const surveyReply=page.waitForResponse(r=>r.url().endsWith('/survey')&&r.request().method()==='POST',{timeout:150000});
  await page.getByRole('button',{name:'观察这里',exact:true}).click();
  const card=await(await saved).json();
  const parent=page.locator('.region-cards article[data-number="'+card.number+'"]');
  let survey=await(await surveyReply).json();
  if(survey.state==='失败'){
    const again=page.waitForResponse(r=>r.url().endsWith('/survey')&&r.request().method()==='POST',{timeout:150000});
    await parent.getByRole('button',{name:survey.observer?'继续复核':'重试会勘'}).click();
    survey=await(await again).json();
  }
  expect(survey.state,survey.error||'初次会勘').toBe('已完成');
  await parent.getByRole('button',{name:'请求补图',exact:true}).click();
  await parent.getByLabel('补图目的或拍摄建议').fill('从另一机位观察右端角楼的顶窗边缘与坡屋面，核对原先的轮廓判断。');
  await parent.getByRole('button',{name:'保存补图请求'}).click();
  await page.reload();
  await parent.getByLabel('选择补充照片').setInputFiles(join(dir,'100_7105.JPG'));
  const plane=parent.getByRole('group',{name:'补充照片独立框选'});
  await expect(plane.locator('.detail-highlight')).toHaveCount(0);
  await rectangle(page,plane,[.745,.195,.926,.482]);
  const submit=parent.getByRole('button',{name:'提交证据并更新判断'});
  await expect(submit).toBeDisabled();
  await parent.getByRole('group',{name:'同一处确认'}).getByRole('button',{name:'同一处',exact:true}).click();
  const pending=page.waitForResponse(r=>r.url().endsWith('/submit')&&r.request().method()==='POST',{timeout:90000});
  await submit.click();
  const reply=await pending;
  expect(reply.status()).toBe(200);
  const history=await reply.json();
  expect(history.versions.length,history.requests.at(-1)?.error||'版本数').toBe(2);
  const latest=history.versions[1];
  expect(latest.images[0].photo_id).not.toBe(latest.images[1].photo_id);
  expect(latest.images[0].box).not.toEqual(latest.images[1].box);
  await page.reload();
  await parent.getByRole('button',{name:'V1 · 初次观察'}).click();
  await expect(parent.locator('.version-body')).toHaveAttribute('data-version','1');
  await parent.getByRole('button',{name:'V2 · 补图'}).click();
  await expect(parent.locator('.version-body')).toContainText('原判断');
  await expect(parent.locator('.version-body')).toContainText('新证据');
  await expect(parent.locator('.version-body')).toContainText('更新后的判断');
  await page.getByRole('button',{name:'生成本次会勘报告'}).click();
  await expect(page.locator('.report-body')).toContainText(name);
  await expect(page.locator('.report-body')).toContainText('仍有疑问');
  const report=await(await request.get('/api/detail-photos/'+card.photo_id+'/report')).json();
  const reportPart=report.parts.find((p:any)=>p.region===card.number);
  expect(reportPart.images).toHaveLength(2);
  expect(reportPart.version).toBe(2);
  for(const e of latest.images)expect((await request.get(e.crop)).ok()).toBe(true);
  writeFileSync(join(dir,'accepted.json'),JSON.stringify({photo:card.photo_id,region:card.number,history,report},null,2));
  await page.locator('.report-body').screenshot({path:join(dir,'report.png')});
});
