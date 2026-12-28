import {useEffect, useRef, useState} from 'react';
import {ScanLine} from 'lucide-react';
import type {Source} from '../desk/FollowupPanel';
import {inspectCanvas, thresholds} from '../desk/offline/captureScore';
import {comparison, measureFrame} from '../desk/offline/compareCapture';
import {scaled} from '../desk/offline/FindArea';
import {loadCaseFrame, type Frame} from './caseFrame';

type Props = {
  current:Frame;
  version:number;
  controlled:boolean;
  earlier?:Source;
  original?:Frame;
};

async function inspect({photo,box}:Frame,signal:AbortSignal) {
  if(!photo.url.startsWith('blob:'))throw Error();
  const image=new Image();
  image.src=photo.url;
  await image.decode();
  signal.throwIfAborted();
  if(image.naturalWidth!==photo.width||image.naturalHeight!==photo.height)throw Error();
  const {canvas}=scaled(image,1280,box);
  try {
    const thumb=scaled(image,180,box).canvas;
    return {quality:inspectCanvas(canvas), frame:measureFrame(canvas),
      digest:photo.id.slice(0,12), thumbnail:thumb.toDataURL('image/png')};
  } finally {
    canvas.width=canvas.height=1;
  }
}

type Check=Awaited<ReturnType<typeof inspect>>;
type Result={now:Check; prior?:Check; change?:ReturnType<typeof comparison>};

function ResultLine({check, name}:{check:Check;name:string}) {
  const {quality:q,thumbnail}=check;
  return <div className="case-quality-line" data-label={q.label}>
    <img src={thumbnail} alt={name+'核对裁剪'}/>
    <div><small>{name}</small><strong>{q.title}</strong>
      <small>亮度 {Math.round(q.metrics.brightness)}/255 · 细节强度 {q.metrics.edge.toFixed(2)}</small>
    </div>
  </div>;
}

function Basis({check,name}:{check:Check;name:string}) {
  const {quality:q,digest}=check;
  const m=q.metrics;
  return <p><b>{name}</b>　{digest} · {m.width} × {m.height} 像素<br/>
    {q.explain||q.advice}
    {q.label!=='uncertain'&&!('guard' in q)&&<> 首选得分 {q.score.toFixed(3)}。</>}</p>;
}

// The controlled series contains real stored image files. Only its second
// and third captures share a frame. Never score the simulated grey mask as damage.
export function CaseQuality({current,original,earlier,controlled,version}:Props) {
  const task=useRef<AbortController|null>(null);
  const section=useRef<HTMLElement>(null);
  const [result,setResult]=useState<Result>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  useEffect(()=>()=>task.current?.abort(),[]);

  async function run(){
    if(task.current)return;
    const controller=task.current=new AbortController();
    const urls:string[]=[];
    setBusy(true);
    setError(false);
    try {
      const first=earlier?await loadCaseFrame(earlier,'near',true,controller.signal,urls):original;
      const prior=first&&await inspect(first,controller.signal);
      const now=await inspect(current,controller.signal);
      if(controller.signal.aborted)return;
      setResult({now,prior,change:prior&&comparison(prior.frame,now.frame)});
      requestAnimationFrame(()=>section.current?.scrollIntoView({block:'nearest'}));
    }catch{
      if(!controller.signal.aborted)setError(true);
    }finally{
      urls.forEach(url=>URL.revokeObjectURL(url));
      if(!controller.signal.aborted)setBusy(false);
      task.current=null;
    }
  }

  const label=earlier?'对照 V'+(version-1)+' 和 V'+version+' 画质':original?'对照两张选区画质':'检查补图画质';
  const firstName=earlier?'V'+(version-1)+' 补图':'原图';
  const name='V'+version+' 当前选框';
  return <section ref={section} className="case-quality" aria-label="本机画质核对">
    <div>
      {!result?<button type="button" className="small" disabled={busy} onClick={run}>
        <ScanLine size={16} aria-hidden/>{busy?'检查中…':label}
      </button>:<strong>本机画质核对</strong>}
      <small>在本页计算，不上传、不改档案</small>
    </div>
    {error&&<p role="alert">未能核验选区或原图，请还原选框或重新打开本案例。</p>}
    {controlled&&!result&&<small>{earlier?'比较同一张近景的清晰版和人工失焦版。':'灰块模拟的遮挡不参与画质判断。'}</small>}
    <div aria-live="polite">{result&&<>
      {result.prior&&<ResultLine check={result.prior} name={firstName}/>}
      <ResultLine check={result.now} name={name}/>
      {result.change&&<p data-change={result.change.label}><b>{result.change.title}</b>　{result.change.note}</p>}
      <p>{result.now.quality.advice}</p>
      <details>
        <summary>查看模型依据</summary>
        {result.prior&&<Basis check={result.prior} name={firstName}/>}
        <Basis check={result.now} name={name}/>
        <p>{result.now.quality.version} 首轮按曝光、明暗起伏和边缘等六项特征判断。首选低于 {thresholds.minScore.toFixed(2)} 或领先不足 {thresholds.minMargin.toFixed(2)} 时请人工核图。接近原样时另查边缘，仍可能漏掉轻微模糊。得分不代表判断正确率。</p>
        {result.change&&<p>{result.change.version} 另行检查两处是否适合对比。角度、反光和纹理都能改变结果。画质变化无法证明建筑发生变化。</p>}
      </details>
    </>}</div>
  </section>;
}
