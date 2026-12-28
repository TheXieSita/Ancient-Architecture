import {expect, test, type Page} from '@playwright/test';

const dock=(page:Page)=>page.getByRole('button',{name:'打开灵灵助手'});
const peek=(page:Page)=>page.getByRole('dialog',{name:'灵灵随问'});

test('灵灵随问 · 静止鼠标不会触发，主动收起后移开再进才重开',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({position:{x:6,y:12}})));
  await page.mouse.move(40,60);
  await page.goto('/?lingling=1');
  await expect(dock(page)).toBeVisible();
  await page.waitForTimeout(350);
  await expect(peek(page)).toHaveCount(0);
  await page.mouse.move(48,70);
  await expect(peek(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);
  await page.mouse.move(52,68);
  await page.waitForTimeout(350);
  await expect(peek(page)).toHaveCount(0);
  await page.mouse.move(600,5);
  await dock(page).hover();
  await expect(peek(page)).toBeVisible();
  await peek(page).getByLabel('询问灵灵').fill('未发出的草稿');
  await page.mouse.click(600,5);
  await expect(peek(page)).toHaveCount(0);
  await dock(page).click();
  await expect(page.getByLabel('询问灵灵')).toHaveValue('未发出的草稿');
});

test('灵灵随问 · 悬停不抢焦点，在小窗追问和查阅资料，完整窗口接续草稿',async({page})=>{
  // The workbench starts in local handbook mode. Exercise only the intercepted chat stream here.
  await page.addInitScript(() => localStorage.setItem('gujian.lingling.v1', JSON.stringify({offline:false})));
  const requests:string[][]=[];
  await page.route('**/api/lingling/chat',route=>{
    const data=route.request().postDataJSON();
    requests.push(data.history.map((t:{content:string})=>t.content));
    const sources=[{id:'hall.dougong',title:'檐下的斗拱',source:'三维展厅',evidence:'斗与拱层层交叠。'}];
    const body=[{text:'**斗拱**'},{text:'在檐下。'},{done:true,sources}].map(item=>JSON.stringify(item)).join('\n')+'\n';
    return route.fulfill({contentType:'application/x-ndjson',body});
  });
  await page.goto('/?lingling=1');
  await dock(page).hover();
  const box=peek(page),input=box.getByLabel('询问灵灵');
  await expect(input).toBeVisible();
  await expect(input).not.toBeFocused();
  await expect(page.locator('.ll-panel')).toHaveCount(0);
  const atRest=(await dock(page).boundingBox())!;
  await input.click();
  await input.fill('斗拱在哪里？');
  await page.mouse.move(5,5);
  await page.waitForTimeout(650);
  await expect(input).toBeFocused();
  expect((await dock(page).boundingBox())!.x).toBeCloseTo(atRest.x,0);
  await input.press('Enter');
  await expect(box.locator('.ll-text b')).toHaveText('斗拱');
  await expect(box).toContainText('智能问答');
  await box.getByText(/查阅资料/).click();
  await expect(box.getByText('斗与拱层层交叠。')).toBeVisible();
  await input.fill('它有什么用？');
  await box.getByLabel('发送给灵灵').click();
  await expect.poll(()=>requests[1]).toEqual(['斗拱在哪里？','**斗拱**在檐下。','它有什么用？']);
  await input.fill('再讲讲屋顶');
  await box.getByLabel('打开完整对话').click();
  await expect(box).toHaveCount(0);
  const panel=page.getByRole('dialog',{name:'灵灵助手'});
  await expect(panel.getByLabel('询问灵灵')).toHaveValue('再讲讲屋顶');
  await expect(panel.locator('.ll-turn.user')).toHaveCount(2);
});

test('灵灵随问 · 靠边放置、减少动态、收起和本地手册',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({offline:true,position:{x:6,y:12}})));
  let calls=0;
  await page.route('**/api/lingling/chat',r=>{calls++;return r.abort();});
  await page.route('**/api/lingling/knowledge',r=>r.fulfill({json:{answer:'在项目手册里看斗拱。',sources:[]}}));
  await page.goto('/?lingling=1');
  await dock(page).hover();
  const box=peek(page),input=box.getByLabel('询问灵灵');
  await expect(box).toHaveAttribute('data-side','right');
  expect(await box.evaluate(el=>el.getAnimations().length)).toBe(0);
  await input.fill('斗拱是什么？');
  await input.press('Enter');
  await expect(box).toContainText('本地手册');
  await expect(box).toContainText('在项目手册里看斗拱。');
  expect(calls).toBe(0);
  await input.press('Escape');
  await expect(box).toHaveCount(0);
  await page.mouse.move(900,300);
  await dock(page).hover();
  await expect(box).toBeVisible();
  await page.mouse.move(900,300);
  await expect(box).toHaveCount(0);
  await dock(page).click();
  await page.getByLabel('助手选项').click();
  await page.getByText('安静模式',{exact:true}).click();
  await page.getByLabel('最小化灵灵').click();
  await dock(page).hover();
  await page.waitForTimeout(450);
  await expect(box).toHaveCount(0);
});

test('灵灵随问 · 流式响应中展开大窗可以停止同一请求',async({page})=>{
  await page.addInitScript(() => localStorage.setItem('gujian.lingling.v1', JSON.stringify({offline:false})));
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route('**/api/lingling/chat',async r=>{await gate;await r.abort();});
  await page.goto('/?lingling=1');
  await dock(page).hover();
  const input=peek(page).getByLabel('询问灵灵');
  await input.fill('如何核对照片？');
  const pending=page.waitForRequest('**/api/lingling/chat');
  await input.press('Enter');
  await pending;
  try {
    await expect(peek(page).getByLabel('停止生成')).toBeVisible();
    await dock(page).click();
    await page.getByRole('dialog',{name:'灵灵助手'}).getByLabel('停止生成').click();
    await expect(page.locator('.ll-log')).toContainText('已停止生成');
  } finally {release();}
});
