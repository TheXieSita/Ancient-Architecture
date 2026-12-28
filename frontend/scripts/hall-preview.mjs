// Build first. Only the local, hash-checked teaching asset can become the preview.
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:8000';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname))
  throw Error('Expected a loopback URL');
const expected = JSON.parse(readFileSync('public/examples/song-hall-case.json', 'utf8'));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const p = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const response = p.waitForResponse((r) => r.url() === baseURL.replace(/\/$/, '') + '/examples/song-hall.glb');
  await p.goto('/?viewer=sample');
  const glb = await (await response).body();
  if (createHash('sha256').update(glb).digest('hex') !== expected.sha256)
    throw Error('Rebuild before capturing.');
  await p.getByRole('button', { name: '恢复默认视角' }).waitFor({ timeout: 60000 });
  await p.addStyleTag({ content: '.hall-tools,.hall-scene{visibility:hidden}' });
  await p.waitForTimeout(1400);
  const image = await p.locator('model-viewer').screenshot();
  writeFileSync(process.argv[2] || 'public/examples/song-hall-preview.png', image);
} finally {
  await browser.close();
}
