/** Entry point only for scripts/render_hall_lesson.cjs. No router, API, or desktop bridge. */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BookOpen, Camera, Check, Download, Info, X } from 'lucide-react';
import { Cache } from 'three';
import '../../styles/tokens.css';
import '../../styles/base.css';
import '../../styles/components.css';
import '../../styles/museum.css';
import { photoDigest } from '../../lib/crypto';
import { Modal } from '../../ui/kit';
import { Seal } from '../../ui/Scroll';
import { Viewer } from './Viewer';
import { HallDiagram } from './HallDiagram';
import { SONG_HOME_ORBIT, SONG_VIEWS, type ModelElement, type ViewerState } from './viewerState';
import './offlineHall.css';

declare const __HALL_DIGEST__: string;
declare const __MODEL_DIGEST__: string;
const filename = 'song-hall-mobile.glb';
const modelPath = '/examples/' + filename;
const boundary = '原创教学示意。形制、尺寸和配色均为设计假设，不能用于文物鉴定或施工。';
export let downloadModel = '';

function materials() {
  const node = document.getElementById('hall-files')!;
  const payload = node.textContent || '';
  if (photoDigest(new TextEncoder().encode(payload).buffer) !== __HALL_DIGEST__) {
    throw Error('模型校验失败');
  }
  const data: Record<string, string> = JSON.parse(payload);
  node.remove();
  // Three's memory-only loader cache is checked before it constructs a Request.
  Cache.enabled = true;
  for (const [name, encoded] of Object.entries(data)) {
    const decoded = atob(encoded);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i);
    const key = '/examples/' + name;
    Cache.add(key, bytes.buffer);
    Cache.add(new URL(key, location.href).href, bytes.buffer);
    if (name === filename) downloadModel = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
  }
  window.addEventListener('pagehide', e => {
    if (e.persisted) return;
    URL.revokeObjectURL(downloadModel);
    Cache.clear();
  });
}

export async function loadViewer() {
  const { ModelViewerElement } = await import('@google/model-viewer/lib/model-viewer.js');
  ModelViewerElement.modelCacheSize = 0;
}

export function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function saveJson(parameters: Record<string, unknown>, name: string) {
  const data = { ...parameters, model: filename, sha256: __MODEL_DIGEST__, note: boundary };
  saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
}

type Reading = {
  ready: boolean; model: ModelElement | null; layer: number; selected: number;
  tour: number; rotating: boolean; error: string;
};
const Readings = createContext<(view: Reading) => void>(() => {});

/** Called by the classroom build of Viewer. Observe committed state; never simulate a click. */
export function useLessonReading(state: ViewerState) {
  const report = useContext(Readings);
  const { ready, layer, selected, tour, rotating, element, error } = state;
  useLayoutEffect(() => {
    report({ ready, layer, selected, tour, rotating, model: element.current, error });
    if (ready) {
      // Three also caches image elements while decoding. The GLB already owns the textures.
      for (const key of Object.keys(Cache.files)) if (key.startsWith('blob:')) Cache.remove(key);
    }
  }, [report, ready, layer, selected, tour, rotating, element, error]);
}

const tasks = [
  { name: '揭顶看梁架', guide: '从「分层研习」选「揭顶」，从上方看梁架。', layer: 2, part: -1,
    question: '屋面移开后，哪些横向构件露了出来？' },
  { name: '独看斗拱', guide: '选「独看斗拱」，旋转模型看檐下构件。', layer: 4, part: -1,
    question: '转角和直线段的斗拱排列有什么不同？' },
  { name: '找柱础', guide: '在「定位构件」中选「08　柱础」，看木石交界。', layer: 0, part: 7,
    question: '柱脚落在哪里？实地还要补拍什么？' },
];
type Shot = { image: Blob; note: string };
type Shots = (Shot | undefined)[];

function useBlobUrl(blob?: Blob) {
  const [url, set] = useState('');
  useEffect(() => {
    if (!blob) return set('');
    const next = URL.createObjectURL(blob);
    set(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

function Thumbnail({ shot, index }: { shot: Shot; index: number }) {
  const url = useBlobUrl(shot.image);
  return <img src={url || undefined} alt={tasks[index].name + '的模型截图'} />;
}

// Make the sheet from precisely the three confirmed PNGs, never the live camera.
async function compose(shots: Shots) {
  const canvas = document.createElement('canvas');
  canvas.width = 1500;
  canvas.height = 1960;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('画布不可用');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  function text(value: string, x: number, y: number, size: number, bold = false, color = '#172e30') {
    ctx!.fillStyle = color;
    ctx!.font = (bold ? 'bold ' : '') + size + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx!.fillText(value, x, y);
  }
  text('古建修缮局', 68, 82, 32, true, '#9e2b22');
  text('听雨轩拆解课　观察单', 64, 173, 65, true);
  text('以下三幅图取自个人在教学模型中选定的视角。金色高亮仅用于指示构件。', 68, 240, 29);
  for (const [index, task] of tasks.entries()) {
    const shot = shots[index]!;
    const y = 300 + index * 485;
    const picture = new Image();
    picture.src = URL.createObjectURL(shot.image);
    try {
      await picture.decode();
      const scale = Math.min(758 / picture.naturalWidth, 420 / picture.naturalHeight);
      const width = picture.naturalWidth * scale, height = picture.naturalHeight * scale;
      ctx.fillStyle = '#edf3ef';
      ctx.fillRect(65, y, 774, 435);
      ctx.drawImage(picture, 452 - width / 2, y + (435 - height) / 2, width, height);
    } finally {
      URL.revokeObjectURL(picture.src);
    }
    text('0' + (index + 1) + '　' + task.name, 886, y + 75, 43, true, '#105d54');
    text(task.question, 886, y + 145, 29);
    text('我的观察', 886, y + 242, 25, true, '#9e2b22');
    const chars = Array.from(shot.note);
    for (let i = 0; i < 3; i++) {
      text(chars.slice(i * 16, i * 16 + 16).join(''), 886, y + 297 + i * 56, 30);
      ctx.fillStyle = '#b8ccc5';
      ctx.fillRect(887, y + 307 + i * 56, 535, 1);
    }
  }
  text(boundary, 68, 1820, 30, true);
  text('轻量模型　' + filename + '　　SHA-256　' + __MODEL_DIGEST__, 68, 1891, 22);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(Error('导出失败')), 'image/png',
  ));
}

function Sheet({ shots, pick, close, ready }: {
  shots: Shots; pick: (index: number) => void; close: () => void; ready: boolean;
}) {
  const [sheet, setSheet] = useState<Blob>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const complete = shots.every(Boolean);
  const url = useBlobUrl(sheet);
  useEffect(() => {
    if (!complete) return;
    let current = true;
    compose(shots).then(image => { if (current) setSheet(image); })
      .catch(() => { if (current) fail(true); });
    return () => { current = false; };
  }, [shots, complete, attempt]);
  return <Modal title="听雨轩观察单" onClose={close} className="hall-sheet">
    <p>选一处，亲手调好视角，再取景确认。三幅图齐了就能下载观察单。</p>
    {tasks.map((task, i) => {
      const shot = shots[i];
      return <section key={task.name}>
        {shot ? <Thumbnail shot={shot} index={i} /> : <HallDiagram layer={task.layer} />}
        <div>
          <h3>{i + 1}　{task.name}</h3>
          <p>{task.question}</p>
          {shot && <small>{shot.note || '已记录，留白可手写'}</small>}
        </div>
        <button disabled={!ready} onClick={() => pick(i)} className={shot ? '' : 'primary'}
          aria-label={(shot ? '更换' : '去观察') + task.name}>{shot ? '更换' : '去观察'}</button>
      </section>;
    })}
    {complete && (url ? <a className="btn primary" href={url} download="听雨轩-观察单.png">
      <Download size={17} aria-hidden />下载观察单 PNG</a> : failed ?
      <button onClick={() => { fail(false); retry(n => n + 1); }}>图片合成失败，重新生成</button> :
      <p role="status">正在排版三幅截图…</p>)}
    <small>记录只在本页保留，刷新或关闭后清空。{boundary}</small>
  </Modal>;
}

function About({ close }: { close: () => void }) {
  return <Modal title="模型与资料来源" onClose={close} className="hall-about">
    <p>听雨轩取意于宋式园林书斋。{boundary} 它与祈年殿的照片档案相互独立。</p>
    <p>这份离线课只使用项目轻量模型。模型由 build_song_hall.py 生成，五套光照由 hall_light.py 生成。截取的图片保留模型和高亮，不含面板或热点编号。</p>
    <a className="btn" href={downloadModel} download={filename}><Download size={16} aria-hidden />下载原始模型 GLB</a>
    <small>{filename}　SHA-256 文件摘要<br /><code>{__MODEL_DIGEST__}</code></small>
    <details><summary>查看随包依赖及许可</summary>
      <pre tabIndex={0}>{(document.getElementById('hall-licenses') as HTMLTemplateElement)?.content.textContent}</pre>
    </details>
  </Modal>;
}

function Failure({ damaged = false, reason }: { damaged?: boolean; reason: string }) {
  return <main className="hall-failure">
    <HallDiagram layer={3} />
    <h1>听雨轩拆解课</h1>
    <h2 role="alert">{reason}</h2>
      <p>{damaged ? '请从原始文件包重新解压这份 HTML，再用浏览器打开。' :
      '请用支持 WebGL 2 的浏览器打开，检查图形加速是否开启。重试会重新载入本页，未导出的观察记录会清空。'}</p>
    {!damaged && <div className="row">
      <button className="primary" onClick={() => location.reload()}>重新载入本页</button>
      <a className="btn" href={downloadModel} download={filename}>下载教学模型 GLB</a>
    </div>}
    <small>{boundary}</small>
  </main>;
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

function Classroom() {
  const [view, report] = useState<Reading>();
  const [timedOut, timeout] = useState(false);
  const [dialog, show] = useState<'about' | 'sheet' | 'confirm' | ''>('');
  const [shots, record] = useState<Shots>(() => tasks.map(() => undefined));
  const [index, select] = useState(-1);
  const [pending, preview] = useState<Shot>();
  const [busy, setBusy] = useState(false);
  const [warning, warn] = useState('');
  const generation = useRef(0);
  const room = useRef<HTMLElement>(null);
  const task = tasks[index];
  const count = shots.filter(Boolean).length;
  const matches = !!(task && view?.ready && view.tour < 0 && !view.rotating &&
    view.layer === task.layer && view.selected === task.part);
  useEffect(() => {
    if (view?.ready || view?.error) return;
    const timer = window.setTimeout(() => timeout(true), 60000);
    return () => clearTimeout(timer);
  }, [view?.ready, view?.error]);
  useEffect(() => {
    if (!matches) {
      generation.current++;
      setBusy(false);
      return;
    }
    warn('');
  }, [matches]);

  // “去观察” points to a control, never a completed step. Leave both the
  // camera and keyboard focus alone during subsequent choices.
  useLayoutEffect(() => {
    if (!task) return;
    const panel = room.current?.querySelector('.viewer-reading');
    if (!panel?.clientHeight) return;
    const group = panel.querySelector(task.part < 0 ? '.hall-layers' : '.hall-parts');
    const target = group?.querySelector<HTMLElement>(task.part < 0 ? `[data-layer="${task.layer}"]` : 'select');
    if (!group || !target) return;
    const clip = panel.getBoundingClientRect(), box = group.getBoundingClientRect();
    if (box.top < clip.top || box.bottom > clip.bottom) panel.scrollTop += box.top - clip.top - 10;
    target.focus({ preventScroll: true });
  }, [task]);

  function pick(i: number) {
    generation.current++;
    preview(undefined);
    select(i);
    show('');
    warn('');
    setBusy(false);
  }
  async function capture() {
    const model = view?.model;
    if (!matches || !model?.loaded) {
      warn(view?.rotating ? '先暂停旋转再取景。' : view?.tour !== -1 ? '先退出导览再取景。' : '当前视角还不符合这一步。');
      return;
    }
    setBusy(true);
    const request = ++generation.current;
    try {
      // Do not record the previous view while the user is still transitioning.
      const camera = () => [model.getCameraOrbit(), model.getCameraTarget(), model.getFieldOfView()].join('/');
      const end = performance.now() + 2200;
      let stable = 0;
      let previous = camera();
      while (stable < 2 && performance.now() < end) {
        await nextFrame();
        if (generation.current !== request) return;
        const current = camera();
        stable = current === previous ? stable + 1 : 0;
        previous = current;
      }
      if (generation.current !== request) return;
      if (stable < 2 || !model.loaded || Math.abs(model.currentTime - task.layer) > 0.001) {
        throw Error('视角尚未就绪');
      }
      const image = await model.toBlob({ mimeType: 'image/png' });
      if (generation.current !== request) return;
      preview({ image, note: shots[index]?.note || '' });
      show('confirm');
    } catch {
      if (generation.current === request) warn('取景未成功，请等画面稳定后重试。');
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }
  if (timedOut || (view?.error && !view.ready)) {
    return <Failure reason={timedOut ? '三维模型载入超时' : '三维画面暂不可用'} />;
  }
  return <div className="app-main offline-hall">
    <main className="showroom" ref={room}>
      <header className="hall-mast">
        <div className="hall-title"><Seal /><h1>听雨轩拆解课</h1></div>
        <p>古建修缮局　原创教学示意，非文物测绘或施工依据</p>
        <button className="bare hall-credit" onClick={() => show('about')} aria-label="模型说明">
          <Info aria-hidden size={18} /><span>模型说明</span>
        </button>
        <button className="primary" disabled={!view?.ready || busy} onClick={() => show('sheet')}>
          <BookOpen aria-hidden size={18} />观察单 {count}/3
        </button>
      </header>
      {task && <div className="hall-assignment">
        <div aria-live="polite">
          <strong>{index + 1}/3　{task.name}</strong>
          <span>{task.guide}</span>
          {warning && <b>{warning}</b>}
        </div>
        <button className={matches ? 'primary' : ''} disabled={busy} onClick={capture}>
          <Camera size={17} aria-hidden />{busy ? '稍候' : '取景'}
        </button>
        <button className="bare" aria-label="取消本次取景" title="取消本次取景" onClick={() => pick(-1)}><X size={18} aria-hidden /></button>
      </div>}
      <Readings.Provider value={report}>
        <Viewer url={modelPath} homeOrbit={SONG_HOME_ORBIT} detailViews={SONG_VIEWS} />
      </Readings.Provider>
      {dialog === 'about' && <About close={() => show('')} />}
      {dialog === 'sheet' && <Sheet shots={shots} pick={pick} ready={!!view?.ready} close={() => show('')} />}
      {dialog === 'confirm' && pending && <Modal title={'确认取景 · ' + task.name} className="hall-shot"
        onClose={() => { show(''); preview(undefined); }}>
        <Thumbnail index={index} shot={pending} />
        <label>{task.question}
          <input value={pending.note} maxLength={48} placeholder="写下观察，或留白后打印手写" autoComplete="off"
            onChange={e => preview({ ...pending, note: e.target.value })} />
        </label>
        <div className="row">
          <button className="primary" onClick={() => {
            record(list => list.map((item, i) => i === index ? pending : item));
            pick(-1);
            show('sheet');
          }}><Check size={17} aria-hidden />{shots[index] ? '确认更换' : '收进观察单'}</button>
          <button onClick={() => { show(''); preview(undefined); }}>取消并重拍</button>
        </div>
      </Modal>}
    </main>
  </div>;
}

function boot() {
  try { materials(); }
  catch { return <Failure damaged reason="离线模型校验失败" />; }
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) throw Error('WebGL 2');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    return <Failure reason="当前浏览器无法启动 WebGL 2 三维画面" />;
  }
  return <Classroom />;
}

createRoot(document.getElementById('root')!).render(boot());
