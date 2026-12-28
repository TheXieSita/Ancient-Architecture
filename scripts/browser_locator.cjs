// Offline, post-hoc check of the actual receiver-side crop + Web Worker pipeline.
// node scripts/browser_locator.cjs                    recompute from numbers only
// node scripts/browser_locator.cjs --images [--examples]   repeat on pinned photos
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const local = name => path.join(root, name);
const offline = 'frontend/src/features/desk/offline/';
const read = file => JSON.parse(fs.readFileSync(local(file),'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = file => hash(fs.readFileSync(local(file)));
const out = 'docs/browser-locator.json';
// Version and non-derived observations only. All other data are recomputed.
const fingerprint = 'e8069a0fb82646ec49e7a953c49e190ef40df052e7cb349e87664c529e3a3869';
const study = {
  qinian: {name:'locator_pairs',count:14,views:['wide','near'],other:'old',
    sha:'e92937ab71072501deef8f1eed81bfcc367fffc6b9ca45cdf212f4690c96a7b0'},
  castle: {name:'locator_castle',count:16,views:['A','B'],other:'wide',
    sha:'2abcb725fa9697bec943f4417bff9acc167a2b74f1d7cdb5b7d1a57aa1e48340'},
};
const inputs = {
  wide:['frontend/public/examples/qinian/wide.jpg',3000,2000,'4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38'],
  near:['frontend/public/examples/qinian/near.jpg',3888,2592,'cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe'],
  old:['frontend/public/examples/jintang/original.jpg',3072,1728,'11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c'],
  A:['work/followup-check/100_7101.JPG',2832,2128,'05de696ef02054a3d22af94f48fa3cb88df801cfe48561ad82010a130f408723'],
  B:['work/followup-check/100_7105.JPG',2832,2128,'e67d29ccf210fab3227fec99e5a32862d3266f81bf4694eeb30cbe984a0b309f'],
};
const photos = Object.fromEntries(Object.entries(inputs).map(([k,[,width,height,sha256]])=>
  [k,{sha256,size:[width,height],grid:[512,Math.round(512*height/width)]}]));
const bindings = ['caseFiles.ts','FindArea.tsx','locator.worker.ts','locator.js','groupGeometry.js',
  'locatorModel.json','RetakeMatch.tsx'].map(f=>offline+f).concat([
  'frontend/src/lib/photo.ts','scripts/locator_pairs.json','scripts/locator_castle.json',
  'docs/locator-eval.json','docs/locator-transfer.json','docs/group-geometry.json',
]);
const signatures = ()=>Object.fromEntries(bindings.map(f=>[path.basename(f),digest(f)]));

// A block gets its own blank page. Even when searching in the reverse direction,
// no target annotation, part name, prior suggestion or label is ever sent to it.
function harness(openPhoto,cropPhoto,scaled,compute) {
  let parts, target, grid;
  async function photo(encoded) {
    const bytes=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
    return openPhoto(new File([bytes],'test.jpg',{type:'image/jpeg'}));
  }
  const info = p=>[p.photo_id,p.width,p.height];
  globalThis.source = async ({encoded,boxes})=>{
    const p=await photo(encoded);
    try {
      parts=[];
      for(const pixels of boxes)parts.push({pixels,crop:(await cropPhoto(p,pixels)).crop});
      return info(p);
    } finally { p.bitmap.close(); }
  };
  globalThis.destination = async encoded=>{
    target?.bitmap.close();
    target=await photo(encoded);
    const canvas=scaled(target.bitmap,512).canvas;
    grid=[canvas.width,canvas.height];
    return [...info(target),grid];
  };
  globalThis.measure = async index=>{
    const rows={};
    for(const mode of ['single','guided']){
      const start=performance.now();
      const result=await compute({image:parts[index].crop},target.bitmap,
        new AbortController().signal,mode==='guided'?{parts,index}:undefined);
      const ms=Math.round(performance.now()-start);
      const boxes=result.choices.map(({box})=>{
        const xy=[box.left,box.top,box.right,box.bottom];
        const lattice=xy.map((x,i)=>Math.round(x*grid[i%2]));
        if(!xy.every((x,i)=>x===lattice[i]/grid[i%2]))throw Error('候选偏离搜索网格');
        return lattice;
      });
      rows[mode]={reason:result.reason,support:result.support||0,boxes,ms};
    }
    return rows;
  };
}

async function bundle() {
  const {build}=require('../frontend/node_modules/esbuild');
  const shared={bundle:true,minify:true,format:'iife',target:'es2022',charset:'utf8',write:false};
  const worker=(await build({...shared,entryPoints:[local(offline+'locator.worker.ts')]})).outputFiles[0].text;
  const result=await build({...shared,jsx:'automatic',outdir:local('work/round3/browser-locator'),
    define:{'process.env.NODE_ENV':'"production"'},
    stdin:{resolveDir:local(offline),contents:`
      import {openPhoto,cropPhoto} from './caseFiles';
      import {scaled,compute} from './FindArea';
      (${harness})(openPhoto,cropPhoto,scaled,compute);
    `},
    plugins:[{name:'local-worker',setup(b) {
      b.onResolve({filter:/^\.\/locator\.worker\?worker$/},()=>({path:'matcher',namespace:'inlined'}));
      b.onLoad({filter:/^matcher$/,namespace:'inlined'},()=>({
        contents:`export default function start() {
          const blob=new Blob([${JSON.stringify(worker)}],{type:'text/javascript'});
          const url=URL.createObjectURL(blob);
          try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
        }`,loader:'js',
      }));
      b.onLoad({filter:/fieldSheet\.css$/},args=>{
        assert.equal(args.path,local('frontend/src/features/desk/fieldSheet.css'));
        assert.equal(args.suffix,'?inline');
        return {contents:fs.readFileSync(args.path,'utf8'),loader:'text'};
      });
    }}],
  });
  const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text.replace(/\r\n?/g,'\n');
  assert.doesNotMatch(js,/<\/script/i);
  const sha=createHash('sha256').update(js).digest('base64');
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; connect-src 'none'; img-src data: blob:; worker-src blob:; script-src 'sha256-${sha}'; base-uri 'none'; form-action 'none'"><script>${js}</script>`;
}

function blocks(examples) {
  const list=[];
  for(const [dataset,{name,count,views,other,sha}] of Object.entries(study)){
    const file='scripts/'+name+'.json';
    assert.equal(digest(file),sha);
    if(examples&&dataset==='castle')continue;
    const {pairs}=read(file);
    assert.equal(pairs.length,count);
    const n=count/2;
    for(const start of views)for(const offset of [0,n]){
      const cross=views.find(k=>k!==start);
      const boxes=pairs.slice(offset,offset+n).map(p=>p[start]);
      const tasks=[cross,other].map(target=>({
        target,ids:boxes.map((_,i)=>{
          const prefix=dataset==='qinian'?(target===cross?'':'other-'):(target===cross?'castle-':'wide-');
          return prefix+start+'-'+String(offset+i+1).padStart(2,'0');
        }),
      }));
      list.push({dataset,start,group:1+offset/n,boxes,tasks});
    }
  }
  return list;
}

async function collect(examples) {
  const pages=blocks(examples);
  const encoded={};
  for(const k of Object.keys(inputs)){
    if(examples&&['A','B'].includes(k))continue;
    const [file,,,expected]=inputs[k];
    if(!fs.existsSync(local(file)))throw Error('缺少公开测试图 '+k+'，未尝试下载。');
    const bytes=fs.readFileSync(local(file));
    assert.equal(hash(bytes),expected,'公开测试图摘要不符 '+k);
    encoded[k]=bytes.toString('base64');
  }
  const html=await bundle();
  const {chromium}=require('../frontend/node_modules/@playwright/test');
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  const errors=[], records=[];
  try {
    const context=await browser.newContext({offline:true,acceptDownloads:false,serviceWorkers:'block',locale:'zh-CN'});
    await context.route(/^https?:/i,r=>{errors.push('请求外部资源');return r.abort();});
    for(const {start,group,boxes,tasks} of pages){
      const page=await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,100));});
      await page.setContent(html);
      assert.deepEqual(await page.evaluate(a=>globalThis.source(a),{encoded:encoded[start],boxes}),
        [photos[start].sha256,...photos[start].size]);
      for(const {target,ids} of tasks){
        const t=photos[target];
        assert.deepEqual(await page.evaluate(a=>globalThis.destination(a),encoded[target]),[t.sha256,...t.size,t.grid]);
        for(const [i,id] of ids.entries()){
          const row=await page.evaluate(i=>globalThis.measure(i),i);
          records.push({id,...row});
        }
        assert.deepEqual(errors,[]);
        console.log(start,'第',group,'组 →',target,'累计',records.length);
      }
      await page.close();
    }
    await context.close();
    assert.deepEqual(errors,[]);
    return {edge:browser.version(),records};
  } finally {await browser.close();}
}

function validate({single,guided},n,[w,h]){
  for(const v of [single,guided]){
    assert.ok(Number.isSafeInteger(v.ms)&&v.ms>=0);
    assert.ok(Array.isArray(v.boxes));
    for(const b of v.boxes){
      assert.ok(b.length===4&&b.every(Number.isSafeInteger));
      const [x,y,r,d]=b;
      assert.ok(x>=0&&y>=0&&r<=w&&d<=h&&x<r&&y<d);
    }
  }
  assert.equal(single.support,0);
  assert.ok(single.boxes.length<=3);
  if(single.reason==='ambiguous')assert.notEqual(single.boxes.length,1);
  else if(single.reason)assert.ok(['weak','flat','size','alpha'].includes(single.reason)&&!single.boxes.length);
  else assert.ok(single.boxes.length);
  if(guided.reason==='guided'){
    assert.equal(guided.boxes.length,1);
    assert.ok(Number.isSafeInteger(guided.support)&&guided.support>=3&&guided.support<n);
  } else {
    assert.equal(guided.reason,'unsupported');
    assert.equal(guided.boxes.length+guided.support,0);
  }
}

const hit=score=>score>=.5;
const top=entry=>hit(entry.iou[0]);
const any=entry=>entry.iou.some(hit);
const shown=entry=>entry.boxes.length>0;
const first=row=>shown(row.guided)?row.guided:row.single;
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function statistics(rows){
  const n=fn=>rows.filter(fn).length;
  const count=fn=>({shown:n(r=>shown(fn(r))),top1:n(r=>top(fn(r))),top3:n(r=>any(fn(r)))});
  const modes=key=>({single:count(r=>r[key].single),guided:count(r=>r[key].guided),
    guidedElseSingle:count(r=>first(r[key]))});
  const ids=fn=>rows.filter(fn).map(r=>r.id);
  return {
    n:rows.length,pillow:modes('pillow'),edge:modes('edge'),
    changed:{
      single:ids(r=>!equal(r.edge.single.boxes,r.pillow.single.boxes)),
      guided:ids(r=>!equal(r.edge.guided.boxes,r.pillow.guided.boxes)),
      firstGained:ids(r=>top(first(r.edge))&&!top(first(r.pillow))),
      firstLost:ids(r=>!top(first(r.edge))&&top(first(r.pillow))),
    },
    edgeOnly:{
      guidedAddsHit:ids(r=>top(r.edge.guided)&&!top(r.edge.single)),
      guidedOverridesHit:ids(r=>shown(r.edge.guided)&&!top(r.edge.guided)&&top(r.edge.single)),
      guidedWrong:ids(r=>shown(r.edge.guided)&&!top(r.edge.guided)),
      singleOtherRank:ids(r=>any(r.edge.single)&&!top(r.edge.single)),
      neitherShown:n(r=>!shown(first(r.edge))),
      neitherHit:n(r=>!any(r.edge.single)&&!any(r.edge.guided)),
      filledPixelDifference:ids(r=>[r.edge.single,r.edge.guided].some(v=>
        v.iou.some((score,i)=>hit(score)!==hit(v.filledIou[i])))),
    },
  };
}

function timings(rows) {
  return Object.fromEntries(['single','guided'].map(k=>{
    const values=rows.map(r=>r[k].ms).sort((a,b)=>a-b);
    const pct=f=>values[Math.ceil(f*values.length)-1];
    return [k,{n:values.length,medianMs:(values[values.length/2-1]+values[values.length/2])/2,
      p95Ms:pct(.95),maxMs:pct(1)}];
  }));
}

async function report({edge,code,records}) {
  assert.deepEqual(signatures(),code,'浏览器找位代码、标注或基线发生变化');
  const {overlap}=await import('../frontend/src/features/desk/offline/locator.js');
  const index=rows=>new Map(rows.map(row=>[row.id,row]));
  const base=index([...read('docs/locator-eval.json').trials,...read('docs/locator-transfer.json').trials]);
  const prior=index(read('docs/group-geometry.json').records);
  const results=[];
  for(const {dataset,start,group,boxes,tasks} of blocks(false)){
    const {pairs}=read('scripts/'+study[dataset].name+'.json');
    for(const {target,ids} of tasks)for(const [i,id] of ids.entries()){
      const row=records[results.length];
      assert.equal(row.id,id);
      const p=base.get(id),g=prior.get(id);
      const {size,grid}=photos[target];
      assert.deepEqual([p.target,g.dataset,g.start,g.group],[target,dataset,start,group]);
      validate(row,boxes.length,grid);
      const ref=pairs[(group-1)*boxes.length+i][target]||null;
      assert.equal(ref!==null,g.target==='cross');
      const expected=p.expected;
      if(ref)ref.forEach((v,k)=>assert.ok(Math.abs(v*grid[k%2]/size[k%2]-expected[k])<=.0000051));
      else assert.equal(expected,null);
      // Compare on the exact search lattice used in the Pillow reports. Also test
      // RetakeMatch's outward rounding to native pixels when a candidate is tried.
      const score=box=>expected?overlap(box,expected):null;
      const pixel=box=>box.map((v,j)=>(j<2?Math.floor:Math.ceil)(v/grid[j%2]*size[j%2]));
      const observed=({boxes,reason,support,ms})=>({boxes,reason,support,ms,
        iou:boxes.map(score),filledIou:boxes.map(b=>ref?overlap(pixel(b),ref):null)});
      const frozen=boxes=>({boxes,iou:boxes.map(score)});
      const pillow={
        single:frozen(p.reason==='ambiguous'&&p.options.length<2?[]:p.options.map(o=>o.box)),
        guided:frozen(g.chosen?[g.chosen]:[]),
      };
      assert.equal(top(first(pillow)),hit(g.first));
      assert.equal(shown(first(pillow)),g.shown);
      results.push({id,dataset,start,target,group,source:boxes[i],expected,pillow,
        edge:{single:observed(row.single),guided:observed(row.guided)}});
    }
  }
  assert.equal(results.length,120);
  assert.equal(records.length,results.length);
  const stats={};
  for(const k of ['qinian','castle','positive','negative']){
    stats[k]=statistics(results.filter(r=>k==='negative'?!r.expected:r.expected&&(k==='positive'||k===r.dataset)));
  }
  assert.deepEqual(Object.values(stats).map(r=>r.n),[28,32,60,60]);
  return {format:'browser-locator-v1',edge,code,photos,stats,timing:timings(records),records:results};
}

// Times are local observations, not part of equality across browser runs.
function extract(data) {
  const raw=({reason,support,boxes,ms})=>({reason,support,boxes,ms});
  return data.records.map(({id,edge})=>({id,single:raw(edge.single),guided:raw(edge.guided)}));
}
const comparable=rows=>rows.map(({id,single,guided})=>({id,
  single:{...single,ms:0},guided:{...guided,ms:0}}));

async function main(){
  const args=process.argv.slice(2);
  assert.ok(args.every(k=>['--images','--examples'].includes(k)),'仅支持 --images 和 --examples');
  const examples=args.includes('--examples');
  const data=read(out);
  const recorded=extract(data);
  assert.equal(hash(JSON.stringify([data.edge,recorded])),fingerprint,'封存的 Edge 回执发生变化');
  assert.deepEqual(await report({...data,records:recorded}),data,'封存结果复算失败');
  console.log('已离线复算封存坐标，Edge',data.edge);
  for(const [name,{n,pillow,edge}] of Object.entries(data.stats)){
    const brief=v=>[v.shown,v.top1,v.top3].join('/');
    console.log(name,n,'出框/首中/前三中，Edge 单区',brief(edge.single),'参照',brief(edge.guided),
      '参照无框回单区',brief(edge.guidedElseSingle),'Pillow 同规则',brief(pillow.guidedElseSingle));
  }
  if(args.includes('--images')||examples){
    const {edge,records}=await collect(examples);
    const frozen=examples?recorded.filter((_,i)=>data.records[i].dataset==='qinian'):recorded;
    console.log('当前实测 Edge',edge,timings(records));
    const actual=comparable(records),expected=comparable(frozen);
    assert.equal(actual.length,expected.length);
    for(const [i,r] of actual.entries())assert.deepEqual(r,expected[i],'当前设备候选与封存结果有差异 '+r.id);
    console.log('已复验',records.length,'条浏览器记录，坐标、顺序、提示和支持数一致。');
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
