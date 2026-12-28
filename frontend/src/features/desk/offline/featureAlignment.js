// Two user-selected originals, processed entirely in a worker. Descriptors and
// correspondence pairs live only until that worker exits. All units are pixels.
import {overlap,prepareSearch,locate} from './locator.js';
export const ALIGN_SIDE=960;
const length=Math.hypot;
const square=x=>x*x;
const distance=(a,b)=>length(a.x-b.x,a.y-b.y);
const dot=(a,b)=>{
  let d=0;
  for(let i=0;i<128;i+=4)d+=a[i]*b[i]+a[i+1]*b[i+1]+a[i+2]*b[i+2]+a[i+3]*b[i+3];
  return d;
};

export function luminance({width,height,data}) {
  if(Math.max(width,height)>ALIGN_SIDE||data.length!==4*width*height)throw Error('图像尺寸不符');
  const gray=new Float32Array(width*height);
  let transparent=false;
  for(let i=0;i<gray.length;i++){
    gray[i]=.299*data[4*i]+.587*data[4*i+1]+.114*data[4*i+2];
    transparent ||= data[4*i+3]<255;
  }
  return {gray,width,height,transparent};
}

// Area resampling retains the outline when going across several octaves.
function shrink(frame,ratio) {
  if(ratio===1)return frame;
  const {width:w,height:h,gray}=frame;
  const width=Math.round(w/ratio),height=Math.round(h/ratio);
  const col=new Float32Array(width*h);
  const out=new Float32Array(width*height);
  const sx=width/w,sy=height/h;
  for(let x=0;x<w;x++) {
    const i=Math.floor(sx*x),split=Math.min(1,(i+1-sx*x)/sx);
    for(let y=0;y<h;y++){
      const n=y*width+i;
      col[n]+=gray[y*w+x]*split;
      if(i+1<width)col[n+1]+=gray[y*w+x]*(1-split);
    }
  }
  for(let y=0;y<h;y++) {
    const j=Math.floor(sy*y),split=Math.min(1,(j+1-sy*y)/sy);
    for(let x=0;x<width;x++){
      const n=j*width+x;
      out[n]+=col[y*width+x]*split*sx*sy;
      if(j+1<height)out[n+width]+=col[y*width+x]*(1-split)*sx*sy;
    }
  }
  return {width,height,gray:out};
}

const kernel=[];
for(let y=-15;y<=15;y++)for(let x=-15;x<=15;x++) {
  const weights=[];
  const u=1.5+x/8,v=1.5+y/8;
  for(let j=Math.floor(v);j<=v+1;j++)for(let i=Math.floor(u);i<=u+1;i++){
    if(i>=0&&i<4&&j>=0&&j<4)weights.push([(j*4+i)*8,
      (1-Math.abs(i-u))*(1-Math.abs(j-v))*Math.exp(-(x*x+y*y)/222)]);
  }
  kernel.push({x,y,weights});
}

function describe(x,y,w,mag,bin,part) {
  const v=new Float32Array(128);
  const origin=x+y*w;
  for(const step of kernel) {
    const p=origin+step.y*w+step.x;
    const low=bin[p],high=(low+1)&7;
    for(const [i,f] of step.weights){
      const value=mag[p]*f;
      v[i+low]+=value*(1-part[p]);
      v[i+high]+=value*part[p];
    }
  }
  let total=0;
  for(const value of v)total+=value;
  if(total<200)return;
  for(let i=0;i<128;i++)v[i]=Math.sqrt(v[i]/total);
  return v;
}

function corners(frame,scale) {
  const {width:w,height:h,gray:g}=shrink(frame,scale);
  const n=w*h;
  if(Math.min(w,h)<45)return [];
  const dx=new Float32Array(n),dy=new Float32Array(n),mag=new Float32Array(n),
    bin=new Uint8Array(n),part=new Float32Array(n);
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const p=y*w+x;
    const a=2*(g[p+1]-g[p-1]),b=2*(g[p+w]-g[p-w]);
    const d=g[p+w+1]-g[p-w-1],e=g[p-w+1]-g[p+w-1];
    const u=dx[p]=(a+d+e)/8, v=dy[p]=(b+d-e)/8;
    mag[p]=Math.sqrt(u*u+v*v);
    const angle=Math.atan2(v,u)*(4/Math.PI)+4;
    bin[p]=Math.floor(angle)%8;
    part[p]=angle-Math.floor(angle);
  }
  const energies=new Float32Array(n);
  for(let y=16;y<h-16;y++)for(let x=16;x<w-16;x++){
    let xx=0,yy=0,xy=0;
    for(let i=y-1;i<=y+1;i++)for(let j=x-1;j<=x+1;j++){
      const p=i*w+j;
      xx+=dx[p]*dx[p];yy+=dy[p]*dy[p];xy+=dx[p]*dy[p];
    }
    energies[y*w+x]=(xx*yy-xy*xy)/(xx+yy+1);
  }
  const candidates=[];
  for(let y=17;y<h-17;y++)for(let x=17;x<w-17;x++) {
    const p=y*w+x,k=energies[p];
    if(k<150||k<=energies[p-1]||k<energies[p+1]||k<=energies[p-w]||k<energies[p+w]||
       k<=energies[p-w-1]||k<=energies[p-w+1]||k<energies[p+w+1]||k<energies[p+w-1])continue;
    candidates.push({x,y,k});
  }
  const result=[], taken=new Uint8Array(n);
  const tiles=new Uint8Array(48);
  for(const {x,y} of candidates.sort((a,b)=>b.k-a.k)) {
    const pos=y*w+x;
    const t=Math.floor(8*x/w)+8*Math.floor(6*y/h);
    if(taken[pos]||tiles[t]>=18)continue;
    const desc=describe(x,y,w,mag,bin,part);
    if(!desc)continue;
    result.push({x:(x+.5)*frame.width/w,y:(y+.5)*frame.height/h,desc,scale});
    tiles[t]++;
    for(let j=-7;j<=7;j++)taken.fill(1,pos+j*w-7,pos+j*w+8);
    if(result.length>=Math.max(60,270/scale))break;
  }
  return result;
}

export function features(frame) {
  if(frame.transparent)return [];
  const all=[];
  for(let n=0;n<8;n++)all.push(...corners(frame,2**(n/3)));
  return all;
}

function update(row,id,score,other){
  if(score<=row.next)return;
  if(score>row.best){
    if(row.index>=0 && distance(other[row.index],other[id])>10)row.next=row.best;
    row.best=score;row.index=id;
  }else if(distance(other[row.index],other[id])>10)row.next=score;
}

const record=()=>({index:-1,best:0,next:0});

export function match(left,right) {
  const one=left.map(record),two=right.map(record);
  for(let i=0;i<left.length;i++){
    const source=left[i].desc;
    for(let j=0;j<right.length;j++){
      const score=dot(source,right[j].desc);
      if(score<.65)continue;
      update(one[i],j,score,right);
      update(two[j],i,score,left);
    }
  }
  const pairs=[];
  one.forEach(({index:j,best,next},i)=>{
    if(j<0||two[j].index!==i||best<.72)return;
    const ratio=(1-best)/(1-Math.min(.9999,Math.max(next,two[j].next)));
    if(ratio>.91)return;
    const a=left[i],b=right[j];
    pairs.push({x:a.x,y:a.y,u:b.x,v:b.y,scale:b.scale/a.scale,confidence:1-ratio});
  });
  // The same corner can occur in multiple levels. Count it at most once.
  const clean=[];
  for(const p of pairs.sort((a,b)=>b.confidence-a.confidence)){
    if(clean.some(q=>distance(p,q)<7||length(p.u-q.u,p.v-q.v)<7))continue;
    clean.push(p);
    if(clean.length===150)break;
  }
  return clean;
}

const project=([a,b,c,d,e,f],p)=>({x:a*p.x+b*p.y+c,y:d*p.x+e*p.y+f});
const det=([a,b,,d,e])=>a*e-b*d;
const scale=m=>Math.sqrt(det(m));
const residual=(m,p)=>{
  const t=project(m,p);
  return length(t.x-p.u,t.y-p.v);
};
const admissible=m=>{
  const [a,b,,d,e]=m;
  const s=scale(m);
  return s>.18&&s<5.6&&a>.64*s&&e>.64*s&&length(b,d)<s*.7&&length(b+d,a-e)<.53*s;
};

function pairFit(p,q) {
  const x=p.x-q.x,y=p.y-q.y,u=p.u-q.u,v=p.v-q.v;
  const energy=x*x+y*y;
  if(energy<400||u*u+v*v<400)return;
  const a=(x*u+y*v)/energy,b=(x*v-y*u)/energy;
  return [a,-b,p.u-a*p.x+b*p.y,b,a,p.v-b*p.x-a*p.y];
}

function refit(pairs,initial,centre,radius) {
  let x0=0,y0=0,u0=0,v0=0,weight=0;
  const weights=pairs.map(p=>{
    const w=(.35+p.confidence)/(1+(centre?square(distance(p,centre)/radius):0));
    x0+=w*p.x;y0+=w*p.y;u0+=w*p.u;v0+=w*p.v;weight+=w;
    return w;
  });
  x0/=weight;y0/=weight;u0/=weight;v0/=weight;
  let xx=0,xy=0,yy=0,xu=0,xv=0,yu=0,yv=0;
  for(const [i,p] of pairs.entries()){
    const w=weights[i],x=p.x-x0,y=p.y-y0,u=p.u-u0,v=p.v-v0;
    xx+=w*x*x;xy+=w*x*y;yy+=w*y*y;
    xu+=w*x*u;yu+=w*y*u;xv+=w*x*v;yv+=w*y*v;
  }
  // Penalise deviations from the initial similarity, especially along poorly
  // sampled directions. A row of doors cannot determine vertical scale.
  const ridge=.032*(xx+yy)+1;
  xx+=ridge;yy+=ridge;
  xu+=ridge*initial[0];yu+=ridge*initial[1];xv+=ridge*initial[3];yv+=ridge*initial[4];
  const inv=1/(xx*yy-xy*xy);
  const a=(xu*yy-yu*xy)*inv,b=(yu*xx-xu*xy)*inv;
  const d=(xv*yy-yv*xy)*inv,e=(yv*xx-xv*xy)*inv;
  const model=[a,b,u0-a*x0-b*y0,d,e,v0-d*x0-e*y0];
  return admissible(model)?model:initial;
}

function inView(matrix,pairs,tol) {
  const s=scale(matrix);
  return pairs.filter(p=>p.scale>=s*.5&&p.scale<=s*2&&residual(matrix,p)<=tol);
}

export function estimate(matches,source,target,focus={x:source.width/2,y:source.height/2}) {
  if(matches.length<6)return;
  const edge=Math.min(Math.max(target.width,target.height),Math.max(source.width,source.height));
  const modes=[];
  const radius=.13*edge;
  const importance=p=>1/(1+square(distance(p,focus)/radius));
  for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
    const m=pairFit(matches[i],matches[j]);
    if(!m||!admissible(m))continue;
    const tol=4+Math.min(1,scale(m))*.015*edge;
    const group=inView(m,matches,tol);
    if(group.length<6)continue;
    const score=group.reduce((s,p)=>s+importance(p)*(1+p.confidence)*(1-.62*square(residual(m,p)/tol)),0);
    modes.push({matrix:m,score,tol});
  }
  if(!modes.length)return;
  modes.sort((a,b)=>b.score-a.score);
  const {matrix:init,score,tol}=modes[0];
  const rival=modes.find(({matrix:m})=>distance(project(m,focus),project(init,focus))>tol*2);
  if(rival && rival.score>score*.92)return;
  let matrix=init,inliers;
  for(const factor of [1.15,1.15,1]) {
    inliers=inView(matrix,matches,tol*factor);
    if(inliers.length<6)return;
    matrix=refit(inliers,matrix,focus,radius);
  }
  const extent=key=>Math.max(...inliers.map(p=>p[key]))-Math.min(...inliers.map(p=>p[key]));
  if(Math.min(length(extent('x'),extent('y')),length(extent('u'),extent('v')))<edge*.105)return;
  if(inliers.filter(p=>p.confidence>.25).length<4)return;
  return {inliers,matrix,tol,score};
}

export function projected(matches,source,target,box) {
  const [x,y,r,b]=box;
  const centre={x:(x+r)/2,y:(y+b)/2};
  const result=estimate(matches,source,target,centre);
  if(!result)return null;
  const {inliers,matrix}=result;
  // A highly asymmetric field of view can place the entire original crop off screen.
  const near=Math.min(...inliers.map(p=>distance(centre,p)));
  const s=scale(matrix);
  const d=length(x-r,y-b);
  if(near>Math.max(.27*Math.max(source.width,source.height),d*.95))return null;
  const p=project(matrix,centre);
  const w=(r-x)*length(matrix[0],matrix[3]),h=(b-y)*length(matrix[1],matrix[4]);
  if(Math.min(w,h,r-x,b-y)<10)return null;
  return {box:[p.x-w/2,p.y-h/2,p.x+w/2,p.y+h/2],support:inliers.length,
    scale:s,near,centre,projection:p,matrix,anchors:inliers.slice().sort((a,b)=>distance(centre,a)-distance(centre,b)).slice(0,4)};
}

// Re-check the region itself. Two similar façades or two planes of a projecting
// roof can agree globally and be wrong here. Search just around the estimate.
const side=12;
function integral(frame){
  if(frame.summed)return frame.summed;
  const {gray,width,height}=frame;
  const stride=width+1;
  const arr=new Float64Array(stride*(height+1));
  for(let row=0;row<height;row++){
    let total=0;
    for(let col=0;col<width;col++){
      total+=gray[row*width+col];
      const p=row*stride+col+1;
      arr[p+stride]=arr[p]+total;
    }
  }
  frame.summed=arr;
  return arr;
}

function summarise(frame,box,out){
  const [x,y,r,b]=box;
  if(x<0||y<0||r>frame.width||b>frame.height||r-x<side||b-y<side)return false;
  const stride=frame.width+1;
  const count=side*side;
  const arr=integral(frame);
  let mean=0,squares=0;
  for(let j=0,index=0;j<side;j++){
    const a=Math.round(y+j*(b-y)/side),d=Math.round(y+(j+1)*(b-y)/side);
    for(let i=0;i<side;i++){
      const left=Math.round(x+i*(r-x)/side),right=Math.round(x+(i+1)*(r-x)/side);
      const value=(arr[stride*d+right]-arr[stride*d+left]-arr[stride*a+right]+arr[stride*a+left])/
        ((d-a)*(right-left));
      out[index++]=value;
      mean+=value;squares+=value*value;
    }
  }
  mean/=count;
  const sd=Math.sqrt(Math.max(0,squares/count-mean*mean));
  if(sd<6)return false;
  for(let i=0;i<count;i++)out[i]=Math.min(2.6,Math.max(-2.6,(out[i]-mean)/sd));
  return true;
}

function similarity(a,b) {
  let prod=0,aa=0,bb=0,edges=0,ea=0,eb=0;
  for(let i=0;i<side**2;i++){
    if(i%side&&i>=side){
      const x=a[i]-a[i-1],y=a[i]-a[i-side],u=b[i]-b[i-1],v=b[i]-b[i-side];
      edges+=x*u+y*v;
      ea+=x*x+y*y;eb+=u*u+v*v;
    }
    prod+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];
  }
  const shade=prod/Math.sqrt(aa*bb+.00001);
  const detail=edges/Math.sqrt(ea*eb+.00001);
  return .57*shade+.43*detail;
}

function localCheck(source,target,box,guess) {
  const [x,y,r,b]=guess;
  const cx=(x+r)/2,cy=(y+b)/2,w=r-x,h=b-y;
  const a=new Float32Array(side**2),g=new Float32Array(side**2);
  if(!summarise(source,box,a)||w<side||h<side)return;
  const candidates=[];
  function inspect(px,py,width,height) {
    const choice=[px-width/2,py-height/2,px+width/2,py+height/2].map(Math.round);
    if(!summarise(target,choice,g))return;
    const score=similarity(a,g);
    const movement=length((px-cx)/w,(py-cy)/h);
    const change=length(Math.log(width/w),Math.log(height/h));
    const rank=score-.21*movement-.13*change;
    candidates.push({box:choice,score,rank,px,py,width,height});
  }
  for(let n=-2;n<=2;n++){
    const size=1.13**n;
    for(let i=-5;i<=5;i++)for(let j=-5;j<=5;j++)inspect(cx+.069*w*i,cy+.069*h*j,w*size,h*size);
  }
  const sort=()=>candidates.sort((a,b)=>b.rank-a.rank);
  if(!candidates.length)return;
  const initial=sort().slice(0,3);
  for(const seed of initial)for(let n=-1;n<=1;n++)for(let k=-1;k<=1;k++) {
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)
      inspect(seed.px+i*.025*w,seed.py+j*.025*h,seed.width*(1+.07*n),seed.height*(1+.07*k));
  }
  const winner=sort()[0];
  const rival=candidates.find(c=>length((winner.px-c.px)/w,(winner.py-c.py)/h)>.32);
  return {box:winner.box,score:winner.score,gap:rival?winner.rank-rival.rank:1};
}

export function assess(matches,source,target,box) {
  const estimate=projected(matches,source,target,box);
  if(!estimate)return null;
  const refined=localCheck(source,target,box,estimate.box);
  if(!refined)return null;
  return {...estimate,projected:estimate.box,...refined};
}

export function verify(matches,source,target,box,local,search,weights) {
  const fit=assess(matches,source,target,box);
  if(!fit)return {reason:'geometry'};
  if(fit.score<.40||fit.gap<.04)return {reason:'appearance'};
  const {options}=locate(prepareSearch(local),prepareSearch(search),{...weights,cutoff:0});
  const candidates=options.map(({box:b,score})=>{
    const rect=b.map((v,i)=>v*(i%2?target.height/search.height:target.width/search.width));
    return {box:rect,rank:score,iou:overlap(rect,fit.box),coarse:overlap(rect,fit.projected)};
  }).sort((a,b)=>(b.iou+.3*b.coarse)-(a.iou+.3*a.coarse));
  const best=candidates[0];
  const agreed=best&&best.rank>=.36&&best.iou>=.35;
  const closeness=fit.near/length(box[2]-box[0],box[3]-box[1]);
  // A strong local correlation can still help when the global top three
  // are from another part of the picture. Check a reverse round trip.
  if(closeness>1.5)return {reason:'distant'};
  if(!agreed){
    if(fit.score<.63||closeness>1.25||overlap(fit.projected,fit.box)<.42)return {reason:'conflict'};
    const reverse=matches.map(p=>({
      x:p.u,y:p.v,u:p.x,v:p.y,scale:1/p.scale,confidence:p.confidence,
    }));
    const back=assess(reverse,target,source,fit.box);
    if(!back||overlap(back.box,box)<.63)return {reason:'conflict'};
  }
  const result=agreed?fit.box.map((value,i)=>Math.round(.55*value+.45*best.box[i])):fit.box;
  return {box:result,support:fit.support,anchors:fit.anchors,reason:agreed?'both':'return',score:fit.score,gap:fit.gap};
}

// Reuse only within a test pair. Production uses one pair in a disposable worker.
export function correspondence(before,after) {
  const a=luminance(before),b=luminance(after);
  if(a.transparent||b.transparent)return {a,b,pairs:[]};
  return {a,b,pairs:match(features(a),features(b))};
}
export function calibrate({a,b,pairs},relative,local,search,weights) {
  if(a.transparent||b.transparent)return {reason:'alpha'};
  if(pairs.length<6)return {reason:'points'};
  const src=relative.map((v,i)=>v*(i%2?a.height:a.width));
  const found=verify(pairs,a,b,src,local,search,weights);
  if(!found.box)return found;
  const normal=found.box.map((v,i)=>v/(i%2?b.height:b.width));
  if(normal.some(v=>!Number.isFinite(v)||v<0||v>1)||normal[0]>=normal[2]||normal[1]>=normal[3])
    return {reason:'geometry'};
  return {reason:found.reason,support:found.support,box:normal,
    anchors:found.anchors.map(p=>[p.x/a.width,p.y/a.height,p.u/b.width,p.v/b.height])};
}
