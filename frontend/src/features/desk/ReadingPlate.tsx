import {memo, useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {Aperture, ChevronsLeftRight, Pause, Play, Settings2} from 'lucide-react';
import {useMotionAllowed} from '../lingling/motion';
import {EffectSwitch, type EffectControl} from './PhotoEffect';
import './reading-plate.css';

// The drawing follows the front of the building in the repository's public
// 3888 × 2592 photograph. This is an illustration, never an inspection result.
const near = '/examples/qinian/near.jpg';
const profile = 'M157 662 170 572Q102 550 98 509Q92 454 235 424C164 373 184 289 313 244C286 145 404 83 530 76Q532 68 529 60C515 17 580 22 565 60Q562 68 565 76C700 80 811 155 782 244C915 286 934 369 859 425Q1004 454 1000 512Q996 550 926 578L929 662Z';
const roofs = [
  {rim:'M313 244 C283 23 813 24 782 244', arc:'M316 237 C303 47 793 46 780 237', tiles:11},
  {rim:'M235 424 C-24 142 1116 140 859 425', arc:'M235 424 C20 176 1067 174 859 425', tiles:13},
  {rim:'M170 572 C-260 334 1362 350 926 578', arc:'M171 567 C-168 369 1262 375 925 571', tiles:15},
];
const beams = [
  'M316 233 C330 73 762 70 779 235',
  'M238 420 C107 188 1001 196 855 422',
  'M170 564 C-105 391 1203 406 925 570',
];
// A compact array of timber bays in perspective, from the two foreshortened
// flanks inwards. Avoid repeated mirrored lettering on the centre plaque.
const bays = [[164,608,44,-23],[208,583,58,-12],[266,570,78,-6],[344,564,73,-4],
  [438,560,72,0],[510,560,120,0],[630,560,75,2],[721,563,70,5],[791,568,66,7],[857,575,36,10],[899,586,24,20]];

const Drawing=memo(function Drawing({prefix}:{prefix:string}){
  return <svg className="rp-drawing" viewBox="0 0 1080 662" aria-hidden="true">
    <defs>
      <pattern id={prefix+'-lattice'} width="11" height="11" patternUnits="userSpaceOnUse">
        <path d="M0 0L11 11M0 11L11 0" stroke="currentColor" strokeWidth="1.2" fill="none"/>
      </pattern>
      <pattern id={prefix+'-timber'} width="35" height="25" patternUnits="userSpaceOnUse">
        <path d="M0 2H35M3 6H32L28 12H7ZM10 13V19H25V13M16 19V25H20V19" stroke="currentColor" strokeWidth="1.7" fill="none"/>
      </pattern>
      <clipPath id={prefix+'-outline'}><path d={profile}/></clipPath>
    </defs>
    <g fill="none" stroke="currentColor" strokeWidth="1.25" opacity=".47">
      <path d="M30 212H1050 M30 404H1050M64 568H1018M548 5V662" strokeDasharray="13 7 2 7"/>
      <path d="M55 223V557M47 225L63 209M47 411L63 395M47 576L63 560 M1028 222V561M1020 225L1036 209M1020 411L1036 395M1020 576L1036 560"/>
    </g>
    <g clipPath={'url(#'+prefix+'-outline)'} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinejoin="round">
      <path d={profile} fill="var(--rp-ivory)" strokeWidth="5"/>
      <path d="M531 75Q544 63 564 75 M530 64Q550 57 564 64 M539 61Q525 21 561 36 M546 31V62" stroke="var(--rp-copper)"/>
      {roofs.map(({rim,arc,tiles},i)=><g key={arc}>
        <path d={rim} fill="var(--rp-ivory)" strokeWidth="4"/>
        <path d={rim} strokeWidth={tiles} strokeDasharray="3 7"/>
        <path d={arc} strokeWidth="17" stroke="var(--rp-copper)" opacity=".22"/>
        <path d={arc} strokeWidth="9" strokeDasharray="7 6"/>
        <path d={beams[i]} fill={'url(#'+prefix+'-timber)'}/>
      </g>)}
      <path d="M402 216Q548 149 691 216M262 421C292 290 807 290 831 421 M270 415C306 302 792 302 824 415 M270 421C336 345 747 345 820 420 M284 414C363 352 735 353 806 412" strokeWidth="3.5"/>
      <path d="M291 400C374 309 733 309 804 400 M169 552 C183 459 899 465 925 561 M168 572C170 486 916 490 926 578" stroke="var(--rp-copper)" strokeWidth="16" strokeDasharray="5 7"/>
      {[0,5,35,44,73,78].map(y=><path key={y} transform={'translate(0 '+y+')'} d="M169 565 C169 452 921 456 925 568"/>)}
      <g fill="var(--rp-ivory)">
        <path d="M484 104Q494 91 511 100H598Q610 92 623 104L606 120V214H505V120Z" stroke="var(--rp-copper)" strokeWidth="5"/>
        <path d="M520 113H589V214H520Z"/>
        <text x="554" y="142" textAnchor="middle" stroke="none" fill="currentColor" fontSize="26" fontFamily="var(--serif)" fontWeight="700">祈<tspan x="554" dy="30">年</tspan><tspan x="554" dy="30">殿</tspan></text>
      </g>
      {bays.map(([x,y,w,dy])=><g key={x} transform={'matrix('+w/100+' '+dy/100+' '+(x-540)/3600+' 1 '+x+' '+y+')'}>
        <rect width="100" height="170" fill="var(--rp-ivory)"/>
        <rect x="8" y="7" width="84" height="34" fill={'url(#'+prefix+'-lattice)'}/>
        <rect x="8" y="56" width="84" height="122" fill={[266,510,791].includes(x)?'none':'url(#'+prefix+'-lattice)'}/>
        <path d="M0 46H100M0 50H100" stroke="var(--rp-copper)"/>
      </g>)}
      {[[219,535,16],[426,484,30],[709,486,31],[893,527,18]].map(([x,y,w])=><g key={x} transform={'translate('+x+' '+y+') skewX('+((x-550)/60)+')'}>
        <rect width={w} height="208" fill="var(--rp-ivory)"/>
        <path d={'M3 6H'+(w-3)+'V70H3ZM5 20L'+w/2+' 13L'+(w-5)+' 20L'+w/2+' 31Z'} stroke="var(--rp-copper)"/>
      </g>)}
    </g>
    <path d={profile} fill="none" stroke="currentColor" strokeWidth="2.2"/>
  </svg>;
});

// The 58 × 56 viewfinder and 30 px aperture are from the original photo
// drop zone (f19a5f4). This button uses the file picker, never the webcam.
function CameraPlate({onChoose, reading, active}:{onChoose:()=>void; reading:boolean; active:boolean}) {
  return <button type="button" className="bare camera-frame" inert={!active} onClick={onChoose} disabled={reading}
    aria-label="从取景框选择照片">
    <span className="camera-focus" aria-hidden>
      <span className="reticle">
        <i className="corner tl"/><i className="corner tr"/><i className="corner bl"/><i className="corner br"/>
        <Aperture size={30} strokeWidth={1.3}/>
      </span>
    </span>
    <span className="camera-sweep" aria-hidden/>
  </button>;
}

type PlateProps = EffectControl & {suspended:boolean; onChoose:()=>void; reading:boolean; children:ReactNode};
export function ReadingPlate({suspended,onChoose,reading,children,...display}:PlateProps) {
  const camera=display.effect==='camera';
  const prefix = 'plate-'+useId().replace(/:/g,'');
  const motion = useMotionAllowed(false);
  const [manual, setManual] = useState(false);
  const [cameraPaused, pauseCamera] = useState(false);
  const [expanded, expand] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const paused = camera ? cameraPaused : manual;
  const toggle = () => camera ? pauseCamera(v=>!v) : setManual(v=>!v);
  const [visible,setVisible]=useState(true);
  const [loaded,setLoaded]=useState(false);
  const [failed,setFailed]=useState(false);
  const range=useRef<HTMLInputElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const plate=useRef<HTMLElement>(null);
  const amount=useRef(55);
  const direction=useRef(1);
  const running=motion && !suspended && !paused && visible;
  const auto=running && !camera && loaded;
  useEffect(()=>{
    if (!expanded) return;
    function outside(event:Event){
      if (event.target instanceof Node && !menu.current?.contains(event.target)) expand(false);
    }
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('focusin',outside);
    };
  },[expanded]);
  function render(at:number) {
    amount.current=at;
    if(range.current)range.current.value=String(at);
    stage.current?.style.setProperty('--reveal',at+'%');
  }
  useEffect(()=>{
    const root=plate.current;
    if(!root)return;
    const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting));
    observer.observe(root);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!auto)return;
    const low=17,high=85;
    const from=amount.current;
    const t=Math.max(0,Math.min(1,(from-low)/(high-low)));
    const phase=Math.acos(1-2*t)*direction.current;
    // Continue from the actual thumb even after a drag to either extreme.
    const edge=low+(high-low)*t;
    const settle=Math.abs(edge-from)*29;
    let frame=0,start=0,last=0;
    function step(now:number) {
      if(!start)start=now;
      if(now-last>23){
        const elapsed=now-start;
        if(elapsed<settle){
          const p=elapsed/settle;
          render(from+(edge-from)*p*p*(3-2*p));
        }else{
          const angle=phase+(elapsed-settle)*Math.PI/5600;
          direction.current=Math.sin(angle)>=0?1:-1;
          render(low+(high-low)*(.5-.5*Math.cos(angle)));
        }
        last=now;
      }
      frame=requestAnimationFrame(step);
    }
    frame=requestAnimationFrame(step);
    return ()=>cancelAnimationFrame(frame);
  },[auto]);
  return <figure ref={plate} className="reading-plate" data-effect={display.effect}
    data-running={running} aria-label={camera?'相机取景示意':'祈年殿实景与线描示意'}>
    {/* Preserve the paused sweep and the slider, with only one interactive view. */}
    <CameraPlate onChoose={onChoose} reading={reading} active={camera}/>
    <div className="rp-stage" ref={stage} inert={camera}>
      <Drawing prefix={prefix}/>
      {/* Fetch the full-size reference only on first use. Keep it for subsequent comparisons. */}
      {(!camera || loaded) && <div className="rp-photo" data-ready={loaded}>
        <svg viewBox="0 0 1080 662" aria-hidden="true">
          <image href={near} width="1080" height="720" clipPath={'url(#'+prefix+'-outline)'}
            onLoad={()=>{setLoaded(true);setFailed(false)}} onError={()=>setFailed(true)}/>
        </svg>
      </div>}
      <svg viewBox="0 0 1080 662" aria-hidden="true" className="rp-labels">
        <path d="M546 51L660 18H756M594 150L755 103H865M828 366L957 317H1015" fill="none" stroke="currentColor" strokeWidth="1.6"/>
        <g fill="var(--print)" stroke="var(--rp-ivory)" strokeWidth="3">
          <circle cx="546" cy="51" r="8"/><circle cx="594" cy="150" r="8"/><circle cx="828" cy="366" r="8"/>
        </g>
        <g fontSize="27" fontFamily="var(--serif)" fontWeight="600" fill="currentColor">
          <text x="769" y="28">宝顶</text><text x="877" y="113">匾额</text><text x="962" y="303">彩画</text>
        </g>
      </svg>
      {loaded && <>
        <div className="rp-bar" aria-hidden="true"><ChevronsLeftRight/></div>
        <input ref={range} type="range" aria-label="实景与线描对照" min="0" max="100" step="1" defaultValue="55"
          onPointerDown={()=>setManual(true)}
          onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','ArrowUp','ArrowDown'].includes(e.key))setManual(true);}}
          onInput={e=>{setManual(true);render(e.currentTarget.valueAsNumber);}}/>
      </>}
    </div>
    {!camera && <figcaption><b>祈年殿</b>{failed?'线描示意':'实景与线描示意'}</figcaption>}
    <div className="study-settings" ref={menu} data-avoid onKeyDown={e=>{
      if(expanded && e.key==='Escape'){e.stopPropagation();expand(false);trigger.current?.focus();}
    }}>
      <button type="button" className="study-trigger" aria-controls={prefix+'-tools'}
        aria-expanded={expanded} ref={trigger} onClick={()=>expand(v=>!v)}>
        <Settings2 size={16} aria-hidden/>画面
      </button>
      <div id={prefix+'-tools'} className="study-tools" hidden={!expanded}>
        <EffectSwitch {...display}/>
        <div className="study-controls">
          {children}
          {motion && (camera || loaded) && <button className="bare study-motion" type="button"
            aria-label={paused?'继续扫线':'暂停扫线'} title={paused?'继续扫线':'暂停扫线'} onClick={toggle}>
            {paused?<Play/>:<Pause/>}{paused?'继续':'暂停'}
          </button>}
        </div>
      </div>
    </div>
  </figure>;
}
