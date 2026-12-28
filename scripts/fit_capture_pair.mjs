// Deterministic all-row updates. No evaluator image or source ID is an input to fit().
import {readFileSync} from 'node:fs';
import {describeFrame, pairVector, compareFrames} from '../frontend/src/features/desk/offline/pairQuality.js';

const payload=JSON.parse(readFileSync(0,'utf8'));
const labels=['stable','sharper','softer','lighter','darker'];
const features=['log_brightness','white_change','black_change','log_contrast','log_edge','log_edge_ratio','log_texture'];
function prepare(names){
  return names.flatMap(name=>payload.data[name].map(row=>({
    id:row.id,
    ...Object.fromEntries(Object.entries(row.values).map(([key,value])=>[
      key,describeFrame(Buffer.from(value,'base64'),row.width,row.height),
    ])),
  })));
}
function trials(photos,level){
  const tests=[];
  for(const row of photos){
    const a=row.original;
    tests.push({id:row.id,a,b:level==='standard'?a:level==='stress'?row.stress_ref:row.jpeg,target:'stable'});
    for(const [tag,forward,reverse] of [['soft','softer','sharper'],['dim','darker','lighter'],['light','lighter','darker']]){
      const b=row[level+'_'+tag];
      tests.push({id:row.id,a,b,target:forward},{id:row.id,a:b,b:a,target:reverse});
    }
  }
  return tests;
}
function fit(train){
  const rows=train.map(({a,b,target})=>({x:pairVector(a,b),y:labels.indexOf(target)}));
  const scale=features.map((_,i)=>Math.max(.0001,Math.sqrt(rows.reduce((sum,r)=>sum+r.x[i]**2,0)/rows.length)));
  for(const r of rows)r.x=[...r.x.map((v,i)=>v/scale[i]),1];
  const weights=labels.map(()=>Array(features.length+1).fill(0));
  for(let step=0;step<550;step++){
    const total=weights.map(row=>row.map(()=>0));
    for(const {x,y} of rows){
      const logits=weights.map(row=>row.reduce((sum,w,i)=>sum+w*x[i],0));
      const high=Math.max(...logits);
      const exps=logits.map(value=>Math.exp(value-high));
      const mass=exps.reduce((a,b)=>a+b,0);
      for(let j=0;j<labels.length;j++){
        const error=exps[j]/mass-Number(j===y);
        for(let i=0;i<x.length;i++)total[j][i]+=error*x[i];
      }
    }
    for(let j=0;j<labels.length;j++){
      for(let i=0;i<=features.length;i++){
        const ridge=i===features.length?0:.0015*weights[j][i];
        weights[j][i]-=.24*(total[j][i]/rows.length+ridge);
      }
    }
  }
  const rounded=x=>Number(x.toFixed(9));
  return {version:'pair-v1',features,labels,scale:scale.map(rounded),weights:weights.map(row=>row.map(rounded))};
}
// The comparison rule sees both frames too. Give it the same geometry and
// saturation guards, but do not give it the trained model's abstentions.
function baseline(a,b,output){
  if(output.reason&&!['ambiguous','mixed'].includes(output.reason))return 'uncertain';
  const light=b.mean-a.mean,delta=b.edge-a.edge;
  if(Math.abs(light)>24)return light>0?'lighter':'darker';
  if(Math.abs(delta)>1.8)return delta>0?'sharper':'softer';
  return 'stable';
}
function summarize(rows,field){
  return {total:rows.length,correct:rows.filter(r=>r[field]===r.target).length,
    deferred:rows.filter(r=>r[field]==='uncertain').length,
    reversed:rows.filter(r=>({sharper:'softer',softer:'sharper',lighter:'darker',darker:'lighter'})[r.target]===r[field]).length};
}
function heldOut(photos,level,model){
  const rows=trials(photos,level).map(({a,b,id,target})=>{
    const result=compareFrames(a,b,model);
    return {id,target,baseline:baseline(a,b,result),output:result.label,
      ...(result.reason?{reason:result.reason}:{score:Number(result.score.toFixed(5))})};
  });
  return {model:summarize(rows,'output'),baseline:summarize(rows,'baseline'),rows};
}
function controls(photos,model){
  const groups={};
  function check(name,id,a,b){
    const output=compareFrames(a,b,model);
    const cell=groups[name]??={correct:0,total:0,deferred:0,rows:[]};
    cell.total++;
    cell.correct+=Number(output.label==='uncertain'||(name==='shift'&&output.label==='stable'));
    cell.deferred+=Number(output.label==='uncertain');
    cell.rows.push({id,output:output.label,reason:output.reason});
  }
  photos.forEach((row,i)=>{
    const a=row.original, id=row.id;
    // The last column wraps within its own row. Never borrow a training tile.
    check('different',id,a,photos[i%6===5?i-5:i+1].original);
    check('flat',id,a,describeFrame(Buffer.alloc(96*96,128),a.width,a.height));
    check('white',id,a,describeFrame(Buffer.alloc(96*96,255),a.width,a.height));
    check('alpha',id,a,{...a,transparent:true});
    check('aspect',id,a,{...a,width:a.width*1.35});
    check('noise',id,a,row.noise);
    check('shift',id,a,row.shift);
  });
  return groups;
}
function run(sources,holdout){
  const training=prepare(sources);
  const rows=['standard','mild'].flatMap(level=>trials(training,level));
  const first=fit(rows);
  for(const row of training){
    for(const key of ['repeat_0.97','repeat_1.03','repeat_codec']){
      const a=row.original,b=row[key];
      rows.push({a,b,target:'stable'},{a:b,b:a,target:'stable'});
    }
  }
  const model=fit(rows);
  const unseen=prepare(holdout);
  const initial=Object.fromEntries(['standard','mild'].map(level=>[level,heldOut(unseen,level,first).model]));
  return {model,report:{sources,holdout,initial,fit:rows.length,
    standard:heldOut(unseen,'standard',model),mild:heldOut(unseen,'mild',model),
    stress:heldOut(unseen,'stress',model),controls:controls(unseen,model)}};
}
if(payload.auditHoldout===true){
  // Evaluate the shipped weights without invoking either training fold.
  const model=JSON.parse(readFileSync(new URL('../frontend/src/features/desk/offline/pairModel.json',import.meta.url),'utf8'));
  const reports=Object.fromEntries(Object.keys(payload.data).map(name=>{
    const photos=prepare([name]);
    return [name,{standard:heldOut(photos,'standard',model),mild:heldOut(photos,'mild',model),
      stress:heldOut(photos,'stress',model),controls:controls(photos,model)}];
  }));
  process.stdout.write(JSON.stringify(reports));
}else{
  const forward=run(payload.train,payload.held);
  const reverse=run(payload.held,payload.train);
  process.stdout.write(JSON.stringify({model:forward.model,forward:forward.report,reverse:reverse.report}));
}
