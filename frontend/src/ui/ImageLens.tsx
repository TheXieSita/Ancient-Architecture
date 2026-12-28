import {IconButton} from './Button';
import {useEffect, useRef, useState} from 'react';
import {Maximize, ZoomIn, ZoomOut, ChevronsLeftRight} from 'lucide-react';
import './lens.css';

const clamp=(v:number,m:number)=>Math.min(m,Math.max(-m,v));
export function ImageLens({original,effect}:{original:string;effect?:string}) {
  const root=useRef<HTMLDivElement>(null);
  const [full,setFull]=useState(false);
  const [screenError,setScreenError]=useState(false);
  const [fault,setFault]=useState(false);
  const [scale,zoom]=useState(1);
  const [pos,pan]=useState({x:0,y:0});
  const [split,slide]=useState(50);
  const [glass,setGlass]=useState(false);
  const [point,setPoint]=useState({x:50,y:50});
  const drag=useRef<{id:number;x:number;y:number}|null>(null);
  useEffect(()=>{
    const update=()=>setFull(document.fullscreenElement===root.current);
    document.addEventListener('fullscreenchange',update);
    return ()=>document.removeEventListener('fullscreenchange',update);
  },[]);
  function change(z:number){zoom(Math.min(6,Math.max(1,z)));pan({x:0,y:0});setGlass(false);}
  const style={transform:`translate(${pos.x}%,${pos.y}%) scale(${scale})`};
  return <div className="lens" ref={root}>
    <div className="lens-plane" onDoubleClick={()=>change(scale>1?1:2)}
      onPointerDown={e=>{
        e.currentTarget.setPointerCapture(e.pointerId);
        const r=e.currentTarget.getBoundingClientRect();
        drag.current={id:e.pointerId,x:e.clientX-pos.x*r.width/100,y:e.clientY-pos.y*r.height/100};
        setPoint({x:(e.clientX-r.left)/r.width*100,y:(e.clientY-r.top)/r.height*100});
      }}
      onPointerMove={e=>{
        const r=e.currentTarget.getBoundingClientRect(),d=drag.current;
        if(glass) setPoint({x:(e.clientX-r.left)/r.width*100,y:(e.clientY-r.top)/r.height*100});
        if(d?.id===e.pointerId && scale>1) pan({x:clamp((e.clientX-d.x)*100/r.width,50*(scale-1)),y:clamp((e.clientY-d.y)*100/r.height,50*(scale-1))});
      }} onLostPointerCapture={()=>drag.current=null}>
      <img src={original} alt={effect?'修复前原图':'现场照片大图'} draggable={false} style={style} onError={()=>setFault(true)}/>
      {glass && <div className="lens-layer" style={{clipPath:`circle(67px at ${point.x}% ${point.y}%)`}}>
        <img src={original} alt="" style={{transform:'scale(3)',transformOrigin:point.x+'% '+point.y+'%'}}/>
      </div>}
      {effect && !fault && <>
        <div className="lens-layer" style={{clipPath:`inset(0 0 0 ${split}%)`}}><img src={effect} alt="此版本修复效果" style={style} draggable={false} onError={()=>setFault(true)}/></div>
        <span className="lens-divider" style={{left:split+'%'}}><ChevronsLeftRight size={20}/>
          <input type="range" aria-label="原始照片占比" min="0" max="100" value={split} onChange={e=>slide(+e.target.value)}
            onPointerDown={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);}}
            onDoubleClick={e=>e.stopPropagation()}
            onPointerMove={e=>{
              if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
              const r=e.currentTarget.closest('.lens-plane')!.getBoundingClientRect();
              slide(Math.max(0,Math.min(100,Math.round((e.clientX-r.left)*100/r.width))));
            }}/>
        </span>
        <span className="lens-label">原始照片</span><span className="lens-label after">AI 修复预览</span>
      </>}
    </div>
    {screenError && <p role="alert">当前浏览器无法切换全屏。</p>}
    {fault && <p role="alert">图片未能载入，请检查存档。</p>}
    <div className="row lens-tools">
      <IconButton label="缩小" icon={ZoomOut} disabled={scale<=1} onClick={()=>change(scale-.5)}/>
      <output>{scale*100}%</output>
      <IconButton label="放大" icon={ZoomIn} disabled={scale>=6} onClick={()=>change(scale+.5)}/>
      <button className="small" onClick={()=>{change(1);slide(50)}}>复位</button>
      {!effect && <button className="small" aria-pressed={glass} onClick={()=>{change(1);setGlass(!glass)}}>放大镜</button>}
      {document.fullscreenEnabled && <button className="small" onClick={()=>{setScreenError(false);void (full?document.exitFullscreen():root.current!.requestFullscreen()).catch(()=>setScreenError(true));}}><Maximize size={14}/>{full?'退出全屏':'全屏'}</button>}
      {effect && <a className="btn small" href={effect} download="修复预览.png">下载效果图</a>}
    </div>
    <small>双击缩放，放大后拖动平移。{effect?'拖动金线，或选中手柄用方向键调整。':''}</small>
  </div>;
}
