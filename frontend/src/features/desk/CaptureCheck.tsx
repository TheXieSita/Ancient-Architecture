import {useEffect, useRef, useState} from 'react';
import {ScanLine} from 'lucide-react';
import type {Box, Photo} from '../../lib/photo';
import {jsonRequest, errorText} from '../../lib/api';
import {comparison, measureFrame} from './offline/compareCapture';
import './captureCheck.css';

type Selection = {photo: Photo; box: Box};
type Readout = {
  title: string; label: string; advice: string; explanation: string;
  preview_sha256: string; local_reader: boolean;
  metrics: {brightness: number; edge: number; dark_ratio: number; bright_ratio: number};
};

// Re-encode only the selected pixels without metadata. Never register the original on this path.
async function measure({photo, box}: Selection, signal: AbortSignal) {
  const image = new Image();
  image.src = photo.url;
  await image.decode();
  signal.throwIfAborted();
  const edge = (f: number, n: number) => Number((f * n).toFixed(8));
  const left = Math.floor(edge(box.left, photo.width)), top = Math.floor(edge(box.top, photo.height));
  const w = Math.ceil(edge(box.right, photo.width)) - left, h = Math.ceil(edge(box.bottom, photo.height)) - top;
  if (w < 2 || h < 2 || photo.width !== image.naturalWidth || photo.height !== image.naturalHeight)
    throw new Error('请重新核对照片方向和选区范围。');
  const scale = Math.min(1, 1280 / Math.max(w, h));
  const view = document.createElement('canvas');
  view.width = Math.max(1, Math.round(w * scale));
  view.height = Math.max(1, Math.round(h * scale));
  const ctx = view.getContext('2d');
  if (!ctx) throw new Error('浏览器无法生成预览。');
  ctx.drawImage(image, left, top, w, h, 0, 0, view.width, view.height);
  const body = await new Promise<Blob>((resolve, reject) => view.toBlob(
    bytes => bytes ? resolve(bytes) : reject(new Error('选区预览生成失败。')), 'image/png'));
  const analysis = await jsonRequest<Readout>('/api/detail-photos/capture-quality', {
    method: 'POST', body, signal, headers: {'Content-Type': 'image/png'},
  });
  return {...analysis, body,frame:measureFrame(view)};
}

type PreviewData = Readout & {body: Blob; frame: ReturnType<typeof measureFrame>};
type Reading = {ran: false; note: string} | {
  ran: true; model: string; seconds: number; crop: string; statements: string[]; guesses: string[]; limits: string[];
};

function CropReader({data}: {data: PreviewData}) {
  const [reading, setReading] = useState<Reading>();
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);

  async function start() {
    if (task.current) return;
    const active = task.current = new AbortController();
    setBusy(true);
    setIssue('');
    try {
      const result = await jsonRequest<Reading>('/api/detail-photos/crop-read', {
        method: 'POST', body: data.body, signal: active.signal,
        headers: {'Content-Type': 'image/png', 'X-Preview-SHA256': data.preview_sha256},
      });
      if (!active.signal.aborted) setReading(result);
    } catch (e) {
      setIssue(active.signal.aborted ? '已取消本次盲读。' : errorText(e));
    } finally {
      task.current = null;
      setBusy(false);
    }
  }

  if (!data.local_reader) return <details className="capture-local">
    <summary>局部盲读未开启</summary>
    <small>拍摄自检可独立使用。已准备本机视觉模型的电脑可按说明开启局部盲读。不会自动切换到云端。</small>
  </details>;

  return <div className="capture-local">
    {!reading && <div className="capture-head">
      {busy ? <button type="button" className="small" onClick={() => task.current?.abort()}>取消盲读</button>
        : <button type="button" className="small" onClick={start}>本机局部盲读</button>}
      <small>{busy ? '正在用本机模型看选区，最多等待 65 秒。'
        : '只看刚检查的这张选区，模型看不到全图和旧判断。结果不进入档案。'}</small>
    </div>}
    <div aria-live="polite">
      {issue && <p>{issue}</p>}
      {reading && (!reading.ran ? <p>未调用模型　{reading.note}</p> : <>
        <strong>局部盲读 · 待人工核图</strong>
        {reading.statements.length > 0 && <><p><b>模型描述</b></p>
          <ul>{reading.statements.map((line,i) => <li key={i}>{line}</li>)}</ul></>}
        {reading.guesses.length > 0 && <><p><b>推测与释读 · 需另证</b></p>
          <ul>{reading.guesses.map((line,i) => <li key={i}>{line}</li>)}</ul></>}
        {reading.limits.map((line,i) => <p key={i}>局限　{line}</p>)}
        <small>{reading.model} · {reading.seconds} 秒 · 裁剪摘要 {reading.crop.slice(0,12)}<br/>
          内容可能有误，不可据此判断病因、材质或安全。切换选区会清除本次结果。</small>
      </>)}
    </div>
  </div>;
}

function identity({photo, box}: Selection) {
  return [photo.id, box.left, box.top, box.right, box.bottom].join('/');
}

export function CaptureCheck(props: Selection & {prior?: Selection; saved?:boolean}) {
  return <Preview key={identity(props) + (props.prior ? identity(props.prior) : '')} {...props}/>;
}

function Preview({photo, box, prior, saved}: Selection & {prior?: Selection; saved?:boolean}) {
  const [result, update] = useState<PreviewData[]>([]);
  const [busy, pending] = useState(false);
  const [error, fail] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function inspect() {
    if (request.current) return;
    const active = request.current = new AbortController();
    pending(true);
    fail('');
    try {
      const picks = prior ? [prior, {photo, box}] : [{photo, box}];
      const reports = await Promise.all(picks.map(s => measure(s, active.signal)));
      if (!active.signal.aborted) update(reports);
    } catch (e) {
      if (!active.signal.aborted) fail(errorText(e) + ' 仍可手动核对。');
    } finally {
      request.current = null;
      pending(false);
    }
  }

  const difference=result.length===2 ? comparison(result[0].frame,result[1].frame) : undefined;
  return <section className="capture-check" aria-label="选区拍摄自检">
    <div className="capture-head">
      <button type="button" className="small quiet" onClick={inspect} disabled={busy}>
        <ScanLine size={16} aria-hidden="true"/>{busy ? '正在检查…' : prior ? '对照两次拍摄' : '检查拍摄质量'}
      </button>
      <small>{saved?'检查初次保存的选区。仅把预览交给当前工作台，结果不写入档案，不调用外部模型。':'仅发送选区预览至当前工作台服务，不存档，不调用外部模型。'}</small>
    </div>
    <div aria-live="polite">
      {error && <p>{error}</p>}
      {result.map((item, i) => <div key={i} className="capture-response">
        <strong>{prior ? i ? '补图 · ' : '原图 · ' : ''}{item.title}</strong>
        <span>平均亮度 {Math.round(item.metrics.brightness)}/255　细节强度 {item.metrics.edge.toFixed(1)}</span>
        {item.explanation && <p>{item.explanation}</p>}
        {i === result.length - 1 && <p>{item.advice}</p>}
      </div>)}
      {difference && <div className="capture-response" data-change={difference.label}>
        <strong>同处对照 · {difference.title}</strong>
        <p>{difference.note}</p>
      </div>}
      {result.length > 0 && <small>本地分类器只提示曝光与对焦风险。取景与材质也会影响数值，不能据此认定病害或建筑变化。</small>}
    </div>
    {result.length > 0 && <CropReader data={result[result.length - 1]}/>}
  </section>;
}
