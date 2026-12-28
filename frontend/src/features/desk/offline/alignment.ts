import {scaled} from './FindArea';
import type {Pixels} from './caseFiles';
import type {Alignment} from './featureAlignment.js';
import CalibrationWorker from './alignment.worker?worker';

export function pairInputs(before:ImageBitmap,after:ImageBitmap,box:Pixels){
  const relative=box.map((value,i)=>value/(i%2?before.height:before.width));
  const [left,top,right,bottom]=relative;
  const read=(c:CanvasRenderingContext2D)=>c.getImageData(0,0,c.canvas.width,c.canvas.height);
  return {before:read(scaled(before,960)),after:read(scaled(after,960)),relative,
    local:read(scaled(before,232,{left,top,right,bottom})),search:read(scaled(after,512))};
}

export function nativeBox(box:number[],photo:{width:number;height:number}):Pixels {
  const [x,y,w,h]=box;
  return [Math.floor(photo.width*x),Math.floor(photo.height*y),
    Math.ceil(photo.width*w),Math.ceil(photo.height*h)];
}

export function register(before:ImageBitmap,after:ImageBitmap,box:Pixels,signal:AbortSignal) {
  return new Promise<Alignment>((resolve,reject)=>{
    signal.throwIfAborted();
    const input=pairInputs(before,after,box);
    const worker=new CalibrationWorker();
    const close=()=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',stop);
      worker.terminate();
    };
    const stop=()=>{close();reject(Error('已停止校准。'));};
    const timer=window.setTimeout(stop,25000);
    signal.addEventListener('abort',stop,{once:true});
    worker.onmessage=(e:MessageEvent<Alignment>)=>{close();resolve(e.data);};
    worker.onerror=e=>{e.preventDefault();close();reject(Error('校准不可用。'));};
    try{
      worker.postMessage(input,[input.before,input.after,input.local,input.search].map(frame=>frame.data.buffer));
    }catch(error){close();reject(error);}
  });
}
