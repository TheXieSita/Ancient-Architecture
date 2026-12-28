import {test, expect, type APIRequestContext} from '@playwright/test';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, readFileSync, realpathSync} from 'node:fs';
import {join, relative, resolve, sep} from 'node:path';

// Run against a fresh backend.local_server only. Use --root work/<run> and GAME_DB=work/<run>.db.
const root = process.env.GUJIAN_AGENT_TEST_ROOT;
test.skip(!root || !process.env.BASE_URL, '仅对显式指定的空白临时服务运行');
test.use({
  contextOptions: {reducedMotion: 'reduce'}, serviceWorkers: 'block',
  launchOptions: {args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']},
});

test.beforeEach(async ({context, baseURL}) => {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === baseURL ? route.continue() : route.abort();
  });
});

async function checkSandbox(request: APIRequestContext, baseURL: string) {
  expect(baseURL).toBe(process.env.BASE_URL);
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const port = Number(new URL(baseURL).port);
  expect([8000, 5173, 8124, 8196, 8216, 8236, 8256, 18437, 18438]).not.toContain(port);
  const dir = realpathSync(root!);
  const work = realpathSync(resolve('../work'));
  expect(dir.startsWith(work + sep)).toBeTruthy();
  expect(['center', 'agent-center', 'agent-preview']).not.toContain(relative(work, dir).split(sep)[0].toLowerCase());
  const local = (name: string) => {
    const path = join(dir, name);
    expect(realpathSync(path)).toBe(path);
    return readFileSync(path, 'utf8').trim();
  };

  // In integrated mode the archive lives outside the ledger. Verify its binding before any API writes.
  const archive = dir + '.db';
  if (existsSync(archive)) expect(realpathSync(archive)).toBe(archive);
  const normalized = process.platform === 'win32' ? archive.toLowerCase() : archive;
  const identity = createHash('sha256').update('main:' + normalized).digest('hex');
  const {DatabaseSync} = await import('node:sqlite');
  const path = join(dir, 'ledger.sqlite3');
  expect(realpathSync(path)).toBe(path);
  const ledger = new DatabaseSync(path, {readOnly: true});
  try {
    expect(ledger.prepare('SELECT identity FROM archive_binding WHERE id=1').get()?.identity).toBe(identity);
    for (const table of ['projects', 'tasks', 'versions', 'grants', 'imports']) {
      expect(ledger.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get()).toBeUndefined();
    }
  } finally {
    ledger.close();
  }
  if (existsSync(archive)) {
    const db = new DatabaseSync(archive, {readOnly: true});
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='detail_photos'").get()) {
        expect(db.prepare('SELECT 1 FROM detail_photos LIMIT 1').get(), '测试库已有照片').toBeUndefined();
      }
    } finally {
      db.close();
    }
  }
  const instance = local('instance.txt');
  expect(instance).toMatch(/^[a-f0-9]{40}$/);
  const service = await request.get('/api/agent/instance', {maxRedirects: 0});
  await expect(service).toBeOK();
  expect(await service.json()).toMatchObject({integrated: true, port, instance});
  const index = await request.get('/api/archives', {maxRedirects: 0});
  await expect(index).toBeOK();
  expect((await index.json()).length, '请使用全新空白临时档案库').toBe(0);
  return () => local('pair.txt');
}

async function register(request: APIRequestContext, file: string, names: [string, string]) {
  const data = readFileSync(resolve('public/examples/qinian', file));
  const id = createHash('sha256').update(data).digest('hex');
  const url = '/api/detail-photos/' + id;
  const photo = await request.put(url, {data, headers: {'Content-Type': 'image/jpeg'}, maxRedirects: 0});
  await expect(photo).toBeOK();
  expect((await photo.json()).photo_id).toBe(id);
  for (const [i, name] of names.entries()) {
    const left = .1 + .4 * i;
    const box = {left, top: .2, right: left + .3, bottom: .7};
    const saved = await request.post(url + '/regions', {data: {key: randomUUID(), name, box}, maxRedirects: 0});
    await expect(saved).toBeOK();
    expect(await saved.json()).toMatchObject({photo_id: id, number: i + 1, name});
  }
  return id;
}

test('协作中心 · 灵灵记住停靠，漫步可开关，配对页保持可用', async ({page, baseURL}) => {
  await checkSandbox(page.request, baseURL!);
  await page.setViewportSize({width:1366, height:768});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.addInitScript(() => {
    localStorage.setItem('gujian-prologue-v1', JSON.stringify({enabled:false}));
    const key = 'gujian.lingling.v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({placement:'dock'}));
  });
  await page.goto('/');
  const dock = page.locator('.ll-dock');
  await expect(dock).toHaveAttribute('data-roam','false');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'灵灵漫步',exact:true}).click();
  await expect(dock).toHaveAttribute('data-roam', 'true');
  await page.getByRole('link', {name:'Agent 协作中心', exact:true}).click();
  const pairing = page.getByLabel('本机配对码');
  await expect(pairing).toBeVisible();
  await expect(dock).toHaveAttribute('data-docked', 'true');
  await expect(dock).toHaveAttribute('data-roam', 'false');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  const summon=page.getByRole('button',{name:'灵灵漫步',exact:true});
  await expect(summon).toHaveAttribute('aria-pressed','false');
  await summon.click();
  await expect(dock).toHaveAttribute('data-docked', 'false');
  await expect(dock).toHaveAttribute('data-roam', 'true');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await expect(summon).toHaveAttribute('aria-pressed','true');
  await summon.click();
  await expect(dock).toHaveAttribute('data-docked', 'true');
  await expect(dock).toHaveAttribute('data-roam', 'false');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await expect(summon).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pairing).toBeEditable();
  await expect(page).toHaveURL(/agents=1/);
});

test('联动入口 · 配对后返回相机首页，清除地址中的配对码并沿用会话', async ({page, baseURL}) => {
  const readCode = await checkSandbox(page.request, baseURL!);
  const code = readCode();
  expect((await page.request.get('/api/agent/projects')).status()).toBe(401);
  await page.goto('/?agents=1&home=1#pair=' + encodeURIComponent(code));
  await expect(page).toHaveURL(baseURL + '/');
  await page.getByRole('button',{name:'画面',exact:true}).click();
  await expect(page.getByRole('button', {name:'相机取景', exact:true})).toHaveAttribute('aria-pressed', 'true');
  expect(readCode() !== code).toBe(true);
  await expect(await page.request.get('/api/agent/projects')).toBeOK();
  const entry = page.getByRole('link', {name:'Agent 协作中心', exact:true});
  await entry.click();
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('本机配对码')).toHaveCount(0);
});

test('主导航 · 离开展厅再进入时复用同一个模型，只请求一次 GLB', async ({page, baseURL}) => {
  test.setTimeout(90000);
  await checkSandbox(page.request, baseURL!);
  const errors: string[] = [];
  const models: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/^\/examples\/song-hall(?:-\w+)?\.glb$/.test(path)) models.push(path);
  });
  await page.goto('/?archive=1');
  const nav = page.getByRole('navigation', {name: '主导航'});
  const gallery = nav.getByRole('link', {name: '3D 展厅', exact: true});
  const archive = nav.getByRole('link', {name: '数字档案', exact: true});
  const model = page.locator('.gallery-host model-viewer');
  const reset = page.getByRole('button', {name: '恢复默认视角', exact: true});
  await expect(nav.getByRole('link', {name: 'Agent 协作中心'})).toBeVisible();
  expect(models).toHaveLength(0);
  await gallery.click();
  await expect(gallery).toHaveAttribute('aria-current', 'page');
  await expect(reset).toBeVisible({timeout: 50000});
  await expect(model).toHaveCount(1);
  const first = await model.elementHandle();
  expect(first).not.toBeNull();
  expect(models).toHaveLength(1);
  await archive.click();
  await expect(archive).toHaveAttribute('aria-current', 'page');
  await expect(reset).toBeHidden();
  await expect(model).toBeHidden();
  await gallery.click();
  await expect(reset).toBeVisible();
  await expect(model).toBeVisible();
  expect(await model.evaluate((node, previous) => node === previous, first)).toBe(true);
  expect(models).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('工作台 · 同窗往返保留选区，换项目清空，无效选区阻止派单直至重选', async ({page, context, baseURL}) => {
  test.setTimeout(100000);
  await page.setViewportSize({width: 1366, height: 768});
  const readCode = await checkSandbox(page.request, baseURL!);
  const project = await register(page.request, 'near.jpg', ['近景檐角', '近景斗拱']);
  const other = await register(page.request, 'wide.jpg', ['远景屋顶', '远景台基']);
  const errors: string[] = [];
  const contexts: {project: string; region: number | null}[] = [];
  const writes: string[] = [];
  let newPages = 0;
  context.on('page', () => {newPages++;});
  context.on('weberror', e => errors.push(e.error().message));
  context.on('response', response => {
    const match = new URL(response.url()).pathname.match(/^\/api\/agent\/p\/([a-f0-9]{64})\/context$/);
    if (!match) return;
    if (!response.ok()) errors.push('同步选区失败 ' + response.status());
    else contexts.push({project: match[1], region: response.request().postDataJSON().region});
  });
  // Allow only creation and one version-checked edit of the reselected local draft.
  let allowDraft = false;
  let editable: {url:string; updated:number} | undefined;
  await context.route(/\/api\/agent\/p\/[^/]+\/tasks(?:[/?]|$)/, route => {
    const req = route.request();
    writes.push(req.url());
    const draft = req.postDataJSON();
    if (allowDraft && req.url() === baseURL + '/api/agent/p/' + project + '/tasks' &&
        req.method() === 'POST' && draft?.run === false && draft?.draft?.region === 1) {
      allowDraft = false;
      return route.continue();
    }
    if (editable && req.url() === editable.url && req.method()==='POST' &&
        draft.expected_updated===editable.updated && draft.draft.region===1 && draft.draft.title==='近景檐角 · 人工校订') {
      editable=undefined;
      return route.continue();
    }
    return route.abort();
  });

  const desk = baseURL + '/?photo=' + project + '&region=';
  const agents = baseURL + '/?agents=1&project=' + project + '&region=';
  await page.goto(desk + '2');
  const nav = page.getByRole('navigation', {name: '主导航'});
  const entry = nav.getByRole('link', {name: 'Agent 协作中心', exact: true});
  const photo = nav.getByRole('link', {name: '照片会勘', exact: true});
  await expect(photo).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region', '2');
  await expect(page.locator('.region-toolbar, .region-card-actions, .region-card-shell').getByRole('button', {name: /Agent/})).toHaveCount(0);
  await expect(entry).toHaveJSProperty('href', agents + '2');
  for (const [n, name] of [[1, '近景檐角'], [2, '近景斗拱']] as const) {
    await page.getByRole('button', {name: new RegExp('定位 .*' + name)}).click();
    await expect(page).toHaveURL(desk + n);
    await expect(entry).toHaveJSProperty('href', agents + n);
  }
  await entry.click();
  await expect(page).toHaveURL(agents + '2');
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current=page]')).toHaveCount(1);
  const pair = page.getByLabel('本机配对码');
  await expect(pair).toBeVisible({timeout: 15000});
  await pair.fill(readCode());
  await page.getByRole('button', {name: '配对并进入'}).click();

  const picker = page.getByLabel('选择照片项目');
  const reference = page.locator('.ac-reference');
  const create = page.getByRole('button', {name: '新建任务', exact: true});
  const dialog = page.getByRole('dialog');
  const scope = dialog.getByRole('combobox', {name: /证据范围/});
  await expect(picker).toHaveValue(project);
  await expect(reference).toContainText('近景斗拱');
  await expect.poll(() => contexts.at(-1)).toEqual({project, region: 2});
  // Check the initial layout before Playwright has a chance to scroll a target into view.
  for (const control of [picker, reference, create, page.getByRole('button', {name: '全部停止'})]) {
    await expect(control).toBeInViewport({ratio: .99});
  }
  await expect.poll(() => page.evaluate(() => {
    const root = document.scrollingElement!;
    return Math.max(root.scrollHeight - root.clientHeight, root.scrollWidth - root.clientWidth);
  })).toBeLessThanOrEqual(1);
  await page.getByRole('button', {name: '现场照片', exact: true}).click();
  const evidence = page.getByRole('img', {name: /现场证据原图/});
  for (const [width, height] of [[1366, 768], [390, 844], [360, 800]]) {
    await page.setViewportSize({width, height});
    await expect(evidence).toBeInViewport({ratio: .99});
    await expect.poll(() => evidence.evaluate((img: HTMLImageElement) =>
      img.naturalWidth > 0 && img.width > 90 && img.height > 90 &&
      Math.abs(img.width - img.height * img.naturalWidth / img.naturalHeight) < 3
    )).toBe(true);
  }
  await page.setViewportSize({width: 1366, height: 768});
  await photo.click();
  await expect(page).toHaveURL(desk + '2');
  await expect(photo).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region', '2');
  await expect(page.locator('.region-card[aria-pressed=true]')).toHaveAccessibleName(/近景斗拱/);
  await entry.click();
  await expect(page).toHaveURL(agents + '2');
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await expect(reference).toContainText('近景斗拱');
  await expect(pair).toHaveCount(0);
  expect(newPages).toBe(0);
  await create.click();
  await expect(scope).toHaveValue('2');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // A link back to the same URL still has to dismiss the modal.
  await page.getByRole('button', {name: '调用 Agent', exact: true}).click();
  await dialog.getByRole('link', {name: '打开协作中心'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(agents + '2');
  await page.getByRole('button', {name: '连接与授权', exact: true}).click();
  await expect(page).toHaveURL(agents + '2&tab=connections');
  await page.getByRole('button', {name: '协作工作台', exact: true}).click();
  await expect(page).toHaveURL(agents + '2');

  // Both photos have a region 2. A valid number alone cannot identify the evidence.
  await picker.selectOption(other);
  await expect(picker).toHaveValue(other);
  await expect(page).toHaveURL(baseURL + '/?agents=1&project=' + other);
  await expect(reference).toContainText('整张照片');
  await expect.poll(() => contexts.at(-1)).toEqual({project: other, region: null});
  expect(contexts.some(c => c.project === other && c.region !== null)).toBe(false);
  await create.click();
  await expect(scope).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  const alert = page.getByRole('alert').filter({hasText: '选区'});
  const synced = contexts.length;
  for (const invalid of ['999', '2x', '1&region=2']) {
    await page.goto(agents + invalid);
    await expect(alert).toBeVisible();
    if (invalid === '1&region=2') await expect(photo).toHaveJSProperty('href', baseURL + '/?photo=' + project);
    await expect(create).toBeDisabled();
    await expect(reference).not.toContainText('整张照片');
    await reference.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(create).toBeDisabled();
    expect(writes).toEqual([]);
    expect(contexts).toHaveLength(synced);
  }
  await reference.click();
  await dialog.getByLabel('照片范围').selectOption('1');
  await dialog.getByRole('button', {name: '选用证据'}).click();
  await expect(alert).toHaveCount(0);
  await expect(reference).toContainText('近景檐角');
  await expect(page).toHaveURL(agents + '1');
  await expect.poll(() => contexts.at(-1)).toEqual({project, region: 1});
  await create.click();
  await expect(scope).toHaveValue('1');
  allowDraft = true;
  const [saved] = await Promise.all([
    page.waitForResponse(baseURL + '/api/agent/p/' + project + '/tasks'),
    dialog.getByRole('button', {name: '保存草稿'}).click(),
  ]);
  expect(saved.ok()).toBe(true);
  const draft = await saved.json();
  expect(draft).toMatchObject({status: 'draft', draft: {region: 1}});
  await expect(page.locator('.ac-task-title .ac-tag')).toHaveText('草稿');
  await page.getByRole('button',{name:'编辑',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'编辑任务'});
  await editor.getByLabel('任务名称').fill('近景檐角 · 人工校订');
  const editURL=baseURL+'/api/agent/p/'+project+'/tasks/'+draft.id+'/edit';
  editable={url:editURL,updated:draft.updated};
  const [modified]=await Promise.all([
    page.waitForResponse(editURL),
    editor.getByRole('button',{name:'保存更改'}).click(),
  ]);
  expect(modified.ok()).toBe(true);
  expect((await modified.json()).updated).toBeGreaterThan(draft.updated);
  await expect(page.locator('.ac-task-title')).toContainText('近景檐角 · 人工校订');
  await photo.click();
  await expect(page).toHaveURL(desk + '1');
  await expect(page.locator('.detail-highlight')).toHaveAttribute('data-region', '1');
  await expect(page.locator('.region-card[aria-pressed=true]')).toHaveAccessibleName(/近景檐角/);
  // The archive menu targets the search hit, even after the desk used another region.
  await nav.getByRole('link',{name:'数字档案'}).click();
  await page.getByRole('searchbox').fill('近景斗拱');
  const more=page.getByRole('button',{name:/更多操作 · 近景斗拱/});
  await more.click();
  const options=page.getByRole('group',{name:'卷宗操作'});
  await options.getByRole('button',{name:'调用 Agent'}).click();
  await expect(dialog.getByLabel('工作台证据范围')).toHaveValue('2');
  await expect(options).toHaveCount(0);
  await expect.poll(()=>contexts.at(-1)).toEqual({project,region:2});
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await options.getByRole('link',{name:'查看报告'}).click();
  await expect(page).toHaveURL(new RegExp('photo='+project+'&report=1'));
  await expect(page.locator('.report-body')).toBeVisible();
  expect(newPages).toBe(0);
  expect(writes).toHaveLength(2);
  expect(errors).toEqual([]);
});
