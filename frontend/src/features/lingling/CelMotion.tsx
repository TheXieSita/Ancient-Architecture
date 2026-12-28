import {useEffect,useRef} from 'react';
import atlas from './cel.json';

// The source rig is rendered offline by scripts/lingling/bake.mjs.
// Both directions have their own frames so the bell and pouch never flip.
const {width,height,columns,rows}=atlas;
const walkStart=1+4*atlas.turn.count;
const runStart=walkStart+2*atlas.walk.count;
const waveStart=runStart+2*atlas.run.count;
const stretchStart=waveStart+atlas.wave.count;
export const strideRatio={walk:.312,run:.6};
export const motionSheet='/lingling/motion.webp?v=3';

// Project the rig's ground travel onto the screen at the baked camera angle.
// Adjust the stopping point to a planted boot instead of stretching the steps
// to fill the entire lane. The return trip stays near the page's landing spot.
export function planStride(height:number, span:number, home:number, offset:number, back:boolean, run:boolean){
  const stride=height*(run?strideRatio.run:strideRatio.walk);
  const limit=Math.min(span,home+height*1.9);
  const room=back?offset-home:limit-offset;
  const cycles=Math.max(1,Math.floor(room/stride+1e-6));
  const distance=Math.min(room,cycles*stride);
  const end=offset+(back?-distance:distance);
  return {end,duration:cycles*(run?atlas.run.ms:atlas.walk.ms)};
}

export function CelMotion(){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current!;
    const dock=canvas.closest<HTMLElement>('.ll-dock')!;
    const ctx=canvas.getContext('2d');
    if(!ctx)return;
    const sheet=new Image();
    let disposed=false, frame=0, last=-1;
    let front=false, pivotAt=-Infinity;
    function draw(index:number){
      if(last===index)return;
      ctx!.clearRect(0,0,width,height);
      ctx!.drawImage(sheet,index%columns*width,Math.floor(index/columns)*height,
        width,height,0,0,width,height);
      last=index;
    }
    function update(){
      cancelAnimationFrame(frame);
      const {turn,facing,gait,action,flight,paused}=dock.dataset;
      const right=facing==='return';
      const pose=turn||gait||action;
      const start=performance.now();
      // A conversation can interrupt either foot. Turn to listen, switch
      // to the expressive portrait, then turn back as the walk resumes.
      if(!gait || flight){
        front=false;pivotAt=-Infinity;
      }else if(front!==(paused==='true')){
        front=!front;
        pivotAt=start;
      }
      if(!pose){
        if(flight==='ball')return; // Fold the current stride without flashing the front pose.
        // Keep the layered portrait for idle eye tracking and dialogue.
        delete canvas.dataset.pose;
        return;
      }
      canvas.dataset.pose=action||pose+(right?'-right':'-left');
      // Read the composited travel clock. A paused traversal holds that very
      // frame, even when the tab loses focus or a modal covers the page.
      const travel=gait?dock.getAnimations().find(a=>a.effect?.getTiming().fill==='forwards'):undefined;
      function tick(){
        const ms=Number(travel?.currentTime??(performance.now()-start));
        const pivot=performance.now()-pivotAt;
        if(gait && (front || pivot<atlas.turn.ms)){
          const count=atlas.turn.count;
          const index=Math.round(count*Math.min(1,pivot/atlas.turn.ms));
          const step=front?count-index:index;
          const group=(gait==='run'?2:0)+(right?1:0);
          draw(step===0?0:step+count*group);
          if(front && pivot>=atlas.turn.ms){
            delete canvas.dataset.pose;
            return;
          }
        }else if(turn){
          const count=atlas.turn.count;
          const i=Math.min(count,Math.round(count*ms/atlas.turn.ms));
          const step=turn==='enter'?i:count-i;
          const group=(dock.dataset.stride==='run'?2:0)+(right?1:0);
          draw(step===0?0:step+count*group);
          if(ms>=atlas.turn.ms)return;
        }else if(gait){
          const running=gait==='run';
          const clip=running?atlas.run:atlas.walk;
          const phase=ms/clip.ms%1;
          draw((running?runStart:walkStart)+(right?clip.count:0)+Math.floor(clip.count*phase));
          if(travel?.playState==='paused')return;
        }else{
          const wave=action==='wave', clip=wave?atlas.wave:atlas.stretch;
          const phase=ms/clip.ms;
          if(phase>=1){draw(0);return;}
          draw((wave?waveStart:stretchStart)+Math.floor(phase*clip.count));
        }
        frame=requestAnimationFrame(tick);
      }
      tick();
    }
    function resume(){
      if(!dock.dataset.gait||!canvas.dataset.ready)return;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(update);
    }
    const observer=new MutationObserver(changes=>{
      if(changes.some(c=>c.attributeName!=='inert'&&c.attributeName!=='data-paused'))update();
      else resume();
    });
    const events=['pointerleave','focusout','pointerenter','focusin'];
    sheet.decoding='async';
    sheet.fetchPriority='low';
    sheet.src=motionSheet;
    sheet.decode().then(()=>{
      if(disposed||sheet.naturalWidth!==columns*width||sheet.naturalHeight!==rows*height)return;
      draw(0);
      canvas.dataset.ready='true';
      observer.observe(dock,{attributes:true,attributeFilter:['data-turn','data-action','data-gait','data-flight','inert','data-paused']});
      events.forEach(e=>dock.addEventListener(e,resume));
      update();
      dock.dispatchEvent(new Event('ll-motion-ready'));
    }).catch(()=>{/* A missing optional atlas leaves the original assistant usable. */});
    return ()=>{
      disposed=true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      events.forEach(e=>dock.removeEventListener(e,resume));
      delete canvas.dataset.ready;
      delete canvas.dataset.pose;
    };
  },[]);
  return <canvas className="ll-cel" ref={ref} width={width} height={height}/>;
}
