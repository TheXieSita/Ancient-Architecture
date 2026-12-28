import { createFilm, type Viewport } from './render';
import type { Command, Reply } from './stage';

// 每次重播独占一个线程。预热中跳过也能立即停止同步建模与着色器准备。
const controller = new AbortController();
const reply = (type: Reply) => self.postMessage(type);
let accept: (data: ArrayBuffer | null) => void;
const download = new Promise<ArrayBuffer | null>((resolve) => {
  accept = resolve;
});
let film: ReturnType<typeof createFilm>;
let viewport: Viewport;
function fail() {
  if (controller.signal.aborted) return;
  reply('failed');
  controller.abort();
}
async function init({ canvas, size, phase, small }: Extract<Command, { type: 'init' }>) {
  viewport = size;
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, premultipliedAlpha: true,
    failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance',
  });
  if (!gl) return fail();
  canvas.addEventListener('webglcontextlost', fail, { once: true });
  film = createFilm(
    canvas, gl, phase, controller.signal, download, small, viewport,
    () => reply('loaded'), (progress) => reply({ progress }),
  );
  await film.ready;
  await film.prime();
  if (gl.isContextLost()) return fail();
  reply('ready');
}
self.onmessage = ({ data }: MessageEvent<Command>) => {
  try {
    switch (data.type) {
      case 'init':
        void init(data).catch(fail);
        break;
      case 'asset':
        accept(data.data);
        break;
      case 'resize':
        Object.assign(viewport, data.size);
        break;
      case 'paint':
        film.paint(data.time, data.home, data.adapt);
        reply('painted');
    }
  } catch {
    fail();
  }
};
