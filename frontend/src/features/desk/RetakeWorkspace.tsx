import {useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft, ImagePlus, Maximize2, Trash2} from 'lucide-react';
import {tooSmall, type Box, type Photo} from '../../lib/photo';
import {BoxPicker} from '../../ui/BoxPicker';
import {PositionDecision, type Verdict} from '../../ui/PositionDecision';
import {FindArea, scaled} from './offline/FindArea';
import {AlignPanel} from './offline/AlignPanel';
import type {Pixels} from './offline/caseFiles';
import {PositionLightbox} from './offline/PositionLightbox';
import './retakeWorkspace.css';

type Change = (next:Box|null) => void;
type Props = {
  photo:Photo;
  first?:Box;
  second:Photo|null;
  name:string;
  version:number;
  busy:boolean;
  choose:(file?:File)=>void;
  value:Box|null;
  change:Change;
  match:Verdict|'';
  decide:(next:Verdict|'')=>void;
};

function edges(box:Box, {width:w,height:h}:Photo):Pixels {
  const point=(n:number)=>Number(n.toFixed(8));
  return [Math.floor(point(box.left*w)),Math.floor(point(box.top*h)),
    Math.ceil(point(box.right*w)),Math.ceil(point(box.bottom*h))];
}

function frame(photo:Photo) {
  return {photo_id:photo.id,width:photo.width,height:photo.height,preview:photo.url,file:photo.file};
}

async function crop(photo:Photo, box:Box, signal:AbortSignal) {
  if (!photo.url.startsWith('blob:')) throw Error('需要本机原片');
  const image=new Image();
  image.src=photo.url;
  await image.decode();
  signal.throwIfAborted();
  if(image.naturalWidth!==photo.width||image.naturalHeight!==photo.height) throw Error('照片方向不一致');
  const {canvas}=scaled(image,960,box);
  try {return canvas.toDataURL('image/png');}
  finally {canvas.width=canvas.height=1;}
}

function Pair({a,b,first,second,name}:{a:Photo;b:Photo;first:Box;second:Box;name:string}) {
  const [preview,show]=useState<[string,string]|null>();
  useEffect(()=>{
    const signal=new AbortController();
    // A drag produces a succession of boxes. Wait for a brief pause and
    // discard every stale result, including when the same File is re-opened.
    const timer=window.setTimeout(()=>{
      void Promise.all([crop(a,first,signal.signal),crop(b,second,signal.signal)]).then(
        pair=>{if(!signal.signal.aborted)show(pair);},
        ()=>{if(!signal.signal.aborted)show(null);});
    },110);
    return ()=>{window.clearTimeout(timer);signal.abort();};
  },[a,b,first,second]);
  if(!preview) return <small role="status">{preview===null?
    '无法生成局部对照，请回到原图核对。':'正在裁剪两个选区…'}</small>;
  return <section className="retake-pair" aria-label="原图与补图局部对照">
    <div><strong>对照选区</strong>
      <PositionLightbox first={preview[0]} second={preview[1]} name={name}
        question="请根据相邻构件和边缘核对同一部位。试填位置随时可以重画。"/>
    </div>
    <div>{preview.map((src,i)=><figure key={i}>
      <img src={src} alt={i?'补图待核部位':'原片所选部位'}/>
      <figcaption>{i?'补图':'原图'}</figcaption>
    </figure>)}</div>
  </section>;
}

type EditorProps = Omit<Props,'choose'|'second'> & {second:Photo; archivedBox?:Box; review?:ReactNode};

export function RetakeEditor({photo,first,second,value,change,name,match,decide,busy,version,archivedBox,review}:EditorProps) {
  const [basis,describe]=useState('');
  const pixels=first && !tooSmall(first,photo) ? edges(first,photo) : null;
  const target=[photo.id,second.id,version,pixels?.join('/')].join(':');
  const pick=(box:Pixels,label:string)=>{
    const [left,top,right,bottom]=box;
    const {width,height}=second;
    change({left:left/width,top:top/height,right:right/width,bottom:bottom/height});
    describe(label);
  };
  return <div className="retake-editor" inert={busy}>
    <div className="retake-frame">
      <div className="retake-caption">
        <span>直接拖框或使用找位工具</span>
        <small>{second.width} × {second.height}</small>
      </div>
      <BoxPicker photo={second} value={value} change={next=>{describe('');change(next);}} label="补充照片独立框选"/>
    </div>
    <div className="retake-review">
      {first && pixels && <div className="retake-tools" key={target}>
        <AlignPanel before={frame(photo)} after={frame(second)} source={pixels}
          pick={(box,source)=>pick(box,'整图参考位 · '+source.count+
            (source.kind==='mutual'?' 对双向匹配点':' 对特征点'))}/>
        <FindArea source={{image:photo.url,crop:first}} target={second.url} disabled={busy}
          pick={(candidate,rank)=>pick(edges(candidate,second),'局部候选 '+rank)}/>
      </div>}
      {value && <div className="retake-place">
        <span role="status">{value===archivedBox?'存档选框':basis||'手动框选'}</span>
        <button type="button" className="plain small" onClick={()=>{describe('');change(null);}}>清除选框</button>
      </div>}
      {value&&pixels&&first&&!tooSmall(value,second)&&
        <Pair key={target+':'+edges(value,second).join('/')} a={photo} b={second} first={first} second={value} name={name}/>}
      <PositionDecision value={match} ready={!!value&&!tooSmall(value,second)} busy={busy}
        onSelect={decide} clear={()=>decide('')}/>
      {review}
    </div>
  </div>;
}

export function RetakeWorkspace(props:Props) {
  const {second,choose,busy}=props;
  const id=useId();
  const control=useRef<HTMLInputElement>(null);
  const dock=useRef<HTMLDivElement>(null);
  const stage=useRef<HTMLDialogElement>(null);
  const expand=useRef<HTMLButtonElement>(null);
  // One live editor in two layouts. Moving the portal host preserves in-flight
  // workers, box coordinates, open panels and the user's unsubmitted choice.
  const [host]=useState(()=>document.createElement('div'));
  useLayoutEffect(()=>{
    dock.current?.append(host);
    return ()=>host.remove();
  },[host]);
  const [dragging,drag]=useState(false);
  const [multiple,warn]=useState(false);
  return <>
    <div className="retake-import" data-drag={dragging||undefined}
      onDragOver={event=>{
        if(!event.dataTransfer.types.includes('Files'))return;
        event.preventDefault();event.stopPropagation();
        if(!busy)drag(true);
      }}
      onDragLeave={event=>{
        const next=event.relatedTarget;
        if(!(next instanceof Node)||!event.currentTarget.contains(next))drag(false);
      }}
      onDrop={event=>{
        event.preventDefault();event.stopPropagation();drag(false);
        if(busy)return;
        const files=event.dataTransfer.files;
        warn(files.length!==1);
        if(files.length===1)choose(files[0]);
      }}>
      <label className="retake-choose">
        <ImagePlus size={17} aria-hidden="true"/>{second?'换张补图':'选择补充照片'}
        <input ref={control} type="file" aria-label="选择补充照片" aria-describedby={id} disabled={busy}
          accept="image/jpeg,image/png,image/webp" onChange={e=>{
            const file=e.currentTarget.files?.[0];e.currentTarget.value='';
            if(file){warn(false);choose(file);}
          }}/>
      </label>
      <small id={id} hidden={!!second}>也可拖入一张 JPG、PNG 或静态 WebP。</small>
      {second&&<button type="button" disabled={busy} ref={expand} className="retake-expand small"
        aria-haspopup="dialog" onClick={()=>{
          const dialog=stage.current;
          if(!dialog||dialog.open)return;
          dialog.append(host);
          dialog.showModal(); dialog.scrollTop=0;
        }}><Maximize2 size={15} aria-hidden="true"/>展开比对</button>}
      {second && <button type="button" className="plain small" aria-label="移除补图"
        disabled={busy} onClick={()=>{warn(false);choose();control.current?.focus();}}>
        <Trash2 size={17} aria-hidden="true"/></button>}
    </div>
    {multiple&&<small role="alert">请一次只放入一张补图。</small>}
    <div ref={dock} className="retake-dock" hidden={!second}/>
    <dialog ref={stage} className="retake-stage" aria-label="展开比对补图" onClose={()=>{
      dock.current?.append(host);
      expand.current?.focus({preventScroll:true});
    }}>
      <div className="retake-top">
        <button type="button" className="small" onClick={()=>stage.current?.close()}>
          <ArrowLeft size={16} aria-hidden="true"/>返回补图
        </button>
        <strong>{props.name}</strong>
        <small>选框和判断暂存本页，返回后可提交</small>
      </div>
    </dialog>
    {second&&createPortal(<RetakeEditor {...props} second={second}
      key={second.url+':'+props.version+':'+(props.first?edges(props.first,props.photo).join():null)}/>,host)}
  </>;
}
