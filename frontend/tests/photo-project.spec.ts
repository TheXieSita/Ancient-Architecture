import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
test.use({baseURL:'http://127.0.0.1:8053',viewport:{width:1440,height:1050}});
const photo='11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c';
test('设置分组、兼容接口、取消保存与手机布局（配置隔离）',async({page})=>{
 let cfg:any=Object.fromEntries(['文字会商','视觉复核','图片编辑','三维生成'].map(g=>[g,{provider:g==='三维生成'?'Meshy':'OpenAI',model:g==='三维生成'?'':'example-model',configured:true,base_url:g==='三维生成'?'':'https://api.openai.com/v1',protocol:'chat'}]));let sent:any;
 await page.route('**/api/provider-settings',r=>{if(r.request().method()==='PUT'){sent=r.request().postDataJSON();cfg[sent.group]={provider:sent.provider,model:sent.model,configured:true,base_url:sent.base_url,protocol:sent.protocol};}return r.fulfill({json:cfg})});
 await page.goto('/?settings=1');await page.getByRole('button',{name:/视觉复核.*密钥已配置/}).click();
 await page.getByLabel('服务商',{exact:true}).selectOption('自定义兼容接口');await page.getByLabel('接口基础地址',{exact:false}).fill('https://example.test/v1');await page.getByLabel('模型名称',{exact:false}).fill('vendor/vision');await page.getByLabel('新的 API 密钥',{exact:false}).fill('ui-test-key');await page.getByRole('button',{name:'保存视觉复核设置',exact:true}).click();await expect(page.getByRole('status')).toHaveText('已保存，仅对后续任务生效。');expect(sent.protocol).toBe('chat');await expect(page.getByLabel('新的 API 密钥',{exact:false})).toHaveValue('');
 await page.getByLabel('模型名称',{exact:false}).fill('wrong');await page.getByRole('button',{name:'取消修改',exact:true}).click();await expect(page.getByLabel('模型名称',{exact:false})).toHaveValue('vendor/vision');
 mkdirSync('../docs/photo-workflow',{recursive:true});await page.screenshot({path:'../docs/photo-workflow/settings.png',fullPage:true});
 await page.getByRole('button',{name:/图片编辑.*密钥已配置/}).click();await page.getByLabel('服务商',{exact:true}).selectOption('自定义兼容接口');await expect(page.getByLabel('接口基础地址',{exact:false})).toBeEditable();await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('授权照片进入教学决策、真实会商可选、四步路线与刷新',async({page})=>{
 test.setTimeout(160000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/?photo='+photo+'&region=1');await page.getByRole('button',{name:'进入照片修缮决策',exact:true}).click();
 const create=page.getByRole('button',{name:'使用当前照片与复核记录创建',exact:true});if(await create.isVisible())await create.click();await expect(page.getByText('02 · 四位专家会商',{exact:true})).toBeVisible();
 if(process.env.RUN_REAL_COUNCIL==='1'){
  const old=await(await page.request.get('/api/photo-projects/'+photo)).json();
  if(!old.consultations.length){await page.getByRole('button',{name:'发起真实 AI 会商',exact:true}).click();await expect(page.getByRole('button',{name:'发起真实 AI 会商',exact:true})).toBeEnabled({timeout:115000});}
 }
 const snapshot=await(await page.request.get('/api/photo-projects/'+photo)).json();writeFileSync('../work/photo-council-result.json',JSON.stringify(snapshot,null,2));
 await page.screenshot({path:'../docs/photo-workflow/workbench.png',fullPage:true});
 for(const id of ['document','investigate','repair','review']){
  const state=await(await page.request.get('/api/photo-projects/'+photo)).json();if(state.done.includes(id))continue;
  await page.locator('.project-actions button').filter({hasText:state.actions[id].name}).click();await page.getByRole('button',{name:'确认执行这一步模拟',exact:true}).click();await expect(page.getByRole('button',{name:'确认执行这一步模拟',exact:true})).not.toBeVisible();await expect(page.locator('.project-actions button').filter({hasText:state.actions[id].name})).toBeDisabled();
 }
 await expect(page.getByText('教学路线已完成：',{exact:false})).toBeVisible();await page.reload();await page.getByRole('button',{name:'进入照片修缮决策',exact:true}).click();await expect(page.getByText('教学路线已完成：',{exact:false})).toBeVisible();
 const before=await(await page.request.get('/api/photo-projects/'+photo)).json();expect(before.spent).toBe(93000);expect(before.day).toBe(19);
 await page.getByRole('link',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'返回会勘工作台',exact:true}).click();await expect(page.getByText('教学路线已完成：',{exact:false})).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'../docs/photo-workflow/mobile.png',fullPage:true});expect(errors).toEqual([]);
});
