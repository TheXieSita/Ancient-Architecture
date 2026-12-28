// Shared by the two standalone tools. See scripts/render_capture_demo.py.
export function captureFeatures(image, side=160){
  return captureSample(image,side).metrics;
}

// Both classifiers see exactly the same oriented, downsampled pixels.
// Keep the grayscale buffer local to the computation, outside exported records.
export function captureSample(image, side=160){
  const w=image.width,h=image.height,scale=Math.min(1,side/Math.max(w,h));
  const sampler=document.createElement('canvas');
  const nx=sampler.width=Math.max(1,Math.round(w*scale)),ny=sampler.height=Math.max(1,Math.round(h*scale));
  const ctx=sampler.getContext('2d',{willReadFrequently:true});
  if (!ctx) throw new Error('浏览器无法检查照片。');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,nx,ny);
  const px=ctx.getImageData(0,0,nx,ny).data,n=nx*ny,gray=new Float64Array(n);
  let sum=0,squares=0,bright=0,dark=0,transparent=false;
  for(let i=0;i<n;i++){
    const j=i*4,v=Math.round(.299*px[j]+.587*px[j+1]+.114*px[j+2]);
    gray[i]=v;sum+=v;squares+=v*v;bright+=Number(v>=240);dark+=Number(v<16);
    if(px[j+3]!==255)transparent=true;
  }
  function residual(radius){
    // Separable Gaussian approximation on the bounded luminance sample.
    const span=radius*3;
    const kernel=Array.from({length:2*span+1},(_,i)=>Math.exp(-.5*((i-span)/radius)**2));
    const mass=kernel.reduce((a,b)=>a+b,0);
    let src=gray;
    for(let axis=0;axis<2;axis++){
      const out=new Float64Array(n),stride=axis?nx:1,extent=axis?ny:nx;
      for(let i=0;i<n;i++){
        const pos=axis?Math.floor(i/nx):i%nx;
        let acc=0;
        for(let k=-span;k<=span;k++){
          const offset=Math.min(extent-1-pos,Math.max(-pos,k));
          acc+=src[i+stride*offset]*kernel[k+span];
        }
        out[i]=acc/mass;
      }
      src=out;
    }
    let delta=0;
    for(let i=0;i<n;i++)delta+=Math.abs(Math.round(src[i])-gray[i]);
    return delta/n;
  }
  const edge=residual(1);
  const metrics={width:w,height:h,brightness:sum/n,contrast:Math.sqrt(Math.max(0,squares/n-(sum/n)**2)),dark_ratio:dark/n,bright_ratio:bright/n,edge,detail_ratio:edge/(residual(3)+.25),transparent};
  return {gray,nx,ny,metrics};
}

export function captureInference(m, data){
  const {model}=data, names=['原样参考','模糊','偏暗','偏亮'];
  function defer(advice){return {title:'请人工核图',advice,label:'uncertain',score:0,values:null}}
  if(Math.min(m.width,m.height)<48||Math.max(m.width,m.height)>5*Math.min(m.width,m.height))
    return defer('选区过小或过窄。请稍微扩大选区，带上周边可辨认的边缘。');
  if(m.transparent)return defer('照片中含透明像素，请换用不透明的原片。');
  if(m.contrast<2)return defer('色调过于均匀。请检查遮挡、曝光或取景，并保留周边纹理。');
  const x=model.features.map((key,i)=>(m[key]-model.mean[i])/model.std[i]);
  x.push(1);
  const z=model.weights.map(row=>row.reduce((v,w,i)=>v+w*x[i],0));
  const exps=z.map(v=>Math.exp(v-Math.max(...z))),total=exps.reduce((a,b)=>a+b,0);
  const values=exps.map(v=>v/total);
  const [a,b]=[0,1,2,3].sort((i,j)=>values[j]-values[i]);
  if(values[a]<data.minScore||values[a]-values[b]<data.minMargin){
    return {...defer('几类拍摄状况难以区分。请放大核查目标边缘、暗部与反光。'),values};
  }
  const label=model.labels[a],[title,advice]=data.hints[label];
  const diff=model.features.map((key,i)=>x[i]*(model.weights[a][i]-model.weights[b][i]));
  const key=model.features[diff.indexOf(Math.max(...diff))];
  const formatted=['bright_ratio','dark_ratio'].includes(key)?(100*m[key]).toFixed(1)+'%':m[key].toFixed(2);
  const explain=Math.max(...diff)>0?'比较首选「'+names[a]+'」和次选「'+names[b]+'」，'+data.fields[key]+'（'+formatted+'）对首选的贡献最大。':'特征未能单独支持首选，请人工核图。';
  return {label,title,advice,score:values[a],values,explain};
}
