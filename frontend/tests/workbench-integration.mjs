// Browser peer of scripts/verify_workbench.py. Only the harness owns the service and the MCP grants.
import assert from 'node:assert/strict';
import {readFileSync, realpathSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium, expect} from '@playwright/test';

const origin = 'http://127.0.0.1:18246';
const root = realpathSync(process.env.GUJIAN_AGENT_TEST_ROOT);
assert.equal(dirname(root), realpathSync(fileURLToPath(new URL('../../work', import.meta.url))));
assert.match(basename(root), /^verify-workbench-[a-f0-9]{12}$/);
const browser = await chromium.launch({
  headless: true, channel: process.env.GUJIAN_BROWSER === 'headless-shell' ? undefined : 'msedge',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({
    baseURL: origin, viewport: {width: 1440, height: 980}, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  const receipts = new Map();
  let project, oneAssignment;
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (!response.url().endsWith('/workbench/ack')) return;
    const {command_id, ok} = response.request().postDataJSON();
    if (!response.ok() || receipts.has(command_id)) errors.push('无效或重复回执 ' + response.status());
    receipts.set(command_id, ok);
  });
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (oneAssignment && req.method() === 'POST' && url.origin === origin &&
        url.pathname === '/api/agent/p/' + project + '/tasks') {
      const {run, draft} = req.postDataJSON();
      if (run === true && draft.kind === 'model' && draft.agent === 'mcp' &&
          draft.assignee === oneAssignment && draft.component === 'dougong' && draft.region === 2 && draft.inspect) {
        oneAssignment = undefined;
        return route.continue();
      }
    }
    if (url.origin === origin && (
      req.method() === 'GET' ||
      (req.method() === 'POST' && url.pathname === '/api/agent/pair') ||
      (req.method() === 'POST' && ['workbench/poll', 'workbench/ack', 'workbench/close', 'context']
        .some(action => url.pathname === '/api/agent/p/' + project + '/' + action))
    )) return route.continue();
    errors.push('非预期请求 ' + req.method() + ' ' + url.pathname);
    return route.abort();
  });

  const dock = page.locator('dialog.wb-dock[open]');
  const live = page.locator('.wb-live[data-active=true]');
  const button = name => page.getByRole('button', {name, exact: true});
  async function closeDock() {
    await dock.getByRole('button', {name: '关闭', exact: true}).click();
    await expect(dock).toHaveCount(0);
  }
  const steps = {
    async open(data) {
      project = data.project;
      assert.match(project, /^[a-f0-9]{64}$/);
      assert.equal(data.instance, readFileSync(join(root, 'instance.txt'), 'ascii'));
      const instance = await page.request.get('/api/agent/instance', {maxRedirects: 0});
      assert.equal((await instance.json()).instance, data.instance);
      await page.goto('/?archive=1');
      await expect(page.getByRole('heading',{name:'配对后访问本机资料'})).toBeVisible();
      await expect(page.locator('.archive-list')).toHaveCount(0);
      await expect(page.locator('.library-public')).toBeVisible();
      await page.getByLabel('本机配对码').fill(data.code);
      await button('配对并进入').click();
      await expect(page.locator('.archive-list')).toBeVisible({timeout:10000});
      const guest = await browser.newPage({baseURL:origin,serviceWorkers:'block',reducedMotion:'reduce'});
      try {
        await guest.goto('/');
        await expect(guest.getByRole('button',{name:'从取景框选择照片'})).toBeVisible();
        await guest.getByRole('button',{name:'画面',exact:true}).click();
        await guest.getByRole('button',{name:'线描对照'}).click();
        await expect(guest.getByRole('slider',{name:'实景与线描对照'})).toBeVisible();
        await guest.getByRole('button',{name:'相机取景'}).click();
        assert.equal((await guest.request.get('/api/archives')).status(),401);
        assert.equal((await guest.request.get('/api/detail-photos/'+project+'/original')).status(),401);
        const replay = await guest.request.post('/api/agent/pair',{
          headers:{'X-Agent-UI':'1'},data:{code:data.code},maxRedirects:0,
        });
        assert.equal(replay.status(),401);
        const file = fileURLToPath(new URL('../public/examples/qinian/near.jpg',import.meta.url));
        await guest.getByLabel('选择现场照片').setInputFiles(file);
        const input=guest.getByLabel('本机配对码');
        await expect(input).toBeVisible();
        await expect(guest.getByAltText('待会勘的本机原图：near.jpg')).toBeVisible();
        await guest.getByRole('button',{name:'取消，返回选图'}).click();
        await guest.getByLabel('选择现场照片').setInputFiles(file);
        await input.fill(readFileSync(join(root,'pair.txt'),'ascii').trim());
        await guest.getByRole('button',{name:'配对并进入'}).click();
        await expect(guest.getByAltText('上传的原图：near.jpg')).toBeVisible();
      } finally {
        await guest.context().close();
      }
      await page.goto('/?agents=1&tab=connections&project=' + project);
      await button('连接工作台').click();
      await expect(page.locator('.ac-mcp-summary')).toContainText('当前没有页面允许接管');
      await expect(page.locator('.ac-mcp-log')).not.toContainText('edit_task_draft');
    },
    async draft_changed() {
      const entry = page.locator('.ac-mcp-log li').filter({hasText:'edit_task_draft'});
      await expect(entry).toContainText('调用成功', {timeout: 10000});
      await page.locator('.ac-mcp').screenshot({path: join(root, 'mcp-draft.png')});
      await page.keyboard.press('Escape');
      await page.goto('/?photo=' + project + '&region=1');
      await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region', '1');
      await expect(live).toHaveCount(0);
    },
    async allow() {
      await expect(page.locator('.region-toolbar').getByRole('button', {name: /Agent/})).toHaveCount(0);
      await button('调用 Agent').click();
      await dock.getByRole('button', {name: '本页接管', exact: true}).click();
      await dock.getByRole('button', {name: '允许本页接管'}).click();
      await expect(dock).toHaveCount(0);
      await expect(live).toBeVisible();
    },
    async focus_region({region}) {
      await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region', String(region));
      await expect(page.locator('.region-card[aria-pressed=true]')).toHaveAccessibleName(/近景斗拱/);
      await expect(page).toHaveURL(origin + '/?photo=' + project + '&region=' + region);
    },
    async show_task({task_id}) {
      const task = dock.locator('[data-wb-task="' + task_id + '"]');
      await expect(task).toBeVisible();
      await expect(dock).toContainText('联调目标斗拱 · 檐下复核');
      await task.screenshot({path: join(root, 'mcp-task.png')});
      await closeDock();
    },
    async show_advice() {
      await expect(dock.locator('[data-wb-advice=true]')).toBeVisible();
      await closeDock();
    },
    async interrupt_report() {
      // Inject exactly one failed read. A failed render must never be acknowledged as success.
      await page.route('**/api/detail-photos/' + project + '/report', route =>
        route.fulfill({status: 503, json: {detail: '联调中断一次报告读取'}}), {times: 1});
    },
    async failed_report() {
      await expect(page.locator('#case-report [role=alert]')).toContainText('联调中断一次报告读取');
      await expect(page.locator('#case-report .report-part')).toHaveCount(0);
    },
    async show_report() {
      await expect(page.locator('#case-report .report-body')).toBeVisible();
      await expect(page.locator('#case-report .report-part')).toHaveCount(2);
      await expect(page.locator('#case-report')).toContainText('近景斗拱');
      expect(new URL(page.url()).searchParams.get('report')).toBe('1');
    },
    async stop() {
      await button('停止接管').click();
      await expect(live).toHaveCount(0);
    },
    async lingling({assignee}) {
      const task = '让 Agent 帮我给这个选区建一个斗拱模型';
      await page.setViewportSize({width: 360, height: 800});
      await expect(button('打开灵灵助手')).toBeInViewport({ratio: .99});
      await button('打开灵灵助手').click();
      const chat = page.getByRole('dialog', {name: '灵灵助手'});
      await expect(chat).toBeVisible();
      await page.setViewportSize({width: 1440, height: 980});
      const input = chat.getByLabel('询问灵灵');
      await input.fill(task);
      await expect(chat).toContainText('确认后再派单');
      await chat.screenshot({path: join(root, 'lingling.png')});
      await page.setViewportSize({width: 360, height: 800});
      await expect(chat.getByRole('button', {name: '交给 Agent'})).toBeVisible();
      assert.ok(await chat.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      // Visibility does not detect an active takeover banner covering the composer.
      // Trial checks actual pointer hit testing without sending or submitting anything.
      const send = chat.getByRole('button', {name: '发送给灵灵'});
      await expect(send).toBeInViewport({ratio: .99});
      await send.click({trial: true});
      await chat.screenshot({path: join(root, 'lingling-mobile.png')});
      await page.setViewportSize({width: 1440, height: 980});
      await input.press('Enter');
      await expect(chat).toBeHidden();
      const editor = page.getByRole('dialog', {name: '新建任务'});
      await expect(dock.locator('.wb-note')).toContainText(task);
      await dock.getByRole('button', {name: '核对任务与执行方'}).click();
      await expect(editor.getByLabel('任务类型')).toHaveValue('model');
      await expect(editor.getByRole('combobox', {name: '构件', exact: true})).toHaveValue('dougong');
      await expect(editor.getByRole('combobox', {name: /证据范围/})).toHaveValue('2');
      await expect(editor.locator('textarea')).toHaveValue(task);
      if (assignee) {
        await editor.getByLabel('分派给').selectOption('mcp/' + assignee);
        oneAssignment = assignee;
        await editor.getByRole('button', {name: '提交分派', exact: true}).click();
        await expect(dock.locator('[data-wb-task] .ac-tag')).toHaveText('待接单');
        assert.equal(oneAssignment, undefined);
      } else {
        await editor.getByRole('button', {name: '关闭', exact: true}).click();
      }
      await expect(editor).toHaveCount(0);
      await closeDock();
    },
    async show_version({version_id}) {
      const version = dock.locator('[data-wb-version="' + version_id + '"]');
      await expect(version).toBeVisible();
      await expect(version.locator('.ac-model[data-ready=true]')).toBeVisible({timeout: 20000});
      await expect(version.locator('model-viewer')).toHaveAttribute('src',
        '/api/agent/p/' + project + '/versions/' + version_id + '/files/model.glb');
      await expect(version.locator('option:checked')).toContainText('待审阅');
      await version.locator('.ac-scene').screenshot({path: join(root, 'model-preview.png')});
      await closeDock();
    },
    async finish({model}) {
      assert.equal(receipts.size, model ? 6 : 5);
      assert.deepEqual(errors, []);
    },
  };
  for await (const line of createInterface({input: process.stdin, crlfDelay: Infinity})) {
    const data = JSON.parse(line);
    assert.ok(Object.hasOwn(steps, data.step));
    if (data.command_id) {
      await expect.poll(() => receipts.get(data.command_id)).toBe(data.step !== 'failed_report');
    }
    await steps[data.step](data);
    process.stdout.write(JSON.stringify({ok: data.step}) + '\n');
  }
} finally {
  await browser.close();
}
