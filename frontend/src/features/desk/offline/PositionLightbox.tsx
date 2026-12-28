import {useRef,useState} from 'react';
import {Expand,Minimize,ZoomIn,X} from 'lucide-react';
import './positionLightbox.css';

type Props={first:string;second:string;name:string;question:string};

// A different viewpoint is not an overlay. The two independent viewports preserve
// each crop's aspect ratio and can scroll separately at its native preview size.
export function PositionLightbox({first,second,name,question}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  const [pixels,setPixels]=useState(false);
  const Icon=pixels?Minimize:ZoomIn;
  return <>
    <button ref={opener} className="plain inspect-pair" type="button" aria-haspopup="dialog" onClick={()=>{
      setOpen(true);dialog.current?.showModal();
    }}><Expand size={16} aria-hidden="true"/>放大对照</button>
    <dialog className="position-lightbox" ref={dialog} aria-label="放大对照两个选区"
      onClose={()=>{setOpen(false);setPixels(false);opener.current?.focus({preventScroll:true});}}
      onClick={e=>{if(e.target===dialog.current)dialog.current.close();}}>
      {open&&<div className="inspect-inner">
        <div className="inspect-top">
          <h2>{name}</h2>
          <button type="button" aria-pressed={pixels} onClick={()=>setPixels(v=>!v)}>
            <Icon size={17} aria-hidden="true"/>{pixels?'适合窗口':'预览原尺寸'}
          </button>
          <button type="button" className="plain" aria-label="关闭放大对照" onClick={()=>dialog.current?.close()}>
            <X size={21} aria-hidden="true"/>
          </button>
        </div>
        <div className="inspect-views" data-pixels={pixels}>
          {[first,second].map((src,i)=><figure key={i}>
            <figcaption>{i?'补图选区':'前图选区'}</figcaption>
            <div tabIndex={pixels?0:undefined} role="region" aria-label={i?'补图细节':'前图细节'}>
              <img src={src} alt={i?'补图待核部位':'前图参考部位'}/>
            </div>
          </figure>)}
        </div>
        <p>{question}</p>
        <small>两图分别显示，未按实物比例配准。预览尺寸不能用于量测。</small>
      </div>}
    </dialog>
  </>;
}
