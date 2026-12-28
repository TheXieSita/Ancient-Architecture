/* node scripts/check_workbench_tour.cjs
 * 离线检查生成文件。只打开已知的两个本地文件，拒绝页面的其他请求。
 * 使用前端已有 Playwright 和系统 Edge，不需要服务、用户资料或真实项目。
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {chromium} = require('../frontend/node_modules/playwright');
const root = path.join(__dirname, '..', 'work', 'round3');
const out = path.join(root,'tour-qa');
const tourFile = '工作台导览.html';
const reviewFile = 'UI整改前后对照.html';
const pages = ['home','desk','reading','story','replay','retake','archive','agents','settings','download','school','viewer'];
const sizes = {d:[1440,900],m:[390,844],h:[1024,768],t:[768,1024],s:[320,740],a:[1280,800],u:[390,844],n:[1366,800]};
const problems = [], otherRequests = [];
const report = {
  browser:'', files:{}, checkedTourViews:0, checkedPairs:0, layoutChecks:0,
  tested:[], otherRequests, problems,
};
const sum = bytes => createHash('sha256').update(bytes).digest('hex');
const shot = (page,name) => page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});

function checkPayload(name, review) {
  const source = fs.readFileSync(path.join(root,name));
  const html = source.toString('utf8');
  const payload = html.match(/<script id="folio" type="application\/json">([^]*?)<\/script>/);
  assert.ok(payload, '缺少内联数据');
  const data = JSON.parse(payload[1]);
  report.files[name]={bytes:source.length,sha256:sum(source),images:Object.keys(data.images).length};
  assert.ok(!html.match(/\[\[\/?(tour|review)\]\]|@@[A-Z]+@@/));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!html.match(/(?:https?:\/\/|[a-z]:\\|sk-[a-z0-9_-]{16,})/i));
  if (!review) {
    assert.ok(source.length<12000000,'工作台导览体积须低于 12 MB');
    assert.ok(!html.includes('整改') && !html.includes('before/'), '公开文件混入内部对照');
  }
  assert.deepEqual(data.pages.map(p=>p.key),pages);
  assert.deepEqual(Object.keys(data.views),review ? ['d','m'] : Object.keys(sizes));
  assert.equal(Object.keys(data.images).length,review?48:97);
  for (const [key,url] of Object.entries(data.images)) {
    const [edition,view,id] = key.split('/');
    assert.ok(edition==='after'||(review && edition==='before'));
    assert.ok(Object.hasOwn(data.views,view));
    assert.ok(pages.includes(id)||(!review && key==='after/m/question'));
    assert.ok(/^data:image\/(png|jpeg|webp);base64,/.test(url));
    if (view==='d'||view==='m') {
      const file = id==='question' ? 'question.png' : view+'-'+id+'.jpg';
      const bytes = Buffer.from(url.slice(url.indexOf(',')+1),'base64');
      assert.equal(sum(bytes),sum(fs.readFileSync(path.join(root,edition+'-ui',file))),key+' 不是原截图');
    }
  }
}

async function visit(browser, review, w=1440, h=900, mobile=false) {
  const file = pathToFileURL(path.join(root,review ? reviewFile : tourFile)).href;
  const ctx = await browser.newContext({
    viewport:{width:w,height:h},locale:'zh-CN',serviceWorkers:'block',offline:true,
    reducedMotion:'reduce',hasTouch:mobile,isMobile:mobile,deviceScaleFactor:1,
  });
  await ctx.route('**/*',route=>{
    const url=route.request().url();
    if (url===file || url.startsWith('data:')) return route.continue();
    otherRequests.push(new URL(url).protocol);
    return route.abort();
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror',err=>problems.push(err.message.slice(0,160)));
  page.on('console',msg=>{if(msg.type()==='error') problems.push(msg.text().slice(0,160))});
  await page.goto(file,{waitUntil:'load'});
  await page.locator('#current').evaluate(img=>img.decode());
  assert.equal(await page.locator('[data-page]').count(),12);
  assert.equal(await page.evaluate(()=>navigator.onLine), false);
  return page;
}

async function checkLayout(page) {
  const values = await page.evaluate(async()=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const rect=el=>el.getBoundingClientRect();
    const result=[];
    const controls=[...document.querySelectorAll('.tools button,.tools label,.turn button,.turn .mobile-note,.tools #sizeText,.heading button,.heading h2')]
      .filter(el=>rect(el).width>0 && rect(el).height>0);
    for (const [i,el] of controls.entries()) {
      const a=rect(el), name=el.id||el.innerText;
      if (a.x < -1 || a.right>innerWidth+1 || a.y < -1 || a.bottom>innerHeight+1) result.push(name+' 越界');
      for (const other of controls.slice(i+1)) {
        const b=rect(other);
        if (a.x<b.right-1 && a.right>b.x+1 && a.y<b.bottom-1 && a.bottom>b.y+1)
          result.push(name+' 与 '+(other.id||other.innerText)+' 重叠');
      }
    }
    const s=rect(document.getElementById('stage'));
    if (s.height<100 || s.width<280) result.push('截图区域过小');
    if (document.getElementById('fit').innerText==='100%') {
      const p=rect(document.getElementById('plate'));
      if (s.x>p.x+1 || s.y>p.y+1 || s.right<p.right-1 || s.bottom<p.bottom-1) result.push('全图越界');
    }
    if (document.documentElement.scrollWidth>innerWidth) result.push('横向溢出');
    if (document.querySelector('.layout').scrollHeight>innerHeight+1) result.push('纵向溢出');
    return {w:innerWidth,h:innerHeight,page:document.title,errors:result};
  });
  assert.deepEqual(values.errors,[],JSON.stringify(values));
  report.layoutChecks++;
}

async function checkPlate(page,id,view,review) {
  const result=await page.evaluate(async ({id,view,review})=>{
    const key=view+'/'+id;
    const checks=[];
    for (const [node,prefix] of review ? [['current','after/'],['earlier','before/']] : [['current','after/']]) {
      const img=document.getElementById(node);
      await img.decode();
      checks.push({match:img.src===images[prefix+key],size:[img.naturalWidth,img.naturalHeight]});
    }
    return {checks,active:document.querySelector('[aria-current=page]').dataset.page};
  },{id,view,review});
  assert.equal(result.active,id);
  for (const c of result.checks) {
    assert.ok(c.match,view+' '+id+' 对应图错误');
    assert.deepEqual(c.size,sizes[view]);
  }
}

async function inspectPlates(page,review) {
  for (const view of review ? ['d','m'] : Object.keys(sizes)) {
    if (view==='d'||view==='m') await page.locator('[data-view='+view+']').click();
    else await page.selectOption('#more',view);
    for (const id of pages) {
      await page.locator('[data-page='+id+']').click();
      await checkPlate(page,id,view,review);
      if (review) {
        await page.locator('[data-side=old]').click();
        assert.ok(await page.isVisible('#earlier') && !await page.isVisible('#current'));
        await page.locator('[data-side=new]').click();
        assert.ok(!await page.isVisible('#earlier') && await page.isVisible('#current'));
        report.checkedPairs++;
      } else report.checkedTourViews++;
    }
  }
}

async function exerciseTour(page) {
  await page.locator('[data-view=d]').click();
  await page.keyboard.press('Home');
  await checkPlate(page,'home','d',false);
  await shot(page,'tour-desktop');
  await page.click('#detail');
  await checkPlate(page,'story','d',false);
  await page.keyboard.press('ArrowRight');
  await checkPlate(page,'replay','d',false);
  await page.click('#detail');
  await page.locator('#near[open] img').evaluate(el=>el.decode());
  await shot(page,'tour-near');
  await page.keyboard.press('Escape');
  await page.keyboard.press('PageDown');
  await page.click('#detail');
  await page.locator('#proof[open] img').evaluate(el=>el.decode());
  await shot(page,'tour-proof');
  await page.keyboard.press('Escape');
  await page.keyboard.press('PageUp');
  await page.keyboard.press('ArrowLeft');
  await checkPlate(page,'story','d',false);
  await page.click('#detail');
  await checkPlate(page,'retake','d',false);
  await shot(page,'tour-retake');
  await page.keyboard.press('End');
  await checkPlate(page,'viewer','d',false);
  await page.click('#next');
  await checkPlate(page,'home','d',false);
  await page.keyboard.press('?');
  assert.ok(await page.isVisible('#help[open]'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  assert.ok(!await page.isVisible('.desk'));
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('.desk'));
  await page.selectOption('#more','n');
  await checkPlate(page,'home','n',false);
  await shot(page,'tour-night');
  await page.click('#plate');
  assert.equal(await page.textContent('#fit'),'200%');
  const x=async()=>Math.round((await page.locator('#plate').boundingBox()).x);
  const before=await x();
  await page.mouse.move(700,300);
  await page.mouse.down();
  await page.mouse.move(620,340,{steps:4});
  await page.mouse.up();
  assert.equal(before-await x(),80);
  await page.keyboard.press('ArrowLeft');
  assert.equal(before,await x());
  await page.keyboard.press('0');
  await page.keyboard.press('+');
  assert.equal(await page.textContent('#fit'),'150%');
  await page.keyboard.press('-');
  assert.equal(await page.textContent('#fit'),'100%');
  await page.click('#moreZoom');
  await page.click('#less');
  assert.equal(await page.textContent('#fit'),'100%');
  report.tested.push('章节与详情','键盘翻页','大图与帮助','鼠标缩放和拖动');
}

async function exerciseReview(page) {
  await page.click('[data-page=retake]');
  await page.click('[data-side=split]');
  assert.ok(await page.isVisible('#divider'));
  await shot(page,'review-mobile-plates');
  await page.click('[data-view=d]');
  const r=await page.locator('#plate').boundingBox();
  const drag=async(y,ratio)=>{
    await page.mouse.move(r.x+r.width*.5,y);
    await page.mouse.down();
    await page.mouse.move(r.x+r.width*ratio,y,{steps:6});
    await page.mouse.up();
    const value=Number(await page.inputValue('#divider'));
    assert.ok(Math.abs(value-100*ratio)<2,'分界线位置为 '+value);
  };
  await drag(r.y+r.height*.5,.67);
  await shot(page,'review-split');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.inputValue('#divider'),'68');
  await page.click('[data-side=split]');
  await drag(r.y+75,.25);
  await page.click('#moreZoom');
  assert.equal(await page.inputValue('#divider'),'25');
  await page.keyboard.press('b');
  assert.ok(await page.isVisible('#earlier')&&!await page.isVisible('#current'));
  await page.keyboard.press('b');
  assert.ok(await page.isVisible('#current')&&!await page.isVisible('#earlier'));
  await page.keyboard.press('c');
  assert.ok(await page.isVisible('#curtain'));
  await page.keyboard.press('c');
  await page.click('#fit');
  report.tested.push('同尺寸前后切换','拖动滑块与分界线','键盘比较');
}

async function checkSizes(page,review) {
  for (const [width,height] of [[1920,1080],[1440,900],[1366,768],[1280,720],[1050,680],[1024,768],[900,580],
    [844,390],[816,900],[768,1024],[691,840],[690,720],[600,360],[414,896],[390,844],[360,640],[320,740],[320,568]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press('Home');
    await page.click('[data-view='+(width<600?'m':'d')+']');
    await checkLayout(page);
    if (width===1280||width===320) await shot(page,(review?'review-':'tour-')+width+'x'+height);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await checkLayout(page);
    if (width===844) {
      await page.click('#readCaption');
      assert.ok((await page.textContent('#captionText')).includes('模拟') || (await page.textContent('#captionTitle')).includes('模拟'));
      await page.keyboard.press('Escape');
      await shot(page,(review?'review':'tour')+'-landscape');
    }
    await page.keyboard.press('End');
    await checkLayout(page);
  }
}

async function touch(page,review) {
  await checkPlate(page,'home','m',review);
  await shot(page,review?'review-mobile':'tour-mobile');
  await page.tap('#openRail');
  await page.waitForSelector('#drawer[open]');
  assert.ok(await page.locator('#list').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'390 × 844 抽屉应完整显示所有页');
  if(!review) await shot(page,'tour-drawer');
  await page.tap('[data-page=retake]');
  await checkPlate(page,'retake','m',review);
  if (!review) {
    await page.tap('#detail');
    await page.locator('#proof[open] img').evaluate(el=>el.decode());
    await shot(page,'tour-mobile-proof');
    await page.tap('#proof [data-close]');
  } else {
    await page.tap('[data-side=split]');
    await shot(page,'review-touch-split');
    await page.tap('[data-side=new]');
  }
  await page.tap('#plate');
  assert.equal(await page.textContent('#fit'),'200%');
  await page.tap('#fit');
  const session=await page.context().newCDPSession(page);
  const contacts=(type,coords)=>session.send('Input.dispatchTouchEvent',{
    type,touchPoints:coords.map(([x,y],id)=>({x,y,id})),
  });
  await contacts('touchStart',[[240,330]]);
  await contacts('touchMove',[[150,330]]);
  await contacts('touchEnd',[]);
  await checkPlate(page,'archive','m',review);
  await contacts('touchStart',[[155,310],[235,310]]);
  await contacts('touchMove',[[115,310],[275,310]]);
  await contacts('touchEnd',[]);
  assert.equal(await page.textContent('#fit'),'200%');
  await page.tap('#expand');
  await checkLayout(page);
  await page.tap('#expand');
  report.tested.push((review?'内部对照':'工作台导览')+'触屏目录、轻扫、点按与双指缩放');
}

async function main() {
  fs.mkdirSync(out,{recursive:true});
  checkPayload(tourFile,false);
  checkPayload(reviewFile,true);
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  try {
    report.browser='Microsoft Edge '+browser.version();
    for (const review of [false,true]) {
      const page=await visit(browser,review);
      await inspectPlates(page,review);
      if (review) await exerciseReview(page); else await exerciseTour(page);
      await checkSizes(page,review);
      await page.context().close();
      const phone=await visit(browser,review,390,844,true);
      await touch(phone,review);
      await phone.context().close();
    }
    const tablet=await visit(browser,false,768,1024,true);
    await checkPlate(tablet,'home','t',false);
    await shot(tablet,'tour-tablet');
    await tablet.context().close();
    assert.deepEqual(problems,[]);
    assert.deepEqual(otherRequests,[]);
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error);process.exitCode=1});
