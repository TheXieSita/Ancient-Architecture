import {useState} from 'react';
import {Aperture, ScanLine} from 'lucide-react';

const key = 'gujian.photo-effect.v1';
export type PhotoEffect = 'drawing' | 'camera';
export type EffectControl = {effect:PhotoEffect; onEffect:(next:PhotoEffect)=>void};

function initialEffect(): PhotoEffect {
  const link = new URLSearchParams(location.search).get('effect');
  if (link === 'camera' || link === 'drawing') return link;
  try { return localStorage.getItem(key) === 'drawing' ? 'drawing' : 'camera'; }
  catch { return 'camera'; }
}

// The effect belongs to the view, never to the photograph, selection or request.
export function usePhotoEffect(): EffectControl {
  const [effect, setEffect] = useState(initialEffect);
  function onEffect(next:PhotoEffect) {
    setEffect(next);
    const url = new URL(location.href);
    if (url.searchParams.has('effect')) {
      url.searchParams.set('effect', next);
      history.replaceState(history.state, '', url);
    }
    try {
      localStorage.setItem(key, next);
      window.dispatchEvent(new Event('gujian-preference-change'));
    } catch { /* This tab can still switch without persistent storage. */ }
  }
  return {effect, onEffect};
}

const choices = [
  {key:'drawing', label:'线描对照', Icon:ScanLine, title:'实景与线描左右对照，观察时显示金色扫线'},
  {key:'camera', label:'相机取景', Icon:Aperture, title:'光圈取景框，细金线上下往返'},
] as const;

export function EffectSwitch({effect,onEffect}: EffectControl) {
  return <div className="photo-effects" role="group" aria-label="会勘显示效果" data-effect={effect}>
    {choices.map(({key,label,title,Icon})=>
      <button key={key} type="button" className="bare effect-option" title={title} aria-label={label}
        aria-pressed={effect===key} onClick={()=>onEffect(key)}>
        <Icon size={16} aria-hidden/><span className="effect-label">{label}</span>
      </button>)}
    <span className="effect-highlight" aria-hidden>
      {choices.map(({key,label,Icon})=><span key={key} className="effect-option">
        <Icon size={16}/><span className="effect-label" data-caption={label}/>
      </span>)}
    </span>
  </div>;
}
