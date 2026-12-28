import {expect, test} from '@playwright/test';
import {createHash} from 'node:crypto';

test('工作台补图 · 本机试填独立框，不提交、不代替同处确认，重选后清空', async ({page,baseURL})=>{
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'隔离测试');
  // Only the archive shell is simulated. Both public photographs, worker, crops and
  // local quality API are exercised through the same UI as a pending retake ticket.
  const photo='/examples/qinian/';
  const a=await (await page.request.get(photo+'near.jpg')).body();
  const b=await (await page.request.get(photo+'wide.jpg')).body();
  const original=createHash('sha256').update(a).digest('hex');
  const data=await (await page.request.get('/examples/retake/retake-clear.json')).json();
  const box={left:1748/3888,top:344/2592,right:2247/3888,bottom:775/2592};
  const crop={...data.source,photo_id:original,original:photo+'near.jpg',
    box,pixels:[1748,344,2247,775],crop:photo+'near-crop.png',thumbnail:photo+'near-crop.png'};
  const first={...data.follow.versions[0],primary:crop,images:[crop]};
  const pending={id:'pending-retake-1',mode:'补图',state:'待提交',base:1,spec:null,reason:'隔离界面核对用'};
  const entry='/api/detail-photos/'+original;
  const writes:string[]=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()!=='GET'){
      writes.push(path);
      return path==='/api/detail-photos/capture-quality'?route.continue():route.abort();
    }
    if(path===entry+'/original')return route.fulfill({contentType:'image/jpeg',body:a});
    if(path===entry+'/regions')return route.fulfill({json:[{
      photo_id:original,number:1,name:'公开教学选区',box,thumbnail:crop.crop,status:'example',
      survey:{...data.survey,photo_id:original},notes:null,error:null,
    }]});
    if(path===entry+'/regions/1/followups')return route.fulfill({json:{versions:[first],requests:[pending]}});
    if(path==='/api/agent/instance')return route.fulfill({status:404,json:{}});
    return route.fulfill({json:[]});
  });
  await page.goto('/?photo='+original+'&region=1');
  const panel=page.locator('.follow-panel');
  await panel.getByLabel('选择补充照片').setInputFiles({name:'wide.jpg',mimeType:'image/jpeg',buffer:b});
  const find=panel.getByRole('button',{name:'按前图找位'});
  const submit=panel.getByRole('button',{name:'提交证据并更新判断'});
  const plane=panel.getByRole('group',{name:'补充照片独立框选'});
  page.on('pageerror',e=>console.warn(e.message));
  page.on('console',m=>{if(m.type()==='error')console.warn(m.text().slice(0,160));});
  await find.click();
  const option=panel.getByRole('button',{name:'试填候选 1'});
  await expect(panel.locator('.locate-help')).toContainText('请逐一核对候选');
  await expect(option).toBeVisible();
  await expect(plane.locator('.detail-highlight')).toHaveCount(0);
  await option.click();
  await expect(plane.locator('.detail-highlight')).toHaveCount(1);
  await expect(submit).toBeDisabled();
  const confirmation=panel.getByRole('group',{name:'同一处确认'});
  const inspect=panel.getByRole('button',{name:'放大对照'});
  const useFull=panel.getByRole('button',{name:'用两张原片校准'});
  const fill=panel.getByRole('button',{name:'试填参考位'});
  await inspect.click();
  const comparison=page.getByRole('dialog',{name:'放大对照两个选区'});
  await expect(comparison.getByRole('img')).toHaveCount(2);
  await comparison.getByRole('button',{name:'预览原尺寸'}).click();
  await page.keyboard.press('Escape');
  await expect(inspect).toBeFocused();
  // Calibration must not substitute a suggestion for a conscious choice.
  const expand=panel.getByRole('button',{name:'展开比对'});
  await expand.click();
  const stage=page.getByRole('dialog',{name:'展开比对补图'});
  await expect(stage).toBeVisible();
  await useFull.click();
  await expect(fill).toBeVisible({timeout:25_000});
  await expect(panel.locator('.align-photo svg')).toHaveCount(2);
  await expect(panel.locator('.calibrate')).toContainText(/用 \d+ 对特征点/);
  await fill.click();
  await expect(panel.locator('.retake-place')).toContainText('整图参考位');
  await stage.getByRole('button',{name:'放大对照'}).click();
  await page.keyboard.press('Escape');
  await expect(stage).toBeVisible();
  await expect(comparison).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(expand).toBeFocused();
  await expect(stage).toBeHidden();
  await expect(panel.locator('.retake-place')).toContainText('整图参考位');
  await expect(submit).toBeDisabled();
  await expect(inspect).toBeVisible();
  expect(writes).toEqual([]);
  await expect(confirmation.getByRole('button',{pressed:true})).toHaveCount(0);
  await confirmation.getByRole('button',{name:'同一处',exact:true}).click();
  await expect(submit).toBeEnabled();
  expect(writes).toEqual([]);
  await panel.getByRole('button',{name:'对照两次拍摄'}).click();
  await expect(panel.locator('.capture-response[data-change]')).toContainText('同处对照');
  expect(writes).toEqual(Array(2).fill('/api/detail-photos/capture-quality'));
  await confirmation.getByRole('button',{name:'不同处',exact:true}).click();
  await expect(panel.locator('.capture-response[data-change]')).toHaveCount(0);
  // Entering a new box must drop both the claim of matching and its basis.
  await panel.getByText('输入像素坐标',{exact:false}).first().click();
  const bounds=panel.locator('.retake-frame .pixel-box');
  const left=bounds.getByRole('spinbutton').first();
  await left.fill(String(Number(await left.inputValue())-1));
  await bounds.getByRole('button',{name:'应用坐标'}).click();
  await expect(confirmation.getByRole('button',{pressed:true})).toHaveCount(0);
  await expect(panel.locator('.retake-place')).toContainText('手动框选');
  await expect(submit).toBeDisabled();
  await panel.getByRole('button',{name:'清除选框'}).click();
  await expect(inspect).toHaveCount(0);
  await panel.getByLabel('选择补充照片').setInputFiles({name:'old.jpg',mimeType:'image/jpeg',
    buffer:await (await page.request.get('/examples/jintang/original.jpg')).body()});
  await expect(confirmation.getByRole('button',{pressed:true})).toHaveCount(0);
  await expect(option).toHaveCount(0);
  await expect(plane.locator('.detail-highlight')).toHaveCount(0);
  await find.click();
  await expect(panel.getByText('暂不推荐位置',{exact:true})).toBeVisible();
  await expect(submit).toBeDisabled();
  await useFull.click();
  await expect(panel.locator('.calibrate')).toContainText('暂不提供参考位',{timeout:25_000});
  await expect(fill).toHaveCount(0);
  await panel.getByRole('button',{name:'移除补图'}).click();
  await expect(panel.locator('.retake-editor')).toHaveCount(0);
  await expect(submit).toBeDisabled();
  expect(writes).toHaveLength(2);
});
