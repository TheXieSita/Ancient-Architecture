import {test,expect} from '@playwright/test';
const photo=process.env.CONSTRAINTS_PHOTO;
test.use({baseURL:'http://127.0.0.1:8055',launchOptions:{executablePath:process.env.MODEL_BROWSER_EXECUTABLE}});
test('编辑预算工期、取消、校验、保存与刷新',async({page})=>{
 test.skip(!photo,'需要隔离测试库中的照片');const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/?photo='+photo+'&region=4');await page.getByRole('button',{name:'进入照片修缮决策',exact:true}).click();
 await page.getByRole('button',{name:'编辑预算与工期',exact:true}).click();
 await page.getByLabel('总预算（元）',{exact:true}).fill('280000');await page.getByLabel('总工期（天）',{exact:true}).fill('45');await page.getByLabel('应急储备（元）',{exact:true}).fill('40000');
 await page.getByRole('button',{name:'保存预算与工期',exact:true}).click();await expect(page.getByText('已保存，方案已重新核算。已有会商保留为历史，可重新发起。')).toBeVisible();
 await expect(page.locator('.project-stats')).toContainText('280,000');await expect(page.locator('.project-stats')).toContainText('/ 45 天');
 await page.reload();await page.getByRole('button',{name:'进入照片修缮决策',exact:true}).click();await expect(page.locator('.project-stats')).toContainText('40,000');
 await page.getByRole('button',{name:'编辑预算与工期',exact:true}).click();await page.getByLabel('总预算（元）',{exact:true}).fill('200');await page.getByRole('button',{name:'保存预算与工期',exact:true}).click();expect(await page.getByLabel('总预算（元）',{exact:true}).evaluate((e:HTMLInputElement)=>e.validity.valid)).toBe(false);
 await page.getByRole('button',{name:'取消修改',exact:true}).click();await expect(page.locator('.project-stats')).toContainText('280,000');
 await page.getByRole('button',{name:'编辑预算与工期',exact:true}).click();await expect(page.getByLabel('总预算（元）',{exact:true})).toHaveValue('280000');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
