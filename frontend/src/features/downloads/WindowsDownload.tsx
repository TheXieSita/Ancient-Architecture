import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {Download} from 'lucide-react';
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';

type Package = {version:string; size:number; sha256:string; url:string};
type Status = 'idle' | 'loading' | 'validating' | 'done' | 'error' | 'damaged';
const mib = (size:number) => (size / 1048576).toFixed(1);

// Read once. The browser can spool this Blob to disk without a second full-size ArrayBuffer.
export function WindowsDownload({file}:{file:Package}) {
  const [status, setStatus] = useState<Status>('idle');
  const [received, setReceived] = useState(0);
  const current = useRef<AbortController | null>(null);
  const busy = status === 'loading' || status === 'validating';
  const percent = status === 'done' ? 100 : Math.min(99, Math.floor(received * 100 / file.size));
  useEffect(() => () => current.current?.abort(), []);

  function cancel() {
    current.current?.abort();
    current.current = null;
    setStatus('idle');
    setReceived(0);
  }

  async function start(event:MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        !window.TransformStream || !file.size || !/^\d+\.\d+\.\d+$/.test(file.version)) return;
    event.preventDefault();
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const {signal} = controller;
    let frame = 0;
    let bytes = 0;
    setReceived(0);
    setStatus('loading');
    const hash = sha256.create();
    try {
      const response = await fetch(file.url, {signal, cache:'no-store', redirect:'error'});
      if (!response.ok || !response.body) throw Error('download');
      const stream = response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk, output) {
          bytes += chunk.byteLength;
          if (bytes > file.size) throw Error('integrity');
          hash.update(chunk);
          output.enqueue(chunk);
          if (!frame) frame = requestAnimationFrame(() => {
            frame = 0;
            if (!signal.aborted) setReceived(bytes);
          });
        },
        flush() {
          if (!signal.aborted) setStatus('validating');
        },
      }), {signal});
      const blob = await new Response(stream, {headers:{'Content-Type':'application/octet-stream'}}).blob();
      if (signal.aborted) return;
      if (blob.size !== file.size || bytesToHex(hash.digest()) !== file.sha256.toLowerCase()) {
        setStatus('damaged');
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'gujian-' + file.version + '-windows-x64.exe';
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      setReceived(file.size);
      setStatus('done');
    } catch (err) {
      if (!signal.aborted) setStatus(err instanceof Error && err.message === 'integrity' ? 'damaged' : 'error');
    } finally {
      cancelAnimationFrame(frame);
      hash.destroy();
      if (current.current === controller) current.current = null;
    }
  }

  return <div className="windows-get">
    {(busy || status === 'done') && <div className="linlin-transfer">
      <div className="linlin-track" role="progressbar" aria-label="下载安装包进度"
        aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className="linlin-distance" style={{width:percent + '%'}}>
          <span className="linlin-post" aria-hidden="true">
            <span className="linlin-motion" data-running={status==='loading' && received>0}/>
          </span>
        </div>
      </div>
      <div className="spread">
        <span role="status">{status === 'done' ? '校验通过，已交给浏览器保存' :
          status === 'validating' ? '正在核对文件' :
          received ? mib(received) + ' / ' + mib(file.size) + ' MiB' : '正在连接下载服务'}</span>
        <b>{percent}%</b>
      </div>
    </div>}
    {status === 'damaged' && <p role="alert">文件与发布清单不符，已停止保存。请刷新页面后重试。</p>}
    {status === 'error' && <p role="alert">传输中断。可重试或使用浏览器直接下载。</p>}
    {busy ? <button className="small" onClick={cancel}>取消下载</button> :
      <a className="btn primary" href={file.url} download onClick={start}>
        <Download size={15} aria-hidden="true"/>{status==='idle' ? '下载安装包' : status==='done' ? '再次下载' : '重试'}
      </a>}
    {status === 'error' && <a href={file.url} download>浏览器直接下载</a>}
  </div>;
}
