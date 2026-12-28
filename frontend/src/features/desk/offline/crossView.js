// Additional verification for two original photographs in a disposable worker.
// The first registration version stays separately reproducible. No crop metadata,
// labels, file names or previous answers enter the matcher.
import {calibrate,estimate} from './featureAlignment.js';
import {overlap} from './locator.js';

const square=x=>x*x;
const norm=Math.hypot;
const clamp=(x,l,r)=>Math.max(l,Math.min(r,x));

// Reuse the integral image already computed for the original local check.
function integral(frame) {
  if(frame.summed)return frame.summed;
  const {width:w,height:h,gray}=frame;
  const sum=new Float64Array((w+1)*(h+1));
  for(let y=0;y<h;y++){
    let row=0;
    for(let x=0;x<w;x++) {
      row+=gray[y*w+x];
      sum[(y+1)*(w+1)+x+1]=row+sum[y*(w+1)+x+1];
    }
  }
  return frame.summed=sum;
}

// Work on a local grid, with comparable patch sizes on both photographs.
// Area averages avoid comparing raw pixels at very different effective resolutions.
function grid(frame,cx,cy,step,nx,ny,stride){
  const {width:w,height:h}=frame;
  const arr=integral(frame);
  const left=Math.max(-nx,Math.ceil(-cx/step+4)),right=Math.min(nx,Math.floor((w-cx)/step-4));
  const top=Math.max(-ny,Math.ceil(-cy/step+4)),bottom=Math.min(ny,Math.floor((h-cy)/step-4));
  if(left>right||top>bottom)return [];
  const cols=right-left+9,rows=bottom-top+9;
  const hist=new Float32Array(rows*cols*8);
  const ratio=3,unit=step/ratio;
  const width=(cols-1)*ratio+1,height=(rows-1)*ratio+1;
  const data=new Float32Array(width*height);
  const ax=cx+(left-4)*step,ay=cy+(top-4)*step;
  for(let y=0;y<height;y++){
    const t=clamp(Math.round(ay+(y-.5)*unit),0,h-1),b=clamp(Math.round(ay+(y+.5)*unit),t+1,h);
    for(let x=0;x<width;x++){
      const l=clamp(Math.round(ax+(x-.5)*unit),0,w-1),r=clamp(Math.round(ax+(x+.5)*unit),l+1,w);
      data[y*width+x]=(arr[b*(w+1)+r]-arr[b*(w+1)+l]-arr[t*(w+1)+r]+arr[t*(w+1)+l])/((r-l)*(b-t));
    }
  }
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++) {
    const n=y*width+x;
    const dx=data[n+1]-data[n-1],dy=data[n+width]-data[n-width];
    const mag=Math.sqrt(dx*dx+dy*dy),angle=Math.atan2(dy,dx)*4/Math.PI+4;
    const bin=Math.floor(angle),frac=angle-bin;
    const u=x/ratio,v=y/ratio;
    for(let j=Math.max(0,Math.floor(v)-1);j<=Math.min(rows-1,v+2);j++){
      const m=mag*(1-.5*Math.abs(j-v));
      for(let i=Math.max(0,Math.floor(u)-1);i<=Math.min(cols-1,u+2);i++){
        const p=8*(j*cols+i),weight=m*(1-.5*Math.abs(i-u));
        hist[p+(bin&7)]+=weight*(1-frac);
        hist[p+((bin+1)&7)]+=weight*frac;
      }
    }
  }
  // 4 by 4 spatial cells with 8 gradient orientations, square-root normalised.
  const points=[];
  for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
    if((x%stride)||(y%stride))continue;
    const vec=new Float32Array(128);
    let sum=0;
    for(let j=-3,p=0;j<=3;j+=2)for(let i=-3;i<=3;i+=2){
      const h0=((y-top+4+j)*cols+x-left+4+i)*8;
      const weight=(Math.abs(i)===3 ? .65 : 1)*(Math.abs(j)===3 ? .65 : 1);
      for(let k=0;k<8;k++)sum+=(vec[p++]=hist[h0+k]*weight);
    }
    if(sum<1600)continue;
    for(let i=0;i<128;i++)vec[i]=Math.sqrt(vec[i]/sum);
    points.push({x,y,vec,best:0,next:0,id:-1});
  }
  return points;
}

// Retain mutual nearest neighbours only. Near-identical adjacent samples
// describe the same feature, so the runner-up must be spatially distinct.
function nearest(a,b) {
  const update=(p,other,id,score)=>{
    if(score<=p.next)return;
    if(score>p.best) {
      if(p.id>=0&&square(other[p.id].x-other[id].x)+square(other[p.id].y-other[id].y)>5)p.next=p.best;
      p.best=score;p.id=id;
    }else if(square(other[p.id].x-other[id].x)+square(other[p.id].y-other[id].y)>5)p.next=score;
  };
  for(let i=0;i<a.length;i++) {
    a[i].id=-1;a[i].best=a[i].next=0;
    const f=a[i].vec;
    for(let j=0;j<b.length;j++){
      const g=b[j].vec;
      let v=0;
      for(let k=0;k<128;k+=4)v+=f[k]*g[k]+f[k+1]*g[k+1]+f[k+2]*g[k+2]+f[k+3]*g[k+3];
      if(v<.7)continue;
      update(a[i],b,j,v);update(b[j],a,i,v);
    }
  }
  const pairs=[];
  a.forEach(({x,y,id,best,next},i)=>{
    if(id<0||b[id].id!==i||best<.82)return;
    const conf=1-(1-best)/(1-Math.min(.9999,Math.max(next,b[id].next)));
    if(conf<.08)return;
    pairs.push({x,y,u:b[id].x,v:b[id].y,best,conf,dx:b[id].x-x,dy:b[id].y-y});
  });
  return pairs;
}

// Vote for a common displacement. A competing cluster must use different
// evidence. Fit the two axes separately, limiting scale drift in weak directions.
function vote(pairs,nx,ny) {
  const weight=p=>Math.max(.02,(p.best-.78)*(.5+p.conf))/(1+2*square(p.x/nx)+2*square(p.y/ny));
  const modes=pairs.map(q=>{
    const group=pairs.filter(p=>norm(p.dx-q.dx,p.dy-q.dy)<2.2+.16*norm(p.x-q.x,p.y-q.y));
    const score=group.reduce((s,p)=>s+weight(p),0);
    return {...q,group,score};
  }).sort((a,b)=>b.score-a.score);
  if(!modes.length)return;
  const best=modes[0];
  const rival=modes.find(p=>norm(p.dx-best.dx,p.dy-best.dy)>4 &&
    p.group.filter(q=>best.group.includes(q)).length<p.group.length*.3);
  const {group}=best;
  const total=best.score;
  const mean=key=>group.reduce((s,p)=>s+weight(p)*p[key],0)/total;
  const spread=key=>Math.max(...group.map(p=>p[key]))-Math.min(...group.map(p=>p[key]));
  const inside=group.filter(p=>Math.abs(p.x)<=nx&&Math.abs(p.y)<=ny);
  const central=group.filter(p=>Math.abs(p.x)<=.55*nx&&Math.abs(p.y)<=.55*ny);
  function fit(axis,delta,radius) {
    let xx=0,xd=0;
    const avg=mean(axis),move=mean(delta);
    for(const p of group){
      const k=weight(p);
      xx+=k*square(p[axis]-avg);
      xd+=k*(p[axis]-avg)*(p[delta]-move);
    }
    const deltaScale=clamp(xd/(xx+.08*total*square(radius)),-.25,.25);
    return {size:radius*(1+deltaScale),centre:move-deltaScale*avg};
  }
  const x=fit('x','dx',nx),y=fit('y','dy',ny);
  const prior=.22/(1+(square(x.centre)+square(y.centre))/16);
  const shape=[x.centre*(1-prior),y.centre*(1-prior),x.size,y.size];
  return {score:best.score,rival:rival?.score||0,shape,
    avg:mean('best'),conf:mean('conf'),
    span:[spread('x')/nx,spread('y')/ny],
    inside:inside.length,central:central.length,group};
}

// Flat or severely blurred interiors cannot corroborate a location, even if their surroundings can.
function texture(frame,box) {
  const [l,t,r,b]=box;
  const x=(l+r)/2,y=(t+b)/2,rx=.12*(r-l),ry=.12*(b-t);
  const {gray:g,width:w,height:h}=frame;
  let n=0,total=0,energy=0,sharp=0,edges=0;
  for(let j=Math.max(1,Math.ceil(y-ry));j<Math.min(h-1,y+ry);j++)
    for(let i=Math.max(1,Math.ceil(x-rx));i<Math.min(w-1,x+rx);i++){
      const k=j*w+i;
      n++;total+=g[k];energy+=square(g[k]);
      sharp+=Math.abs(g[k-1]+g[k+1]+g[k-w]+g[k+w]-4*g[k])>10;
      edges+=Math.abs(g[k+1]-g[k-1])+Math.abs(g[k+w]-g[k-w])>18;
    }
  return {n,sd:Math.sqrt(Math.max(0,energy/n-square(total/n))),sharp:sharp/n,edges:edges/n};
}

function clearCore(a,b,strict){
  return [a,b].every(p=>p.n>=16&&p.sd>=(strict?3:1.5)&&p.sharp>=(strict ? .04 : .01)&&
    (!strict||p.edges>=.02))&&Math.min(a.sharp,b.sharp)>.12*Math.max(a.sharp,b.sharp);
}

function mutual(a,b,src,seed) {
  const [x,y,r,t]=src;
  const w=r-x,h=t-y,cx=(x+r)/2,cy=(y+t)/2;
  const [xx,xy,tx,yx,yy,ty]=seed.matrix;
  const s=Math.sqrt(xx*yy-xy*yx);
  const u=cx*xx+cy*xy+tx,v=cx*yx+cy*yy+ty;
  if(u<0||v<0||u>b.width||v>b.height)return;
  const step=Math.max(3,3/s,Math.max(w,h)/30,Math.min(w,h)/16);
  const nx=w/(2*step),ny=h/(2*step);
  const margin=clamp(Math.ceil(85*Math.max(1,1/s)/step),9,30);
  const variants=[];
  const p=grid(a,cx,cy,step,Math.ceil(1.25*nx+2),Math.ceil(1.25*ny+2),2);
  for(const factor of [1,.83,1.20]) {
    const unit=step*s*factor;
    const q=grid(b,u,v,unit,Math.round(nx+margin),Math.round(ny+margin),1);
    const matches=nearest(p,q);
    const result=vote(matches,nx,ny);
    if(result)variants.push({...result,unit});
  }
  variants.sort((a,b)=>b.score-a.score);
  const base=variants[0];
  if(!base)return;
  const {unit,shape:[dx,dy,rx,ry],group}=base;
  const midx=u+dx*unit,midy=v+dy*unit;
  // Each matched grid position represents a cell. Include its half-cell uncertainty.
  const out=[midx-(rx+.5)*unit,midy-(ry+.5)*unit,midx+(rx+.5)*unit,midy+(ry+.5)*unit];
  // Demand support in the crop itself at two scales. A roofline just
  // outside a blank or occluded rectangle cannot establish its position.
  const stable=variants.slice(1).some(m=>m.score>base.score*.4&&m.inside>=6&&m.central>=3&&
    norm((m.shape[0]*m.unit-dx*unit)/(rx*unit),(m.shape[1]*m.unit-dy*unit)/(ry*unit))<.4);
  const points=[];
  for(const p of group.slice().sort((p,q)=>norm(p.x/nx,p.y/ny)-norm(q.x/nx,q.y/ny))){
    if(points.some(q=>norm(p.x-q.x,p.y-q.y)<3||norm(p.u-q.u,p.v-q.v)<3))continue;
    if(norm(p.u-dx-p.x*rx/nx,p.v-dy-p.y*ry/ny)>2.5)continue;
    points.push(p);
  }
  const central=points.some(p=>Math.abs(p.x)<=.55*nx&&Math.abs(p.y)<=.55*ny);
  if(out[0]<0||out[1]<0||out[2]>b.width||out[3]>b.height||!central||
     points.length<6||!stable||base.inside<8||base.central<2||base.avg<.9||
     Math.min(...base.span)<.8||base.conf<.2||base.rival>.5*base.score||
     !clearCore(texture(a,src),texture(b,out),true))return;
  const anchors=points.slice(0,4)
    .map(p=>[(cx+p.x*step)/a.width,(cy+p.y*step)/a.height,(u+p.u*unit)/b.width,(v+p.v*unit)/b.height]);
  return {reason:'mutual',box:out.map((x,i)=>x/(i%2?b.height:b.width)),anchors,support:points.length};
}

const native=(box,frame)=>box.map((v,i)=>v*(i%2?frame.height:frame.width));

// A jointly supported local + global recommendation is retained, subject
// to a clear centre. A round trip alone can return to the wrong repeated
// window. When a stable local match exists, require the two to agree.
function refine(mapping,relative,initial) {
  const {a,b,pairs}=mapping;
  if(a.transparent||b.transparent||pairs.length<6)return initial;
  const src=native(relative,a);
  const [x,y,r,d]=src;
  if(Math.min(r-x,d-y)<10)return initial;
  const core=texture(a,src);
  if(initial.box){
    if(!clearCore(core,texture(b,native(initial.box,b)),false))return {reason:'appearance'};
    if(initial.reason==='both')return initial;
  }
  if(!clearCore(core,core,true))return initial;
  const focus={x:(x+r)/2,y:(y+d)/2};
  const seed=estimate(pairs,a,b,focus)||estimate(pairs,a,b);
  if(!seed)return initial;
  const local=mutual(a,b,src,seed);
  if(!local)return initial;
  // overlap expects pixel areas. Feeding fractions would clamp its denominator to 1.
  if(initial.box&&overlap(native(initial.box,b),native(local.box,b))<.4)return {reason:'conflict'};
  return local;
}

export function crossView(mapping,relative,local,search,model) {
  return refine(mapping,relative,calibrate(mapping,relative,local,search,model));
}
