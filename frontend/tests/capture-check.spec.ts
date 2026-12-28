import {expect, test} from '@playwright/test';

test('选区拍摄自检只提交 PNG 预览，重选后不沿用旧判断', async ({page,baseURL}, info) => {
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), '隔离测试');
  const jpg = await (await page.request.get('/examples/retake/4062aa0ea120b88430c3.jpg')).body();
  const sent: string[] = [];
  await page.goto('/');
  page.on('request', r => {
    if (r.method() !== 'GET' && r.url().includes('/api/detail-photos')) sent.push(new URL(r.url()).pathname);
  });
  await page.getByLabel('选择现场照片').setInputFiles({name:'模糊近景.jpg',mimeType:'image/jpeg',buffer:jpg});
  await page.getByRole('button',{name:'框选细节',exact:true}).click();
  await page.getByText('输入像素坐标').click();
  const inputs = page.locator('.region-editor input[type=number]');
  const coords = [1458,251,2527,835];
  for(const [i,n] of coords.entries()) await inputs.nth(i).fill(String(n));
  await page.getByRole('button',{name:'应用坐标'}).click();
  const check = page.getByRole('region',{name:'选区拍摄自检'});
  const response = page.waitForResponse(r => r.url().endsWith('/capture-quality'));
  await check.getByRole('button',{name:'检查拍摄质量'}).click();
  const reply = await response;
  expect(reply.status()).toBe(200);
  expect(reply.request().headers()['content-type']).toBe('image/png');
  expect((await reply.json()).metrics).toMatchObject({width:1069,height:584});
  await expect(check).toContainText('细节可能模糊');
  expect(sent).toEqual(['/api/detail-photos/capture-quality']);
  if (process.env.GUJIAN_TEST_LOCAL_READER === '1') {
    test.setTimeout(95000);
    const answer = page.waitForResponse(r => r.url().endsWith('/crop-read'), {timeout:73000});
    await check.getByRole('button',{name:'本机局部盲读'}).click();
    const response = await answer;
    expect(response.status()).toBe(200);
    // Chromium does not always expose Blob bytes over CDP. Both end points hash
    // the received bytes and the second rejects mismatches with HTTP 409.
    const received = (await reply.json()).preview_sha256;
    expect(received).toMatch(/^[a-f0-9]{64}$/);
    expect(response.request().headers()['x-preview-sha256']).toBe(received);
    const result = await response.json();
    expect(result).toMatchObject({ran:true, model:'Qwen3-VL-2B',width:1069, height:584});
    await info.attach('仅裁剪真实结果',{body:JSON.stringify(result,null,2), contentType:'application/json'});
    await expect(check).toContainText('局部盲读 · 待人工核图');
    expect(sent).toEqual(['/api/detail-photos/capture-quality','/api/detail-photos/crop-read']);
  } else {
    await expect(check).toContainText('局部盲读未开启');
    await expect(check.getByRole('button',{name:'本机局部盲读'})).toHaveCount(0);
  }
  for(const width of [1366,390]){
    await page.setViewportSize({width,height:900});
    await expect(check).toBeVisible();
    expect(await check.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
    await check.screenshot({path:info.outputPath('check-'+width+'.png')});
  }
  await inputs.nth(0).fill('1400');
  await page.getByRole('button',{name:'应用坐标'}).click();
  await expect(check).not.toContainText('细节可能模糊');
  await expect(check).not.toContainText('局部盲读 · 待人工核图');
  await page.getByLabel('区域名称').fill('匾额');
  await expect(page.getByRole('button',{name:'仅保存选区'})).toBeEnabled();
});

test('保存后可以直接查看报告，新选区与已存档状态分开', async ({page,baseURL}, info) => {
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''),'隔离测试');
  const buffer = await (await page.request.get('/examples/qinian/wide.jpg')).body();
  await page.setViewportSize({width:1366,height:850});
  await page.goto('/');
  const workflow=page.locator('.workflow');
  await page.getByLabel('选择现场照片').setInputFiles({name:'远景.jpg',mimeType:'image/jpeg',buffer});
  await expect(workflow.getByRole('status')).toContainText('先框选细节');
  await page.getByRole('button',{name:'框选细节',exact:true}).click();
  await page.getByText('输入像素坐标').click();
  const inputs=page.locator('.region-editor input[type=number]');
  for(const [i,n] of [1245,392,1764,624].entries())await inputs.nth(i).fill(String(n));
  await page.getByRole('button',{name:'应用坐标'}).click();
  await page.getByLabel('区域名称').fill('匾额正面');
  await page.getByRole('button',{name:'仅保存选区'}).click();
  const report=workflow.getByRole('button',{name:'查看报告',exact:true});
  await expect(report).toBeVisible();
  await expect(workflow.getByRole('status')).toContainText('选区已保存');
  await expect(workflow.locator('.workflow-next')).not.toContainText('保存选区');
  const saved=page.locator('.region-card-shell.chosen .capture-check');
  await saved.getByRole('button',{name:'检查拍摄质量'}).click();
  await expect(saved).toContainText('本地分类器只提示');
  await expect(saved).toContainText('结果不写入档案');
  await expect(report).toBeEnabled();
  await page.screenshot({path:info.outputPath('next-report.png')});
  await report.click();
  await expect(page.locator('.report-body')).toContainText('尚无复核结果');
  await expect(page).toHaveURL(/report=1/);
  await page.getByRole('button',{name:'收起本次会勘报告'}).click();
  await page.getByRole('button',{name:'框选细节',exact:true}).click();
  await expect(workflow.locator('.workflow-next')).toHaveText('下一步保存选区');
  await expect(report).toHaveCount(0);
  await page.getByRole('button',{name:'取消框选'}).click();
  await expect(report).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await expect(workflow.getByRole('status')).toContainText('选区已保存');
  await page.screenshot({path:info.outputPath('saved-mobile.png')});
});
