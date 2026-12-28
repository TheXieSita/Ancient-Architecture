import {test, expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';

// Explicit opt-in. Pin the digest from the tested installer, not the server response.
const expected = process.env.GUJIAN_WINDOWS_SHA256?.toLowerCase();

test('下载中心 · 取消传输后可重试，校验错误不保存文件', async ({page}) => {
  const data = Buffer.from('test content');
  const summary = createHash('sha256').update(data).digest('hex');
  const saves:string[] = [];
  page.on('download', download => saves.push(download.suggestedFilename()));
  await page.route('**/api/client-releases', route => route.fulfill({json:{items:[
    {platform:'windows', ready:true, version:'1.0.0', size:data.length, sha256:summary, url:'/api/client-download/windows'},
    {platform:'android', ready:false},
  ]}}));
  let release!: () => void;
  const blocked = new Promise<void>(done => { release = done; });
  let count = 0;
  await page.route('**/api/client-download/windows', async route => {
    if (++count === 1) {
      await blocked;
      await route.abort();
    } else {
      await route.fulfill({body:Buffer.alloc(data.length),contentType:'application/octet-stream'});
    }
  });
  await page.goto('/?downloads=1');
  const download = page.getByRole('link',{name:'下载安装包'});
  try {
    await download.click();
    await expect.poll(() => count).toBe(1);
    await expect(page.getByRole('progressbar',{name:'下载安装包进度'})).toHaveAttribute('aria-valuenow','0');
    await page.getByRole('button',{name:'取消下载'}).click();
    await expect(download).toBeVisible();
  } finally {
    release();
  }
  await download.click();
  await expect(page.getByRole('alert').filter({hasText:'已停止保存'})).toBeVisible();
  expect(count).toBe(2);
  expect(saves).toEqual([]);
});

test('下载中心 · 桌面安装包名称、版本说明、校验值及完整文件', async ({page, baseURL}) => {
  test.skip(!expected, '需要指定已完成安装验收的本机安装包摘要');
  test.setTimeout(120000);
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/?$/);
  expect(expected).toMatch(/^[a-f0-9]{64}$/);
  await page.addInitScript(() => localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false})));
  await page.goto('/');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('link', {name: '下载客户端', exact: true}).click();
  const card = page.getByRole('article').filter({has: page.getByRole('heading', {name: 'Windows 电脑'})});
  await expect(card).toContainText('可下载', {timeout: 15000});
  await expect(card).toContainText('MiB');
  await expect(page.getByRole('article').filter({hasText: '安卓手机'})).toContainText('待定');
  await expect(card).not.toContainText('未包含本次桌面界面预览');
  const version = await card.locator('.download-version').getAttribute('data-version');
  expect(version).toBe('1.0.0');
  await expect(card).toContainText('版本 V1.0');
  await expect(card).toContainText('可与普通版并存');
  await expect(card).toContainText('Blender');
  await card.locator('.download-integrity > summary').click();
  await expect(card.locator('.mono')).toHaveText(expected!);
  const link = card.getByRole('link', {name: '下载安装包'});
  await expect(link).toHaveAttribute('href', '/api/client-download/windows');
  const pending = page.waitForEvent('download');
  await link.click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(`gujian-${version}-windows-x64.exe`);
  expect(await download.failure()).toBeNull();
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await expect(card).toContainText('校验通过');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(await download.path())) hash.update(chunk);
  expect(hash.digest('hex')).toBe(expected);
});
