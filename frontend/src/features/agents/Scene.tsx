import {useCallback, useEffect, useRef, useState} from 'react';
import {Expand, Minus, Plus, RotateCcw, Camera} from 'lucide-react';
import {loadViewer} from '../viewer/loadViewer';

type Model = HTMLElement & {cameraOrbit: string; zoom: (n: number) => void; jumpCameraToGoal: () => void};
const views = ['28deg 70deg 91%', '0deg 90deg 88%', '90deg 90deg 89%', '0deg 0deg 102%'];
const sample = '/examples/song-hall-mobile.glb';
const poster = new URL('../viewer/hall-poster.webp', import.meta.url).href;

export function Scene({url = sample, preview = poster, name = '听雨轩', hallRatio = 0, children}: {
  hallRatio?: number;
  url?: string; preview?: string; name?: string; children?: React.ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  // Match wide generated halls to the drawing surface without altering the asset.
  const perspective = useCallback(() => {
    const frame = host.current;
    if (!frame || !hallRatio || frame.clientWidth < 610 || frame.clientWidth < frame.clientHeight * 1.42) return views[0];
    const distance = Math.round(Math.max(71, Math.min(91, 105 - 14 * hallRatio)));
    return '28deg 70deg ' + distance + '%';
  }, [hallRatio]);
  const model = useRef<Model | null>(null);
  const [view, setView] = useState(0);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const dest = host.current!;
    const controller = new AbortController();
    const {signal} = controller;
    const fail = () => {if (!signal.aborted) setStatus('error');};
    setStatus('loading');
    setCaptureError(false);
    setView(0);
    loadViewer().then(() => {
      if (signal.aborted) return;
      const el = document.createElement('model-viewer') as Model;
      const attrs = {
        'camera-controls': '', 'touch-action': 'pan-y', 'interaction-prompt': 'none',
        'camera-orbit': perspective(), 'min-camera-orbit': 'auto 0deg 12%', 'max-camera-orbit': 'auto 105deg 210%',
        'camera-target': url === sample ? '0m 1.86m 0m' : 'auto auto auto',
        'shadow-intensity': '1.05', 'shadow-softness': '.88', 'tone-mapping': 'neutral',
        'environment-image': url === sample ? '/examples/hall-paper.hdr' : 'neutral',
        'interpolation-decay': matchMedia('(prefers-reduced-motion: reduce)').matches ? '0' : '85',
        exposure: '1.03', alt: name + ' 三维模型，拖动或用方向键旋转', src: url,
      };
      el.addEventListener('load', () => setStatus('ready'), {signal});
      el.addEventListener('error', fail, {signal});
      el.addEventListener('camera-change', event => {
        if ((event as CustomEvent).detail?.source === 'user-interaction') setView(-1);
      }, {signal});
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      model.current = el;
      dest.replaceChildren(el);
    }).catch(fail);
    return () => {
      controller.abort();
      dest.replaceChildren();
      model.current = null;
    };
  }, [url, name, retry, perspective]);
  useEffect(() => {
    if (!hallRatio || view !== 0 || status !== 'ready') return;
    const resize = new ResizeObserver(() => {
      if (model.current && host.current?.clientWidth) model.current.cameraOrbit = perspective();
    });
    resize.observe(host.current!);
    return () => resize.disconnect();
  }, [hallRatio, view, status, perspective]);
  useEffect(() => {
    if (!expanded) return;
    const stage = host.current?.parentElement;
    if (!stage) return;
    const trigger = stage.querySelector<HTMLButtonElement>('.ac-expand');
    const outside: HTMLElement[] = [];
    for (let node: HTMLElement | null = stage; node?.parentElement && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          outside.push(sibling);
          sibling.inert = true;
        }
      }
    }
    trigger?.focus({preventScroll:true});
    const key = (e: KeyboardEvent) => {if (e.key === 'Escape') setExpanded(false);};
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      outside.forEach(element => {element.inert = false;});
      trigger?.focus({preventScroll:true});
    };
  }, [expanded]);

  async function capture() {
    const el = model.current as (Model & {toBlob: (opts: {mimeType: string}) => Promise<Blob>}) | null;
    if (!el) return;
    try {
      setCaptureError(false);
      const photo = await el.toBlob({mimeType: 'image/png'});
      if (model.current !== el) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(photo);
      link.download = name.replace(/[\\/:*?"<>|]/g,'_').slice(0,72) + '-模型视图.png';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {setCaptureError(true);}
  }
  const [captureError, setCaptureError] = useState(false);

  function aim(i: number) {
    const el = model.current;
    if (!el) return;
    el.cameraOrbit = i === 0 ? perspective() : views[i];
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) el.jumpCameraToGoal();
    setView(i);
  }
  const ready = status === 'ready';
  return <div className="ac-scene" data-enlarged={expanded || undefined}>
    <div className="ac-scene-content">{children}</div>
    <div ref={host} className="ac-model" data-ready={ready} data-load={status}/>
    {!ready && <img className="ac-poster" alt={name + ' 静态预览'} src={preview}/>}
    <div className="ac-stage-bottom">
      {ready ? <>
        <div className="ac-angles" role="group" aria-label="相机视角">
          {['透视', '正面', '侧面', '顶面'].map((text, i) =>
            <button key={text} aria-pressed={view === i} onClick={() => aim(i)}>{text}</button>)}
        </div>
        <div className="ac-tools">
          <button aria-label="缩小模型" title="缩小" onClick={() => model.current?.zoom(-1)}><Minus/></button>
          <button aria-label="放大模型" title="放大" onClick={() => model.current?.zoom(1)}><Plus/></button>
          <button aria-label="复位视角" title="复位" onClick={() => aim(0)}><RotateCcw/></button>
        </div>
      </> : status === 'loading' ? <span role="status">正在加载三维模型…</span> :
        <button onClick={() => setRetry(n => n + 1)}>三维加载失败，重试</button>}
      {ready && <button className="ac-capture" onClick={capture} aria-label="下载透明截图" title="下载当前视角的透明 PNG"><Camera/></button>}
      {captureError && <small role="alert">截图未能导出，请重试。</small>}
      <button className="ac-expand" aria-label={expanded ? '退出大图' : '查看大图'} title={expanded ? '退出大图' : '查看大图'}
        onClick={() => setExpanded(v => !v)}><Expand/>{expanded && <span>退出</span>}</button>
    </div>
  </div>;
}
