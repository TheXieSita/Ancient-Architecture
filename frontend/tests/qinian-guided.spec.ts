import {expect, test} from '@playwright/test';

test.use({baseURL: process.env.CASE_URL || 'http://127.0.0.1:8041'});

test('桌面端完整路线：首页直达祈年殿三分钟导览、严禁跳步剧透、免密钥零写请求', async ({page}) => {
  const errors: string[] = [];
  const writes: string[] = [];
  const external: string[] = [];

  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`);
    if (!r.url().startsWith('http://127.0.0.1:') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) {
      external.push(r.url());
    }
  });

  const recordRes = await page.request.get('/examples/retake/retake-clear.json');
  expect(recordRes.ok()).toBe(true);
  const record = await recordRes.json();

  // 1. 首页检查所有必留入口与主入口
  await page.goto('/');
  await expect(page.getByRole('link', {name: '看两张照片，找出 AI 看错的地方'})).toBeVisible();
  await expect(page.getByRole('heading', {name: '现场原图'})).toBeVisible();
  await expect(page.getByRole('link', {name: /听雨书院/}).first()).toBeVisible();
  await expect(page.getByRole('link', {name: /灰瓦屋 3D/}).first()).toBeVisible();

  await page.getByRole('link', {name: '看两张照片，找出 AI 看错的地方'}).click();
  await expect(page).toHaveURL(/story=qinian/);

  // 2. 第 1 步：全景认识祈年殿（第 3、4 步必须锁定，不可跳过作答）
  const pano = page.getByAltText('北京天坛祈年殿未遮挡全景远景');
  await expect(pano).toBeVisible();
  await expect.poll(() => pano.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(1000);
  await expect(page.getByRole('button', {name: /对照找误判/})).toBeDisabled();
  await expect(page.getByRole('button', {name: /揭晓人工校注/})).toBeDisabled();
  // 第 1 步不提前露出“人为覆上灰块”加工说明
  await expect(page.getByText(/人为覆上灰块/)).toHaveCount(0);

  // 3. 第 2 步：只看初图局部，先自己判断（中性界面，不剧透）
  await page.getByRole('button', {name: /认识好了，去看初图局部/}).click();
  await expect(page.getByRole('heading', {name: /观察初图的 R-01 选区/})).toBeVisible();
  const occludedCrop = page.getByAltText('祈年殿初图选区裁剪');
  await expect(occludedCrop).toHaveAttribute('src', record.source.crop);
  await expect(occludedCrop).toHaveJSProperty('naturalWidth', 519);
  await expect(page.getByRole('button', {name: /对照找误判/})).toBeDisabled();
  await expect(page.getByText('原文逐字比对结果')).toHaveCount(0);

  await page.getByRole('radio', {name: /匾面被遮住/}).click();
  await page.getByRole('button', {name: '确认我的判断'}).click();
  await expect(page.getByText(/人为添加的模拟遮挡/)).toBeVisible();
  await page.getByRole('button', {name: /进入双图对照/}).click();

  // 4. 第 3 步：双图对照 + AI 原话（未提交前严禁揭晓人工校注）
  await expect(page.getByRole('heading', {name: /对照两张照片与模型原话/})).toBeVisible();
  const clearCrop = page.getByAltText('补图局部裁剪');
  await expect(clearCrop).toHaveAttribute('src', record.follow.versions[1].images[1].crop);
  await expect(clearCrop).toHaveJSProperty('naturalWidth', 1070);

  // 切换到整图选区，校验两张图各自的归一化框 left
  await page.getByRole('button', {name: '整图选区'}).click();
  const boxes = page.locator('.story-photo-card .story-box');
  await expect(boxes).toHaveCount(2);
  const beforeLeft = await boxes.nth(0).evaluate(el => parseFloat((el as HTMLElement).style.left));
  const afterLeft = await boxes.nth(1).evaluate(el => parseFloat((el as HTMLElement).style.left));
  expect(beforeLeft).toBeCloseTo(record.source.box.left * 100, 2);
  expect(afterLeft).toBeCloseTo(record.follow.versions[1].images[1].box.left * 100, 2);

  // 核对 AI 原话确实来自真实调用响应且未提前露出人工校注或直达揭晓按钮
  const rawJudgment = record.retake_calls[0][1].response.changes.F1.judgment;
  const rawReason = record.retake_calls[0][1].response.changes.F1.reason;
  await expect(page.getByText(rawJudgment).first()).toBeVisible();
  await expect(page.getByText(rawReason)).toBeVisible();
  await expect(page.getByRole('button', {name: /揭晓人工校注/}).first()).toBeDisabled();
  await expect(page.getByText('原文逐字比对结果')).toHaveCount(0);
  await expect(page.getByText('初图的灰块遮住了什么？')).toHaveCount(0);

  // 5. 提交判断，进入第 4 步揭晓人工校注
  await page.getByRole('radio', {name: /沿用初图/}).click();
  await page.getByRole('button', {name: /提交判断，揭晓人工校注/}).click();

  await expect(page.getByRole('heading', {name: /核对结果/})).toBeVisible();
  await expect(page.getByText('原文逐字比对结果')).toBeVisible();
  await expect(page.getByText(/补图复核与初图原话逐字完全相同/).first()).toBeVisible();
  await expect(page.locator('.reveal-column.model-col')).toBeVisible();
  await expect(page.locator('.reveal-column.human-col')).toBeVisible();
  await expect(page.getByText('初图的灰块遮住了什么？')).toBeVisible();
  await expect(page.getByText('补图复核沿用了初图的遮挡描述')).toBeVisible();
  // 双图校注必须同时提供初图和补图入口
  await expect(page.locator('.reveal-column.human-col').getByRole('button', {name: '看初图选区'}).first()).toBeVisible();
  await expect(page.locator('.reveal-column.human-col').getByRole('button', {name: '看补图选区'}).first()).toBeVisible();
  await expect(page.getByRole('link', {name: /单独查看灰瓦屋 3D 模型/})).toHaveAttribute('href', '/?viewer=sample&revision=refined');

  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
  expect(external).toEqual([]);
});

test('手机端宽度（390x844）：零横向溢出、禁止跳步、可切换并放大看清两张图对应选区', async ({page}) => {
  const errors: string[] = [];
  const writes: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`);
  });

  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.goto('/?story=qinian');
  await expect(page.getByAltText('北京天坛祈年殿未遮挡全景远景')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  // 未作答时不可跳到第 3 步或第 4 步
  await expect(page.getByRole('button', {name: /对照找误判/})).toBeDisabled();
  await expect(page.getByRole('button', {name: /揭晓人工校注/})).toBeDisabled();

  // 按顺序完成第 2 步判断
  await page.getByRole('button', {name: /认识好了，去看初图局部/}).click();
  await page.getByRole('radio', {name: /匾面被遮住/}).click();
  await page.getByRole('button', {name: '确认我的判断'}).click();
  await page.getByRole('button', {name: /进入双图对照/}).click();

  // 第 3 步：手机默认切换看 + 放大镜可放大到 200% 并切换初图/补图/整图选区
  await expect(page.getByRole('tab', {name: '补图选区'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.getByRole('button', {name: /放大细看/}).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', {name: '放大', exact: true}).click();
  await expect(dialog.getByText('200%')).toBeVisible();
  await dialog.getByRole('button', {name: '初图选区'}).click();
  await dialog.getByRole('button', {name: '补图选区'}).click();
  await dialog.getByRole('button', {name: '整图选区'}).click();
  await expect(dialog.locator('.story-box')).toHaveCount(1);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
  await page.keyboard.press('Escape');

  // The compact comparison belongs next to the answer controls, independently
  // of the single-photo tabs and the full-screen magnifier above.
  const record = await (await page.request.get('/examples/retake/retake-clear.json')).json();
  const quiz = page.locator('.story-quiz-card').filter({hasText:'找出 AI 误判'});
  const recheck = quiz.locator('.story-recheck');
  const before = recheck.getByAltText('初图局部', {exact:true});
  const after = recheck.getByAltText('补图局部', {exact:true});
  await expect(before).toBeHidden();
  await expect(after).toBeHidden();
  await recheck.locator('summary').click();
  await expect(recheck).toHaveJSProperty('open', true);
  await expect(before).toHaveAttribute('src', record.source.crop);
  await expect(after).toHaveAttribute('src', record.follow.versions[1].images[1].crop);
  await before.scrollIntoViewIfNeeded();
  for (const image of [before, after]) {
    await expect(image).toBeVisible();
    await expect(image).toBeInViewport({ratio:.9});
    await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  const quote = record.retake_calls[0][1].response.changes.F1;
  await expect(recheck).toContainText(quote.judgment);
  await expect(recheck).toContainText(quote.evidence);
  await expect(quiz.getByRole('button', {name:/提交判断，揭晓人工校注/})).toBeDisabled();
  await expect(page.getByText('原文逐字比对结果')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByRole('radio', {name: /沿用初图/}).click();
  await page.getByRole('button', {name: /提交判断，揭晓人工校注/}).click();
  await expect(page.locator('.reveal-column.human-col')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});
