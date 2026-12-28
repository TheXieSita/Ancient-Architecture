// node scripts/check_field_case.cjs [我的复拍任务.html]
// Real offline file inputs and downloads, using only a public CC0 fixture and a synthetic oriented JPEG.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');

const root=path.resolve(__dirname,'..');
const scratch=path.join(root,'work/round3/inspect-field');
const home=path.resolve(process.argv[2]||path.join(root,'work/round3/我的复拍任务.html'));
const publicSource=path.join(root,'frontend/public/examples/retake/cb0560d46e5200cf4547.jpg');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const upload=(buffer,name='record.json',mimeType='application/json')=>({name,buffer,mimeType});
const at=(p,key)=>p.getByRole('button',{name:key,exact:true});
const go=(p,file)=>p.goto(pathToFileURL(file).href);
const edited=p=>p.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));

async function oriented(page,orientation=6) {
  // Orientation 6 rotates the stored left red half to the top. APP1 and a private
  // comment must disappear from both the displayed crop and any saved preview.
  const jpeg=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=160;c.height=96;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#e00';ctx.fillRect(0,0,80,96);
    ctx.fillStyle='#00e';ctx.fillRect(80,0,80,96);
    return c.toDataURL('image/jpeg',.96).split(',')[1];
  });
  const original=Buffer.from(jpeg,'base64');
  const app=Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000','hex');
  app.writeUInt16LE(orientation,28);
  const comment=Buffer.from('private-field-comment');
  return Buffer.concat([original.subarray(0,2),app,Buffer.from([255,254,0,comment.length+2]),comment,original.subarray(2)]);
}

async function noOverflow(page) {
  for (const width of [1366,768,390,320]) {
    await page.setViewportSize({width,height:850});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  await page.setViewportSize({width:1280,height:850});
}
async function bounds(page,values) {
  for (const [i,n] of values.entries()) await page.getByRole('spinbutton').nth(i).fill(String(n));
}

async function run() {
  const source=await fs.readFile(publicSource);
  assert.equal(sha(source),'cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe');
  const browser=await chromium.launch({headless:true,args:['--disable-background-networking'],
    ...(process.env.GUJIAN_BROWSER==='headless-shell'?{}:{channel:'msedge'})});
  await fs.mkdir(scratch,{recursive:true});
  const tmp=await fs.mkdtemp(path.join(scratch,'roundtrip-'));
  const tempFiles=[];
  const pathOf=name=>{const file=path.join(tmp,name);tempFiles.push(file);return file;};
  try {
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:true});
    ctx.setDefaultTimeout(6500);
    const errors=[];
    ctx.on('request',r=>{
      if (!/^(file:|blob:|data:)/.test(r.url())) errors.push(r.url().slice(0,100));
    });
    await ctx.route(/^https?:/i,r=>r.abort());
    ctx.on('page',p=>{
      p.on('pageerror',e=>errors.push(e.message));
      p.on('console',m=>{if (m.type()==='error') errors.push(m.text().slice(0,160));});
    });
    async function save(page,selector,file) {
      const dest=pathOf(file);
      const [d]=await Promise.all([page.waitForEvent('download'),selector.click()]);
      await d.saveAs(dest);
      return dest;
    }
    const app=await ctx.newPage();
    await go(app,home);
    await expect(app.locator('h1')).toHaveText('我的复拍任务');
    await noOverflow(app);
    const select=app.getByLabel('选择主照片');
    await select.setInputFiles(upload(Buffer.from('<svg/>'),'bad.jpg','image/jpeg'));
    await expect(app.getByRole('alert')).toContainText('格式不符');
    await select.setInputFiles(upload(Buffer.alloc(10*1024*1024+1),'huge.jpg','image/jpeg'));
    await expect(app.getByRole('alert')).toContainText('照片超过');
    await select.setInputFiles(upload(source,'private-name.jpg','image/jpeg'));
    await expect(app.locator('.photo-info')).toContainText('3888 × 2592');
    const frame=await app.locator('.draw-plane image').boundingBox();
    const point=(x,y)=>[frame.x+frame.width*x,frame.y+frame.height*y];
    await app.mouse.move(...point(.7,.45));await app.mouse.down();
    await app.mouse.move(...point(.35,.12),{steps:5});await app.mouse.up();
    await expect(app.locator('.quality')).toContainText('本机模型');
    const drag=await app.getByRole('spinbutton').evaluateAll(inputs=>inputs.map(el=>el.valueAsNumber));
    [1361,311,2722,1166].forEach((n,i)=>assert.ok(Math.abs(drag[i]-n)<12));
    await bounds(app,[1,2,3900,10]);
    await expect(at(app,'确认选区，生成任务')).toBeDisabled();
    await expect(app.locator('.warning')).toContainText('图内整数');
    await bounds(app,[1458,251,2528,835]);
    const name='檐下 <b>匾额</b> & "一号"';
    const question='金色字形边缘是否清楚？\n</div><script>throw Error(1)</script><img src="https://invalid.test/no">';
    await app.getByLabel('部位名称').fill(name);
    await app.getByLabel('要核对的问题').fill(question);
    await expect(at(app,'确认选区，生成任务')).toBeEnabled();
    assert.equal(await edited(app),true);
    await noOverflow(app);
    await at(app,'确认选区，生成任务').click();
    await expect(app.locator('.question')).toHaveText(question);
    const firstVersion=await app.locator('.edition').innerText();
    await at(app,'添加选区').click();
    await bounds(app,[1458,251,2528,835]);
    await expect(app.getByRole('alert')).toContainText('已有选区');
    await bounds(app,[1720,55,2070,220]);
    await app.getByLabel('部位名称').fill('顶端');
    await app.getByLabel('要核对的问题').fill('请拍清顶部轮廓。');
    await at(app,'确认并生成新版').click();
    await expect(app.locator('[data-part]')).toHaveCount(2);
    const version=await app.locator('.edition').innerText();
    assert.notEqual(version,firstVersion);
    await noOverflow(app);
    const sheet=await save(app,at(app,'下载现场复拍单'),'sheet.html');
    assert.equal(await edited(app),true);
    const receiver=await save(app,at(app,'下载接收页'),'receiver.html');
    assert.equal(await edited(app),false);
    for (const file of [sheet,receiver]) {
      const html=await fs.readFile(file,'utf8');
      assert.ok(!html.includes('private-name.jpg') && !html.includes(source.toString('base64')));
      assert.ok(!html.includes('<script>throw Error(1)</script>'));
    }
    const field=await ctx.newPage();
    await go(field,sheet);
    await expect(field.locator('header')).toContainText(version);
    await expect(field.locator('header')).not.toContainText('原报告生成于');
    await expect(field.locator('section')).toHaveCount(2);
    await expect(field.locator('section').first()).toContainText(name);
    await expect(field.locator('section').first()).toContainText(question);
    await expect(field.locator('img')).toHaveCount(2);
    await expect(field.locator('script')).toHaveCount(1);
    await noOverflow(field);
    const memo='\n仅本次回执的备注 </textarea><script>throw Error(2)</script>';
    await field.getByLabel('R-01 已拍环境定位照').check();
    await field.getByLabel('R-01 环境定位照编号').fill('A01.jpg');
    await field.getByLabel('R-01 现场记录').fill(memo);
    await field.getByLabel('R-02 已拍局部细节照').check();
    const [returned]=await Promise.all([field.waitForEvent('download'),field.locator('#json').click()]);
    const bytes=await fs.readFile(await returned.path());
    const record=JSON.parse(bytes.toString('utf8'));
    assert.equal(record.photo_id,sha(source));
    assert.equal(record.records[0].notes,memo);
    assert.ok(!bytes.includes('data:image/')&&!bytes.includes('private-name.jpg')&&!bytes.includes('金色字形'));
    const copy=await save(field,field.locator('#save'),'copy.html');
    await go(field,copy);await expect(field.getByLabel('R-01 现场记录')).toHaveValue(memo);
    await app.getByLabel('读取复拍记录').setInputFiles(upload(bytes));
    await expect(app.locator('.field-return')).toContainText('已登记 1 / 4');
    await expect(app.locator('.field-return')).toContainText('已勾选，缺编号');
    const resaved=await save(app,at(app,'下载接收页'),'again.html');
    assert.ok(!(await fs.readFile(resaved,'utf8')).includes('仅本次回执的备注'));
    const reopened=await ctx.newPage();
    await go(reopened,receiver);
    await expect(reopened.locator('.edition')).toHaveText(version);
    await expect(reopened.locator('.field-return section')).toHaveCount(0);
    await expect(reopened.locator('script')).toHaveCount(1);
    await expect(reopened.locator('.photo-board')).toHaveCount(0);
    await reopened.getByLabel('读取复拍记录').setInputFiles(upload(bytes));
    await expect(reopened.locator('.field-memo')).toContainText(memo);
    await reopened.locator('.field-return').getByRole('button',{name:/对照 R-01/}).click();
    await expect(reopened.locator('[data-part="1"]')).toHaveAttribute('open','');
    await expect(reopened.locator('[data-part="1"]')).toContainText(question);
    const wrong=structuredClone(record);wrong.records[0].version++;
    await reopened.locator('.field-batch>summary').click();
    await reopened.getByLabel('批量读取无图 JSON').setInputFiles([
      upload(bytes),upload(bytes,'duplicate.json'),upload(Buffer.from(JSON.stringify(wrong)),'wrong.json'),
      upload(Buffer.from('??'),'broken.json'),
    ]);
    await expect(reopened.locator('.field-statistics')).toContainText('计入 1 份　内容相同 1 份　未通过 2 份');
    await expect(reopened.locator('.field-batch')).toContainText('选区版本');
    await noOverflow(reopened);
    const rotated=await oriented(app);
    const compare=reopened.getByLabel('选择同一原片对照');
    await compare.setInputFiles(upload(rotated,'mismatch.jpg','image/jpeg'));
    await expect(reopened.getByRole('alert')).toContainText('原片与此任务不匹配');
    await compare.setInputFiles(publicSource);
    await expect(reopened.locator('.source-details')).toBeVisible();
    await reopened.locator('[data-part="1"]').getByRole('button',{name:'调整选区'}).click();
    await reopened.getByLabel('要核对的问题').fill('换角度拍摄两侧边缘。');
    await at(reopened,'确认并生成新版').click();
    await expect(reopened.locator('.edition')).not.toHaveText(version);
    await expect(reopened.locator('.field-file')).toHaveCount(0);
    await reopened.getByLabel('读取复拍记录').setInputFiles(upload(bytes));
    await expect(reopened.getByRole('alert')).toContainText('选区版本');
    const damaged=pathOf('damaged.html');
    const html=await fs.readFile(receiver,'utf8');
    assert.ok(html.includes('金色字形'));
    await fs.writeFile(damaged,html.replace('金色字形','破损副本'));
    await go(app,damaged);
    await expect(app.getByRole('alert')).toContainText('校验失败');

    for(let orientation=1;orientation<=8;orientation++) {
      const rotatedPage=await ctx.newPage();
      await go(rotatedPage,home);
      const img=await oriented(app,orientation);
      await rotatedPage.getByLabel('选择主照片').setInputFiles(upload(img,'orientation.jpg','image/jpeg'));
      await expect(rotatedPage.locator('.photo-info')).toContainText(orientation>4?'96 × 160':'160 × 96');
      await bounds(rotatedPage,[5,5,65,65]);
      await expect(rotatedPage.locator('.tile-preview img')).toBeVisible();
      const colour=await rotatedPage.locator('.tile-preview img').evaluate(async img=>{
        await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
        const c=canvas.getContext('2d');c.drawImage(img,0,0,1,1);
        return {pixel:Array.from(c.getImageData(0,0,1,1).data),src:img.src.split(',')[1]};
      });
      const channel=[1,4,5,6].includes(orientation)?0:2;
      assert.ok(colour.pixel[channel]>180 && colour.pixel[2-channel]<25,'EXIF '+orientation);
      const crop=Buffer.from(colour.src,'base64');
      assert.ok(!crop.includes('private-field-comment')&&!crop.includes('Exif'));
      await rotatedPage.close();
    }
    for(const p of [app,field,reopened])
      assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log('通过　公开主图、拖框与坐标、2 个选区、本机质量提示、复拍单和接收页重开、同页与跨次回读、批量去重、错版、错图、损坏副本、转义、EXIF 方向、320–1366px。无联网请求或脚本错误。');
  } finally {
    await browser.close();
    for(const file of tempFiles) await fs.rm(file,{force:true});
    await fs.rmdir(tmp);
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
