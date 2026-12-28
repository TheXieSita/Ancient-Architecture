// The training runner and offline photo viewer use exactly these measurements.
// Both frames must use the same bounded 96 x 96 luminance lattice.
export function describeFrame(gray,width,height,transparent=false) {
  const side=96, n=side*side;
  if(gray.length!==n)throw new RangeError('对照需要 96 × 96 采样。');
  const cells=new Float64Array(144);
  let sum=0,squares=0,black=0,white=0,edges=0,coarse=0,texture=0;
  const noise=[];
  for(let y=0;y<side;y++){
    for(let x=0;x<side;x++){
      const i=y*side+x, v=gray[i];
      sum+=v; squares+=v*v;
      black+=Number(v<=8);white+=Number(v>=247);
      cells[(y>>3)*12+(x>>3)]+=v/64;
      if(x<3||y<3||x>=side-3||y>=side-3)continue;
      const fine=Math.abs(v-gray[i+1])+Math.abs(v-gray[i+side]);
      const wide=Math.abs(v-gray[i+3])+Math.abs(v-gray[i+3*side]);
      const lap=Math.abs(4*v-gray[i-1]-gray[i+1]-gray[i-side]-gray[i+side]);
      texture+=lap;
      edges+=fine;
      coarse+=wide;
      noise.push(lap);
    }
  }
  const mean=sum/n, contrast=Math.sqrt(Math.max(0,squares/n-mean*mean));
  // Lower quartile of a high-pass response keeps a few strong roof lines
  // from determining the estimate for the entire image.
  noise.sort((a,b)=>a-b);
  return {cells,width,height,transparent,mean,contrast,black:black/n,white:white/n,
    grain:noise[Math.floor(noise.length/4)],edge:edges/16200,
    ratio:edges/(coarse+4050),texture:texture/(edges+4050)};
}

function resemblance(a,b) {
  // Compare the overall arrangement and its local gradients separately.
  let xy=0,xx=0,yy=0,gx=0,gy=0,gxy=0;
  for(let i=0;i<a.cells.length;i++){
    const x=a.cells[i]-a.mean, y=b.cells[i]-b.mean;
    xx+=x*x;yy+=y*y;xy+=x*y;
    for(const stride of [1,12]){
      if((stride===1&&i%12===0)||i<stride)continue;
      const dx=a.cells[i]-a.cells[i-stride], dy=b.cells[i]-b.cells[i-stride];
      gx+=dx*dx; gy+=dy*dy; gxy+=dx*dy;
    }
  }
  return {layout:xy/Math.max(1,Math.sqrt(xx*yy)), lines:gxy/Math.max(1,Math.sqrt(gx*gy))};
}

export function pairVector(a,b) {
  // A swap negates every feature. The intercept of each class is fitted separately.
  const delta=(v,w,offset)=>Math.log((w+offset)/(v+offset));
  return [delta(a.mean,b.mean,6),b.white-a.white,b.black-a.black,
    delta(a.contrast,b.contrast,3), delta(a.edge,b.edge,.75),
    delta(a.ratio,b.ratio,.05),delta(a.texture,b.texture,.08)];
}

export function compareFrames(a,b,model){
  const observations={light:b.mean-a.mean,detail:b.ratio-a.ratio,...resemblance(a,b)};
  const decline=reason=>({label:'uncertain',reason,observations});
  if(a.transparent||b.transparent)return decline('transparent');
  if([a,b].some(f=>Math.min(f.width,f.height)<64||Math.max(f.width,f.height)>4*Math.min(f.width,f.height)))return decline('size');
  if([a,b].some(f=>f.black+f.white>.65))return decline('clipped');
  if([a,b].some(f=>f.contrast<6||f.edge<.45))return decline('flat');
  if(Math.abs(Math.log(a.width*b.height/(a.height*b.width)))>.09)return decline('shape');
  if(observations.layout<.8||observations.lines<.55)return decline('layout');
  if(Math.max(a.grain,b.grain)>15&&Math.abs(b.grain-a.grain)>9)return decline('noise');
  const vector=pairVector(a,b);
  const logits=model.weights.map(row=>vector.reduce((sum,x,i)=>sum+row[i]*x/model.scale[i],row[vector.length]));
  const exp=logits.map(x=>Math.exp(x-Math.max(...logits)));
  const ranking=exp.map((x,i)=>({label:model.labels[i],score:x/exp.reduce((v,w)=>v+w,0)})).sort((x,y)=>y.score-x.score);
  const [best,next]=ranking;
  if(!Number.isFinite(best.score)||best.score<.63||best.score-next.score<.25)return decline('ambiguous');
  if((best.label==='sharper'||best.label==='softer')&&Math.abs(vector[0])>.18)return decline('mixed');
  if((best.label==='darker'||best.label==='lighter')&&Math.abs(vector[5])>.27)return decline('mixed');
  return {label:best.label,score:best.score,observations};
}

export function pairMessage(out) {
  const changes={
    softer:'边缘细节可能减少',sharper:'边缘细节可能增多',
    lighter:'整体可能更亮',darker:'整体可能更暗',stable:'未分出明显变化',
  };
  const reason={
    size:'选区太小或太窄。请扩大到可辨认的边缘。',
    transparent:'含透明区域。请用两张不透明的原片。',
    clipped:'过多像素接近全黑或全白。请先检查反光或遮挡。',
    flat:'纹理不足。请把构件边缘和附近参照物一起框入。',
    shape:'两个框的长宽比例差别较大。请尽量对齐后重框。',
    layout:'明暗分布或轮廓不匹配。请检查是否为同一位置、相近机位。',
    noise:'噪点变化明显，不能据此认定细节增多。请放大核查。',
    ambiguous:'模型难以区分几种变化，请放大两张原片核对。',
    mixed:'明暗和边缘同时变化。建议保持同一光照和机位再试。',
  };
  return {title:changes[out.label]||'暂不比较',
    note:reason[out.reason]||'先确认取景和部位一致。明暗、噪点与光照都能改变边缘，不能据此认定补拍合格。'};
}
