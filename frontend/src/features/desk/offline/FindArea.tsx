import {useEffect, useRef, useState} from 'react';
import {ScanSearch} from 'lucide-react';
import type {Box} from '../../../lib/photo';
import SearchWorker from './locator.worker?worker';
import './findArea.css';

type LocalSource = string|ImageBitmap;
type Source = {image:LocalSource; crop?:Box};
type Finding = {box:Box; preview:string};
type Group = {parts:{crop:string;pixels:number[]}[]; index:number};
type RasterGroup = {raster:ImageData;box:number[]}[];
type Advice = {reason:string; support?:number; reference:string; choices:Finding[]};
const explanation:Record<string,string> = {
  guided:'处选区的相对位置支持这一候选。重复结构仍可能误配，请核对方向和周边。',
  unsupported:'其他选区没有形成一致的参照，或候选与推算位置不符。',
  weak:'没有足够相似的局部。光照、角度和取景范围都会影响找位。',
  flat:'画面缺少可比的轮廓。请连同周围的边缘与参照物一起框入。',
  size:'局部太小或狭长。请试试包含周围特征的较大选区。',
  alpha:'照片含透明像素，请在不透明的原片上手动核对。',
  ambiguous:'有多处相似。对称窗格、重复彩画容易混淆，请对照左右位置和相邻构件。',
};

async function load(src:LocalSource) {
  if(typeof src!=='string')return src;
  if(!src.startsWith('blob:')&&!/^data:image\/(png|jpeg);base64,/.test(src))
    throw Error('找位只允许本页打开的照片。');
  const image=new Image();
  image.src=src;
  await image.decode();
  if(image.naturalWidth*image.naturalHeight>24_000_000)throw Error('请先缩小照片。');
  return image;
}

export function scaled(image:HTMLImageElement|ImageBitmap,side:number,crop?:Box) {
  const {width:w,height:h}=image;
  const edge=(v:number,n:number)=>Number((v*n).toFixed(8));
  const x=crop?Math.floor(edge(crop.left,w)):0, y=crop?Math.floor(edge(crop.top,h)):0;
  const width=crop?Math.ceil(edge(crop.right,w))-x:w, height=crop?Math.ceil(edge(crop.bottom,h))-y:h;
  if(!Number.isFinite(width+height)||width<1||height<1||x<0||y<0||x+width>w||y+height>h)
    throw Error('请先核对原片选区。');
  const scale=Math.min(1,side/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(scale*width));canvas.height=Math.max(1,Math.round(scale*height));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('无法读取选区。');
  ctx.imageSmoothingQuality='high';
  if(crop){
    // Crop first, then sample. A scaled nine-argument draw may interpolate pixels
    // just outside the authorized rectangle and change the boundary gradients.
    const clip=document.createElement('canvas');
    clip.width=width; clip.height=height;
    try {
      const native=clip.getContext('2d');
      if(!native)throw Error('无法读取选区。');
      native.drawImage(image,-x,-y);
      ctx.drawImage(clip,0,0,canvas.width,canvas.height);
    } finally {clip.width=clip.height=1;}
  }else ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return ctx;
}

const pixels=(ctx:CanvasRenderingContext2D)=>ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height);
type Answer = {reason:string;boxes:number[][];support?:number};

function runInWorker(original:ImageData,target:ImageData,signal:AbortSignal,group?:RasterGroup,current?:number) {
  return new Promise<Answer>((resolve,reject)=>{
    signal.throwIfAborted();
    const worker=new SearchWorker();
    const close=()=>{
      signal.removeEventListener('abort',stop);
      clearTimeout(timer);
      worker.terminate();
    };
    const stop=()=>{close(); reject(Error('已停止找位。'));};
    const timer=window.setTimeout(stop,group?36000:12000);
    signal.addEventListener('abort',stop,{once:true});
    worker.onmessage=(e:MessageEvent<Answer>)=>{close();resolve(e.data);};
    worker.onerror=e=>{e.preventDefault();close();reject(Error('无法启动离线找位。'));};
    try {
      const buffers=[original.data.buffer,target.data.buffer,...(group?.map(g=>g.raster.data.buffer)??[])];
      worker.postMessage({original,target,group,current},Array.from(new Set(buffers)));
    }
    catch(error){close();reject(error);}
  });
}

export async function compute(source:Source,next:LocalSource,signal:AbortSignal,group?:Group):Promise<Advice> {
  const [a,b]=await Promise.all([load(source.image),load(next)]);
  signal.throwIfAborted();
  const original=scaled(a,232,source.crop), target=scaled(b,512);
  const {width,height}=target.canvas;
  const ref=pixels(original);
  let others:RasterGroup|undefined;
  if(group){
    others=[];
    for(const [i,area] of group.parts.entries()){
      signal.throwIfAborted();
      others.push({box:area.pixels,raster:i===group.index?ref:pixels(scaled(await load(area.crop),232))});
    }
  }
  const reply=await runInWorker(ref,pixels(target),signal,others,group?.index);
  signal.throwIfAborted();
  // When the nearest rival is almost as strong but fails the cutoff, the only
  // visible thumbnail could suggest a unique match. Leave that case for hand selection.
  const boxes=reply.reason==='ambiguous'&&reply.boxes.length<2?[]:reply.boxes;
  const choices=boxes.map(([x,y,r,d])=>{
    const box={left:x/width,top:y/height,right:r/width,bottom:d/height};
    const preview=scaled(b,240,box).canvas.toDataURL('image/jpeg',.9);
    return {box,preview};
  });
  return {reason:reply.reason,support:reply.support,choices,reference:original.canvas.toDataURL('image/jpeg',.9)};
}

type Props={source:Source; target:LocalSource; disabled?:boolean; group?:Group; pick:(box:Box,rank:number,support?:number)=>void};
export function FindArea({source,target,pick,disabled,group}:Props) {
  const [state,setState]=useState<Advice>();
  const [folded,fold]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,warn]=useState('');
  const request=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>request.current?.abort(),[]);
  function clear() {
    request.current?.abort();request.current=undefined;
    setState(undefined);warn('');setPending(false);fold(false);
  }
  async function search(assisted=false) {
    if(request.current||disabled)return;
    const active=request.current=new AbortController();
    setPending(true);setState(undefined);warn('');
    try {
      const response=await compute(source,target,active.signal,assisted?group:undefined);
      if(!active.signal.aborted)setState(response);
    } catch {
      if(!active.signal.aborted)warn('本机找位不可用，仍可在补图上直接框选。');
    } finally {
      if(request.current===active){request.current=undefined;setPending(false);}
    }
  }

  return <section className="locate-help" aria-label="按前图找位">
    <div className="locate-head">
      {folded?<button type="button" className="small" onClick={()=>fold(false)}>重看候选</button>:!pending&&!state?<button type="button" className="small" disabled={disabled} onClick={()=>search()}>
        <ScanSearch size={17} aria-hidden="true"/>按前图找位
      </button>:<button type="button" className="small" onClick={clear}>{pending?'停止找位':'收起候选'}</button>}
      {!!group&&group.parts.length>=4&&!pending&&!folded&&(
        state?.reason==='guided'||state?.reason==='unsupported'?
          <button type="button" className="small" onClick={()=>search()} disabled={disabled}>只看当前选区</button>:
          <button type="button" className="small" onClick={()=>search(true)} disabled={disabled}>参照其他选区</button>)}
      <span role="status" aria-live="polite">{folded?'可重新查看或手动框选':pending?'正在本机比对不同大小的区域…':
        state?state.choices.length?'请逐一核对候选':'暂不推荐位置':'只在本机运算，不会提交照片'}</span>
    </div>
    {error&&<p role="alert">{error}</p>}
    {state&&!folded&&<>
      {state.reason&&<p className="locate-hint">{state.support&&<>另有 {state.support} </>}{explanation[state.reason]}{!state.choices.length?' 请在补图上手动框选。':''}</p>}
      {!!state.choices.length&&<>
        <div className="locate-grid">
          <figure><img src={state.reference} alt="前图参照"/><figcaption>前图选区</figcaption></figure>
          {state.choices.map(({box,preview},i)=><button key={i} type="button" disabled={disabled}
            onClick={()=>{pick(box,i+1,state.support);fold(true);}}><img src={preview} alt=""/>试填候选 {i+1}</button>)}
        </div>
        <small>试填只移动补图框，可直接重画。位置相似不能证明是同一部位。</small>
      </>}
    </>}
  </section>;
}
