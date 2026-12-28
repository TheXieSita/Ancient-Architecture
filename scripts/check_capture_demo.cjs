// Run with an installed Edge. No server or provider required.
const {chromium}=require('../frontend/node_modules/playwright'), {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({...(process.env.GUJIAN_BROWSER==="headless-shell"?{}:{channel:"msedge"}),headless:true,args:['--disable-background-networking']});
const url=pathToFileURL(path.resolve(process.argv[2] || path.join(__dirname,'../work/round3/补拍自检.html'))).href;
const err=[];
const capture = process.env.GUJIAN_TEST_SCREENSHOTS;
const table = require('../docs/capture-quality.json');
const captions = {reference:"原样参考", blur:"模糊", dark:"偏暗", bright:"偏亮", uncertain:"拒判"};
try{
for(const width of [1366,390,320,768]){
const page=await browser.newPage({offline:true,viewport:{width,height:870},reducedMotion:width===320?'reduce':'no-preference'});
page.on('pageerror',e=>err.push(e.message));
page.on('request',r=>{if(/^https?:/i.test(r.url()))err.push(r.url())});
page.on('console',e=>{if(e.type()==='error')err.push(e.text())});
page.setDefaultTimeout(3000);
await page.goto(url);
await page.waitForSelector('[data-label=reference]');
if(width===320){
  assert.ok(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches));
  assert.equal(await page.locator('#choose').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
}
if(capture) await page.screenshot({path:path.resolve(capture,'demo-'+width+'.png'),fullPage:true});
let delta=0;
for(const button of await page.locator('nav button').all()){
 const key=await button.getAttribute('data-key');
 await button.click();
 await page.locator('[data-key="'+key+'"][aria-pressed=true]').waitFor();
 const check=await page.evaluate(key=>{const c=data.plates.find(i=>i.key===key);return [document.documentElement.scrollWidth<=innerWidth,c.expected===document.querySelector('#result').dataset.label,Math.abs(c.score-Number(document.querySelector('#result').dataset.score))]},key);
 assert.equal(check[0]&&check[1],true);
 delta=Math.max(delta,check[2]);
}
assert.ok(delta<1e-6);
await page.locator('details:last-of-type > summary').last().click();
const buttons = page.locator('#proof-board button');
assert.equal(await buttons.count(),24);
assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('button, summary, select'))
  .filter(el=>el.checkVisibility() && (el.offsetWidth<44 || el.offsetHeight<44))
  .map(el=>el.id||el.textContent)),[]);
if(capture) await page.locator('.proof').screenshot({path:path.resolve(capture,'tiles-'+width+'.png')});
for (const [i,id] of ['holdout','mild_stress'].entries()){
  await page.locator('#proof-level').selectOption(String(i));
  for(const target of table.labels){
    await page.locator('#proof-target').selectOption(target);
    const rows = table[id].rows.filter(row=>row.target === target);
    const hits = rows.filter(r=>r.output===target).length;
    assert.ok((await page.locator('#proof-total').textContent()).includes('学习模型命中 '+hits+'，'));
    assert.equal(await page.locator('#proof-next').isDisabled(),hits===24);
    const drawn = await page.evaluate(async()=>{
      const result=[];
      for (const btn of document.querySelectorAll('#proof-board button')) {
        btn.click();
        const out=id=>document.getElementById(id).textContent;
        result.push([out('proof-trial'),out('proof-calc').split(' · ')[0],out('proof-rule'),btn.getAttribute('data-state')]);
      }
      await document.getElementById('proof-input').decode();
      return result;
    });
    assert.deepEqual(drawn,rows.map(r=>[captions[r.target],captions[r.output],captions[r.baseline],
      r.output===target?'中':r.output==='uncertain'?'待':'误']));
  }
}
await page.locator('#proof-next').click();
assert.equal(await page.locator('#proof-board button[aria-pressed=true][data-state=中]').count(),0);
await buttons.nth(5).focus();
await page.keyboard.press('Enter');
assert.equal(await buttons.nth(5).getAttribute('aria-pressed'),'true');
assert.ok((await page.locator('#proof-id').textContent()).includes('05'));
console.log(width,'192 项逐格复算与 Python 一致');
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
console.log(width,delta);
for(const [file,want] of [['qinian/near.jpg','reference'],['retake/4062aa0ea120b88430c3.jpg','blur']]){
  await page.locator('#file').setInputFiles(path.resolve(__dirname,'../frontend/public/examples',file));
  await page.locator('[data-label='+want+']').waitFor();
  console.log(width,file,await page.locator('#result').getAttribute('data-label'));
}
await page.locator('#file').setInputFiles({name:'empty.jpg',mimeType:'image/jpeg',buffer:Buffer.from('bad data')});
await page.locator('#error').waitFor();
await page.getByRole('button',{name:'同处模糊'}).click();
await page.locator('[data-key=near-blur][aria-pressed=true]').waitFor();
await page.locator('#hold').click();
await page.locator('[data-key=near]').click();
await page.locator('[data-key=near][aria-pressed=true]').waitFor();
await page.locator('#compare').waitFor();
const pair=page.locator('#pair-result');
await pair.waitFor();
assert.equal(await pair.getAttribute('data-prediction'),'sharper');
const verifyDifference=async (expected)=>{
  const text=await page.locator('#pair-deltas').innerText();
  const read=async id=>Number.parseFloat(await page.locator(id).innerText());
  const [,light,detail]=(await page.locator('#prior-stat').innerText()).match(/亮度 ([\d.]+) .*细节保留比 ([\d.]+)/);
  const [,diff,ratio]=text.match(/平均亮度 ([+\d.-]+) .*细节保留比 ([+\d.-]+)/);
  assert.equal(diff,expected);
  assert.equal(Number(diff),Number(((await read('#brightness'))-Number(light)).toFixed(1)));
  assert.equal(Number(ratio),Number(((await read('#detail'))-Number(detail)).toFixed(2)));
};
await verifyDifference('-0.1');
console.log(width,'same area',await pair.getAttribute('data-prediction'),await page.locator('#pair-note').textContent());
await page.getByRole('radio',{name:'更清楚'}).check();
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
if(capture)await page.locator('#compare').screenshot({path:path.resolve(capture,'two-'+width+'.png')});
await page.locator('#draw').click();
assert.ok(await page.locator('#hold').isDisabled());
assert.equal(await page.locator('#preview').evaluate(c=>getComputedStyle(c).touchAction),'none');
await page.locator('#draw').click();
assert.ok(await page.locator('#hold').isEnabled());
assert.equal(await page.locator('#preview').evaluate(c=>getComputedStyle(c).touchAction),'auto');
await page.locator('#draw').click();
await page.locator('#preview').scrollIntoViewIfNeeded();
const b=await page.locator('#preview').boundingBox();
await page.mouse.move(b.x+b.width*.2,b.y+b.height*.3);
await page.mouse.down();
await page.mouse.move(b.x+b.width*.8,b.y+b.height*.7,{steps:4});
await page.mouse.up();
await page.getByText(/相对当前底图/).waitFor();
assert.ok(await page.locator('#hold').isEnabled());
assert.equal(await page.locator('[name=check-pair]:checked').count(),0);
await page.locator('#coordinates summary').click();
for(const [k,v] of [31,42,500,400].entries()) await page.locator('#coordinates input').nth(k).fill(''+v);
await page.locator('#apply').click();
await page.locator('#dims').getByText(/469 × 358/).waitFor();
assert.equal(await page.locator('[name=check-pair]:checked').count(),0);
await page.locator('#coordinates summary').click();
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
if(capture) await page.screenshot({path:path.resolve(capture,'compare-'+width+'.png'),fullPage:true});
await page.locator('#clear').click();
assert.equal(await page.evaluate(()=>document.activeElement.id),'hold');
assert.equal(await pair.isVisible(),false);
assert.equal(await page.locator('#recent').getAttribute('src'),null);
assert.equal(await page.locator('#prior').getAttribute('src'),null);
await page.locator('#restore').click();
assert.equal(await page.evaluate(()=>document.activeElement.id),'draw');
await page.locator('section[data-label=reference]').waitFor();
await page.locator('#hold').click();
for(const [key,label] of [['near-blur','softer'],['near','stable'],['jintang-door','uncertain'],['flat','uncertain']]){
  await page.locator('[data-key='+key+']').click();
  await page.locator('[data-key='+key+'][aria-pressed=true]').waitFor();
  assert.equal(await pair.getAttribute('data-prediction'),label);
  if(label==='uncertain') assert.equal(await page.locator('#pair-deltas').textContent(),'');
  else await verifyDifference(label==='stable'?'0.0':'+0.1');
  assert.equal(await page.locator('[name=check-pair]:checked').count(),0);
  await page.getByRole('radio',{name:'更清楚'}).check();
}
await page.locator('#draw').click();
await page.locator('#clear').click();
assert.equal(await page.evaluate(()=>document.activeElement.id),'draw');
await page.keyboard.press('Enter');
assert.ok(await page.locator('#hold').isEnabled());
assert.equal(await page.locator('[name=check-pair]:checked').count(),0);
await page.locator('[data-key=near-blur]').click();
await page.locator('[data-key=near-blur][aria-pressed=true]').waitFor();
if(width===1366){
  await page.locator('details:last-of-type > summary').last().click();
  if(capture) await page.screenshot({path:path.resolve(capture,'blur.png'),fullPage:true});
  await page.pdf({format:'A4',printBackground:true,margin:{top:'12mm',bottom:'12mm',left:'12mm',right:'12mm'}});
}
await page.close();
}
assert.deepEqual(err,[]);
console.log('OK')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
