import {type Ref, useEffect, useRef, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {saveBlob} from '../../lib/native';
import {coordinates, disclaimer, markdownReport, photoTime, regionTime, stamp, versionGroups} from './reportExport';
import type {Report} from './SurveyReport';
import type {Source} from './FollowupPanel';
import './reportPrint.css';
import {createRoot} from 'react-dom/client';
import {embedPhotos, standalone} from './standaloneReport';

function Plates({images,embedded}: {images: Source[]; embedded?: Map<string,string>}) {
  return <div className="survey-plates">{images.map((s, i) =>
    <figure key={s.crop + i}>
      <img src={embedded ? embedded.get(s.crop) : s.thumbnail || s.crop} alt={i ? '新选区' : '原选区'}/>
      <figcaption>{i ? '新选区' : '原选区'} · {coordinates(s, true)}<br/>{s.photo_id}</figcaption>
    </figure>)}</div>;
}

export function ReportActions({report}: {report: Report}) {
  const [exporting, setExporting] = useState(false);
  const [printing, prepare] = useState(false);
  const [error, fail] = useState('');
  const pending = useRef<AbortController>(null);
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    return () => controller.abort();
  }, [report]);
  async function exportHtml(field = false) {
    const signal = pending.current!.signal;
    setExporting(true);
    fail('');
    try {
      const [images, sheet] = await Promise.all([
        embedPhotos(report, signal), field ? import('./FieldSheet') : undefined,
      ]);
      if (signal.aborted) return;
      // Serialize the same escaped React text as the paper copy, in a detached tree.
      const host = document.createElement('div');
      const root = createRoot(host);
      try {
        const Paper = sheet?.FieldSheet ?? SurveyPaper;
        flushSync(() => root.render(<Paper report={report} images={images}/>));
        if (sheet) saveBlob(sheet.fieldDocument(host), '现场复拍单.html', fail);
        else saveBlob(standalone(host), '会勘记录.html', fail);
      } finally {root.unmount();}
    } catch {
      if (!signal.aborted) fail('图版未能完整核验，未生成文件。请检查原图、裁剪及连接后重试。');
    } finally {setExporting(false);}
  }
  useEffect(() => {
    if (!printing || !page.current) return;
    let cancelled = false;
    const end = () => prepare(false);
    window.addEventListener('afterprint', end);
    const images = Array.from(page.current.querySelectorAll('img'));
    const timer = window.setTimeout(() => {
      cancelled = true;
      fail('图片载入超时，请核对照片后重试。');
      end();
    }, 30000);
    Promise.all([document.fonts.ready, ...images.map(img => img.decode())]).then(() => {
      clearTimeout(timer);
      if (!cancelled) window.print();
    }).catch(() => {
      if (!cancelled) {fail('有图片未能加载或当前环境不支持打印。请检查后重试。'); end();}
    });
    return () => {cancelled = true; clearTimeout(timer); window.removeEventListener('afterprint', end);};
  }, [printing, report]);

  return <>
    <button onClick={() => saveBlob(new Blob([markdownReport(report)], {type:'text/markdown;charset=utf-8'}), '会勘记录.md', fail)}>导出 Markdown</button>
    <button disabled={printing || exporting} onClick={() => exportHtml()}>{exporting ? '正在核对图版…' : '导出离线图文 HTML'}</button>
    {report.parts.length > 0 && <button disabled={printing || exporting} onClick={() => exportHtml(true)}>导出现场复拍单</button>}
    <button disabled={printing || exporting} onClick={() => {fail(''); prepare(true);}}>{printing ? '正在准备图文…' : '打印 / 另存为 PDF'}</button>
    {error && <span role="alert">{error}</span>}
    {printing && createPortal(<SurveyPaper report={report} page={page}/>, document.body)}
  </>;
}

function SurveyPaper({report,page,images}: {report: Report; page?: Ref<HTMLElement>; images?: Map<string,string>}) {
  const pending = report.parts.reduce((total,p) => total + p.open.length, 0);
  return <article className="survey-paper" ref={page}>
      <header><span>古建修缮局　／　现场初勘</span><time>报告生成　{stamp(report.generated)}</time></header>
      <h1>古建筑照片会勘记录</h1>
      {pending > 0 && <p className="survey-alert">待核 {pending} 项　请先查阅各选区的待核实清单。版本中保留当时意见。</p>}
      <p className="survey-note">两角色可能使用同一模型。标为“支持”的意见仍需人工对图。</p>
      <p>原图 SHA-256　{report.photo_id}</p>
      <p className="survey-note">{photoTime(report)}</p>
      <img className="survey-original" src={images ? images.get('original') : '/api/detail-photos/' + report.photo_id + '/original'} alt="现场原图"/>
      {images && <p className="survey-note">离线审阅副本 · 图像为缩略预览，SHA-256 指向归档照片。转交前请核实照片与记录的分享权限。</p>}
      <p>像素框依次为左、上、右、下，按照片显示方向计。归一化坐标保留六位小数。</p>
      {report.parts.map(p => <section key={p.region}>
        <h2>R-{String(p.region).padStart(2,'0')}　{p.name}</h2>
        <p className="survey-note">{regionTime(p)}</p>
        {!p.version && <><p>待观察，尚无已完成的复核。</p><Plates embedded={images} images={p.images}/></>}
        {p.evidence_history.map(v => <section key={v.version}>
          <h3>V{v.version}　{v.mode}　{v.created && stamp(v.created)}</h3>
          <Plates embedded={images} images={v.images}/>
          {versionGroups(v, p.evidence_history).map(({text, references, review}, i) =>
            <div key={i} className={references ? 'survey-opinion' : undefined}>
              {review && <p className="survey-alert">{review}</p>}
              {text.map((value, j) => <p key={j}>{value}</p>)}
              {references?.map((value, j) => <p className="survey-reference" key={j}>{value}</p>)}
            </div>)}
        </section>)}
        {p.requests.map((r,i) => <section key={i}><h3>未纳入判断 · {r.state}　{r.match}</h3>
          <p>{r.reason}</p><Plates embedded={images} images={r.images}/></section>)}
        <h3>有图像支持的发现</h3>{p.supported.length ? p.supported.map((s,i)=><p key={i}>{s}</p>) : <p>暂无。</p>}
        <h3>待核实清单</h3>{p.open.length ? p.open.map((s,i)=><p key={i} className="survey-alert">□　{s}</p>) : <p>本轮未列出其他事项。</p>}
      </section>)}
      <footer><h3>持续未知</h3><p>{report.unknowns.join('、')}</p><p>{disclaimer}</p>
        <p className="survey-sign">记录人 __________　　复核人 __________　　日期 __________</p>
      </footer>
    </article>;
}
