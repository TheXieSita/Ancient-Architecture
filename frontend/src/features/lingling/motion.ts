import {useCallback, useLayoutEffect, useRef, useState} from 'react';

export function useMotionAllowed(quiet:boolean) {
  const [allowed, setAllowed] = useState(false);
  useLayoutEffect(()=>{
    const media=matchMedia('(prefers-reduced-motion: reduce)');
    const root=document.documentElement;
    function sync() {
      setAllowed(!document.hidden && !media.matches && root.dataset.motion!=='off' && root.dataset.power!=='low');
    }
    const observer=new MutationObserver(sync);
    observer.observe(root,{attributes:true,attributeFilter:['data-motion','data-power']});
    document.addEventListener('visibilitychange',sync);
    media.addEventListener('change',sync);
    sync();
    return ()=>{document.removeEventListener("visibilitychange",sync);observer.disconnect();media.removeEventListener('change',sync);};
  },[]);
  return !quiet && allowed;
}

// The target layout is applied once. Transform its border box back to the
// measured position, then let the compositor move it into place.
function transformFor(box:DOMRect,layout:DOMRect) {
  const x=box.left-layout.left, y=box.top-layout.top;
  return `translate(${x}px,${y}px) scale(${box.width/layout.width},${box.height/layout.height})`;
}

function fitInDock(dock:DOMRect,layout:DOMRect) {
  const scale=Math.min(dock.width/layout.width,dock.height/layout.height);
  const w=layout.width*scale, h=layout.height*scale;
  return new DOMRect(dock.left+(dock.width-w)/2,dock.top+(dock.height-h)/2,w,h);
}

// Read the animated values before React changes the layout or cancels
// the previous animation. This also covers reversing a minimisation.
function snapshot(panel:HTMLElement|null,launcher:HTMLElement|null) {
  const art=panel?.querySelector('.ll-art');
  return {
    bounds:panel?.getBoundingClientRect(),
    opacity:panel?Number(getComputedStyle(panel).opacity):0,
    dockOpacity:launcher?Number(getComputedStyle(launcher).opacity):1,
    artOpacity:art?Number(getComputedStyle(art).opacity):0,
  };
}

// Counter the frame's changing aspect ratio so the character, controls and
// text stay proportionate. These samples are calculated once per gesture.
function compensate(from:DOMRect,to:DOMRect,layout:DOMRect,chatWidth:number) {
  const frames:Keyframe[]=[], chat:Keyframe[]=[];
  for(let i=0;i<=16;i++){
    const t=i/16;
    const width=from.width+(to.width-from.width)*t;
    const x=width/layout.width;
    const y=(from.height+(to.height-from.height)*t)/layout.height;
    const fit=Math.min(y,width/chatWidth);
    frames.push({transform:`scaleX(${y/x})`});
    chat.push({transform:`scale(${fit/x},${fit/y})`});
  }
  return {frames,chat};
}

export function usePanelMotion(enabled:boolean) {
  const dock=useRef<HTMLDivElement>(null);
  const card=useRef<HTMLElement>(null);
  const previous=useRef<ReturnType<typeof snapshot>|null>(null);
  const [open,setOpen]=useState(false);
  const [closing,setClosing]=useState(false);
  const [wide,setWide]=useState(false);
  const [shrinking,setShrinking]=useState(false);
  const show = useCallback((value:boolean, immediate=false) => {
    if(value===open)return;
    const animate=enabled && !immediate;
    previous.current=animate ? snapshot(card.current,dock.current) : null;
    setClosing(!value && animate);
    setOpen(value);
  }, [open, enabled]);
  const expand = useCallback((value:boolean) => {
    if(value===wide||!open)return;
    if(enabled)previous.current=snapshot(card.current,dock.current);
    setShrinking(enabled&&!value);
    setWide(value);
  }, [wide, open, enabled]);
  useLayoutEffect(()=>{
    const panel=card.current, launcher=dock.current;
    const before=previous.current;
    previous.current=null;
    if(!enabled||!panel||!launcher||!before){
      if(closing)setClosing(false);
      setShrinking(false);
      return;
    }
    const layout=panel.getBoundingClientRect();
    const folded=fitInDock(launcher.getBoundingClientRect(),layout);
    const from=before.bounds??folded;
    const to=closing?folded:layout;
    const distance=Math.max(Math.abs(to.left-from.left),Math.abs(to.top-from.top),
      Math.abs(to.right-from.right),Math.abs(to.bottom-from.bottom));
    const duration=Math.min(closing?285:425,120+13*Math.sqrt(distance));
    const easing=closing?'cubic-bezier(.35,.06,.34,1)':'cubic-bezier(.2,.84,.24,1)';
    const fill=closing?'both':'backwards';
    const options:KeyframeAnimationOptions={duration,easing,fill};
    const animations:Animation[]=[];
    const chat=panel.querySelector('.ll-chat');
    const chatWidth=chat?.getBoundingClientRect().width;

    const move=panel.animate([{transform:transformFor(from,layout)},{transform:transformFor(to,layout)}],options);
    animations.push(move);
    animations.push(panel.animate(closing?
      [{opacity:before.opacity},{opacity:before.opacity,offset:.43},{opacity:0}]:
      [{opacity:before.opacity},{opacity:1,offset:.33},{opacity:1}],
      {duration,fill}));
    if(closing||before.dockOpacity){
      animations.push(launcher.animate(closing?
        [{opacity:before.dockOpacity},{opacity:before.dockOpacity,offset:.55},{opacity:1}]:
        [{opacity:before.dockOpacity,visibility:'visible'},{opacity:0,visibility:'visible'}],
        {duration:closing?duration:duration*.32}));
    }
    if(chat && chatWidth && Math.abs(from.width/layout.width-from.height/layout.height)>.001) {
      const counter=compensate(from,to,layout,chatWidth);
      animations.push(chat.animate(counter.chat,options));
      for(const part of panel.querySelectorAll('.ll-title,.ll-actions,.ll-art>*,.ll-menu')){
        animations.push(part.animate(counter.frames,options));
      }
    }
    const art=panel.querySelector('.ll-art');
    if(art && before.bounds) {
      const fade=wide?
        [{opacity:before.artOpacity},{opacity:before.artOpacity,offset:.34},{opacity:1}]:
        [{opacity:before.artOpacity},{opacity:0}];
      animations.push(art.animate(fade,{duration:duration*(wide ? .8 : .2)}));
    }
    move.onfinish=()=>{
      window.removeEventListener('resize',finish);
      if(closing)setClosing(false);
      setShrinking(false);
    };
    function finish(){animations.forEach(animation=>animation.finish());}
    window.addEventListener('resize',finish);
    return ()=>{
      window.removeEventListener('resize',finish);
      animations.forEach(animation=>{animation.onfinish=null;animation.cancel();});
    };
  },[open,closing,wide,enabled]);
  return {dock,card,open,closing,wide,showArt:wide||shrinking,show,expand};
}
