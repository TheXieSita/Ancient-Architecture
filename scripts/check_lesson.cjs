// Installed Edge, disconnected browser context, only the two public example records.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const {inputs}=require('./render_lesson.cjs');

const root=path.resolve(__dirname,'..');
const file=path.resolve(process.argv[2] || path.join(root,'work/round3/祈年殿找错课.html'));
const shots=process.argv[3]&&path.resolve(process.argv[3]);
const url=pathToFileURL(file).href;
const hash=src=>createHash('sha256').update(src).digest('hex');
const raw=name=>fs.readFile(path.join(root,'frontend/public/examples/retake',name));
const button=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
const select=(page,text)=>page.getByRole('radio',{name:text});
function report(e){console.error(e);process.exitCode=1;}
async function download(page,trigger){
  const [item]=await Promise.all([page.waitForEvent('download'),trigger.click()]);
  const parts=[];
  for await(const chunk of await item.createReadStream())parts.push(chunk);
  return [item.suggestedFilename(),Buffer.concat(parts)];
}
async function checkPage(page,stage,view){
  const layout=await page.evaluate(async()=>{
    const images=[...document.images];
    await Promise.all(images.map(image=>image.decode()));
    const links=[...document.links];
    const active=document.querySelector('[aria-current=step]');
    const chapter=active.getBoundingClientRect();
    const rail=active.parentElement.getBoundingClientRect();
    return {
      wide:document.documentElement.scrollWidth-window.innerWidth,
      local:links.every(a=>a.href.startsWith('blob:'))&&images.every(i=>i.src.startsWith('blob:')&&i.naturalWidth>0),
      visible:chapter.left>=rail.left-1&&chapter.right<=rail.right+1,
      note:active.textContent,
    };
  });
  assert.equal(layout.wide,0,JSON.stringify({view,stage,...layout}));
  assert.equal(layout.local,true);
  assert.equal(layout.visible,true,JSON.stringify({view,stage,...layout}));
  if(shots)await page.screenshot({path:path.join(shots,view+'-'+stage+'.jpg'),quality:87});
}
async function run(){
  const built=await fs.readFile(file,'utf8');
  const payload=built.match(/<script id="lesson-files" type="application\/json">([^<]+)<\/script>/)[1];
  const data=JSON.parse(payload);
  assert.deepEqual(Object.keys(data).sort(),Object.keys(inputs).map(k=>'/examples/'+k).sort());
  for(const [name,expected] of Object.entries(inputs)){
    const actual=Buffer.from(data['/examples/'+name],'base64');
    assert.equal(hash(name.endsWith('.json')?actual.toString('utf8').replaceAll('\r\n','\n'):actual),expected);
  }
  const clear=JSON.parse(await raw('retake-clear.json')),blur=JSON.parse(await raw('retake-blur.json'));
  if(shots)await fs.mkdir(shots,{recursive:true});
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  const issues=[];
  try {
    const views=[[1366,800],[390,844],[320,640],[844,390],[768,1024],[1440,900]];
    for(const [width,height] of views){
      const touch=width<1000;
      const context=await browser.newContext({offline:true,serviceWorkers:'block',hasTouch:touch,isMobile:touch,
        viewport:{width,height},locale:'zh-CN',acceptDownloads:true,reducedMotion:'reduce'});
      context.setDefaultTimeout(5500);
      context.on('request',r=>{if(r.method()!=='GET'||(r.url()!==url&&!r.url().startsWith('blob:')))issues.push(r.method()+' '+r.url().slice(0,80));});
      context.on('page',p=>{
        p.on('pageerror',e=>issues.push(e.message));
        p.on('console',m=>{if(m.type()==='error')issues.push(m.text().slice(0,140));});
      });
      await context.route(/^https?:/i,r=>r.abort());
      const page=await context.newPage();
      const action=async el=>touch?el.tap():el.click();
      await page.goto(url);
      await expect(page.locator('.story-overview-grid')).toBeVisible();
      await expect(page.getByText(/人为覆上灰块/)).toHaveCount(0);
      await expect(button(page,/对照找误判/)).toBeDisabled();
      await expect(button(page,/揭晓人工校注/)).toBeDisabled();
      await expect(page.locator('.lesson-archive,.lesson-record')).toHaveCount(0);
      await checkPage(page,'intro',width);
      await action(button(page,'查看远景局部'));
      const dialog=page.locator('dialog[open]');
      await expect(dialog).toBeVisible();
      await expect(button(dialog,'补图选区')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await action(button(page,/认识好了，去看初图局部/));
      const crop=page.getByAltText('祈年殿初图选区裁剪');
      await expect(crop).toHaveJSProperty('naturalWidth',519);
      await expect(button(page,'确认我的判断')).toBeDisabled();
      await checkPage(page,'initial',width);
      const wrong=width===320||width===1440;
      await action(select(page,wrong?/三个字都能读出/:/匾面被遮住/));
      await action(button(page,'确认我的判断'));
      await expect(page.getByText(/人为添加的模拟遮挡/)).toBeVisible();
      await action(button(page,/进入双图对照/));
      await expect(button(page,/提交判断，揭晓人工校注/)).toBeDisabled();
      await expect(page.getByText('原文逐字比对结果')).toHaveCount(0);
      await expect(page.getByAltText('补图局部裁剪')).toHaveJSProperty('naturalWidth',1070);
      await checkPage(page,'compare',width);
      if(width<720){
        const active=page.getByRole('tab',{name:'补图选区'});
        await active.focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByRole('tab',{name:'初图选区'})).toHaveAttribute('aria-selected','true');
        await action(button(page,'并排看'));
      }
      await action(button(page,'整图选区'));
      const lefts=await page.locator('.story-photo-card .story-box').evaluateAll(nodes=>nodes.map(n=>parseFloat(n.style.left)));
      assert.deepEqual(lefts,[41.5,37.5]);
      await action(button(page,'局部裁剪'));
      await action(button(page,'放大细看').first());
      await action(button(dialog,'放大'));
      await expect(dialog.getByText('200%')).toBeVisible();
      await action(button(dialog,'补图选区'));
      await action(button(dialog,'整图选区'));
      await expect(dialog.locator('.story-box')).toHaveCount(1);
      await checkPage(page,'zoom',width);
      await action(button(dialog,'关闭'));
      await expect(dialog).toHaveCount(0);
      await action(button(page,'只看补图原话'));
      await expect(page.locator('.story-quote-grid blockquote').first()).toHaveText(clear.retake_calls[0][1].response.changes.F1.judgment);
      await action(button(page,'全部对照'));
      await expect(page.locator('.story-quote-grid blockquote').first()).toHaveText(clear.survey.calls[0].response.facts[0]);
      const review=page.locator('.story-recheck');
      if(width<=760){
        await action(review.locator('summary'));
        await expect(review.locator('img')).toHaveCount(2);
      }else await expect(review).toBeHidden();
      await action(select(page,wrong?/当成了两块不同/:/模型却沿用初图/));
      await action(button(page,/提交判断，揭晓人工校注/));
      await expect(page.getByText('原文逐字比对结果')).toBeVisible();
      await expect(page.locator('.reveal-column.model-col')).toContainText(clear.retake_calls[0][1].response.changes.F1.evidence);
      await expect(page.locator('.reveal-column.human-col')).toContainText('逐字完全相同');
      await checkPage(page,'reveal',width);
      await action(button(page,'技术档案'));
      await expect(dialog.locator('.lesson-call')).toHaveCount(6);
      await action(dialog.locator('.lesson-call button').last());
      await expect(dialog.locator('pre')).toContainText(blur.retake_calls[2][0].id);
      await expect(dialog.locator('.lesson-call').last().locator('p').last()).toHaveText(blur.retake_calls[2][0].error);
      await checkPage(page,'archive',width);
      if(width===1366)for(const pathName of ['retake-clear.json','retake-blur.json']){
        const [name,content]=await download(page,dialog.getByRole('link',{name:'下载 '+pathName}));
        assert.equal(name,pathName);assert.equal(hash(content),hash(await raw(pathName)));
      }
      await action(button(dialog,'关闭'));
      if(wrong){
        await action(button(page,'回到双图对照'));
        await action(select(page,/模型却沿用初图/));
        await action(button(page,/提交判断，揭晓人工校注/));
      }
      await action(button(page,'带走一条保护原则'));
      await expect(page.locator('.story-lesson')).toContainText('要能回到一处证据');
      await expect(button(page,'提交追问')).toBeDisabled();
      await checkPage(page,'lesson',width);
      await action(select(page,width===1440?/看不清字，说明/:/字迹模糊/));
      await action(button(page,'提交追问'));
      await expect(page.locator('.lesson-answer blockquote').first()).toHaveText(blur.follow.versions[2].items[0].judgment);
      await expect(page.locator('.lesson-answer blockquote').last()).toHaveText(blur.retake_calls[2][0].error);
      await page.locator('.lesson-extra').evaluate(e=>scrollBy({top:e.getBoundingClientRect().top-65,behavior:'instant'}));
      await checkPage(page,'extra',width);
      if([1366,320].includes(width)){
        const [name,bytes]=await download(page,button(page,'保存个人练习单 JSON'));
        assert.equal(name,'祈年殿-个人练习单.json');
        const r=JSON.parse(bytes.toString('utf8'));
        assert.equal(r.type,'gujian-local-lesson-v1');
        assert.deepEqual(r.answers.map(q=>q.match),[!wrong,!wrong,true]);
        assert.deepEqual(r.source,[hash(await raw('retake-clear.json')),hash(await raw('retake-blur.json'))]);
        assert.ok(!/data:image|blob:|file:|http:|[a-z]:[\\/]/i.test(bytes.toString('utf8')));
      }
      if([1366,1440].includes(width)){
        await page.emulateMedia({media:'print'});
        await expect(page.locator('.lesson-print')).toBeVisible();
        await expect(page.locator('.app-main')).toBeHidden();
        const pdf=await page.pdf({format:'A4',preferCSSPageSize:true,printBackground:true});
        assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)??[]).length,1);
        if(shots)await fs.writeFile(path.join(shots,wrong?'lesson-revisit.pdf':'lesson-print.pdf'),pdf);
        await page.emulateMedia({media:'screen'});
      }
      if(width===1366){
        const [picture]=await Promise.all([context.waitForEvent('page'),page.getByRole('link',{name:'看模糊整图'}).click()]);
        await expect(picture.locator('img')).toHaveJSProperty('naturalWidth',3888);
        await picture.close();
      }
      page.once('dialog',d=>d.accept());
      await action(button(page,'重新练习'));
      await expect(button(page,/对照找误判/)).toBeDisabled();
      await expect(page.locator('.lesson-record')).toHaveCount(0);
      if(width===390) {
        await page.reload();
        await expect(page.locator('.story-overview-grid')).toBeVisible();
        await expect(button(page,/保护启示/)).toBeDisabled();
      }
      if(width===1366){
        const change=payload.replace('wide.jpg','wild.jpg');
        assert.notEqual(change,payload);
        const test=await context.newPage();
        await test.setContent(built.replace(payload,change));
        await expect(test.getByRole('alert')).toContainText('校验失败');
        await expect(test.locator('.story-stage')).toHaveCount(0);
      }
      assert.deepEqual(issues,[]);
      await context.close();
      console.log(width,height,touch?'触摸':'鼠标','已核对五章与追问');
    }
    assert.deepEqual(issues,[]);
    console.log('离线课堂通过，含双图、校注、六次调用、原始 JSON、个人练习单与损坏资料，未发生联网请求。');
  } finally {await browser.close();}
}
run().catch(report);
