import {test,expect} from '@playwright/test';
import {resolve} from 'node:path';

test.use({baseURL:process.env.REPAIR_QA_URL||'http://127.0.0.1:8194'});
for(const width of [1440,390]){
  test('工作台在设置往返时保留上传、分析和待提交选区 · '+width,async({page})=>{
    // Opening and its pointer shield are tested separately in opening.spec.ts.
    // Enter the workbench before programmatically populating the file picker.
    await page.addInitScript(()=>localStorage.setItem('gujian-prologue-v1',JSON.stringify({enabled:false})));
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    await page.getByLabel('选择现场照片').setInputFiles(resolve('public/examples/qinian/near.jpg'));
    let release!:()=>void;
    const gate=new Promise<void>(r=>release=r);
    await page.route('**/api/observations',async route=>{
      await gate;await route.fulfill({json:{visible:'设置往返期间完成的观察',details:'画面中央的匾额',uncertain:'背面不可见'}});
    });
    await page.getByRole('button',{name:'开始观察'}).click();
    await page.getByRole('button',{name:'框选细节',exact:true}).click();
    const plane=page.locator('.detail-plane');await plane.scrollIntoViewIfNeeded();
    await plane.click({trial:true}); // Wait for stable, unobscured hit-testing before measuring the drag.
    const r=(await plane.boundingBox())!;
    await page.mouse.move(r.x+r.width*.2,r.y+r.height*.25);await page.mouse.down();
    await page.mouse.move(r.x+r.width*.6,r.y+r.height*.55,{steps:4});await page.mouse.up();
    await page.getByLabel('区域名称').fill('尚未提交的选区');
    await expect(page.locator('[data-region=draft]')).toBeVisible();
    const box=await page.locator('[data-region=draft]').getAttribute('style');
    if(width<=640)await page.getByRole('button',{name:'更多',exact:true}).click();
    await page.getByRole('link',{name:'设置',exact:true}).click();
    await expect(page).toHaveURL(/settings=1/);
    release();
    const form=page.locator('.settings-form').filter({has:page.getByRole('heading',{name:'文字会商'})});
    const name=form.getByLabel('模型名称');const previous=await name.inputValue();
    await name.fill('invalid name');
    expect(await name.evaluate((el:HTMLInputElement)=>el.validity.valid)).toBe(false);
    await form.getByRole('button',{name:'取消修改'}).click();await expect(name).toHaveValue(previous);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole('button',{name:'返回会勘工作台'}).click();
    await expect(page.getByLabel('区域名称')).toHaveValue('尚未提交的选区');
    expect(await page.locator('[data-region=draft]').getAttribute('style')).toBe(box);
    await expect(page.getByAltText('上传的原图：near.jpg')).toBeVisible();
    await expect(page.getByText('设置往返期间完成的观察')).toBeVisible();
    await page.getByRole('button',{name:'查看完整观察'}).click();
    const dialog=page.getByRole('dialog',{name:'全图观察'});
    await expect(dialog).toContainText('背面不可见');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel('区域名称')).toHaveValue('尚未提交的选区');
    await expect(page.getByRole('button',{name:'观察这里'})).toBeEnabled();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
