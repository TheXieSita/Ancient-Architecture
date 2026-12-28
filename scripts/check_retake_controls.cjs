// Keyboard, touch and drag checks on the actual distribution file, no HTTP origin.
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const root=path.join(__dirname,'..');
const file=path.resolve(process.argv[2]||path.join(root,'work/round3/我的复拍任务.html'));
const folder=process.env.GUJIAN_CONTROL_SHOTS;
const button=(panel,name)=>panel.getByRole('button',{name,exact:true});
const box=(panel,name)=>panel.getByRole('group',{name,exact:true});
const sizes=[[1366,900],[390,844],[320,740],[360,800],[375,812],[430,915],[768,1024],[844,390],[1024,768],[1440,900]];
async function capture(page,el,width,stage,align='nearest'){
  if(el)await el.evaluate((node,block)=>node.scrollIntoView({block}),align);
  await page.evaluate(async()=>{
    await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity)
      .map(a=>a.finished.catch(()=>{})));
    await document.fonts.ready;
  });
  const actual=await page.evaluate(()=>{
    const panel=document.querySelector('dialog[open]')||document.querySelector('.new-match')||document.querySelector('.start-grid');
    const controls=Array.from(panel.querySelectorAll('button,select,input,.match-file,summary')).filter(node=>node.getClientRects().length);
    const short=controls.filter(node=>node.getBoundingClientRect().height<43.5).map(node=>node.innerText||node.tagName);
    const clipped=controls.filter(node=>node.getBoundingClientRect().right>innerWidth+.5||node.getBoundingClientRect().left<-.5)
      .map(n=>n.innerText||n.tagName);
    return {overflow:document.documentElement.scrollWidth-innerWidth,short,clipped,count:controls.length};
  });
  assert.equal(actual.overflow,0,width+' '+stage+' page overflow');
  assert.deepEqual(actual.short,[],width+' '+stage+' undersized');
  assert.deepEqual(actual.clipped,[],width+' '+stage+' clipped');
  if(folder&&[1366,390,320,844].includes(width)){
    await fs.mkdir(folder,{recursive:true});
    await page.screenshot({path:path.join(folder,stage+'-'+width+'.png')});
  }
  return actual.count;
}
async function one(browser,[width,height]){
  const errors=[];
  const touch=width<1000,reduce=width===360||width===844;
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,offline:true,serviceWorkers:'block',
    locale:'zh-CN',reducedMotion:reduce?'reduce':'no-preference',colorScheme:width===430?'dark':'light'});
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,130));});
    page.on('request',r=>{if(!/^(file:|blob:|data:)/.test(r.url()))errors.push(r.url().slice(0,99));});
    const hit=async loc=>touch?loc.tap():loc.click();
    await page.goto(pathToFileURL(file).href);
    await expect(button(page,'选择主照片')).toBeVisible();
    let controls=await capture(page,null,width,'welcome');
    await hit(button(page,'用祈年殿照片试试找位'));
    const panel=page.locator('.new-match'),progress=panel.locator('[aria-current=step]');
    await expect(progress).toContainText('选补图');
    await panel.locator('select').selectOption('1');
    controls+=await capture(page,panel,width,'choose','start');
    if(width===1366){
      // Drop one public teaching image without submitting a file anywhere.
      const transfer=await page.evaluateHandle(()=>{
        const dt=new DataTransfer(), bytes=Uint8Array.from(atob(document.getElementById('public-wide').content.textContent),x=>x.charCodeAt(0));
        dt.items.add(new File([bytes],'authorized-example.jpg',{type:'image/jpeg'}));return dt;
      });
      const zone=panel.locator('.match-toolbar');
      await zone.dispatchEvent('dragover',{dataTransfer:transfer});
      await expect(zone.locator('.upload-target')).toBeVisible();
      await zone.dispatchEvent('drop',{dataTransfer:transfer});
      await transfer.dispose();
      await expect(progress).toContainText('找位置');
      await hit(button(panel,'移除补图'));
      await expect(progress).toContainText('选补图');
    }
    await hit(button(panel,'使用示例远景'));
    await expect(progress).toContainText('找位置');
    const tools=panel.locator('.locate-help');
    const decision=box(panel,'同一处确认');
    const current=decision.getByRole('button',{pressed:true});
    await expect(current).toHaveCount(0);
    const toggle=button(panel,'微调位置');
    const coords=panel.getByLabel('补图左');
    await expect(toggle).toHaveAttribute('aria-expanded',String(width>=921));
    if(width<921)await hit(toggle);
    await expect(coords).toBeVisible();
    await hit(toggle);await expect(coords).toBeHidden();
    await hit(toggle);
    await expect(coords).toBeVisible();
    await hit(button(tools,'参照其他选区'));
    const trial=button(tools,'试填候选 1');
    await expect(trial).toBeVisible({timeout:40000});
    await expect(current).toHaveCount(0);await expect(coords).toHaveValue('');
    await expect(button(decision,'同一处')).toBeDisabled();
    const inspector=panel.locator('.match-inspector');
    controls+=await capture(page,width>900?panel:inspector,width,'candidate','start');
    if(touch)await trial.tap();else await trial.press('Enter');
    await expect(progress).toContainText('作判断');
    if(!touch)await expect(decision.locator('legend')).toBeFocused();
    const zoom=button(panel,'放大对照');
    await hit(zoom);
    const modal=page.getByRole('dialog',{name:'放大对照两个选区'});
    await expect(modal).toBeVisible();
    await expect(modal.locator('img')).toHaveCount(2);
    assert.ok(await modal.locator('img').evaluateAll(async imgs=>{
      await Promise.all(imgs.map(img=>img.decode()));
      return imgs.every(img=>img.naturalWidth&&getComputedStyle(img).objectFit==='contain');
    }));
    controls+=await capture(page,null,width,'compare');
    await hit(button(modal,'预览原尺寸'));
    await expect(button(modal,'适合窗口')).toHaveAttribute('aria-pressed','true');
    if(touch)await hit(button(modal,'关闭放大对照'));else await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(zoom).toBeFocused();
    const same=button(decision,'同一处'),other=button(decision,'不同处'),unknown=button(decision,'无法确认');
    await same.press('ArrowRight');await expect(other).toBeFocused();
    await expect(current).toHaveCount(0);
    await other.press('End');await expect(unknown).toBeFocused();
    await unknown.press('Home');await expect(same).toBeFocused();
    if(touch)await same.tap();else await same.press('Space');
    await expect(progress).toContainText('存记录');
    await expect(panel.locator('.match-result')).toContainText('局部画质对照');
    controls+=await capture(page,width>900?panel:decision,width,'verdict','center');
    await hit(unknown);await hit(other);
    await expect(current).toHaveText('不同处');
    await expect(panel.locator('.match-result')).toContainText('跳过画质比较');
    if(reduce)assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    await hit(other);await expect(current).toHaveCount(0);
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await hit(same);await expect(button(panel,'保存位置核对记录')).toBeEnabled();
    await coords.fill('1400');await expect(current).toHaveCount(0);
    await panel.locator('select').selectOption('2');
    await expect(coords).toHaveValue('');
    await expect(zoom).toHaveCount(0);
    await expect(panel.locator('.locate-grid')).toHaveCount(0);
    await expect(progress).toContainText('找位置');
    if(width===390||width===1366){
      // A rejected replacement cannot cross-link old candidates or a verdict.
      await panel.getByLabel('选取本机补拍照片').setInputFiles({name:'bad.jpg',mimeType:'image/jpeg',buffer:Buffer.from('bad')});
      await expect(panel.getByRole('alert')).toBeVisible();
      await expect(tools).toHaveCount(0);
      await expect(progress).toContainText('选补图');
    }
    assert.deepEqual(errors,[]);
    console.log(width+' × '+height,controls,'visible controls checked',touch?'touch':'keyboard',reduce?'reduce':'motion');
  }finally{await context.close();}
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--disable-background-networking'],
    ...(process.env.GUJIAN_BROWSER==='headless-shell'?{}:{channel:'msedge'})});
  try{for(const size of sizes)await one(browser,size);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
