import {useState} from 'react';
import {OpeningArchitecture} from '../opening/OpeningArchitecture';

// 坐标依照听雨轩立面图的 840 × 452 画幅。标线和图稿一起缩放，按钮保持可触摸尺寸。
const parts = [
  {name: '正脊', line: 'M555 49 616 19H746', x: 555, y: 49, note: '屋顶最高处的横脊，可沿脊线检查两端。'},
  {name: '斗拱', line: 'M160 228 115 263H62', x: 160, y: 228, note: '柱头与屋檐之间层层出挑，细看木件交接处。'},
  {name: '台基', line: 'M700 401 739 357H793', x: 700, y: 401, note: '承托建筑的基座，留意石材接缝和边角。'},
] as const;

export function ElevationPlate() {
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const active = hover ?? selected;
  return <figure className="elevation-plate" aria-label="听雨轩构件图解"
    onKeyDown={e=>{if(e.key==='Escape'&&active!==null){e.preventDefault();setSelected(null);setHover(null);}}}>
    <div className="folio-art">
      <OpeningArchitecture/>
      <svg className="plate-guides" viewBox="0 0 840 452" fill="none" aria-hidden="true">
        {parts.map(({name, x, y, line}, i)=><g key={name} className={active===i?'lit':''}>
          <path d={line} stroke="currentColor" vectorEffect="non-scaling-stroke"/>
          <circle cx={x} cy={y} r="9" fill="currentColor" stroke="var(--paper)" strokeWidth="3"/>
        </g>)}
      </svg>
      {parts.map(({name}, i)=><button key={name} type="button"
        className={'bare plate-part part-'+i} data-lit={active===i}
        aria-pressed={selected===i} aria-controls="part-detail"
        onPointerEnter={e=>{if(e.pointerType==='mouse')setHover(i);}}
        onPointerLeave={()=>setHover(null)}
        onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))setHover(i);}}
        onBlur={()=>setHover(null)}
        onClick={()=>{setHover(null);setSelected(selected===i?null:i);}}>
        <span>{name}</span>
      </button>)}
    </div>
    <figcaption id="part-detail" aria-live="polite" aria-atomic="true">
      {active===null ? <span>听雨轩 · 正立面</span> :
        <span key={active}><b>{parts[active].name}</b>{parts[active].note}</span>}
    </figcaption>
  </figure>;
}
