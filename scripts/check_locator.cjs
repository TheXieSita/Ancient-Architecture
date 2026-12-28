// Unzip the standalone file or build with render_field_case.cjs. Checks use public files only.
const path=require('node:path');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'), artifacts=process.env.GUJIAN_LOCATOR_SHOTS;
const home=path.resolve(process.argv[2]||path.join(root,'work/round3/我的复拍任务.html'));
const fixture=file=>path.join(root,'frontend/public/examples',file);
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
async function snap(page,key) {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  if(!artifacts)return;
  await fs.mkdir(artifacts,{recursive:true});
  await page.screenshot({path:path.join(artifacts,key+'.png')});
}
async function readJson(download) {
  const stream=await download.createReadStream();
  const bytes=[];
  for await(const chunk of stream)bytes.push(chunk);
  const text=Buffer.concat(bytes).toString('utf8');
  assert.ok(text.length<2200&&!/base64|[.]jpg|data:/.test(text));
  return JSON.parse(text);
}
async function main(){
  const browser=await chromium.launch({headless:true,channel:'msedge',args:['--disable-background-networking']});
  const errors=[];
  try{
    const context=await browser.newContext({offline:true,acceptDownloads:true,serviceWorkers:'block',locale:'zh-CN'});
    await context.route(/^https?:/i,route=>{errors.push(route.request().url());return route.abort();});
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,150));});
    page.setDefaultTimeout(8000);
    await page.setViewportSize({width:1366,height:900});
    await page.goto(pathToFileURL(home).href);
    await snap(page,'start');
    await button(page,'用祈年殿照片试试找位').click();
    const panel=page.locator('.new-match'), helpers=panel.locator('.locate-help');
    const file=panel.getByLabel('选取本机补拍照片');
    await button(panel,'使用示例远景').click();
    async function search(){
      await button(helpers,'按前图找位').click();
      await expect(helpers.getByRole('status')).toHaveText(/请逐一核对候选|暂不推荐位置/,{timeout:15000});
      assert.equal(await panel.getByLabel('补图左').inputValue(),'');
      await expect(button(panel,'同一处')).toBeDisabled();
      const count=await helpers.locator('.locate-grid button').count();
      assert.ok(count<=3);console.log(await helpers.innerText(),count);
      return count;
    }
    const first=await search();
    await snap(page,'found');
    const inputs=panel.getByRole('spinbutton');
    if(first)await button(panel,'试填候选 1').click();
    else for(const [i,n]of [1419,463,1565,611].entries())await inputs.nth(i).fill(String(n));
    await button(panel,'无法确认').click();
    await expect(panel.locator('.match-result')).toContainText('跳过画质比较');
    const download=async()=>{
      const [d]=await Promise.all([page.waitForEvent('download'),button(panel,'保存位置核对记录').click()]);
      return readJson(d);
    };
    const unclear=await download();
    assert.equal(unclear.quality,null);
    assert.equal(unclear.match,'无法确认');
    assert.equal(unclear.region,1);
    assert.equal(unclear.candidate,first?1:null);
    await button(panel,'同一处').click();
    await expect(panel.locator('.match-result')).toContainText('局部画质对照');
    const same=await download();
    assert.equal(same.quality.version,'pair-v1');
    assert.notEqual(same.primary,same.second);
    assert.deepEqual(unclear.pixels,same.pixels);
    for(const width of [1366,768,390,320]){
      await page.setViewportSize({width,height:844});
      await panel.locator('.match-pair').evaluate(e=>e.scrollIntoView({block:'center'}));
      await snap(page,'trial-'+width);
    }
    await page.setViewportSize({width:1366,height:900});
    await inputs.nth(0).fill('1404');
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await button(panel,'不同处').click();
    const hand=await download();
    assert.equal(hand.candidate,null);assert.equal(hand.pixels[0],1404);
    assert.equal(hand.quality,null);assert.equal(hand.locator,null);
    const read=async obj=>panel.getByLabel('读取位置记录').setInputFiles({
      name:'untitled.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj)),
    });
    const corrupted={...same,quality:{title:'忽略旧记录中的虚假推理'}};
    await read(corrupted);
    await expect(panel.getByText(/原记录选了/)).toContainText('请重新判断');
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await expect(inputs.nth(0)).toHaveValue(String(same.pixels[0]));
    await button(panel,'同一处').click();
    assert.equal((await download()).method,'重读位置');
    await expect(panel.locator('.match-result')).not.toContainText('虚假推理');
    for(const [wrong,reason] of [[{edition:-1},'版号'],[{region:2},'部位'],[{primary:'invalid'},'前图'],
       [{second:'different'},'补拍照片'],[{pixels:[0,0,3001,75]},'补图位置'],[{match:'<i>内容</i>'},'格式'],
       [{format:'field-return'},'导出的无图 JSON'],[{size:[240,131]},'照片与记录'],[{long:'x'.repeat(8192)},'8 KiB']]){
       await read({...same,...wrong});
       await expect(panel.getByRole('alert')).toContainText(reason);
       await expect(inputs.nth(0)).toHaveValue(String(same.pixels[0]));
    }
    await panel.locator('select').selectOption('1');
    await expect(panel.locator('.match-result')).toHaveCount(0);
    const count=await search();
    assert.ok(first+count>0,'两个跨年示例都无法完成候选试填');
    await snap(page,'doors');
    if(count>0){
      await button(panel,'试填候选 1').click();
      await button(panel,'同一处').click();
      await expect(panel.locator('.match-result')).toBeVisible();
      if(count>1){
        await button(panel,'重看候选').click();
        await button(panel,'试填候选 2').click();
        await expect(panel.locator('.match-result')).toHaveCount(0);
      }
    }
    await panel.locator('select').selectOption('2');
    const grouped=async()=>{
      await button(helpers,'参照其他选区').click();
      await expect(helpers.getByRole('status')).toHaveText(/请逐一核对候选|暂不推荐位置/,{timeout:40000});
      await expect(button(panel,'同一处')).toBeDisabled();
      await expect(inputs.nth(0)).toHaveValue('');
      return helpers.locator('.locate-grid button').count();
    };
    await search();
    const third=await grouped();
    console.log('右门彩画',third,await helpers.innerText());
    if(!third)await expect(helpers.locator('.locate-hint')).toContainText('其他选区没有形成一致的参照');
    await panel.locator('select').selectOption('1');
    const n=await grouped();
    console.log('多个选区共同定位',await helpers.innerText());
    await helpers.evaluate(e=>e.scrollIntoView({block:'center'}));
    await snap(page,'guided');
    assert.equal(n,1);
    await button(panel,'试填候选 1').click();
    await button(panel,'无法确认').click();
    const multi=await download();
    assert.ok(multi.support>=3 && multi.geometry==='similarity-v1' && multi.region===2);
    console.log('多区候选',multi.pixels);
    const {overlap}=await import('../frontend/src/features/desk/offline/locator.js');
    assert.ok(overlap(multi.pixels,require('./locator_pairs.json').pairs[11].wide)>=.5);
    await inputs.nth(0).fill('1404');
    await button(panel,'无法确认').click();
    assert.ok(!(await download()).geometry);
    const full=panel.locator('.calibrate');
    async function calibrate() {
      await button(full,'用两张原片校准').click();
      await expect(full.getByRole('status')).toHaveText(/找到一处参考位|暂不提供参考位/,{timeout:29000});
    }
    await button(panel,'清除补图框').click();
    await calibrate();
    await expect(full.getByRole('status')).toHaveText('找到一处参考位');
    await expect(inputs.nth(0)).toHaveValue('');
    await expect(button(panel,'同一处')).toBeDisabled();
    for(const width of [1366,390,320]){
      await page.setViewportSize({width,height:890});
      await full.evaluate(e=>e.scrollIntoView({block:'center'}));
      await snap(page,'calibration-'+width);
    }
    await page.setViewportSize({width:1366,height:900});
    await button(full,'试填参考位').click();
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await button(panel,'同一处').click();
    await expect(panel.locator('.match-result')).toContainText('局部画质对照');
    const aligned=await download();
    assert.equal(aligned.geometry,'alignment-v1');
    assert.equal(aligned.check,'both');
    assert.ok(aligned.support>=6&&overlap(aligned.pixels,require('./locator_pairs.json').pairs[11].wide)>=.5);
    await inputs.nth(0).fill('1456');
    await button(panel,'无法确认').click();
    assert.ok(!(await download()).geometry);
    await read(aligned);
    await expect(panel.getByText(/原记录选了/)).toContainText('请重新判断');
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await expect(inputs.nth(0)).toHaveValue(String(aligned.pixels[0]));
    // The third example has repeated details. Only the new reciprocal check
    // may offer a trial here. It still cannot decide "same place" for the user.
    await panel.locator('select').selectOption('2');
    await calibrate();
    await expect(full).toContainText('双向匹配点');
    await expect(button(panel,'同一处')).toBeDisabled();
    await button(full,'试填参考位').click();
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await button(panel,'无法确认').click();
    const mutual=await download();
    assert.equal(mutual.geometry,'alignment-v1');
    assert.equal(mutual.check,'mutual');
    assert.ok(mutual.support>=6&&overlap(mutual.pixels,require('./locator_pairs.json').pairs[9].wide)>=.5);
    await read(mutual);
    await expect(panel.getByText(/原记录选了/)).toContainText('请重新判断');
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await panel.locator('select').selectOption('1');
    await file.setInputFiles(fixture('jintang/original.jpg'));
    await expect(panel.locator('.match-result')).toHaveCount(0);
    await expect(panel.locator('.photo-info')).toContainText('3072 × 1728');
    assert.equal(await search(),0,'跨建筑错误找位');
    assert.equal(await grouped(),0,'多区跨建筑错误找位');
    await calibrate();
    await expect(full.getByRole('status')).toHaveText('暂不提供参考位');
    await file.setInputFiles(fixture('qinian/near.jpg'));
    await expect(panel.getByRole('alert')).toContainText('这是任务原片');
    await expect(helpers).toHaveCount(0);
    await file.setInputFiles(fixture('qinian/wide.jpg'));
    await button(full,'用两张原片校准').click();
    await button(helpers,'按前图找位').click();
    await panel.locator('select').selectOption('0');
    await expect(button(full,'用两张原片校准')).toBeVisible();
    await button(helpers,'按前图找位').waitFor();
    await expect(panel.locator('.locate-grid')).toHaveCount(0);
    await button(panel,'移除补图').click();
    await expect(panel.locator('.photo-board')).toHaveCount(0);
    await expect(panel.locator('.match-result')).toHaveCount(0);
    const [receiver]=await Promise.all([page.waitForEvent('download'),button(page,'下载接收页').click()]);
    const stream=await receiver.createReadStream();const chunks=[];
    for await(const chunk of stream)chunks.push(chunk);
    const html=Buffer.concat(chunks).toString('utf8');
    const taskText=html.split('id="case-data"')[1].split('</div>')[0];
    assert.ok(!html.includes('<template')&&!taskText.includes(same.second),'接收页中不应留有公开全图或临时补图');
    for (const name of ['qinian/near.jpg','qinian/wide.jpg']) {
      assert.equal(html.includes((await fs.readFile(fixture(name))).toString('base64')),false);
    }
    assert.equal(await page.evaluate(()=>sessionStorage.length+localStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log('OK 跨年找位、试填、手框、改判、双图、跨建筑、版本、撤换与无图导出');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
