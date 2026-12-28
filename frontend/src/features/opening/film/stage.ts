import type { Landing } from './lens';
import type { Viewport } from './render';

export type Command =
  | { type: 'init'; canvas: OffscreenCanvas; size: Viewport; phase: string; small: boolean }
  | { type: 'asset'; data: ArrayBuffer | null }
  | { type: 'resize'; size: Viewport }
  | { type: 'paint'; time: number; home: Landing; adapt: boolean };
export type Reply = 'loaded' | 'ready' | 'painted' | 'failed' | { progress: number };
type Stage = { readonly busy: boolean; paint(time: number, home: Landing, adapt: boolean): void };

export async function prepareStage(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  phase: string,
  small: boolean,
  download: Promise<ArrayBuffer | null>,
  failed: () => void,
  onProgress: (value: number) => void = () => {},
): Promise<Stage> {
  signal.throwIfAborted();
  const measure = () => ({ width: canvas.clientWidth, height: canvas.clientHeight, density: devicePixelRatio });
  const size = measure();
  const loaded = () => { canvas.dataset.hall = 'loaded'; };
  onProgress(0.02);
  if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && canvas.transferControlToOffscreen) {
    const worker = new Worker(new URL('./film.worker.ts', import.meta.url), { type: 'module' });
    const send = (request: Command, transfer: Transferable[] = []) => worker.postMessage(request, transfer);
    return new Promise<Stage>((resolve, reject) => {
      let busy = false;
      const stop = () => {
        worker.terminate();
        reject(signal.reason);
      };
      signal.addEventListener('abort', stop, { once: true });
      worker.onerror = worker.onmessageerror = failed;
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (signal.aborted) return;
        if (typeof data === 'object') return onProgress(data.progress);
        if (data === 'failed') return failed();
        if (data === 'loaded') return loaded();
        if (data === 'painted') {
          busy = false;
          return;
        }
        resolve({
          get busy() { return busy; },
          paint(time, home, adapt) {
            busy = true;
            send({ type: 'paint', time, home, adapt });
          },
        });
      };
      const target = canvas.transferControlToOffscreen();
      canvas.dataset.renderer = 'worker';
      send({ type: 'init', canvas: target, size, phase, small }, [target]);
      window.addEventListener('resize', () => send({ type: 'resize', size: measure() }), { signal });
      void download.then((data) => {
        if (!signal.aborted) send({ type: 'asset', data }, data ? [data] : []);
      });
    });
  }
  // 旧版 WebView 没有离屏画布时，按需加载主线程渲染器。
  const { createFilm } = await import('./render');
  signal.throwIfAborted();
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, premultipliedAlpha: true,
    failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance',
  });
  if (!gl) throw Error('WebGL 不可用');
  canvas.dataset.renderer = 'main';
  window.addEventListener('resize', () => Object.assign(size, measure()), { signal });
  signal.addEventListener('abort', () => {
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }, { once: true });
  const film = createFilm(canvas, gl, phase, signal, download, small, size, loaded, onProgress);
  await film.ready;
  signal.throwIfAborted();
  await film.prime();
  return { busy: false, paint: film.paint };
}
