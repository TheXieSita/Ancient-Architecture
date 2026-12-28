import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

for (const kind of ['clear','occluded']) {
  test('真实会勘记录 · '+(kind==='clear'?'清晰照片':'遮挡照片')+' · 两侧定位与导出',async({page})=>{
    test.skip(!process.env.SURVEY_CASES_DIR,'需要本机已真实跑完的两份记录');
    const record=JSON.parse(readFileSync(join(process.env.SURVEY_CASES_DIR!,kind+'.json'),'utf8'));
    await page.goto('/?photo='+record.photo_id+'&region='+record.region);
    const card=page.locator('.region-cards article[data-number="'+record.region+'"]');
    await expect(card.getByRole('heading',{name:'看图员 · 初步观察'})).toBeVisible();
    await expect(card.getByRole('heading',{name:'复核员 · 逐条复核'})).toBeVisible();
    await expect(card.locator('.review-item')).toHaveCount(record.observer.claims.length);
    const left=await card.locator('.survey-columns section').first().boundingBox();
    const right=await card.locator('.survey-columns section').last().boundingBox();
    expect(right!.x).toBeGreaterThan(left!.x+left!.width-1);
    for(const label of ['初审定位','复核定位']){
      await card.getByRole('button',{name:label}).click();
      await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region',String(record.region));
    }
    await expect(card.locator('.survey-unknown')).toContainText('结构安全、内部腐朽情况、维修费用');
    if(record.reviewer.retake) await expect(card.locator('.retake')).toContainText(record.reviewer.retake);
    await card.locator('.survey details summary').click();
    await expect(card.locator('.call-entry')).toHaveCount(record.calls.length);
    const download=page.waitForEvent('download');
    await card.getByRole('button',{name:'导出完整会勘记录'}).click();
    const file=await (await download).path();
    const exported=JSON.parse(readFileSync(file!,'utf8'));
    expect(exported.reviewer.call_id).toBe(record.reviewer.call_id);
    expect(exported.calls.at(-1).request.context.observer_opinion.call_id).toBe(exported.observer.call_id);
    await card.locator('.survey details summary').click();
    await card.screenshot({path:'../work/vision-check/'+kind+'-review.png'});
  });
}
