// All generated perturbations are transient samples made from the public Jintang training image.
// Each positive has a known rectangle; other windows in the same frame are hard negatives.
import {readFileSync} from 'node:fs';
import {LOCATION_FEATURES as names,prepareSearch,proposals,locate,overlap} from '../frontend/src/features/desk/offline/locator.js';

const input=JSON.parse(readFileSync(0,'utf8'));
const asRaster=im=>({...im,data:Buffer.from(im.data,'base64')});
const rounded=v=>Number(v.toFixed(8));
const dot=(x,w)=>x.reduce((s,f,j)=>s+f*w[j],0);
function randomStream(seed){
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
}
function patch(image,box,random,severity){
  const [x,y,r,b]=box, W=r-x,H=b-y;
  const unit=132/Math.max(W,H);
  const width=Math.round(W*unit),height=Math.round(H*unit);
  const data=new Uint8ClampedArray(width*height*4);
  const wave=()=>severity*(2*random()-1);
  const skewX=wave()*.155,skewY=wave()*.12, tiltX=wave()*.25,tiltY=wave()*.23;
  const gains=[wave()*24,wave()*24,wave()*24],saturation=1+wave()*.50;
  const shade=wave()*.45,light=1+wave()*.42;
  const blur=severity*random()*1.5;
  for(let i=0;i<height;i++)for(let j=0;j<width;j++){
    const u=(j+.5)/width-.5,v=(i+.5)/height-.5;
    const col=x+W*(u+.5+skewX*v+tiltX*u*v);
    const row=y+H*(v+.5+skewY*u+tiltY*v*u);
    const a=[0,0,0];
    for(const dy of [-blur,blur])for(const dx of [-blur,blur]){
      const srcX=Math.min(image.width-1,Math.max(0,Math.floor(col+dx)));
      const srcY=Math.min(image.height-1,Math.max(0,Math.floor(row+dy)));
      const n=(srcY*image.width+srcX)*4;
      for(let k=0;k<3;k++)a[k]+=image.data[n+k]/4;
    }
    const i0=(i*width+j)*4;
    const gray=.299*a[0]+.587*a[1]+.114*a[2];
    for(let k=0;k<3;k++){
      const pixel=(gray+saturation*(a[k]-gray))*(light+v*shade);
      data[i0+k]=pixel+gains[k]+wave()*5;
    }
    data[i0+3]=255;
  }
  return {width,height,data};
}

function examples(image,count,seed) {
  const target=prepareSearch(image),random=randomStream(seed);
  const pieces=[];
  for(let i=0;i<count;i++){
    const w=32+Math.round(168*random()),h=Math.round(Math.min(177,Math.max(28,w*(.42+random()*.98))));
    const x=Math.floor(random()*(image.width-w)),y=Math.floor(random()*(image.height-h));
    const box=[x,y,x+w,y+h];
    const query=prepareSearch(patch(image,box,random,[.35,.85,1.25,1.55][i%4]));
    const {rows}=proposals(query,target);
    pieces.push({query,box,rows});
  }
  return {pieces,target};
}

function fit() {
  const training=examples(asRaster(input.training),200,197701);
  const train=training.pieces.flatMap(({box,rows})=>rows.map(row=>({
    features:row.features, iou:overlap(box,row.box)
  }))).filter(r=>r.iou>=.5||r.iou<.28);
  const pos=train.filter(r=>r.iou>=.5).length, neg=train.length-pos;
  if(!pos||!neg)throw Error('候选中没有足够的对照样本');
  const mean=names.map((_,i)=>train.reduce((s,r)=>s+r.features[i],0)/train.length);
  const scale=mean.map((m,i)=>Math.max(.00001,Math.sqrt(train.reduce((s,r)=>s+(r.features[i]-m)**2,0)/train.length)));
  const samples=train.map(({features,iou})=>({
    f:features.map((v,i)=>(v-mean[i])/scale[i]), y:Number(iou>=.5),
    weight:iou>=.5?.36/pos:.64/neg,
  }));
  const weights=names.map(()=>0);
  let offset=0;
  for(let round=0;round<500;round++){
    const gradient=weights.map(w=>w*.014);
    let shift=0;
    for(const {f,y,weight} of samples){
      const error=(1/(1+Math.exp(-offset-dot(f,weights)))-y)*weight;
      shift+=error;
      for(let i=0;i<f.length;i++)gradient[i]+=error*f[i];
    }
    offset-=.23*shift;
    for(let i=0;i<weights.length;i++)weights[i]-=.23*gradient[i];
  }
  const model={version:'relocate-v1',names,mean:mean.map(rounded),scale:scale.map(rounded),
    weights:weights.map(rounded),bias:rounded(offset),cutoff:.8,margin:.13};
  const figures={windows:training.pieces.length,positive:pos,negative:neg};
  return {model,figures};
}

function diagnostics() {
  const {pieces,target}=examples(asRaster(input.training),48,202701);
  const {model}=input;
  return pieces.map(({query,box,rows},id)=>{
    const {reason,options}=locate(query,target,model);
    const ungated=locate(query,target,{...model,cutoff:0}).options;
    const iou=row=>row?rounded(overlap(row.box,box)):0;
    return {id,box,raw:iou(rows[0]),ungated:iou(ungated[0]),first:iou(options[0]),best:Math.max(0,...options.map(iou)),reason};
  });
}

function trials(){
  const targets=Object.fromEntries(Object.entries(input.targets).map(([key,img])=>[key,prepareSearch(asRaster(img))]));
  const {model}=input;
  return input.cases.map(({id,template,target,expected,naive})=>{
    const query=prepareSearch(asRaster(template)), im=targets[target];
    const {rows}=proposals(query,im);
    const {reason,options}=locate(query,im,model);
    const ungated=locate(query,im,{...model,cutoff:0}).options;
    const iou=box=>expected&&box?rounded(overlap(box,expected)):null;
    const record=option=>({box:option.box,rank:rounded(option.score),overlap:iou(option.box)});
    return {id,target,expected,naive,copy:iou(naive),coarse:rows.length?record(rows[0]):null,
      reason,options:options.map(record),ungated:ungated.map(record)};
  });
}
const main={train:fit,validate:diagnostics,evaluate:trials}[input.action];
if(!main)throw Error('未知模式');
console.log(JSON.stringify(main()));
