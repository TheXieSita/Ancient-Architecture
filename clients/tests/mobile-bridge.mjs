// The shell and native.ts communicate over real cross-origin MessagePorts.
// Route every request in memory. No server, phone, credentials or user profile.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {build, transformWithEsbuild} from 'vite';

const {chromium} = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright');
const local = name => fileURLToPath(new URL(name, import.meta.url));
const shell = 'https://gujian-native.invalid';
const service = 'https://demo.invalid';

test('mobile connects only after acknowledgement, recovers from timeout and exports JSON', async t => {
  const bundle = await build({
    root:local('../shell/'), configFile:false, envFile:false, logLevel:'error',
    build:{write:false},
    plugins:[{
      name:'offline-client', enforce:'pre',
      resolveId(id) {
        if (id.startsWith('@capacitor/') || id === '../deployment.json') return local('mobile-fixture.mjs');
      },
    }],
  });
  const assets = new Map(bundle.output.map(entry => ['/' + entry.fileName, entry.code ?? entry.source]));
  const source = await readFile(local('../../frontend/src/lib/native.ts'), 'utf8');
  const bridge = (await transformWithEsbuild(source, 'native.ts')).code;
  const browser = await chromium.launch({headless:true, args:['--disable-background-networking']});
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true, serviceWorkers:'block'});
  let mode = 'disabled', frames = 0;
  const unexpected = [];
  await context.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin === shell) {
      const path = pathname === '/' ? '/index.html' : pathname;
      if (assets.has(path)) return route.fulfill({
        contentType:path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html',
        body:assets.get(path),
      });
    }
    if (origin === service) {
      if (pathname === '/api/client-info') return route.fulfill({
        headers:{'Access-Control-Allow-Origin':shell},
        json:{app:'gujian-workbench', client_protocol:1, mobile_embed:mode !== 'disabled'},
      });
      if (pathname === '/') {
        frames++;
        return route.fulfill({contentType:'text/html', body:mode === 'silent' ? '<p>No handshake</p>' :
          '<script type="module" src="/native.js"></script><a download href="/record.json">export</a>'});
      }
      if (pathname === '/native.js') return route.fulfill({contentType:'text/javascript', body:bridge});
      if (pathname === '/record.json') return route.fulfill({json:{sample:true}});
    }
    unexpected.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install();
  await page.goto(shell);
  const connect = page.locator('#connect');
  assert.equal(await page.locator('#address').inputValue(), service);
  await connect.click();
  await page.locator('#status').filter({hasText:'未开放'}).waitFor();
  assert.equal(frames, 0);
  mode = 'silent';
  await connect.click();
  await page.frameLocator('#desk').getByText('No handshake').waitFor({state:'attached'});
  await page.clock.fastForward(21000);
  await page.locator('#status').filter({hasText:'没有响应'}).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('service-address')), null);
  mode = 'enabled';
  await connect.click();
  await page.locator('#desk').waitFor({state:'visible'});
  assert.equal(await page.evaluate(() => localStorage.getItem('service-address')), service);
  page.once('dialog', dialog => dialog.accept());
  await page.frameLocator('#desk').getByText('export').click();
  const body = page.locator('body[data-cleaned="yes"]');
  await body.waitFor();
  assert.equal(await body.getAttribute('data-shared'), 'record.json');
  assert.deepEqual(JSON.parse(await body.getAttribute('data-saved')), {sample:true});
  await page.locator('#settings').click();
  await connect.waitFor();
  assert.ok(await connect.isEnabled());
  assert.deepEqual(unexpected, []);
});
