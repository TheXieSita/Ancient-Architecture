import {useEffect,useState,useRef} from 'react';
import {ScanLine} from 'lucide-react';
import {nativeBox} from './alignment';
import {registerCrossView} from './registerCrossView';
import type {Alignment} from './featureAlignment.js';
import {validBox,type Pixels,type WorkingPhoto} from './caseFiles';
import './alignPanel.css';

const hints:Record<string,string>={
  points:'两图里能对应的角点太少。尽量让照片包含同一组结构清楚的参照物。',
  geometry:'参照物分布不稳，或目标在补图视野外。请核对方向和取景范围。',
  alpha:'照片含透明区域，无法用整图校准。请使用未透明处理的原图。',
  appearance:'推算位置附近的细节不够相像，或有多处相似。请检查遮挡和相邻窗格。',
  distant:'可靠参照离选区太远。请在目标附近找清晰边缘，手动框选。',
  conflict:'两张照片的局部和整体位置无法相互印证。请分别核对机位和构件。',
  unavailable:'此次未能完成本机校准，可直接手动框选。',
};

// The live workbench already has the two original Files. Decode them only
// on an explicit calibration request, without retaining additional bitmaps.
type LocalFrame = WorkingPhoto | (Omit<WorkingPhoto,'bitmap'> & {file:File});

async function align(before:LocalFrame,after:LocalFrame,source:Pixels,signal:AbortSignal) {
  const owned:ImageBitmap[]=[];
  async function bitmap(photo:LocalFrame) {
    signal.throwIfAborted();
    if ('bitmap' in photo) return photo.bitmap;
    const image=await createImageBitmap(photo.file,{imageOrientation:'from-image'});
    owned.push(image);
    signal.throwIfAborted();
    if (image.width!==photo.width || image.height!==photo.height) {
      throw Error('所选照片的显示方向已变。');
    }
    return image;
  }
  try {
    // Sampling is synchronous. Only small buffers are transferred to the worker.
    // Return the promise so temporary full-resolution decodes can close now.
    return registerCrossView(await bitmap(before),await bitmap(after),source,signal);
  } finally {
    owned.forEach(image=>image.close());
  }
}

function Outline({photo,box,next,points}:{photo:LocalFrame;box:Pixels;next:boolean;points:number[][]}) {
  const {width,height}=photo;
  const size=Math.min(width,height)/29;
  const [x,y,r,b]=box;
  return <figure>
    <svg viewBox={'0 0 '+width+' '+height} role="img" aria-label={next?'补图上的虚线参考框':'原片上的实线选区'}>
      <image href={photo.preview} width={width} height={height} preserveAspectRatio="none"/>
      <rect x={x} y={y} width={r-x} height={b-y} stroke="black" strokeOpacity=".85" strokeWidth={5}
        fill="none" vectorEffect="non-scaling-stroke"/>
      <rect x={x} y={y} width={r-x} height={b-y} stroke="#ffdf7f" strokeWidth={3}
        fill="none" strokeDasharray={next?'5 3':undefined} vectorEffect="non-scaling-stroke"/>
      {points.map(([a,d,u,v],i)=><circle key={i} cx={width*(next?u:a)} cy={height*(next?v:d)} r={size*.55}
        fill="#7affdc" stroke="#072c28" strokeWidth={1.1} vectorEffect="non-scaling-stroke"/>)}
    </svg>
    <figcaption>{next?'补图 · 参考位':'前图 · 所选区域'}</figcaption>
  </figure>;
}

export type AlignmentSource={kind:'both'|'return'|'mutual';count:number};

type Props={before?:LocalFrame;after:LocalFrame;source:Pixels;pick:(box:Pixels,basis:AlignmentSource)=>void};
export function AlignPanel(props:Props) {
  const {before,after,source}=props;
  if(!before)return <p className="meta">整图校准需要前图原片。可在下方选择同一原片，或直接用选区找位。</p>;
  // Clear the pending request and its suggestion whenever the inputs change.
  return <Calibration key={[before.photo_id,after.photo_id,...source].join('/')} {...props} before={before}/>;
}

function Calibration({before,after,source,pick}:Props & {before:LocalFrame}) {
  const [answer,set]=useState<Alignment>();
  const [pending,busy]=useState(false);
  const [folded,fold]=useState(false);
  const current=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>current.current?.abort(),[]);
  const box=answer?.box?nativeBox(answer.box,after):undefined;
  function clear() {
    current.current?.abort();current.current=undefined;
    busy(false);set(undefined);fold(false);
  }
  async function run() {
    if(current.current)return;
    const active=current.current=new AbortController();
    busy(true);
    try {
      const result=await align(before,after,source,active.signal);
      if(!active.signal.aborted)set(result);
    } catch {
      if(!active.signal.aborted)set({reason:'unavailable'});
    } finally {
      if(current.current===active){current.current=undefined;busy(false);}
    }
  }
  return <section className="calibrate" aria-label="两张原片的位置校准" aria-busy={pending}>
    <div className="locate-head">
      {folded?<button type="button" onClick={()=>fold(false)}>重看参考位</button>:
        pending||answer?<button type="button" onClick={clear}>{pending?'停止校准':'收起校准'}</button>:
        <button type="button" onClick={run}><ScanLine size={17} aria-hidden="true"/>用两张原片校准</button>}
      <span role="status">{pending&&<i className="align-busy" aria-hidden="true"/>}{pending?'正在本机比对两张原片，可随时停止…':answer?
        (box?'找到一处参考位':'暂不提供参考位'):'本机比对两幅全图，仅作定位参考'}</span>
    </div>
    {answer&&!folded&&(box&&validBox(box,after)&&answer.anchors&&answer.support?
      <>
        <div className="align-photo">
          <Outline photo={before} box={source} next={false} points={answer.anchors}/>
          <Outline photo={after} box={box} next points={answer.anchors}/>
        </div>
        {answer.reason==='mutual'?
          <p>在多个缩放比例下核对局部轮廓，找到 {answer.support} 对双向匹配点。图中标出靠近选区中心的 {answer.anchors.length} 对。</p>:
          <p>用 {answer.support} 对特征点估算位置，图中标出最近 {answer.anchors.length} 对。
            {answer.reason==='both'?'局部找位也指向这里。':'从补图反向查找，能回到所选区域附近。'}</p>}
        <small>突出墙面的屋檐和重复门窗仍可能错位。先试填，再对照两处细节自行判断。</small>
        <button className="primary" type="button" onClick={()=>{
          pick(box,{kind:answer.reason==='mutual'?'mutual':answer.reason==='both'?'both':'return',count:answer.support!});
          fold(true);
        }}>试填参考位</button>
      </>:<p>{hints[answer.reason]??hints.unavailable}</p>)}
  </section>;
}
