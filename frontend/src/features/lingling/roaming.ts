import {useLayoutEffect, useRef, type RefObject} from 'react';
import {routeGroup, type Section} from '../../lib/router';
import atlas from './cel.json';
import {planStride,strideRatio} from './CelMotion';

const obstacles = [
  'button','a[href]','select','textarea','input:not([type=hidden])','[role=button]','summary',
  '.welcome-file','.welcome-intro .notice','.study-tools','.scape-control','.exhibit','.collection footer span','.reading-plate figcaption',
  '.ac-task-detail','.ac-assets','.ac-scene','.ac-timeline','.ac-operator','.ac-guide','.ac-note',
  '.settings-security','.story-guide-box p','.library-public','.school-panel','.story-stage p','.folio-copy p',
  '.scenery-editor label','.detail-plane','.photo-meta','.survey-inspector>.findings','.region-editor',
  '.survey-inspector .region-cards','.survey-inspector .report-body','.archive-count','.archive-identifier>*','.archive-stats>span','.archive-title> :not(h3)','[contenteditable=true]',
  '.hall-placard','.hall-note','.elevation-plate figcaption',
  '[data-avoid]:not(.welcome-intro)','.sheet','.viewer-stage','.story-pano-frame','time','figcaption',
  'p','li','dl','table','pre','[role=status]','[role=alert]','[role=tablist]','[role=toolbar]',
].map(s=>'.app-main '+s).join(',');
const editors='input:not([type=button],[type=checkbox],[type=radio],[type=range]),textarea,[contenteditable=true]';
type Lane={x:number; y:number; span:number; blocked?:boolean};
// Keep enough room for a return, even after swapping the two gaits.
const minSpan=(height:number)=>Math.max(42,height*Math.max(2*strideRatio.walk,strideRatio.run));

// Leave the case cards and the comparison slider fully interactive. At the
// welcome desk, size the figure to the strip of landscape between copy and art.
function studyLane(el:HTMLElement):Lane|null {
  const study=document.querySelector('.welcome-scene');
  if(!study||innerWidth<961||innerHeight<540)return null;
  const intro=study.querySelector('.welcome-intro')?.getBoundingClientRect();
  const plate=study.querySelector(':is(.camera-frame,.rp-stage):not([inert])')?.getBoundingClientRect();
  const floor=study.getBoundingClientRect().bottom-5;
  const ceiling=document.querySelector('.mast')?.getBoundingClientRect().bottom||0;
  if(!intro||!plate||!plate.width||floor>innerHeight-6||floor<ceiling+185)return null;
  // The large title can be much wider than the actual line of controls.
  // Use only painted bounds at foot level, including wrapped notices.
  const line=document.createRange();
  let edge=intro.left;
  // The intro fills its column. Use just the rendered lines and button boxes.
  const top=floor-182;
  for(const item of study.querySelectorAll('.welcome-intro :is(button,a,h1,p,.notice,.welcome-file),.scape-control,[data-avoid]:not(.welcome-intro)')) {
    line.selectNodeContents(item);
    const bounds=item.matches('button,.notice,.scape-control')?[item.getBoundingClientRect()]:line.getClientRects();
    for(const box of bounds){
      if(box.width&&box.left<plate.left&&box.bottom>=top&&box.top<=floor)edge=Math.max(edge,box.right);
    }
  }
  // Keep the right end of the walk clear of the camera corners. Leave room
  // for the return stride even if the controls wrap onto an extra line.
  const frameGap=Math.min(56,Math.max(16,Math.round((plate.left-edge)*.2)));
  const space=plate.left-edge-8-frameGap;
  if(space<50)return null;
  // If a complete stride does not fit, let the small figure greet in place.
  const width=Math.max(50,Math.min(110,Math.floor(space/1.92),Math.round(innerHeight*.127)));
  el.style.setProperty('--ll-study-width',width+'px');
  el.dataset.study='true';
  const style=getComputedStyle(el);
  return {
    x:Math.round(plate.left-frameGap-(document.documentElement.clientWidth-parseFloat(style.right))),
    y:Math.round(floor-(innerHeight-parseFloat(style.bottom))),
    span:Math.floor(space-width)
  };
}

// Intersect the walking strip with the visible controls, then subtract their
// horizontal intervals. Measure layout only when content or activity changes.
function findLane(el:HTMLElement,roam:boolean,compact=false):Lane {
  const w=compact?50:el.offsetWidth,h=compact?66:el.offsetHeight;
  const style=getComputedStyle(el);
  const right=document.documentElement.clientWidth-parseFloat(style.right);
  const bottom=innerHeight-parseFloat(style.bottom);
  const sidebar=document.querySelector('.mast,.sidebar')?.getBoundingClientRect();
  const left=8;
  const ceiling=sidebar ? Math.max(8,sidebar.bottom+4) : 8;
  const bounds=Array.from(document.querySelectorAll<HTMLElement>(obstacles))
    .filter(item=>!item.classList.contains('visually-hidden'))
    .map(item=>item.getBoundingClientRect());
  // In portrait mode the title and introduction span the whole row. Use
  // their ink bounds so the character can stand in the empty right margin.
  const lines=document.createRange();
  for(const text of document.querySelectorAll('.app-main :is(h1,h2,h3,.welcome-intro p,.findings-guide span,.findings small,.finding-copy p,.shell-foot span,.archive-book > .empty,.story-stage-head .muted)')){
    const rect=text.getBoundingClientRect();
    if(rect.bottom<ceiling || rect.top>bottom)continue;
    lines.selectNodeContents(text);
    bounds.push(...lines.getClientRects());
  }
  const blocks=bounds
    .filter(b=>b.width && b.height && b.right>left && b.left<right && b.top<bottom+6 && b.bottom>ceiling)
    .sort((a,b)=>a.left-b.left);
  let best:Lane={x:0,y:0,span:0,blocked:true},score=-Infinity;
  const maxSpan=Math.min(460,innerWidth*.44);
  const minStep=minSpan(compact?66:el.querySelector<HTMLElement>('.ll-full')?.offsetHeight || h);
  const levels=[bottom,...new Set(blocks.map(b=>b.top-9).filter(v=>v<bottom && v>=ceiling+h).sort((a,b)=>b-a))];
  for(const floor of levels){
    if(score>0 && bottom-floor>Math.min(innerHeight*.22,155))break;
    let start=left;
    const gap=(end:number)=>{
      const space=end-start-w;
      if(space<0)return;
      const span=roam?Math.min(space,maxSpan):0;
      const rank=(span>=minStep?400:0)+span*.5-(bottom-floor)*1.7-(right-end)*.28;
      if(rank>score){
        score=rank;
        best={x:Math.round(end-right),y:Math.round(floor-bottom),span:Math.floor(span)};
      }
    };
    for(const b of blocks){
      if(b.bottom<=floor-h-8||b.top>=floor+6)continue;
      gap(b.left-9);
      start=Math.max(start,b.right+9);
    }
    gap(right);
    if(score===-Infinity)continue;
    if(!roam)break;
    if(best.span>=minStep || bottom-floor>Math.min(innerHeight*.22,155))break;
  }
  return best;
}

const shift=(x:number,y=0)=>'translate3d('+x+'px,'+y+'px,0)';
const center=(r:DOMRect)=>r.left+r.width/2;

// The ball starts at its current on-screen centre, even midway through another
// jump. Only the compositor moves it. The last fifth of the arc is a rebound.
function arc(from:DOMRect,to:DOMRect,landingX:number) {
  const dx=center(from)-center(to),dy=from.bottom-to.bottom;
  const height=Math.max(0,Math.min(132,75+Math.abs(dx)*.12,Math.min(from.bottom,to.bottom)-76));
  const path:Keyframe[]=[];
  for(let i=0;i<=20;i++){
    const t=i/20;
    // WAAPI replaces the inline transform, including the inset from the lane's
    // edge. Carry that inset through the arc to avoid a jump at either end.
    path.push({offset:t*.79,transform:shift(landingX+dx*(1-t),dy*(1-t)-4*height*t*(1-t))});
  }
  path.push({offset:.89,transform:shift(landingX,-13),easing:'ease-in'},{transform:shift(landingX)});
  return {path,duration:Math.min(570,390+Math.abs(dx)*.18)};
}

export function useRoaming(dock:RefObject<HTMLDivElement|null>,section:Section,auto:boolean,enabled:boolean,paused:boolean){
  const page=section+':'+routeGroup();
  const current=useRef(page);
  const greet=useRef(auto);
  const cross=useRef<(()=>void)|null>(null);
  useLayoutEffect(()=>{
    const node=dock.current;
    if(!auto||!node)return;
    const el=node;
    let lane:Lane={x:0,y:0,span:0};
    let waiting=false,home=0;
    const height=()=>el.querySelector<HTMLElement>('.ll-full')?.offsetHeight || el.offsetHeight;
    let travel:Animation|undefined;
    let timer=0, measureFrame=0, trip=0, interacting=false, offset=0, arrived=false;
    const main=document.querySelector('.app-main')!;
    const held=()=>el.inert || el.matches(':hover,:has(:focus-visible)') || el.dataset.paused==='true';
    const blocked=()=>document.hidden || document.fullscreenElement || document.querySelector('dialog[open]') ||
      document.activeElement?.matches(editors);
    function clear(){
      clearTimeout(timer);
      if(travel){travel.onfinish=null;travel.cancel();}
      travel=undefined;
      delete el.dataset.turn;
      delete el.dataset.stride;
      delete el.dataset.facing;
      delete el.dataset.walk;
      delete el.dataset.gait;
      delete el.dataset.action;
      delete el.dataset.flight;
      arrived=false;
      waiting=false;
      home=offset=0;
      el.style.transform='';
    }
    function place(landing=false){
      if(el.dataset.flight && !landing)return;
      delete el.dataset.small;
      delete el.dataset.rest;
      const reading=document.querySelector('dialog[open],.tools-list:not([hidden])');
      const study=reading?null:studyLane(el);
      if(!study)delete el.dataset.study;
      let next=reading?{x:0,y:0,span:0,blocked:true}:study||findLane(el,enabled);
      if(!reading && !study && (next.blocked || (enabled && (next.y < -innerHeight*.23 || next.span<minSpan(height()))))){
        const small=findLane(el,true,true);
        if(!small.blocked && (next.blocked || (small.span>=42 && small.y>next.y-15))){
          el.dataset.small='true';
          next=small;
        }
      }
      // Use the reserved header slot if a dense page leaves no clear strip.
      el.toggleAttribute('data-rest',!!next.blocked);
      if(next.x===lane.x && next.y===lane.y && next.span===lane.span && next.blocked===lane.blocked)return;
      const before=arrived && !held() && !blocked()?el.getBoundingClientRect():null;
      // Late page content can move the safe spot while the first wave is
      // playing. Reposition it without abandoning the greeting's timer.
      const greeting=el.dataset.action==='wave' && offset===0;
      if(!landing && !greeting)clear();
      el.style.translate=next.x+'px '+next.y+'px';
      lane=next;
      // The gallery toolbar may replace its loading placeholder after landing.
      // Make a small hop to clear those new buttons before the first stride.
      if(before && !lane.blocked){
        const after=el.getBoundingClientRect();
        const x=center(before)-center(after), y=before.bottom-after.bottom;
        if(Math.hypot(x,y)>6){
          travel=el.animate([{transform:shift(x,y)},{transform:shift(x/2,y/2-26)},{transform:shift(0)}],
            {duration:280,easing:'ease-in-out'});
          travel.onfinish=()=>{travel=undefined;plan(180);};
          return true;
        }
      }
      if(!landing && !greeting)plan(2080);
    }
    // Keep one controller across routes. Capture the old pose now, but wait
    // until the new content has painted before measuring its clear walking lane.
    cross.current=()=>{
      greet.current=false;
      const origin=getComputedStyle(el).transform;
      const folded=el.dataset.flight==='ball';
      clear();
      if(!enabled||document.hidden||el.inert){
        measure();plan(2080);return;
      }
      el.dataset.flight='ball';
      el.style.transform=origin;
      timer=window.setTimeout(()=>fly(false),folded?40:165);
    };
    function fly(recheck:boolean){
      const start=el.getBoundingClientRect();
      el.style.transform='';
      place(true);
      const base=el.getBoundingClientRect();
      const dx=center(base)-center(start);
      // When both pages share the same corner, land a few steps inside it.
      const inset=Math.max(0,lane.span-minSpan(height()));
      offset=recheck?Math.max(0,Math.min(inset,dx)):
        Math.abs(dx)<56?Math.min(145,inset*.44):0;
      if(offset)el.style.transform=shift(-offset);
      if(recheck && Math.abs(dx-offset)<4 && Math.abs(start.bottom-base.bottom)<4){
        unfold();return;
      }
      const {path,duration}=arc(start,el.getBoundingClientRect(),-offset);
      travel=el.animate(path,{duration});
      travel.onfinish=()=>{
        travel=undefined;
        // A lazy route can finish loading mid-flight. Correct a newly blocked
        // landing once, while still a ball, instead of snapping the body away.
        if(recheck)unfold();
        else fly(true);
      };
    }
    function unfold(){
      home=offset;
      el.dataset.flight='land';
      timer=window.setTimeout(()=>{
        delete el.dataset.flight;
        arrived=true;
        trip=1;
        plan(700);
      },240);
    }
    function plan(ms:number) {
      clearTimeout(timer);
      waiting=false;
      if(enabled && !document.hidden)timer=window.setTimeout(depart,ms);
    }
    // Wake once on decode, even on a slow first load. Navigation or an
    // interaction always takes precedence over the one-time welcome.
    function ready(){
      const welcome=greet.current;
      greet.current=false;
      if(welcome && !held() && !blocked() && !interacting && !travel && !el.dataset.flight){
        clearTimeout(timer);
        el.dataset.action='wave';
        timer=window.setTimeout(()=>{
          delete el.dataset.action;
          if(lane.span<minSpan(height())){trip++;plan(6700);}
          else plan(180);
        },atlas.wave.ms);
      }else if(waiting)plan(100);
    }
    function depart(){
      if(!el.querySelector('.ll-cel[data-ready]')){waiting=true;return;}
      if(held()||blocked()||interacting){plan(1250);return;}
      if(place())return;
      arrived=false;
      clearTimeout(timer);
      if(lane.blocked)return;
      if(lane.span<minSpan(height())){
        rest(false);return;
      }
      turn(false);
    }
    function rest(away:boolean){
      const stretch=trip%2===1;
      el.dataset.action=stretch?'stretch':'wave';
      function settle(){
        if(held()||blocked()){timer=window.setTimeout(settle,600);return;}
        delete el.dataset.action;
        if(away)turn(true);
        else {trip++;plan(6700);}
      }
      timer=window.setTimeout(settle,stretch?atlas.stretch.ms:atlas.wave.ms);
    }
    function turn(back:boolean){
      el.dataset.facing=back?'return':'out';
      el.dataset.stride=back===(trip%2===0)?'run':'walk';
      el.dataset.turn='enter';
      timer=window.setTimeout(()=>move(back),atlas.turn.ms);
    }
    function move(back:boolean){
      if(held()||blocked()||interacting){timer=window.setTimeout(()=>move(back),300);return;}
      const run=el.dataset.stride==='run';
      const {end,duration}=planStride(height(),lane.span,home,offset,back,run);
      delete el.dataset.turn;
      el.dataset.walk=back?'return':'out';
      el.dataset.gait=run?'run':'walk';
      travel=el.animate([{transform:shift(-offset)},{transform:shift(-end)}],{duration,easing:'linear',fill:'forwards'});
      travel.onfinish=()=>{
        offset=end;
        el.style.transform=offset?shift(-offset):'';
        travel?.cancel();
        travel=undefined;
        delete el.dataset.walk;
        delete el.dataset.gait;
        el.dataset.turn='leave';
        timer=window.setTimeout(()=>{
          delete el.dataset.turn;
          delete el.dataset.stride;
          delete el.dataset.facing;
          if(back){trip++;plan(5800);}
          else rest(true);
        },atlas.turn.ms);
      };
    }
    function sync(){
      if(!travel||el.dataset.flight)return;
      if(held()||blocked())travel.pause();else travel.play();
    }
    function measure(){
      if(!measureFrame)measureFrame=requestAnimationFrame(()=>{measureFrame=0;place();});
    }
    // Retire to the safe end of the lane during editing, scrolling or dragging.
    // Keep the launcher's own hit area still when someone reaches for it.
    function activity(e:Event){
      greet.current=false;
      const target=e.target;
      if(e.type==='pointerup'||e.type==='pointercancel'||e.type==='blur'||document.hidden){
        interacting=false;
        delete el.dataset.aside;
      }
      if(target instanceof Element && target.closest('.ll,a[href],button'))return;
      if(e.type==='pointerdown'){
        interacting=true;
        if(enabled && target instanceof Element && target.closest('.viewer-stage,.detail-plane,.story-pano-frame,.rp-stage')){
          el.dataset.aside='true';
        }
      }
      if(el.dataset.flight && !document.hidden && e.type!=='resize')return;
      if(!held()||e.type==='visibilitychange'){
        if(travel||el.style.transform){
          el.animate([{opacity:0},{opacity:1}],{duration:220,easing:'ease-out'});
        }
        clear();
        plan(2080);
      }
      if(e.type!=='keydown')measure();
    }
    const events=['pointerenter','pointerleave','focusin','focusout'];
    const actions=['scroll','resize','pointerdown','pointerup','pointercancel','keydown','blur'];
    const observer=new MutationObserver(sync);
    observer.observe(el,{attributes:true,attributeFilter:['inert','data-paused']});
    // A restoration, a new photo or a side panel can replace the free space
    // without resizing the root or changing the URL. Ignore text-only clocks.
    const content=new MutationObserver(changes=>{
      if (changes.some(c=>c.type==='attributes'||[...c.addedNodes,...c.removedNodes]
          .some(n=>n instanceof Element&&n.matches(':not(svg,path,use,span)'))))measure();
    });
    content.observe(main,{subtree:true,childList:true,attributes:true,attributeFilter:['open','hidden','data-phase','data-pane','data-effect']});
    const menu=document.querySelector('.tools-list');
    if(menu)content.observe(menu,{attributes:true,attributeFilter:['hidden']});
    const size=new ResizeObserver(measure);
    size.observe(main);
    const intro=main.querySelector('.welcome-intro');
    if(intro)size.observe(intro);
    window.addEventListener('gujian-exhibit-change',measure);
    if(enabled)el.addEventListener('ll-motion-ready',ready);
    events.forEach(name=>el.addEventListener(name,sync));
    actions.forEach(name=>window.addEventListener(name,activity,{passive:true}));
    main.addEventListener('scroll',measure,{capture:true,passive:true});
    document.addEventListener('visibilitychange',activity);
    document.addEventListener('fullscreenchange',activity);
    place();
    plan(2080);
    const settled=window.setTimeout(measure,580);
    return ()=>{
      window.removeEventListener('gujian-exhibit-change',measure);
      cross.current=null;
      clear();clearTimeout(settled);cancelAnimationFrame(measureFrame);
      el.style.translate='';
      delete el.dataset.small;
      delete el.dataset.study;
      el.style.removeProperty('--ll-study-width');
      delete el.dataset.aside;
      delete el.dataset.rest;
      observer.disconnect();size.disconnect();content.disconnect();
      if(enabled)greet.current=false;
      el.removeEventListener('ll-motion-ready',ready);
      events.forEach(name=>el.removeEventListener(name,sync));
      actions.forEach(name=>window.removeEventListener(name,activity));
      main.removeEventListener('scroll',measure,true);
      document.removeEventListener('visibilitychange',activity);
      document.removeEventListener('fullscreenchange',activity);
    };
  },[auto,enabled,dock]);
  useLayoutEffect(()=>{
    if(current.current===page)return;
    current.current=page;
    cross.current?.();
  },[page]);
  useLayoutEffect(()=>{
    const el=dock.current;
    if(!el)return;
    if(paused){el.dataset.paused='true';return;}
    if(el.dataset.paused==='true'){
      const timer=window.setTimeout(()=>{delete el.dataset.paused;},1400);
      return ()=>clearTimeout(timer);
    }
  },[dock,paused]);
}
