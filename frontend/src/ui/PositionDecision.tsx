import {type KeyboardEvent, type Ref} from 'react';
import {Check, CircleHelp, X} from 'lucide-react';
import {AnimatedBackground} from './primitives/animated-background';
import './positionDecision.css';

const choices=[['同一处',Check],['不同处',X],['无法确认',CircleHelp]] as const;
export type Verdict=typeof choices[number][0];

type Props = {
  value?:Verdict|'';
  ready:boolean;
  busy?:boolean;
  onSelect:(decision:Verdict)=>void;
  clear:()=>void;
  questionRef?:Ref<HTMLLegendElement>;
};

// Looking at a different option must never confirm it. Keep native Space/Enter
// activation and Tab order, and add arrow-key focus navigation within the strip.
function moveFocus(e:KeyboardEvent<HTMLDivElement>) {
  const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
  const index=buttons.indexOf(e.target as HTMLButtonElement);
  if(index<0||e.ctrlKey||e.metaKey||e.altKey)return;
  let next;
  switch(e.key){
    case 'ArrowLeft': next=(index+buttons.length-1)%buttons.length;break;
    case 'ArrowRight': next=(index+1)%buttons.length;break;
    case 'Home': next=0;break;
    case 'End': next=buttons.length-1;break;
    default:return;
  }
  e.preventDefault();
  buttons[next].focus();
}

export function PositionDecision({value,ready,busy,onSelect,clear,questionRef}:Props) {
  return <fieldset className="match-decide" aria-label="同一处确认" disabled={!ready||busy}>
    <legend tabIndex={-1} ref={questionRef}>两张图是同一部位吗？</legend>
    {!ready&&<small>先试填候选或手动框选，再作判断。</small>}
    <div className="match-segments" onKeyDown={moveFocus}>
      <AnimatedBackground value={value} className="match-highlight"
        transition={{type:'tween',duration:.18,ease:[.2,.72,.18,1]}}>
        {choices.map(([v,Icon])=><button type="button" key={v} data-id={v}
          aria-pressed={value===v} onClick={()=>value===v?clear():onSelect(v)}>
          <Icon size={16} aria-hidden="true"/><span>{v}</span>
        </button>)}
      </AnimatedBackground>
    </div>
    {ready&&value&&<small>再次点选可撤回判断。</small>}
  </fieldset>;
}
