import { test, expect, type Page } from '@playwright/test';

test.use({launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
const open = (page:Page) => page.getByRole('button',{name:'打开灵灵助手'}).click();

test('灵灵 · 漫步图集下载中也能完整显示与对话，大窗才取高清原图',async({page})=>{
  const requested:string[]=[];
  page.on('request',request=>requested.push(new URL(request.url()).pathname));
  let resume!:()=>void;
  const gate=new Promise<void>(resolve=>{resume=resolve;});
  await page.route('**/lingling/motion.webp*',async route=>{await gate;await route.continue();});
  try{
    await page.goto('/?lingling=1',{waitUntil:'domcontentloaded'});
    const small=page.locator('.ll-launch .ll-portrait svg');
    await expect(small).toHaveAttribute('opacity','1');
    await expect(small.locator('image')).toHaveAttribute('href','/desktop/front-200.webp');
    await expect.poll(()=>requested).toContain('/lingling/motion.webp');
    await open(page);
    await expect(page.getByLabel('询问灵灵')).toBeVisible();
    expect(requested).not.toContain('/lingling/front.png');
    await page.getByLabel('展开大窗').click();
    await expect(page.locator('.ll-art svg image')).toHaveAttribute('href','/lingling/front.png');
  } finally {resume();}
  await page.getByLabel('最小化灵灵').click();
  await expect(page.locator('.ll-cel')).toHaveAttribute('data-ready','true');
});

test('灵灵 · 开合或大小窗中途反向时延续当前画面',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/?lingling=1');
  await page.locator('.ll-launch').waitFor();
  const jumps=await page.evaluate(async()=>{
    const changes:number[]=[];
    function frame(){
      const panel=document.querySelector<HTMLElement>('.ll-panel');
      if(!panel)return;
      const r=panel.getBoundingClientRect();
      return [r.left,r.top,r.width,r.height,Number(getComputedStyle(panel).opacity)*100];
    }
    // Seek to exact intermediate frames. A regular Playwright click would
    // wait for the moving button to become stationary.
    async function step(label:string,progress:number) {
      const before=frame();
      document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await Promise.resolve();
      const panel=document.querySelector<HTMLElement>('.ll-panel')!;
      const after=frame()!;
      if(before)changes.push(Math.max(...before.map((n,i)=>Math.abs(after[i]-n))));
      const animations=panel.getAnimations();
      if(!animations.length)throw new Error('面板动画未启动');
      for(const animation of animations) {
        const effect=animation.effect as KeyframeEffect;
        if(effect.getKeyframes().some(k=>'width' in k||'height' in k||'top' in k||'left' in k))
          throw new Error('窗口动画触发了逐帧布局');
        const end=effect.getComputedTiming().endTime;
        if(typeof end!=='number'||!Number.isFinite(end)||end<=0)throw new Error('面板动画时长无效');
        animation.pause();
        animation.currentTime=end*progress;
      }
    }
    await step('打开灵灵助手',.13);
    await step('最小化灵灵',.58);
    await step('打开灵灵助手',.33);
    await step('展开大窗',.21);
    await step('收起大窗',.19);
    await step('最小化灵灵',.7);
    await step('打开灵灵助手',.21);
    return changes;
  });
  expect(jumps).toHaveLength(6);
  expect(Math.max(...jumps)).toBeLessThan(.5);
  await page.emulateMedia({reducedMotion:'reduce'});
  const panel=page.locator('.ll-panel');
  await expect.poll(()=>panel.evaluate(el=>el.getAnimations().length)).toBe(0);
  await page.getByLabel('最小化灵灵').click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.ll-dock')).toBeVisible();
});

test('灵灵 · 全站漫步、悬停、窗口起落和偏好记忆',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(()=>{
    const key='gujian.lingling.v1';
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({placement:'roam',offline:true}));
  });
  await page.goto('/?lingling=1');
  const dock=page.locator('.ll-dock');
  await expect(dock).toBeVisible();
  const home=(await dock.boundingBox())!;
  await expect(dock).toHaveAttribute('data-walk','out',{timeout:8000});
  await expect.poll(async()=>(await dock.boundingBox())!.x).toBeLessThan(home.x-18);
  const pos=(await dock.boundingBox())!;
  await page.mouse.move(pos.x+pos.width/2,pos.y+85);
  await expect.poll(()=>dock.evaluate(el=>el.getAnimations().some(a=>a.playState==='paused'))).toBe(true);
  const paused=(await dock.boundingBox())!;
  await open(page);
  const dialog=page.getByRole('dialog',{name:'灵灵助手'});
  await expect(dialog).toBeVisible();
  await page.getByLabel('展开大窗').click();
  await expect(dialog).toHaveClass(/ll-wide/);
  await page.getByLabel('最小化灵灵').click();
  await expect(dock).toBeVisible();
  await expect(page.locator('.ll-panel')).toHaveCount(0);
  expect(Math.abs((await dock.boundingBox())!.x-paused.x)).toBeLessThan(5);
  await open(page);
  await page.getByLabel('助手选项').click();
  await page.getByText('暂停全站漫步').click();
  await page.reload();
  await open(page);
  await page.getByLabel('助手选项').click();
  await expect(page.getByText('恢复全站漫步')).toBeVisible();
});

test('灵灵 · 横屏入口避开首页介绍和操作按钮', async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  const dock=page.getByRole('button',{name:'打开灵灵助手'});
  await expect(page.locator('.welcome-intro p')).toBeVisible();
  for(const [width,height] of [[844,390],[812,375]]) {
    await page.setViewportSize({width,height});
    await expect.poll(()=>dock.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.top>=0 && r.bottom<=innerHeight && r.right<=innerWidth &&
        [...document.querySelectorAll('.welcome-intro p, .welcome-cta button, .sidebar-nav a, .sidebar-tools button, .sidebar-tools a, .ll-homing button')].every(item=>{
          const b=item.getBoundingClientRect();
          return b.bottom<=r.top || b.top>=r.bottom || b.right<=r.left || b.left>=r.right;
        });
    })).toBe(true);
  }
  await open(page);
  await expect(page.getByLabel('询问灵灵')).toBeVisible();
});

async function send(page:Page, question:string) {
  const input = page.getByLabel('询问灵灵');
  await input.fill(question);
  await input.press('Enter');
}

test('灵灵 · 斗拱追问、高亮与分层，提问和否定不执行操作',async({page})=>{
  test.setTimeout(100000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/lingling/chat',r=>r.fulfill({status:503}));
  await page.goto('/?viewer=sample&quality=mobile');
  await expect(page.getByLabel('构件讲解')).toBeVisible({timeout:50000});
  await open(page);
  await send(page,'斗拱有什么用？');
  await expect(page.locator('.ll-log')).toContainText('本地手册');
  await send(page,'那你帮我找到它吧');
  await expect(page.getByLabel('构件讲解')).toHaveValue('4');
  await send(page,'不要揭顶');
  await expect(page.locator('.ll-turn.assistant').last()).toContainText('本地手册');
  await expect(page.getByLabel('构件讲解')).toHaveValue('4');
  await send(page,'帮我揭开屋顶');
  await expect(page.getByRole('group',{name:'分层研习'}).getByText('揭顶')).toHaveAttribute('aria-pressed','true');
  await page.waitForTimeout(980);
  await page.screenshot({path:'../work/lingling/gallery.png'});
  await send(page,'恢复视角');
  await expect(page.getByRole('group',{name:'分层研习'}).getByText('完整建筑')).toHaveAttribute('aria-pressed','true');
  expect(errors).toEqual([]);
});

test('灵灵 · 书院真实进度与原生行动确认',async({page})=>{
  await page.goto('/?scene=tingyu');
  await expect(page.getByRole('heading',{name:'听雨书院'})).toBeVisible();
  await open(page);
  await send(page,'当前进度');
  await expect(page.locator('.ll-log')).toContainText('200000');
  await send(page,'帮我执行临时防护');
  const dialog=page.locator('dialog[open]');
  await expect(dialog).toContainText('临时防护');
  await dialog.getByRole('button',{name:'确认执行'}).click();
  await expect(dialog).toHaveCount(0);
  await open(page);
  await send(page,'当前进度');
  await expect(page.locator('.ll-turn.assistant').last()).not.toContainText('200000');
});

test('灵灵 · 书院账目随局面更新，未应用的输入不计入，询问不请求模型或更改预算',async({page,baseURL})=>{
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''),'仅隔离教学会话');
  await page.goto('/?scene=tingyu');
  await page.getByRole('button',{name:'比较方案',exact:true}).click();
  const amount=page.getByLabel('应急预算金额');
  const metrics=page.locator('.tingyu-metrics');
  const queries:string[]=[];
  page.on('request',r=>{if(r.url().includes('/api/lingling/'))queries.push(r.url())});
  const ask=async(q:string,expected:string)=>{
    await send(page,q);
    const reply=page.locator('.ll-turn.assistant').last();
    await expect(reply).toContainText('工作台实况');
    await expect(reply).toContainText(expected);
  };
  await amount.fill('55001');
  await open(page);
  await ask('现在应急预算预留多少？','预留 ¥0。');
  await page.getByRole('button',{name:'最小化灵灵'}).click();
  await page.getByRole('button',{name:'应用约束',exact:true}).click();
  await expect(metrics).toContainText('应急预留 ¥55,001');
  const prior=await metrics.innerText();
  await open(page);
  await ask('我现在应急预算预留多少？','预留 ¥55,001。');
  await ask('现在还剩几天？','还剩 30 天。');
  await ask('扣除预留后可用资金还有多少？','可用 ¥144,999。');
  await ask('现在预算够不够验收？','先完成局部调查');
  expect(await metrics.innerText()).toBe(prior);
  expect(queries).toEqual([]);
  await page.screenshot({path:test.info().outputPath('budget-live.png')});
});

test('灵灵 · 局部调查后连续应用预留，打开即见最新版本，切换档案不串账',async({page,baseURL})=>{
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''),'仅隔离教学会话');
  const btn=(name:string)=>page.getByRole('button',{name,exact:true});
  const replies=page.locator('.ll-log .ll-turn.assistant');
  const metrics=page.locator('.tingyu-metrics');
  const setReserve=async(value:string)=>{
    await page.getByLabel('应急预算金额').fill(value);
    await btn('应用约束').click();
    await expect(metrics).toContainText('应急预留 ¥'+Number(value).toLocaleString('en-US'));
  };
  const requests:string[]=[];
  page.on('request',r=>{if(r.url().includes('/api/lingling/'))requests.push(r.url());});
  await page.goto('/?scene=tingyu');
  await page.locator('.pin-timber').click();
  await btn('局部调查选择行动').click();
  await page.locator('.school-selected').getByRole('button',{name:'执行'}).click();
  await btn('确认执行').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await btn('比较方案').click();
  await setReserve('55000');
  await setReserve('55001');
  await open(page);
  await expect(replies).toHaveCount(1);
  for(const fact of ['第 3 版','预留 ¥55,001','可用 ¥129,999','仍差 ¥1'])await expect(replies).toContainText(fact);
  const before=await metrics.innerText();
  await send(page,'剩下的费用还够我通过验收吗？');
  await expect(replies.last()).toContainText('仍差 ¥1');
  await send(page,'那少留一块钱够吗？');
  await expect(replies.last()).toContainText('刚好够验收');
  await expect(replies.last()).toContainText('实际预留 ¥55,001 未改动');
  await send(page,'那再多留一元呢？');
  await expect(replies.last()).toContainText('从 ¥55,000 调至 ¥55,001');
  await expect(replies.last()).toContainText('还差 ¥1');
  await send(page,'如果预留减少到55000元呢？');
  await expect(replies.last()).toContainText('刚好够验收');
  await send(page,'那再多预留一元呢？');
  await expect(replies.last()).toContainText('还差 ¥1');
  await send(page,'如果要通过验收，最多能留多少应急款？');
  await expect(replies.last()).toContainText('最多可预留 ¥55,000');
  await send(page,'当前预算够验收吗？');
  await expect(replies.last()).toContainText('仍差 ¥1');
  expect(await metrics.innerText()).toEqual(before);
  await btn('最小化灵灵').click();
  await setReserve('55000');
  await open(page);
  await expect(replies.nth(1)).toContainText('历史记录 · 第 3 版');
  await expect(replies.nth(1)).not.toContainText('工作台实况');
  await expect(replies.last()).toContainText('2 种顺序可以验收');
  await btn('最小化灵灵').click();
  await page.getByLabel('补充要求').fill('保留 3 万元应急预算');
  await btn('项目操作').click();
  await btn('开启新项目').click();
  await btn('创建新档案').click();
  await expect(metrics).toContainText('应急预留 ¥0');
  await btn('比较方案').click();
  await expect(page.getByLabel('补充要求')).toHaveValue('');
  await expect(page.getByLabel('应急预算金额')).toHaveValue('0');
  await page.getByLabel('应急预算金额').fill('');
  await btn('应用约束').click();
  await expect(page.getByText('请输入非负整数金额（元）。')).toBeVisible();
  await page.getByLabel('补充要求').fill('保留 0.00001 万元');
  await btn('应用约束').click();
  await expect(page.getByText('请输入非负整数金额（元）。')).toBeVisible();
  await open(page);
  await expect(replies.last()).toContainText('其他书院档案');
  await send(page,'当前能用的预算有多少？');
  await expect(replies.last()).toContainText('可用 ¥200,000');
  expect(requests).toEqual([]);
  const reading=page.waitForRequest(req=>req.url().endsWith('/api/lingling/knowledge'));
  await send(page,'帮我查一下局部调查要花多少钱');
  const payload=(await reading).postDataJSON();
  expect(payload.history).toEqual(['当前能用的预算有多少？','帮我查一下局部调查要花多少钱'].map(content=>({role:'user',content})));
  await expect(replies.last()).toContainText('本地手册');
  await expect(page.getByRole('dialog',{name:'确认行动'})).toHaveCount(0);
  await expect(page).toHaveURL(/scene=tingyu/);
});

test('灵灵 · 只按所问的预设试算，木构件件数来自本版调查，追问不动账',async({page,baseURL})=>{
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''),'仅隔离教学会话');
  const btn=(name:string)=>page.getByRole('button',{name,exact:true});
  const requests:string[]=[];
  page.on('request',r=>{if(r.url().includes('/api/lingling/'))requests.push(r.url());});
  await page.goto('/?scene=tingyu');
  const ask=async(q:string,...answers:string[])=>{
    await send(page,q);
    const last=page.locator('.ll-log .ll-turn.assistant').last();
    for(const text of answers)await expect(last).toContainText(text);
  };
  await open(page);
  await ask('木构架有几件受损？','需先完成局部调查');
  await btn('最小化灵灵').click();
  await page.locator('.pin-timber').click();
  await btn('局部调查选择行动').click();
  await page.locator('.school-selected').getByRole('button',{name:'执行'}).click();
  await btn('确认执行').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await btn('比较方案').click();
  await page.getByLabel('应急预算金额').fill('55000');
  await btn('应用约束').click();
  const metrics=page.locator('.tingyu-metrics');
  await expect(metrics).toContainText('应急预留 ¥55,000');
  const before=await metrics.innerText();
  await open(page);
  await ask('局部调查后共有几件木构件受损？','10 件木构件中有 2 件局部受损');
  await ask('如果预留五万五够吗？','金额有歧义','完整金额');
  await ask('预留55000元，按方案A够吗？','保留优先','还差 ¥25,000','最多可预留 ¥30,000');
  await ask('那方案B呢？','节用优先','还差 ¥5,000','最多可预留 ¥50,000');
  await ask('那再少留五千元呢？','节用优先','刚好够验收','实际预留 ¥55,000 未改动');
  await ask('保留优先方案最多能留多少钱？','保留优先','最多可预留 ¥30,000');
  await ask('全局最多能预留多少？','最多可预留 ¥55,000');
  await ask('预留55000元，按方案B够吗？','节用优先','还差 ¥5,000');
  expect(await metrics.innerText()).toEqual(before);
  expect(requests).toEqual([]);
  await expect(page.getByRole('dialog',{name:'确认行动'})).toHaveCount(0);
});

test('灵灵 · 查阅手册时改预留，旧请求结束不能冲掉新回执',async({page,baseURL})=>{
  test.skip(!process.env.GUJIAN_E2E_ISOLATED || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL||''),'仅隔离教学会话');
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/lingling/knowledge',async route=>{
    await gate;
    await route.continue().catch(()=>{}); // May have been aborted by the revision change.
  },{times:1});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.goto('/?scene=tingyu');
  await button('比较方案').click();
  await open(page);
  try {
    const started=page.waitForRequest('**/api/lingling/knowledge');
    await send(page,'什么是榫卯？');
    await started;
    await button('最小化灵灵').click();
    await page.getByLabel('应急预算金额').fill('5500');
    await button('应用约束').click();
    await expect(page.locator('.tingyu-metrics')).toContainText('应急预留 ¥5,500');
  } finally {release();}
  await open(page);
  const replies=page.locator('.ll-log .ll-turn.assistant');
  await expect(replies.first()).toContainText('历史记录');
  await expect(replies.first()).toContainText('已停止');
  await expect(replies.last()).toContainText('应急预留 ¥5,500');
  await send(page,'当前预留多少？');
  await expect(replies.last()).toContainText('工作台实况');
  await expect(replies.last()).toContainText('应急预留 ¥5,500');
  await expect(replies.nth(1)).toContainText('应急预留 ¥5,500');
});

test('灵灵 · 对话流、跨页、大小窗和移动端',async({page})=>{
  await page.route('**/api/lingling/chat',r=>r.fulfill({contentType:'application/x-ndjson',body:'{"text":"**飞檐**"}\n{"text":"在屋角"}\n{"done":true}\n'}));
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({offline:false})));
  await page.goto('/?story=qinian');
  await open(page);
  await send(page,'什么是飞檐？');
  await expect(page.locator('.ll-text b')).toHaveText('飞檐');
  await page.getByLabel('展开大窗').click();
  await page.waitForTimeout(600);
  await page.screenshot({path:'../work/lingling/wide.png'});
  await page.getByLabel('收起大窗').click();
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'../work/lingling/mobile.png'});
  await page.getByLabel('助手选项').click();
  await page.getByText('仅使用本地手册').click();
  await page.getByLabel('助手选项').click();
  await page.locator('.ll-prompts').getByText('打开数字档案').click();
  await expect(page).toHaveURL(/archive=1/);
  await expect(page.locator('.ll-launch')).toBeVisible();
  await open(page);
  await expect(page.locator('.ll-text b')).toHaveText('飞檐');
  await page.getByLabel('最小化灵灵').click();
  await page.waitForTimeout(300);
  await page.screenshot({path:'../work/lingling/dock.png'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('灵灵 · 空白工作台、拖动记忆、保护未存照片',async({page})=>{
  await page.goto('/?lingling=1');
  const dock=page.locator('.ll-dock');
  await expect(dock).toBeVisible();
  await page.waitForTimeout(650);
  const overlaps=await dock.evaluate(el=>{
    const a=el.getBoundingClientRect();
    return [...document.querySelectorAll('.app-main button,.app-main a')].some(b=>{
      const c=b.getBoundingClientRect();
      return c.width>0&&c.height>0&&c.right>a.left&&c.left<a.right&&c.bottom>a.top&&c.top<a.bottom;
    });
  });
  expect(overlaps).toBe(false);
  await page.screenshot({path:'../work/lingling/desk.png'});
  // The character may have started walking while the screenshot was written.
  // Hold the pointer over her before measuring the exact grab offset.
  await dock.hover();
  const box=(await dock.boundingBox())!;
  await page.mouse.move(box.x+25,box.y+25);
  await page.mouse.down();
  await page.mouse.move(560,420,{steps:6});
  await page.mouse.up();
  await expect(dock).toBeVisible();
  await page.reload();
  await expect(dock).toBeVisible();
  expect((await dock.boundingBox())!.x).toBeCloseTo(535,0);
  await page.getByLabel('选择现场照片').setInputFiles('public/examples/qinian/near.jpg');
  await expect(page.getByRole('button',{name:'开始观察'})).toBeEnabled();
  await open(page);
  await page.locator('.ll-prompts').getByText('打开三维展厅').click();
  await expect(page.getByText('离开会勘可能丢失未保存的照片与选区。')).toBeVisible();
  await page.getByText('留在这里').click();
  await expect(page).not.toHaveURL(/viewer=sample/);
  await expect(page.getByRole('button',{name:'开始观察'})).toBeEnabled();
  const header=page.locator('.ll-panel header');
  await page.waitForTimeout(300);
  const initial=(await header.boundingBox())!;
  await page.mouse.move(initial.x+110,initial.y+25);
  await page.mouse.down();
  await page.mouse.move(510,180,{steps:8});
  await page.mouse.up();
  expect((await header.boundingBox())!.x).toBeCloseTo(400,0);
});

test('灵灵 · 停止请求、手册模式、清空和恢复角色',async({page})=>{
  let count=0;
  let done!:()=>void;
  const gate=new Promise<void>(r=>done=r);
  await page.route('**/api/lingling/chat',async r=>{count++;await gate;await r.abort();});
  await page.addInitScript(()=>localStorage.setItem('gujian.lingling.v1',JSON.stringify({offline:false})));
  await page.goto('/?story=qinian');
  await open(page);
  await send(page,'斗拱为什么层层叠起？');
  await expect.poll(()=>count).toBe(1);
  await page.getByLabel('停止生成').click();
  await expect(page.locator('.ll-log')).toContainText('已停止生成');
  done();
  const options=page.getByLabel('助手选项');
  await options.click();
  await page.getByText('仅使用本地手册').click();
  await options.click();
  await send(page,'斗拱有什么用？');
  await expect(page.locator('.ll-text').last()).toContainText('传给柱子');
  expect(count).toBe(1);
  await send(page,'祈年殿今天几点开门，地铁哪站下？');
  await expect(page.locator('.ll-text').last()).toContainText('没找到足够依据');
  await expect(page.locator('.ll-text').last()).not.toContainText('五章');
  expect(count).toBe(1);
  await options.click();
  await page.getByText('清空对话').click();
  await page.getByText('确认清空本次对话').click();
  await expect(page.locator('.ll-text')).toHaveCount(0);
  await options.click();
  await page.getByText('隐藏角色，保留入口').click();
  await expect(page.locator('.ll-portrait')).toHaveCount(0);
  await open(page);
  await options.click();
  await page.getByText('显示角色').click();
  await expect(page.locator('.ll-dock .ll-headshot')).toBeVisible();
});
