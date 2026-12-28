import {useCallback, useEffect, useRef, useState} from 'react';
import {Minus, Plus, RotateCcw} from 'lucide-react';
import {boxStyle, type Box as NormBox} from '../../../lib/photo';
import {Modal} from '../../../ui/kit';
import type {PhotoSlot, ZoomTarget} from './model';

export function ZoomInspector({
  target,
  onChangeTarget,
  overview,
  before,
  after,
  allowAfter,
  onClose,
}: {
  target: ZoomTarget;
  onChangeTarget: (next: ZoomTarget) => void;
  overview: {label: string; original: string; crop: string; box: NormBox; pixels: number[]; note: string};
  before: PhotoSlot;
  after: PhotoSlot;
  allowAfter: boolean;
  onClose: () => void;
}) {
  const [scale, setScale] = useState(target.mode === 'crop' ? 1.5 : 1.25);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setScale(target.mode === 'crop' ? 1.5 : 1.25);
  }, [target.side, target.mode]);

  const current =
    target.side === 'overview'
      ? {
          title: overview.label,
          original: overview.original,
          crop: overview.crop,
          box: overview.box,
          pixels: overview.pixels,
          note: overview.note,
        }
      : target.side === 'before'
        ? {
            title: before.short_label,
            original: before.original,
            crop: before.crop,
            box: before.box,
            pixels: before.pixels,
            note: `${before.year_note} · 裁剪尺寸 ${before.crop_size[0]} × ${before.crop_size[1]}`,
          }
        : {
            title: after.short_label,
            original: after.original,
            crop: after.crop,
            box: after.box,
            pixels: after.pixels,
            note: `${after.year_note} · 裁剪尺寸 ${after.crop_size[0]} × ${after.crop_size[1]}`,
          };

  const showCrop = target.mode === 'crop';
  const imgSrc = showCrop ? current.crop : current.original;

  const centerViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    requestAnimationFrame(() => {
      // 以实际选区为中心，避免翻到另一张整图时只看到屋顶。
      const {left, right, top, bottom} = current.box;
      const x = showCrop ? .5 : (left + right) / 2;
      const y = showCrop ? .5 : (top + bottom) / 2;
      vp.scrollLeft = vp.scrollWidth * x - vp.clientWidth / 2;
      vp.scrollTop = vp.scrollHeight * y - vp.clientHeight / 2;
    });
  }, [current.box, showCrop]);

  useEffect(() => {
    centerViewport();
  }, [scale, target.side, target.mode, centerViewport]);

  return <Modal wide className="story-zoom" title={`放大细看 · ${current.title}`} onClose={onClose} closeLabel="关闭">
    <div className="zoom-inspector">
      <div className="zoom-controls">
        <div className="seg" role="group" aria-label="切换查看照片">
          <button
            className="small"
            aria-pressed={target.side === 'overview'}
            onClick={() => onChangeTarget({...target, side: 'overview'})}
          >全景母图</button>
          <button
            className="small"
            aria-pressed={target.side === 'before'}
            onClick={() => onChangeTarget({...target, side: 'before'})}
          >{before.short_label}</button>
          {allowAfter && (
            <button
              className="small"
              aria-pressed={target.side === 'after'}
              onClick={() => onChangeTarget({...target, side: 'after'})}
            >{after.short_label}</button>
          )}
        </div>

        <div className="seg" role="group" aria-label="切换整图与局部">
          <button
            className="small"
            aria-pressed={showCrop}
            onClick={() => onChangeTarget({...target, mode: 'crop'})}
          >局部裁剪</button>
          <button
            className="small"
            aria-pressed={!showCrop}
            onClick={() => onChangeTarget({...target, mode: 'full'})}
          >整图选区</button>
        </div>

        <div className="zoom-scale" role="group" aria-label="缩放倍率">
          <button className="small" aria-label="缩小" disabled={scale <= 1} onClick={() => setScale(s => Math.max(1, Number((s - 0.5).toFixed(2))))}><Minus size={14} aria-hidden="true"/></button>
          <span className="mono">{Math.round(scale * 100)}%</span>
          <button className="small" aria-label="放大" disabled={scale >= 3} onClick={() => setScale(s => Math.min(3, Number((s + 0.5).toFixed(2))))}><Plus size={14} aria-hidden="true"/></button>
          <button className="small" aria-label="重置缩放" onClick={() => setScale(1)}><RotateCcw size={13} aria-hidden="true"/>1×</button>
        </div>
      </div>

      <div className="zoom-ruler" aria-hidden="true">
        <span>R-01 · {showCrop ? '局部裁剪' : '整图选区'}</span>
        <span className="mono">像素框 [{current.pixels.join(', ')}]</span>
      </div>

      <div ref={viewportRef} className="zoom-viewport" tabIndex={0} aria-label="可滚动缩放看图区">
        <div className="zoom-canvas" style={{width: `${Math.round(scale * 100)}%`}}>
          <div className="zoom-frame">
            <img src={imgSrc} onLoad={centerViewport} alt={`${current.title}${showCrop ? '局部裁剪大图' : '整图与选区'}`}/>
            {!showCrop && <span className="story-box" style={boxStyle(current.box)}><span>R-01</span></span>}
          </div>
        </div>
      </div>

      <p className="zoom-caption">
        <span>{current.note}</span>
        <a href={imgSrc} target="_blank" rel="noreferrer">在新窗口查看原尺寸</a>
      </p>
    </div>
  </Modal>;
}
