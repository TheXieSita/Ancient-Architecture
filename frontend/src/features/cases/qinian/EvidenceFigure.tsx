import {ZoomIn} from 'lucide-react';
import {boxStyle} from '../../../lib/photo';
import type {PhotoSlot} from './model';

export function EvidenceFigure({
  slot,
  side,
  mode,
  title,
  subtitle,
  actionLabel = '放大细看',
  altOverride,
  footerLeft,
  footerRight,
  onZoom,
}: {
  slot: PhotoSlot;
  side: 'before' | 'after';
  mode: 'crop' | 'full';
  title?: string;
  subtitle?: string;
  actionLabel?: string;
  altOverride?: string;
  footerLeft?: string;
  footerRight?: string;
  onZoom: () => void;
}) {
  const showCrop = mode === 'crop';
  const imgAlt = altOverride ?? (showCrop ? `${slot.role}局部裁剪` : `${slot.role}整图与选区`);

  return <figure className={'story-photo-card ' + side}>
    <div className="story-photo-head">
      <div>
        <div className="story-photo-title-row">
          <span className="evidence-badge" aria-hidden="true">{side === 'before' ? 'A' : 'B'}</span>
          <strong>{title ?? slot.short_label}</strong>
        </div>
        <small>{subtitle ?? slot.year_note}</small>
      </div>
      <button className="small" onClick={onZoom}>
        <ZoomIn size={14} aria-hidden="true"/>{actionLabel}
      </button>
    </div>

    <button
      type="button"
      className="bare story-photo-surface"
      onClick={onZoom}
      aria-label={`放大查看${title ?? slot.short_label}`}
    >
      {showCrop ? (
        <img className="story-crop-img" src={slot.crop} width={slot.crop_size[0]} height={slot.crop_size[1]} alt={imgAlt}/>
      ) : (
        <span className="story-full-wrap">
          <img src={slot.original} width={slot.width} height={slot.height} alt={imgAlt}/>
          <span className="story-box" style={boxStyle(slot.box)}><span>R-01</span></span>
        </span>
      )}
    </button>

    <figcaption className="story-photo-foot">
      <span>{footerLeft ?? (showCrop ? `局部裁剪 · ${slot.crop_size[0]} × ${slot.crop_size[1]} px` : `整图选区 · ${slot.width} × ${slot.height} px`)}</span>
      {footerRight ? <span>{footerRight}</span> : <details className="case-tech">
        <summary>技术详情</summary><span>像素框 {slot.pixels.join(', ')}</span>
      </details>}
    </figcaption>
  </figure>;
}
