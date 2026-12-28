import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

test('首页预览原图，主动观察后显示三项结果，更换文件清除旧记录', async ({ page }) => {
  await page.goto('/');
  const observe = page.getByRole('button', {name:'开始观察'});
  await expect(observe).toHaveCount(0);
  await expect(page.getByRole('button', {name:'开始照片会勘'})).toBeEnabled();
  await expect(page.getByRole('button',{name:'从取景框选择照片'})).toBeVisible();
  const settings=page.getByRole('button',{name:'画面',exact:true});
  await settings.click();
  await expect(page.getByRole('button',{name:'相机取景'})).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  await expect(settings).toHaveAttribute('aria-expanded','false');
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#b8653d';
    context.fillRect(0, 0, 32, 32);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const payload = Buffer.from(png, 'base64');
  let sent = 0;
  await page.route('**/api/observations', route => {
    sent++;
    expect(route.request().postDataBuffer()?.equals(payload)).toBe(true);
    return route.fulfill({json:{visible:'测试返回的主体观察',details:'测试返回的局部细节',uncertain:'测试返回的视角限制'}});
  });
  const select = page.getByLabel('选择现场照片');
  await select.setInputFiles({name:'自己的照片.png', mimeType:'image/png', buffer:payload});
  await expect(page.getByAltText('上传的原图：自己的照片.png')).toBeVisible();
  await page.getByRole('button', {name:'查看大图'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', {name:'关闭大图'}).click();
  expect(sent).toBe(0);
  await observe.click();
  for (const line of ['测试返回的主体观察','测试返回的局部细节','测试返回的视角限制']) {
    await expect(page.getByText(line,{exact:true})).toBeVisible();
  }
  expect(sent).toBe(1);
  await expect(page.locator('.workflow [role=status]')).toContainText('对照原图核实观察结果');
  await select.setInputFiles({name:'伪装.jpg', mimeType:'image/jpeg',buffer:Buffer.from('no image')});
  await expect(page.getByRole('alert')).toContainText('文件格式不符');
  // A rejected file must leave the current photo and its result intact.
  await expect(page.getByText('测试返回的主体观察')).toBeVisible();
  await expect(page.getByAltText('上传的原图：自己的照片.png')).toBeVisible();
  await select.setInputFiles(join('public','examples','qinian','near.jpg'));
  await expect(page.getByRole('dialog',{name:'更换现场照片？'})).toBeVisible();
  await page.getByRole('button',{name:'保留当前预览'}).click();
  await expect(page.getByText('测试返回的主体观察')).toBeVisible();
  await select.setInputFiles(join('public','examples','qinian','near.jpg'));
  await page.getByRole('button',{name:'确认更换'}).click();
  await expect(page.getByAltText('上传的原图：near.jpg')).toBeVisible();
  await expect(page.getByText('测试返回的主体观察')).toHaveCount(0);
  await expect(observe).toBeEnabled();
  await page.getByRole('button',{name:'结束预览'}).click();
  await page.getByRole('button',{name:'确认结束'}).click();
  await expect(observe).toHaveCount(0);
  expect(sent).toBe(1);
  await page.getByRole('link', {name:'进入书院推演',exact:true}).click();
  await expect(page.getByRole('heading', {name:'听雨书院'})).toBeVisible();
});

test('未配置密钥时，两张外部实拍照片各自预览并提交到运行中的后端', async ({page}) => {
  test.skip(!process.env.PHOTO_QA_DIR || process.env.PHOTO_QA_NO_KEY !== '1', '仅在指定无密钥测试环境执行');
  await page.goto('/');
  // Edge 对本机磁盘 File 上传不会在 postDataBuffer 中暴露文件字节。
  // 在 fetch 边界记录这一次 File 的摘要，然后原样发给真实的本机服务。
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input === '/api/observations' && init?.body instanceof File) {
        const hash = await crypto.subtle.digest('SHA-256', await init.body.arrayBuffer());
        document.body.dataset.sentDigest = Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('');
      }
      return send(input, init);
    };
  });
  for (const name of ['courtyard.jpg','flower.jpg']) {
    const filename = join(process.env.PHOTO_QA_DIR!, name);
    const original = readFileSync(filename);
    await page.getByLabel('选择现场照片').setInputFiles(filename);
    if (name === 'flower.jpg') {
      const replacing = page.getByRole('dialog', {name:'更换现场照片？'});
      await expect(replacing).toContainText(name);
      await expect(page.getByAltText('上传的原图：courtyard.jpg')).toBeVisible();
      await replacing.getByRole('button', {name:'确认更换'}).click();
      await expect(replacing).toHaveCount(0);
    }
    await expect(page.getByAltText('上传的原图：'+name)).toBeVisible();
    const pending = page.waitForResponse(r=>r.url().endsWith('/api/observations') && r.request().method()==='POST');
    await page.getByRole('button',{name:'开始观察'}).click();
    const response = await pending;
    expect(await page.locator('body').getAttribute('data-sent-digest')).toBe(createHash('sha256').update(original).digest('hex'));
    expect(response.status()).toBe(503);
    await expect(page.getByRole('alert')).toContainText('模型密钥');
    await expect(page.getByText('模型已返回')).toHaveCount(0);
    await page.screenshot({path:'../work/photo-check/'+name+'.png',fullPage:true});
  }
});
