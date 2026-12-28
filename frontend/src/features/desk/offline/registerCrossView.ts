import {pairInputs} from './alignment';
import type {Alignment} from './featureAlignment.js';
import type {Pixels} from './caseFiles';
import CrossViewWorker from './crossView.worker?worker';

// Preserve the original frame sampling and worker lifetime. Both passes operate
// on the same transferred buffers. No original or descriptor outlives this run.
export function registerCrossView(before:ImageBitmap,after:ImageBitmap,box:Pixels,signal:AbortSignal) {
  return new Promise<Alignment>((resolve,reject)=>{
    signal.throwIfAborted();
    const input=pairInputs(before,after,box);
    const worker=new CrossViewWorker();
    function close() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort',stop);
      worker.terminate();
    }
    function stop() {
      close();
      reject(Error('已停止校准。'));
    }
    const timer=window.setTimeout(stop,25000);
    signal.addEventListener('abort',stop,{once:true});
    worker.onmessage=(event:MessageEvent<Alignment>)=>{close();resolve(event.data);};
    worker.onerror=event=>{event.preventDefault();close();reject(Error('校准不可用。'));};
    try {
      worker.postMessage(input,[input.before,input.after,input.local,input.search].map(frame=>frame.data.buffer));
    } catch(error) {close();reject(error);}
  });
}
