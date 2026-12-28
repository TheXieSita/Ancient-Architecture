import {test, expect} from '@playwright/test';
import {agentRequest} from '../src/features/lingling/agentTasks';

test('灵灵 · 委托只生成待确认的意图，保留原文及指定构件', () => {
  for (const [notes, kind, component] of [
    ['让 Agent 帮我给这个选区建一个斗拱模型', 'model', 'dougong'],
    ['灵灵，请帮我建立柱模型', 'model', 'column'],
    ['帮我制作大殿的三维模型', 'model', 'hall'],
    ['让灵灵帮我复核当前选区', 'review'],
    ['帮我生成修缮建议', 'advice'],
    ['导出会勘报告', 'report'],
    ['请会勘这个选区', 'survey'],
  ] as const) {
    expect(agentRequest(notes)).toEqual({intent: {
      source: 'lingling', kind, notes, ...(component && {component}),
    }});
  }
  expect(agentRequest('檐口有一处缺损', 'review')).toEqual({
    intent: {source: 'lingling', kind: 'review', notes: '檐口有一处缺损'},
  });
  expect(agentRequest('', 'choose')).toEqual({intent: {source: 'lingling'}});
});

test('灵灵 · 问答与原导航保持原路，否定、敏感和多任务指令不派单', () => {
  for (const text of ['怎么开始会勘？', '让 Agent 给斗拱建模需要多久？', '可以帮我生成报告吗',
    '打开三维展厅', '请打开照片会勘', '帮我找到斗拱', '帮我揭开屋顶', '当前进度', '帮我执行临时防护']) {
    expect(agentRequest(text), text).toBeUndefined();
  }
  for (const text of ['不要让 Agent 帮我复核选区', '别生成修缮建议', '让 Agent 删除原件',
    '让 Agent 上传照片并生成报告', '帮我用密钥建模', '让 Agent 跳过审批会勘', '帮我建模并复核当前选区']) {
    expect(agentRequest(text), text).toHaveProperty('error');
  }
  expect(agentRequest('用配对码上传原图', 'model')).toHaveProperty('error');
  expect(agentRequest('让 Agent 帮我整理预算')).toHaveProperty('error');
  expect(agentRequest('请复核 R-02 选区', undefined, 1)).toHaveProperty('error');
  expect(agentRequest('请复核第2个选区', undefined, 2)).toHaveProperty('intent.kind', 'review');
});

test.use({contextOptions:{reducedMotion:'reduce'}, serviceWorkers:'block'});

test('灵灵 · 本机委托交由协作面板确认，不写工单、不夹带委托到后续问答', async ({page, baseURL}) => {
  test.skip(!process.env.BASE_URL, '需要显式指定启用协作面板的本机服务');
  expect(baseURL).toBe(process.env.BASE_URL);
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(['8000', '8216', '18437', '18438']).not.toContain(new URL(baseURL!).port);
  const writes: string[] = [];
  const chats: string[][] = [];
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // All browser writes, including online Q&A, are intercepted in this isolated test context.
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/lingling/chat') {
      chats.push(request.postDataJSON().history.map((t: {content: string}) => t.content));
      return route.fulfill({contentType: 'application/x-ndjson', body: '{"text":"问答入口正常"}\n{"done":true}\n'});
    }
    writes.push(url.pathname);
    return route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem('gujian.lingling.v1', JSON.stringify({offline: false}));
  });
  await page.goto('/?lingling=1');
  const open = page.getByRole('button', {name: '打开灵灵助手'});
  const chat = page.getByRole('dialog', {name: '灵灵助手'});
  const panel = page.getByRole('dialog', {name: /Agent 协作/});
  const input = chat.getByLabel('询问灵灵');
  const handoff = chat.getByRole('button', {name: '交给 Agent', exact: true});
  await page.mouse.move(3, 3);
  await open.hover();
  const peek = page.getByRole('dialog', {name: '灵灵随问'});
  await expect(peek.getByRole('button', {name: '交给 Agent'})).toBeVisible();
  const quick = peek.getByLabel('询问灵灵');
  await quick.fill('导出会勘报告');
  await quick.press('Enter');
  await expect(panel).toContainText('导出会勘报告');
  await expect(peek).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await open.click();
  await expect(handoff).toBeVisible();
  await expect(chat.getByRole('group', {name: '常用 Agent 任务'}).getByRole('button')).toHaveCount(6);
  await input.fill('不要让 Agent 帮我复核当前选区');
  await input.press('Enter');
  await expect(chat.getByRole('status')).toContainText('未派单');
  await expect(panel).toHaveCount(0);
  await input.fill('让 Agent 帮我整理预算');
  await input.press('Enter');
  await expect(chat.getByRole('status')).toContainText('暂不支持');
  await input.fill('让 Agent 帮我给这个选区建一个斗拱模型');
  await input.press('Enter');
  await expect(panel).toBeVisible();
  await expect(chat).toBeHidden();
  expect(chats).toEqual([]);
  expect(writes).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await open.click();
  await input.fill('如何复核误判？');
  await input.press('Enter');
  await expect(chat.getByRole('log')).toContainText('问答入口正常');
  expect(chats).toEqual([['如何复核误判？']]);
  await handoff.click();
  await expect(panel).toBeVisible();
  await expect(chat).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await open.click();
  await input.fill('请留意柱身裂纹');
  await chat.getByRole('button', {name: '复核', exact: true}).click();
  await expect(panel).toContainText('请留意柱身裂纹');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  // The launcher is inert while the full chat is open. A new visit after
  // returning from a task preview must work on the first hover.
  await page.mouse.move(3, 3);
  await open.hover();
  await expect(peek.getByRole('button', {name: '交给 Agent'})).toBeVisible();
  await quick.fill('让灵灵帮我复核当前选区');
  await quick.press('Enter');
  await expect(panel).toContainText('让灵灵帮我复核当前选区');
  await expect(peek).toBeHidden();
  expect(chats).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
