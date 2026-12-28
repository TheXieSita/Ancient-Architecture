import {PRESETS, type ViewerState} from './viewerState';
import type {CameraControls} from './useCameraControls';

const details = [
  {id:4, label:'斗拱特写', short:'斗拱'},
  {id:9, label:'匾额特写', short:'匾额'},
  {id:11, label:'庭院景观', short:'庭院'},
];
type Props = Pick<ViewerState,'ready'|'song'|'activePreset'|'selected'> & Pick<CameraControls,'preset'|'inspect'>;

export function ViewChoices({ready,song,activePreset,selected,preset,inspect}: Props) {
  const detail=details.find(p=>p.id===selected);
  return <div className="hall-views" role="group" inert={!ready} aria-label="预设视角">
    <div className="hall-seg">
      <span>视角</span>
      {PRESETS.map(p=><button className="bare" key={p.id} aria-label={p.label}
        aria-pressed={activePreset===p.id} onClick={()=>preset(p.id)}>
        {p.id==='angle'?'45°':p.label.replace(/视角|近景|细节/,'')}
      </button>)}
    </div>
    {song && <div className="hall-seg">
      <span>构件</span>
      {details.map(p=><button className="bare" key={p.id} aria-label={p.label}
        aria-pressed={selected===p.id} onClick={()=>inspect(p.id)}>{p.short}</button>)}
    </div>}
    {/* Native menus keep the full names reachable without a horizontal swipe. */}
    <label>视角
      <select aria-label="切换视角" value={activePreset} onChange={e=>{
        const view=PRESETS.find(p=>p.id===e.target.value);
        if(view)preset(view.id);
      }}>
        <option value="" disabled>当前视角</option>
        {PRESETS.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
    {song && <label>构件
      <select aria-label="构件特写" value={detail?.id??''} onChange={e=>{
        const next=details.find(p=>String(p.id)===e.target.value);
        if(next)inspect(next.id);
      }}>
        <option value="" disabled>选择特写</option>
        {details.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>}
  </div>;
}
