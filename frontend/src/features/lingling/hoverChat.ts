import {useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject} from 'react';

// Use the actual parked bounds. The dock can be dragged to any edge, or
// stopped part-way through its compositor animation.
function anchor(box:DOMRect) {
  const w=document.documentElement.clientWidth,h=innerHeight;
  const margin=12,gap=9,maxHeight=408;
  const left=box.left-gap-margin,right=w-box.right-gap-margin;
  const side=Math.max(left,right);
  const style:CSSProperties & {'--tip'?:string}={};
  if(side>=276 && h>=242){
    const xLeft=left>=right;
    style.width=Math.min(328,Math.floor(side));
    if(xLeft)style.right=w-box.left+gap;
    else style.left=box.right+gap;
    const head=box.top+box.height*.35;
    const fromTop=head<h/2;
    const edge=fromTop?head:h-head;
    const inset=Math.max(margin,Math.min(edge-66,h-margin-218));
    if(fromTop)style.top=inset;
    else style.bottom=inset;
    style.maxHeight=Math.min(maxHeight,h-inset-margin);
    style['--tip']=Math.max(20,Math.min(104,edge-inset))+'px';
    return {style,side:xLeft?'left':'right',fromTop};
  }
  // A narrow desktop window can still have a mouse. Prefer above or below
  // the figure if neither side has room for a legible answer.
  const above=box.top>h-box.bottom;
  const space=(above?box.top:h-box.bottom)-margin-gap;
  if(space<218 || w<288)return null;
  const center=box.left+box.width/2;
  style.width=Math.min(w-2*margin,328);
  style.left=Math.max(margin,Math.min(w-margin-style.width,center-style.width/2));
  style.maxHeight=Math.min(maxHeight,space);
  style['--tip']=Math.max(20,Math.min(style.width-20,center-style.left))+'px';
  if(above)style.bottom=h-box.top+gap;
  else style.top=box.bottom+gap;
  return {style,side:above?'above':'below',fromTop:!above};
}

export function useHoverChat(dock:RefObject<HTMLDivElement|null>, enabled:boolean, keep:boolean, motion:boolean){
  const ref=useRef<HTMLElement>(null);
  const [position,place]=useState<ReturnType<typeof anchor>>(null);
  const [closing,retire]=useState(false);
  const delay=useRef(0);
  const held=useRef(keep);
  const visited=useRef(false);
  const cancel=useCallback(()=>clearTimeout(delay.current), []);
  const close=useCallback(()=>{
    cancel();
    if(motion && ref.current)retire(true);
    else place(null);
  }, [cancel,motion]);
  function enter(){
    if(position && !closing)cancel();
  }
  // An animated dock can move underneath a stationary pointer. Only a real
  // mouse movement starts the dwell timer, once per visit, even after Escape.
  function approach(event:PointerEvent){
    if(!enabled || visited.current || event.pointerType!=='mouse' || event.buttons || !event.isTrusted)return;
    visited.current=true;
    if(position){
      if(closing)retire(false);
      return;
    }
    delay.current=window.setTimeout(()=>{
      const el=dock.current;
      if(!el?.matches(':hover') || el.dataset.flight || document.hidden || document.querySelector('dialog[open]'))return;
      place(anchor(el.getBoundingClientRect()));
      retire(false);
    },190);
  }
  function depart(){
    visited.current=false;
    away();
  }
  const away=useCallback(()=>{
    if(closing)return;
    cancel();
    if(!position)return;
    delay.current=window.setTimeout(()=>{
      if(!held.current && !ref.current?.matches(':hover,:focus-within') && !dock.current?.matches(':hover'))close();
    },320);
  }, [cancel,closing,position,close,dock]);
  useLayoutEffect(()=>{
    held.current=keep;
    if(!keep && position && !closing && !ref.current?.matches(':hover,:focus-within'))away();
  },[keep,position,closing,away]);
  // Losing focus can itself produce a pointerleave. Keep the exit timer
  // separate so that event cannot leave an invisible, inert chat behind.
  useLayoutEffect(()=>{
    if(!closing)return;
    const exit=window.setTimeout(()=>{place(null);retire(false);},165);
    return ()=>clearTimeout(exit);
  },[closing]);
  useLayoutEffect(()=>{
    function reset(){cancel();place(null);retire(false);}
    if(!enabled){
      // The inert launcher can miss pointerleave while the full chat is open.
      visited.current=false;
      reset();
      return;
    }
    window.addEventListener('appnav',reset);
    window.addEventListener('resize',reset);
    return ()=>{
      cancel();
      window.removeEventListener('appnav',reset);
      window.removeEventListener('resize',reset);
    };
  },[enabled,cancel]);
  useLayoutEffect(()=>{
    if(!position||closing)return;
    function outside(e:Event){
      if(e.target instanceof Node && !ref.current?.contains(e.target) && !dock.current?.contains(e.target))close();
    }
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.isComposing)return;
      if(ref.current?.contains(document.activeElement))dock.current?.querySelector('button')?.focus({preventScroll:true});
      close();
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    window.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      window.removeEventListener('keydown',escape);
    };
  },[position,closing,close,dock]);

  return {ref,position:enabled?position:null,closing,close,away,
    launcher:{onPointerMove:approach,onPointerEnter:enter,onPointerLeave:depart},
    hover:{onPointerEnter:enter,onPointerLeave:away}};
}
