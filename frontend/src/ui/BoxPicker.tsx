import {PixelBox} from './PixelBox';
import {useRef, type PointerEvent} from 'react';
import {boxStyle, pixelPoint, tooSmall, type Box, type Photo} from '../lib/photo';

/** 共用独立照片框选组件：供补图、选区纠正与 3D 修复取景复用，保持像素网格对齐。 */
export function BoxPicker({photo, value, change, label, reference}: {
  photo: Photo;
  value: Box | null;
  change: (b: Box | null) => void;
  label: string;
  reference?: Box;
}) {
  const plane = useRef<HTMLDivElement>(null);
  const anchor = useRef<{id: number; x: number; y: number} | null>(null);

  function point(e: PointerEvent) {
    return pixelPoint(e.clientX, e.clientY, plane.current!.getBoundingClientRect(), photo.width, photo.height);
  }

  function move(e: PointerEvent, finish = false) {
    const a = anchor.current;
    if (!a || a.id !== e.pointerId) return;
    const end = point(e);
    const b = {
      left: Math.min(a.x, end.x),
      right: Math.max(a.x, end.x),
      top: Math.min(a.y, end.y),
      bottom: Math.max(a.y, end.y),
    };
    change(finish && tooSmall(b, photo) ? null : b);
    if (finish) anchor.current = null;
  }

  return <><div className="supp-frame">
    <div
      className="supp-plane"
      ref={plane}
      role="group"
      aria-label={label}
      style={{width: `min(100%, calc(var(--photo-plane-height, 330px) * ${photo.width / photo.height}))`, aspectRatio: `${photo.width}/${photo.height}`}}
      onPointerDown={e => {
        if (e.button !== 0 || anchor.current) return;
        e.preventDefault();
        anchor.current = {id: e.pointerId, ...point(e)};
        e.currentTarget.setPointerCapture(e.pointerId);
        change(null);
      }}
      onPointerMove={e => move(e)}
      onPointerUp={e => move(e, true)}
      onPointerCancel={() => {anchor.current = null; change(null);}}
    >
      <img src={photo.url} draggable={false} alt={label}/>
      {reference && <i className="prior-rect" style={boxStyle(reference)}/>}
      {value && <i className="detail-highlight" style={boxStyle(value)}><span>新框</span></i>}
    </div>
  </div><PixelBox photo={photo} value={value} change={change}/></>;
}
