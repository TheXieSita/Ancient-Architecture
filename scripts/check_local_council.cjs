// Started only by check_local_council.py --infer in an empty, isolated classroom.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('../frontend/node_modules/playwright');

async function check() {
  const {BASE_URL: base, GUJIAN_UI_SINK: sink, GUJIAN_TEST_OUTPUT: output} = process.env;
  assert.equal(process.env.GUJIAN_E2E_ISOLATED, '1');
  assert.equal(process.env.GUJIAN_TEST_LOCAL_COUNCIL, '1');
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(sink, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({
    ...(process.env.GUJIAN_BROWSER === 'headless-shell' ? {} : {channel:'msedge'}),
    headless:true, args:['--disable-background-networking'],
    proxy:{server:sink, bypass:'127.0.0.1,localhost'},
  });
  const errors = [], starts = [];
  let page;
  try {
    const context = await browser.newContext({
      viewport:{width:1366,height:860}, serviceWorkers:'block',
    });
    await context.route('**/*', async route => {
      const req = route.request();
      const endpoint = new URL(req.url());
      if(endpoint.origin!==base) {
        errors.push(endpoint.protocol);
        return route.abort();
      }
      if(req.method()==='POST' && /\/consultations$/.test(endpoint.pathname)) {
        errors.push('unexpected service-backed model request');
        return route.abort();
      }
      if(req.method()==='POST' && endpoint.pathname.endsWith('/consultations/local')) {
        starts.push(req.postDataJSON());
      }
      return route.continue();
    });
    page = await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const press=async name=>button(name).click();
    const snap=async name=>page.screenshot({path:path.join(output,name+'.png'), animations:'disabled'});
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const act=async title=>{
      await press(title+'选择行动');
      await page.locator('.school-selected').getByRole('button',{name:'执行'}).click();
      await press('确认执行');
      await page.getByRole('dialog').waitFor({state:'hidden'});
    };
    await page.goto(base+'/?scene=tingyu');
    await press('专家会商');
    await press('本机会商');
    assert.equal(await button('发起本机会商').count(),0);
    await snap('pending');
    await press('查看局部调查');
    await act('局部调查');
    await page.locator('.pin-roof').click();
    await act('临时防护');
    const reserve=async n=>{
      await press('比较方案');
      await page.getByLabel('应急预算金额').fill(String(n));
      await press('应用约束');
      await page.locator('.tingyu-metrics').getByText('应急预留 ¥'+n.toLocaleString('en-US')).waitFor();
      await press('返回现场');
      await press('专家会商');
    };
    await reserve(55001);
    await page.locator('.local-discussion').getByText(/还差 ¥1。/).waitFor();
    assert.equal(await button('发起本机会商').count(),0);
    await snap('gap');
    await reserve(12750);
    const ledger=page.locator('.tingyu-metrics');
    const original=await ledger.innerText();
    assert.deepEqual(starts,[]);
    const launch=async()=>{
      const started=page.waitForResponse(r=>r.url().endsWith('/consultations/local'));
      await press('发起本机会商');
      const reply=await started;
      assert.equal(reply.status(),200);
      const body=await reply.json();
      assert.equal(body.mode,'local');
      return body;
    };
    const initial=await launch();
    await page.locator('.school-tray .loading').filter({hasText:/勘察员/}).waitFor();
    await page.reload();
    await button('停止本次会商').waitFor();
    await page.getByRole('timer').filter({hasText:/已用 [1-9]/}).waitFor();
    await snap('running');
    await press('停止本次会商');
    await page.getByRole('alert').filter({hasText:/已停止/}).waitFor();
    assert.equal(await ledger.innerText(),original);
    assert.equal(await button('本机会商').getAttribute('aria-pressed'),'true');
    const result=await launch();
    assert.notEqual(result.id,initial.id);
    assert.deepEqual(starts,[{revision:4},{revision:4}]);
    await button('核对方案与费用').waitFor({timeout:118000});
    assert.equal(await ledger.innerText(),original);
    assert.equal(await page.locator('.school-tray .expert-card .opinion').count(),4);
    const table=page.locator('.local-outcomes');
    for(const value of ['¥17,250','¥42,250','10 件','8 件','24 天','19 天']) {
      await table.getByText(value,{exact:true}).waitFor();
    }
    const receipt=page.locator('.school-tray .local-log');
    const phrase=await page.locator('.local-discussion blockquote p').innerText();
    await fits();
    await snap('result');
    await receipt.locator('summary').click();
    const turns=await receipt.locator('li').count();
    assert.ok(turns>=7);
    await receipt.scrollIntoViewIfNeeded();
    await snap('turns');
    await receipt.locator('summary').click();
    await press('核对方案与费用');
    assert.equal(await page.locator('.local-source').count(),2);
    for(const value of ['¥17,250','¥42,250']) {
      await page.locator('.plan-numbers').getByText(value,{exact:true}).waitFor();
    }
    await snap('plans');
    await page.locator('.plan-foot button').first().click();
    await page.getByRole('dialog',{name:'确认行动'}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    assert.equal(await ledger.innerText(),original);
    await page.reload();
    await button('核对方案与费用').waitFor();
    assert.equal(await page.locator('.local-discussion blockquote p').innerText(),phrase);
    for(const width of [390,320,768]) {
      await page.setViewportSize({width,height:844});
      await page.emulateMedia({reducedMotion:width===320?'reduce':'no-preference'});
      await page.locator('.school-panel').evaluate(el=>el.scrollIntoView({block:'start'}));
      await fits();
      await snap('mobile-'+width);
      await receipt.locator('summary').click();
      await fits();
      await receipt.locator('summary').click();
    }
    await page.getByRole('button',{name:/决策档案/}).click();
    const archive=page.locator('summary').filter({hasText:'本机会商 · Qwen3-VL-2B'});
    await archive.click();
    await page.locator('.saved-council .local-log:visible').waitFor();
    assert.equal(await page.locator('.saved-council:visible').getByText('追问 · '+phrase,{exact:true}).count()>0,true);
    await fits();
    const response=await page.request.get(base+'/api/sessions/'+result.sid+'/export');
    const saved=await response.json();
    assert.equal(saved.state.revision,4);
    assert.equal(saved.state.reserve,12750);
    assert.deepEqual(saved.state.done,['survey','protect']);
    assert.equal(saved.consultations.length,2);
    assert.equal(saved.consultations[0].status,'cancelled');
    assert.equal(saved.consultations[0].mode,'local');
    const complete=saved.consultations[1];
    assert.equal(complete.id,result.id);
    assert.equal(complete.local_receipt.turns.length,turns);
    assert.equal(complete.opinions.at(-1).questions[0],phrase);
    assert.equal(starts.length,2);
    assert.deepEqual(errors,[]);
    delete complete.id;
    const record={scenario:saved.scenario_version,actions:saved.state.done,
      reserves:[55001,saved.state.reserve],result:complete};
    await fs.writeFile(path.join(output,'record.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
    console.log('本机实测完成，已核对未调查、差一元、取消、重开、两案预演与决策记录。',phrase);
  } catch(error) {
    if(page) {
      const alert=await page.getByRole('alert').allTextContents();
      if(alert.length)console.error(alert);
      await page.screenshot({path:path.join(output,'error.png')});
      const cancel=page.getByRole('button',{name:'停止本次会商',exact:true});
      if(await cancel.isVisible()) {
        await cancel.click();
        await cancel.waitFor({state:'hidden'});
      }
    }
    throw error;
  } finally { await browser.close(); }
}
check().catch(err=>{console.error(err);process.exitCode=1;});
