// Similarity fitting uses only the source rectangles and previously ranked candidates.
// The withheld region is not allowed to vote for its own projection.
import {overlap} from './locator.js';
const centre=b=>[(b[0]+b[2])/2,(b[1]+b[3])/2];
const size=b=>Math.hypot(b[2]-b[0],b[3]-b[1]);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

function fit(pairs){
  const mean=[0,0,0,0];
  const points=pairs.map(p=>[...centre(p.from),...centre(p.to)]);
  for(const row of points)row.forEach((x,i)=>{mean[i]+=x/pairs.length;});
  const [mx,my,mu,mv]=mean;
  let dot=0,skew=0,e=0;
  for(const [x,y,u,v] of points){
    const X=x-mx,Y=y-my,U=u-mu,V=v-mv;
    dot+=X*U+Y*V;skew+=X*V-Y*U;e+=X*X+Y*Y;
  }
  if(e<4)return;
  const a=dot/e,b=skew/e,scale=Math.hypot(a,b);
  if(!(scale>0)||a<scale*.935)return;
  return {scale,place:([x,y])=>[mu+a*(x-mx)-b*(y-my),mv+b*(x-mx)+a*(y-my)]};
}

function projection(model,box){
  const [x,y]=model.place(centre(box));
  const dx=(box[2]-box[0])*model.scale/2,dy=(box[3]-box[1])*model.scale/2;
  return [x-dx,y-dy,x+dx,y+dy];
}

function assign(model,observations) {
  const eligible=[];
  for(const point of observations) {
    const estimate=projection(model,point.from);
    const ratio=size(point.to)/size(estimate);
    const residual=distance(centre(estimate),centre(point.to))/Math.max(15,size(point.to));
    if(ratio<.55||ratio>1.83||residual>.32)continue;
    const value=point.rank*(1-1.35*residual-.28*Math.abs(Math.log(ratio)));
    eligible.push({...point,value,residual});
  }
  const accepted=[];
  for(const candidate of eligible.sort((a,b)=>b.value-a.value)) {
    if(accepted.some(p=>p.index===candidate.index || overlap(p.to,candidate.to)>.45 ||
      overlap(p.from,candidate.from)>.45))continue;
    accepted.push(candidate);
  }
  return accepted;
}

function consensus(group,current,extra) {
  const anchors=group.flatMap(({box,options},i)=>i===current||overlap(group[current].box,box)>.45?[]:options.flatMap(o=>
    o.score>=.45?[{from:box,to:o.box,index:i,rank:o.score}]:[]));
  const estimates=[];
  for(let i=0;i<anchors.length;i++)for(let j=i+1;j<anchors.length;j++) {
    const one=anchors[i],two=anchors[j];
    if(one.index===two.index || Math.max(one.rank,two.rank)<.8)continue;
    if(distance(centre(one.from),centre(two.from))<Math.max(size(one.from),size(two.from))*.42)continue;
    let model=fit([one,two]);
    if(!model)continue;
    let support=assign(model,anchors);
    if(support.length<3)continue;
    model=fit(support);
    if(!model)continue;
    support=assign(model,anchors);
    if(support.length<3 || support.filter(v=>v.rank>=.8).length<2)continue;
    const projectionBox=projection(model,group[current].box);
    const residual=support.reduce((acc,p)=>acc+p.residual,0)/support.length;
    if(residual>.18 || support.some(p=>p.residual>.31))continue;
    const score=support.reduce((acc,p)=>acc+p.value,0);
    const spread=Math.max(...support.map(p=>distance(centre(p.to),centre(support[0].to))));
    const nearest=Math.min(...support.map(p=>distance(centre(p.to),centre(projectionBox))));
    if(nearest>spread*1.2+size(projectionBox)*.5)continue;
    estimates.push({projectionBox,support:support.length,score});
  }
  if(!estimates.length)return;
  estimates.sort((a,b)=>b.score-a.score);
  const best=estimates[0];
  const rival=estimates.find(item=>overlap(item.projectionBox,best.projectionBox)<.4);
  if(rival && rival.score>.82*best.score)return;
  const [w,h]=extra;
  const clipped=best.projectionBox.map((n,i)=>Math.min(i%2?h:w,Math.max(0,Math.round(n))));
  if(overlap(best.projectionBox,clipped)<.8||Math.min(clipped[2]-clipped[0],clipped[3]-clipped[1])<8)return;
  return {box:clipped,support:best.support};
}

export function guidedChoice(group,current,width,height) {
  if(group.length<4||group.length>12||!group[current])return null;
  const result=consensus(group,current,[width,height]);
  if(!result)return null;
  // Geometry alone cannot present a visually rejected region as a correspondence.
  const choices=group[current].options.map(o=>({...o,alignment:overlap(o.box,result.box)}))
    .filter(o=>o.alignment>=.32&&o.score>=.38)
    .sort((a,b)=>(b.alignment+.27*b.score)-(a.alignment+.27*a.score));
  const winner=choices[0];
  if(!winner)return null;
  return {box:winner.box,support:result.support,projection:result.box};
}
