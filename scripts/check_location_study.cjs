// Offline visual + numeric audit. Use --shots to save public-example previews.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const root=path.resolve(__dirname,'..');
const file=path.join(root,'work/round3/补图找位实测.html');
const shots=path.join(root,'work/round3/loc-study');
const save=process.argv.includes('--shots');
const json=async name=>JSON.parse(await fs.readFile(path.join(root,name),'utf8'));
const css=async(page,name)=>page.locator(name).click();
const shown=t=>t.reason==='ambiguous'&&t.options.length<2?0:t.options.length;
const close=(a,b)=>assert.ok(Math.abs(a-b)<.001,a+' vs '+b);
const equalBox=(a,b)=>{assert.equal(a.length,4);a.forEach((num,i)=>close(num,b[i]))};
async function snapshot(page,name){
  if(!save)return;
  await fs.mkdir(shots,{recursive:true});
  await page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'});
}
async function verifyFile(primary){
  const html=await fs.readFile(file,'utf8');
  const matches=[...html.matchAll(/<image id="(\w+)"[^>]* href="data:image\/jpeg;base64,([^"]+)"/g)];
  assert.deepEqual(matches.map(m=>m[1]),['wide','near']);
  assert.equal((html.match(/;base64,/g)||[]).length,2);
  for(const [,name,encoded] of matches){
    const digest=createHash('sha256').update(Buffer.from(encoded,'base64')).digest('hex');
    assert.equal(digest,primary.source_sha256['qinian/'+name+'.jpg']);
  }
  assert.doesNotMatch(html,/https?:\/\/(?!www\.w3\.org\/2000\/svg)|[a-z]:[\\/](?:users|demo)|<iframe|<input|fetch\(|__TRIALS__|100_710[15]|followup-check|local_files|\.gguf|\.dll/i);
  for(const kind of ['script','style']){
    const block=html.split('<'+kind+'>')[1].split('</'+kind+'>')[0];
    const sum=createHash('sha256').update(block).digest('base64');
    assert.ok(html.includes(kind+"-src 'sha256-"+sum+"'"));
  }
}
async function verifyTables(page,first,transfer,pairs){
  const actual=await page.evaluate(()=>data);
  assert.deepEqual(actual.pairs,pairs);
  assert.deepEqual(actual.sizes,{wide:[3000,2000],near:[3888,2592]});
  assert.deepEqual(actual.lattice,[512,341]);
  assert.equal(actual.rows.length,28);
  assert.equal(actual.transfer.length,32);
  assert.equal(await page.locator('button[data-case]').count(),28);
  assert.equal(await page.locator('#part option').count(),14);
  const checks=[
    [first,actual.stats,actual.rows],
    [transfer,actual.extra,actual.transfer],
  ];
  for(const [report,summary,cases] of checks){
    for(const [name,source] of Object.entries(report.results)){
      for(const [key,v] of Object.entries(source))assert.equal(summary[name][key],v,key);
    }
    for(const entry of cases){
      const trial=report.trials.find(t=>t.id===entry.id);
      assert.equal(entry.reason,trial.reason);
      assert.equal(entry.given,trial.options.length);
      assert.equal(entry.shown,shown(trial));
      assert.equal(entry.copy,trial.copy);
      assert.equal(entry.coarse,trial.coarse?.overlap??null);
      if(report===first)assert.deepEqual(entry.raw,trial.ungated);
      else{
        assert.equal(entry.repeat,trial.repeat);
        assert.deepEqual(entry.overlaps,trial.ungated.map(c=>c.overlap));
      }
    }
  }
  assert.deepEqual(await page.locator('#transferTable tbody tr').evaluateAll(rows=>
    rows.map(r=>[...r.cells].map(c=>c.textContent))),
    transfer.trials.filter(t=>t.id.startsWith('castle-')).map(t=>
      [t.id.slice(7),...t.ungated.map(c=>c.overlap.toFixed(3)),String(t.options.length),String(shown(t))]));
  assert.deepEqual(await page.locator('#compareTable tbody tr').evaluateAll(rows=>
    rows.map(r=>[...r.cells].slice(1).map(c=>c.textContent))),[
      ['0 / 14','0 / 14','0 / 28','18 / 32'],['10 / 14','9 / 14','19 / 28','18 / 32'],
      ['10 / 14','7 / 14','17 / 28','19 / 32'],['12 / 14','9 / 14','21 / 28','24 / 32'],
      ['6 / 14','5 / 14','11 / 28','19 / 32'],['5 / 14','5 / 14','10 / 28','13 / 32'],
      ['5 / 14','5 / 14','10 / 28','15 / 32'],['5 / 14','5 / 14','10 / 28','18 / 32'],
      ['5 / 14','5 / 14','10 / 28','13 / 32'],['5 / 14','5 / 14','10 / 28','15 / 32']
    ]);
  if(actual.geometry){
    const geometry=await json('docs/group-geometry.json');
    assert.deepEqual(actual.geometry,geometry.stats);
    for(const entry of actual.rows){
      const record=geometry.records.find(t=>t.id===entry.id);
      assert.equal(entry.guide?.support??0,record.support);
      if(record.support)assert.deepEqual(entry.raw[entry.guide.order].box,record.chosen);
    }
  }
  if(actual.visual){
    const {counts,records,calls}=await json('docs/visual-selection.json');
    for(const [name,stats] of Object.entries(actual.visual)){
      for(const [key,v] of Object.entries(stats))assert.deepEqual(v,counts[name].all[key]);
    }
    assert.equal(calls,236);
    assert.equal(calls,2*Object.values(actual.visual).reduce((n,g)=>n+g.tested,0));
    await expect(page.locator('#visTotals')).toContainText('236 次本机调用');
    await expect(page.locator('#visFalse')).toContainText('首轮错选 12 次');
    await expect(page.locator('#visStable')).toContainText('4 次两轮都选同一个框，其中 1 次命中');
    for(const item of actual.rows){
      const replies=records.filter(r=>r.id===item.id);
      const picks=replies.map(r=>r.selection==='X'?null:r.order['ABC'.indexOf(r.selection)]);
      assert.deepEqual(item.picks||[],picks,item.id);
    }
    assert.ok(!JSON.stringify(actual.visual).includes('records'));
  }
  const {pairs:groups,stats}=await json('docs/registration-eval.json');
  assert.deepEqual(actual.registration,{
    qinian:stats.prior.bySource.qinian,castle:stats.prior.bySource.castle,
    prior:stats.prior.all,stress:stats.stress.all,
  });
  assert.deepEqual(await page.locator('#calibrationTable tbody tr').evaluateAll(rows=>
    rows.map(r=>[...r.cells].map(c=>c.textContent))),[
      ['单区首框','10 / 28','11 / 32','0','18','0'],
      ['整图投影','17 / 28','22 / 32','8','1','2'],
      ['局部校正','21 / 28','23 / 32','5','2','0'],
      ['最终校准','18 / 28','20 / 32','1','9','0']
    ]);
  await expect(page.locator('#stressSummary')).toContainText('校准命中 69 / 76');
  const originals=groups.filter(g=>g.kind==='matched'&&g.id.startsWith('qinian-')).flatMap(g=>g.rows);
  assert.equal(originals.length,28);
  for(const item of actual.rows){
    const [start,part]=item.id.split('-'),target=start==='wide'?'near':'wide';
    const {source,expected,id,...stages}=originals.find(row=>row.id===item.id);
    assert.deepEqual(source,pairs[Number(part)-1][start],id);
    assert.deepEqual(expected,pairs[Number(part)-1][target],id);
    assert.deepEqual(item.calibration,stages,id);
  }
  for(const other of actual.transfer){
    assert.deepEqual(Object.keys(other).sort(),['coarse','copy','given','id','overlaps','reason','repeat','shown']);
  }
  return originals;
}
async function inspect(page,row,pair,rank){
  const [start]=row.id.split('-'),target=row.target;
  const state=await page.evaluate(()=>{
    const get=selector=>document.querySelector(selector);
    function rect(selector){
      const e=get(selector);
      if(!e)return;
      const {x,y,width,height}=e.getBBox();
      const area=e.ownerSVGElement.getBoundingClientRect(),bounds=e.getBoundingClientRect();
      if(bounds.width<=0||bounds.height<=0||bounds.x<area.x-.5||bounds.y<area.y-.5||
          bounds.right>area.right+.5||bounds.bottom>area.bottom+.5)throw Error('标框不在照片区域 '+selector);
      return [x,y,x+width,y+height];
    }
    return {
      active:get('[data-case][aria-current=true]').dataset.case,
      first:get('#before use').getAttribute('href'),
      second:get('#after use').getAttribute('href'),
      source:rect('#before .ref:not(.under)'),
      ref:rect('#after .ref:not(.under)'),
      proposal:rect('#after .candidate:not(.under)'),
      rank:get('[data-rank][aria-pressed=true]')?.dataset.rank,
      label:get('#judgment').textContent,
      visible:get('#display').textContent,
      labels:[...document.querySelectorAll('[data-rank]:not([hidden]) small')].map(el=>el.textContent),
      position:get('#trialId').textContent,
      width:document.documentElement.scrollWidth-innerWidth
    };
  });
  assert.equal(state.active,row.id);
  assert.equal(state.position,row.id);
  assert.equal(state.width,0);
  assert.equal(state.first,'#'+start);
  assert.equal(state.second,'#'+target);
  equalBox(state.source,pair[start]);
  equalBox(state.ref,pair[target]);
  assert.equal(state.visible,shown(row)?'单框界面展示 '+shown(row)+' 个候选':'单框界面不展示候选');
  assert.deepEqual(state.labels,row.ungated.map((c,i)=>
    i<shown(row)?'界面展示':i<row.options.length?'过线隐藏':'未过线'));
  const candidate=row.ungated[rank];
  if(!candidate){
    assert.equal(state.rank,undefined);
    assert.equal(state.proposal,undefined);
    assert.equal(state.label,'没有原始候选');
  }else{
    assert.equal(state.rank,String(rank));
    const size=target==='near'?[3888,2592]:[3000,2000];
    equalBox(state.proposal,candidate.box.map((v,i)=>v*size[i%2]/[512,341][i%2]));
    assert.ok(state.label.includes(candidate.overlap.toFixed(3)));
    assert.equal(state.label.includes('未命中'),candidate.overlap<.5);
  }
}
async function traverse(page,primary,pairs){
  let candidates=0,empty=0;
  for(const row of primary.trials.filter(t=>/^(near|wide)-/.test(t.id))){
    const pair=pairs[Number(row.id.slice(-2))-1];
    await css(page,'[data-case="'+row.id+'"]');
    await inspect(page,row,pair,0);
    if(await page.locator('#pick').isVisible()){
      const picks=await page.evaluate(()=>fields().row.picks);
      const links=await page.locator('[data-pick]').evaluateAll(list=>list.map(el=>Number(el.dataset.pick)));
      assert.deepEqual(links,[...new Set((picks||[]).filter(n=>n!==null))],row.id);
      if(!picks)await expect(page.locator('#pickTitle')).toContainText('未测');
      else{
        const label=n=>n===null?'无法确定':'候选 '+(n+1);
        await expect(page.locator('#pickDetail')).toContainText('首次回答“'+label(picks[0])+'”，调换三张图的顺序后回答“'+label(picks[1])+'”');
      }
    }
    if(!row.ungated.length)empty++;
    for(let i=1;i<row.ungated.length;i++){
      await css(page,'[data-rank="'+i+'"]');
      await inspect(page,row,pair,i);
    }
    candidates+=row.ungated.length;
  }
  assert.equal(candidates,75);assert.equal(empty,3);
  console.log('已逐项核对 28 次查找、75 个候选和 3 次无候选，以及 32 条追加记录');
}
const mode=value=>'.toolbar [data-mode="'+value+'"]';
const status={hit:'命中',misplaced:'错位',error:'越界',miss:'未给框'};
async function verifyCalibration(page,originals){
  await page.locator(mode('calibration')).press('Enter');
  await expect(page.locator('#records [data-mode=calibration]')).toHaveAttribute('aria-pressed','true');
  for(const [key,n] of Object.entries({show:10,held:8,lost:2,fail:1,none:7})){
    assert.equal(await page.locator('#map .'+key).count(),n,key);
  }
  let plotted=0,noBox=0,outside=0;
  for(const row of originals){
    await css(page,'[data-case="'+row.id+'"]');
    await expect(page.locator('#part')).toBeFocused();
    await expect(page.locator('[data-stage=final]')).toHaveAttribute('aria-pressed','true');
    const camera=await page.locator('#after').getAttribute('viewBox');
    const [source]=row.id.split('-');
    const target=source==='wide'?'near':'wide';
    const state=row.final.decision==='hit'?(row.single.decision==='hit'?'held':'show'):
      row.single.decision==='hit'?'lost':row.final.decision==='misplaced'?'fail':'none';
    await expect(page.locator('[data-case][aria-current=true]')).toHaveClass(state);
    for(const method of ['single','projected','assess','final']){
      const trial=row[method],label=row.id+' '+method;
      await css(page,'[data-stage="'+method+'"]');
      const actual=await page.evaluate(()=>{
        function coordinates(selector){
          const element=document.querySelector(selector);
          if(!element)return null;
          const {x,y,width,height}=element.getBBox();
          const img=element.ownerSVGElement.getBoundingClientRect(),r=element.getBoundingClientRect();
          if(r.left<img.left-.5||r.top<img.top-.5||r.right>img.right+.5||r.bottom>img.bottom+.5)
            throw Error('实际校准框未完整显示 '+selector);
          return [x,y,x+width,y+height];
        }
        const el=id=>document.getElementById(id);
        return {
          stage:document.querySelector('[data-stage][aria-pressed=true]').dataset.stage,
          camera:el('after').getAttribute('viewBox'),
          image:el('after').querySelector('use').getAttribute('href'),
          source:coordinates('#before .ref:not(.under)'),ref:coordinates('#after .ref:not(.under)'),
          box:coordinates('#after .calibrated:not(.under)'),
          raw:document.querySelectorAll('#after .candidate').length,
          legend:el('legend').hidden,decision:el('judgment').textContent,details:el('rectangles').textContent,
          id:el('trialId').textContent,
          visible:el('values').querySelector('.active').cells[1].textContent,
          explanation:el('explain').textContent,
        };
      });
      assert.equal(actual.id,row.id,label);
      assert.equal(actual.stage,method,label);
      assert.equal(actual.camera,camera,'切换方法不应移动取景 '+label);
      assert.equal(actual.image,'#'+target,label);
      equalBox(actual.source,row.source);equalBox(actual.ref,row.expected);
      assert.equal(actual.raw,0);
      assert.equal(actual.visible,status[trial.decision],label);
      assert.ok(actual.decision.includes(status[trial.decision]),label);
      assert.ok(actual.explanation&&!actual.explanation.includes('undefined'),label);
      if(trial.box)assert.ok(actual.details.includes('['+trial.box.join(', ')+']'),label);
      if(trial.iou!==null){
        equalBox(actual.box,trial.box);
        assert.equal(actual.legend,false,label);
        assert.ok(actual.decision.includes(trial.iou.toFixed(3)),label);
        plotted++;
      }else{
        assert.equal(actual.box,null,label);
        assert.equal(actual.legend,true,label);
        assert.ok(!actual.decision.includes('交并比'),label);
        if(trial.error){
          assert.equal(trial.error,'invalid-box',label);
          assert.ok(actual.details.includes('越界，未绘制'),label);
          outside++;
        }else noBox++;
      }
    }
  }
  assert.deepEqual([plotted,noBox,outside],[80,30,2]);
  await css(page,'#records [data-mode=raw]');
  await expect(page.locator(mode('raw'))).toHaveAttribute('aria-pressed','true');
  console.log('112 项原片结果逐框核验通过，80 个有效框、30 次未给框、2 个越界投影均与记录一致');
}
async function noOverflow(page,width){
  const issues=await page.evaluate(()=>{
    const problems=[];
    const max=document.documentElement.clientWidth;
    if(document.documentElement.scrollWidth>max)problems.push('document');
    for(const el of document.querySelectorAll('figure,figcaption,button,select,th,td,summary,nav,h1,h2,h3,p')){
      const r=el.getBoundingClientRect();
      // Closed details may retain layout boxes in Chromium. The expanded
      // tables are explicitly checked below in portrait and landscape.
      if(!r.width||!el.checkVisibility())continue;
      if(r.right>max+.1||r.left<-.1||el.scrollWidth>el.clientWidth+1)problems.push(el.outerHTML.slice(0,64));
      if(el.matches('button,select,summary')&&(r.width<43.9||r.height<43.9))problems.push([el.outerHTML.slice(0,64),r.width,r.height]);
    }
    return problems;
  });
  assert.deepEqual(issues,[],width+'px 下布局或触控尺寸异常 '+JSON.stringify(issues.slice(0,5)));
}
async function layout(page,width){
  await page.setViewportSize({width,height:width>830?930:850});
  await css(page,'[data-example="wide-10"]');
  await page.evaluate(()=>window.scrollTo(0,0));
  if([1366,768,390,320].includes(width))await snapshot(page,'start-'+width);
  await page.locator('[data-rank="1"]').press('Enter');
  await expect(page.locator('#judgment')).toContainText('0.684');
  await css(page,'#full');
  await expect(page.locator('#after')).toHaveAttribute('viewBox','0 0 3888 2592');
  await expect(page.locator('#before')).toHaveAttribute('viewBox','0 0 3000 2000');
  if([1366,390].includes(width))await snapshot(page,'full-'+width);
  await css(page,'#reverse');
  await expect(page.locator('#trialId')).toHaveText('near-10');
  await expect(page.locator('#judgment')).toContainText('0.557');
  await css(page,'#detail');
  await page.locator('#part').selectOption('14');
  await expect(page.locator('#empty')).toBeVisible();
  if(width===320)await snapshot(page,'size-'+width);
  await css(page,'[data-example="wide-08"]');
  await expect(page.locator('#judgment')).toContainText('0.842');
  await css(page,'[data-example="wide-01"]');
  await expect(page.locator('#judgment')).toContainText('0.856');
  await css(page,'[data-example="near-12"]');
  await expect(page.locator('#display')).toContainText('展示 3 个');
  await css(page,'[data-rank="2"]');
  await expect(page.locator('#judgment')).toContainText('未命中');
  if(width===768)await snapshot(page,'doors-'+width);
  await css(page,'[data-example="wide-10"]');
  if(await page.locator('#guided').isVisible()){
    await css(page,'#guided');
    await expect(page.locator('[data-rank="1"]')).toBeFocused();
    await expect(page.locator('#judgment')).toContainText('0.684');
  }
  await page.evaluate(()=>document.querySelectorAll('details').forEach(d=>d.open=true));
  await noOverflow(page,width);
  if([1366,390].includes(width)){
    await page.locator('#records').evaluate(el=>el.scrollIntoView());
    await snapshot(page,'records-'+width);
    await page.locator('#second').evaluate(el=>el.scrollIntoView());
    await snapshot(page,'transfer-'+width);
  }
  await page.evaluate(()=>document.querySelectorAll('details').forEach(d=>d.open=false));
  if(await page.locator('#pick').isVisible()){
    await css(page,'#pick summary');
    await css(page,'#pickLinks [data-pick="0"]');
    await expect(page.locator('[data-rank="0"]')).toBeFocused();
    await expect(page.locator('#judgment')).toContainText('0.068');
    await css(page,'#pick a');
    await expect(page.locator('#vision')).toHaveJSProperty('open',true);
    if([1366,390].includes(width)){
      await page.locator('#vision').evaluate(el=>el.scrollIntoView());
      await snapshot(page,'visual-'+width);
    }
    await page.evaluate(()=>document.querySelectorAll('details').forEach(d=>d.open=false));
  }
  await css(page,mode('calibration'));
  await expect(page.locator('#judgment')).toContainText('未给框');
  await expect(page.locator('#explain')).toContainText('印证');
  const preview=async(name)=>{
    if([1366,390,320].includes(width)){
      await page.evaluate(()=>window.scrollTo(0,0));
      await snapshot(page,'calibration-'+name+'-'+width);
    }
  };
  await css(page,'[data-example="near-06"]');
  await expect(page.locator('#judgment')).toContainText('错位　交并比 0.424');
  await expect(page.locator('#explain')).toContainText('反查');
  await preview('fail');
  await page.locator('[data-stage=projected]').press('Space');
  await expect(page.locator('#judgment')).toContainText('0.208');
  await css(page,'#full');
  await expect(page.locator('#after')).toHaveAttribute('viewBox','0 0 3000 2000');
  await css(page,'#reverse');
  await expect(page.locator('#after')).toHaveAttribute('viewBox','0 0 3888 2592');
  await expect(page.locator('#judgment')).toContainText('越界');
  await css(page,'[data-example="wide-02"]');
  await expect(page.locator('#judgment')).toContainText('0.889');
  await preview('hit');
  await css(page,'[data-example="wide-13"]');
  await expect(page.locator('#explain')).toContainText('领先幅度不足');
  await expect(page.locator('#paired')).toContainText('单区命中，校准没有保留');
  await css(page,'[data-stage=single]');
  await expect(page.locator('#judgment')).toContainText('0.768');
  await css(page,'[data-example="wide-06"]');
  await expect(page.locator('#judgment')).toContainText('越界');
  await expect(page.locator('#after .calibrated')).toHaveCount(0);
  await page.locator('#measure').evaluate(d=>d.open=true);
  await noOverflow(page,width);
  if([1366,390,320].includes(width)){
    await page.locator('#records').evaluate(el=>el.scrollIntoView());
    await snapshot(page,'calibration-map-'+width);
  }
  await page.locator('#measure').evaluate(d=>d.open=false);
  await css(page,'#jumpRaw');
  await expect(page.locator(mode('raw'))).toBeFocused();
}
async function main(){
  const primary=await json('docs/locator-eval.json'),transfer=await json('docs/locator-transfer.json');
  const {pairs}=await json('scripts/locator_pairs.json');
  await verifyFile(primary);
  const browser=await chromium.launch({headless:true,channel:'msedge',args:['--disable-background-networking','--disable-component-update','--disable-sync']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',locale:'zh-CN',viewport:{width:1366,height:930}});
    const errors=[];
    await context.route(/^https?:/i,route=>{errors.push(route.request().url());return route.abort()});
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,150))});
    page.on('request',req=>{if(!req.url().startsWith('data:')&&req.url()!==pathToFileURL(file).href)errors.push(req.url().slice(0,100))});
    page.setDefaultTimeout(6000);
    await page.goto(pathToFileURL(file).href);
    const originals=await verifyTables(page,primary,transfer,pairs);
    assert.deepEqual(errors,[]);
    await traverse(page,primary,pairs);
    await verifyCalibration(page,originals);
    const widths=[1366,1041,900,831,768,736,681,680,430,390,360,320];
    for(const width of widths)await layout(page,width);
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    const phone=await browser.newPage({offline:true,serviceWorkers:'block',hasTouch:true,isMobile:true,
      locale:'zh-CN',viewport:{width:375,height:812},deviceScaleFactor:2,reducedMotion:'reduce'});
    phone.on('pageerror',error=>errors.push(error.message));
    phone.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,150))});
    phone.on('request',req=>{if(!req.url().startsWith('data:')&&req.url()!==pathToFileURL(file).href)errors.push(req.url().slice(0,100))});
    await phone.goto(pathToFileURL(file).href);
    await phone.locator('[data-rank="1"]').tap();
    await expect(phone.locator('#judgment')).toContainText('0.684');
    await phone.locator('#reverse').tap();
    await expect(phone.locator('#trialId')).toHaveText('near-10');
    await phone.locator('a[href="#records"]').tap();
    await phone.locator('[data-case="wide-14"]').tap();
    await expect(phone.locator('#empty')).toBeVisible();
    await expect(phone.locator('#part')).toHaveValue('14');
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),375);
    await phone.locator(mode('calibration')).tap();
    await expect(phone.locator('#judgment')).toContainText('0.865');
    await phone.locator('[data-example="near-06"]').tap();
    await phone.locator('[data-stage=projected]').tap();
    await expect(phone.locator('#judgment')).toContainText('0.208');
    await phone.locator('[data-stage=final]').tap();
    await expect(phone.locator('#judgment')).toContainText('0.424');
    await noOverflow(phone,375);
    await phone.locator('#measure summary').tap();
    await expect(phone.locator('#values table')).toBeVisible();
    await noOverflow(phone,375);
    await phone.setViewportSize({width:812,height:375});
    await expect(phone.locator('#values table')).toBeVisible();
    await noOverflow(phone,812);
    await phone.locator('#measure').evaluate(el=>el.scrollIntoView());
    await snapshot(phone,'calibration-coordinates-landscape');
    assert.equal(await phone.evaluate(()=>getComputedStyle(document.querySelector('.modes'),'::before').transitionDuration),'0s');
    await phone.evaluate(()=>{
      for(let i=0;i<8;i++){
        document.querySelector('.toolbar [data-mode=raw]').click();
        document.querySelector('.toolbar [data-mode=calibration]').click();
      }
    });
    await expect(phone.locator('#judgment')).toContainText('0.424');
    await expect(phone.locator('#after .calibrated:not(.under)')).toHaveCount(1);
    await expect(phone.locator('[data-case]')).toHaveCount(28);
    await phone.close();
    assert.deepEqual(errors,[]);
    console.log('Edge 离线 file:// 已通过 '+widths.length+' 种宽度、375px 模拟触屏及横屏、切换方向、视野、示例、候选、组合、换序、校准、键盘、减少动态效果和折叠表检查，未发起网络请求');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
