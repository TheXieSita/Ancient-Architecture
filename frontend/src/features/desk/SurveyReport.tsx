import {revealRecord} from './reveal';
import type {Update} from '../desk/Workflow';
import {saveJson} from '../../lib/native';
import {useEffect, useImperativeHandle, useRef, useState, type Ref} from 'react';
import {FileText, RotateCcw} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {pad2} from '../../lib/format';
import {replaceDeskLocation} from '../../lib/nav';
import {Fold, Loading, Notice} from '../../ui/kit';
import {ArchiveTimes} from '../../ui/ArchiveTimes';
import {EvidenceStrip, type Source} from './FollowupPanel';

import {ReportActions} from './ReportActions';
import {FieldReturn} from './FieldReturn';

export type ReportVersion = {
  version: number; mode: string; images: Source[]; created?: number; match?: string; reason?: string;
  items?: import('./FollowupPanel').Item[]; claims?: {id: string; kind: string; text: string}[];
  questions?: string[]; retake?: string; review_notes?: Record<string,string>;
};
type Part = {
  repairs?: {effect: string; prompt: string; record: string; jobs: {scope: string; state: string; count: number; glb: string | null}[]}[];
  region: number;
  region_saved_at?: number | null;
  name: string;
  version: number;
  supported: string[];
  open: string[];
  images: Source[];
  evidence_history: ReportVersion[];
  requests: {state: string; reason: string; match?: string; images: Source[]}[];
};
export type Report = {photo_id: string; photo_registered_at?: number | null; parts: Part[]; unknowns: string[]; generated: number};

export function ReportContents({report}: {report: Report}) {
  return <div className="stack">
    {report.parts.map((p, index) => <details className="report-part" data-part={p.region} key={p.region} open={index === 0}>
      <summary><span>R-{pad2(p.region)} · {p.name}</span><small>{p.version ? 'V' + p.version : '待观察'}</small></summary>
      <div className="report-part-body">
        {!window.qinianOffline && <div>
          <a className="btn small" href={new URLSearchParams(location.search).get('replay') === 'qinian'
            ? '/?case=qinian'
            : '/?case=' + (p.images[0]?.photo_id || new URLSearchParams(location.search).get('photo')) + '&region=' + p.region}>
            查看本部位修缮记录
          </a>
        </div>}
        {('photo_registered_at' in report || 'region_saved_at' in p) &&
          <small><ArchiveTimes photo_registered_at={report.photo_registered_at} region_saved_at={p.region_saved_at}/></small>}
        <EvidenceStrip sources={p.images}/>
        <div className="stack">
          <h5>有图像支持的发现</h5>
          {p.supported.length ? p.supported.map((s, i) => <p className="inset" key={i}>{s}</p>) : <p className="muted">暂无已获支持的事实。</p>}
        </div>
        <div className="stack">
          <h5>仍有疑问</h5>
          {p.open.length ? p.open.map((s, i) => <p className="retake" key={i}>{s}</p>) : <p className="muted">本次记录未列出额外疑问。</p>}
        </div>
        {!!p.repairs?.length && <Fold summary={`修复效果与 3D 档案（${p.repairs.length} 个效果版本）`}>
          <div className="stack">{p.repairs.map((v, i) => <div className="inset stack" key={v.effect}>
            <p><b>V{i + 1}</b>　{v.prompt}</p>
            <div className="row"><a href={v.effect} target="_blank" rel="noreferrer">查看效果图</a><a href={v.record}>查看模型与视角复核</a></div>
            {v.jobs.map((j, k) => <p key={k}>{j.scope} · {j.count} 张输入 · {j.state}{j.glb && <>　<a href={j.glb} download="建筑概念模型.glb">下载 GLB</a></>}</p>)}
          </div>)}</div>
        </Fold>}
        {p.requests.map((r, i) => <div className="inset stack" key={i}><p>{r.state} · {r.reason}{r.match ? ' · ' + r.match : ''}</p>{!!r.images.length && <EvidenceStrip sources={r.images}/>}</div>)}
        {p.evidence_history.length > 1 && <Fold summary="按版本查看对应照片">
          <div className="stack">{p.evidence_history.map(h => <div className="stack" key={h.version}><b>V{h.version} · {h.mode}</b><EvidenceStrip sources={h.images}/></div>)}</div>
        </Fold>}
      </div>
    </details>)}
    <Notice tone="plain">标为“证据不足”的事项仍待核实。请结合裁剪核查模型意见，尤其是成因、材质和字样释读。</Notice>
    <p className="survey-unknown"><b>持续未知</b>　{report.unknowns.join('、')}</p>
  </div>;
}

export type ReportHandle = {open:()=>void; show: () => Promise<boolean>};

export function SurveyReport({photo, revision, update, ref, opened, onOpen}: {
  opened: boolean; onOpen: (open: boolean) => void;
  update: Update; photo: string; revision: number; ref?: Ref<ReportHandle>;
}) {
  const [attempt, retry] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  const container = useRef<HTMLElement>(null);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  function display(open: boolean) {
    const url = new URL(location.href);
    url.searchParams.set('photo', photo);
    if (open) url.searchParams.set('report', '1'); else url.searchParams.delete('report');
    replaceDeskLocation(url);
    onOpen(open);
  }
  useImperativeHandle(ref, () => ({
    open() {
      display(true);
      requestAnimationFrame(()=>revealRecord(container.current));
    },
    async show() {
      if (pending.current) return false;
      display(true);
      // A task may have completed since the last manual read. Acknowledge only a fresh report.
      setReport(null);
      setError('');
      retry(n => n + 1);
      return new Promise<boolean>(resolve => {pending.current = resolve;});
    },
  }));
  useEffect(() => () => {
    pending.current?.(false);
    pending.current = null;
  }, [photo]);

  useEffect(() => {
    if (!opened) {
      const url = new URL(location.href);
      if (url.searchParams.get('photo') === photo && url.searchParams.has('report')) {
        url.searchParams.delete('report');
        replaceDeskLocation(url);
      }
      pending.current?.(false);
      pending.current = null;
      return;
    }
    setError(''); setReport(null);
    const ctrl = new AbortController();
    const signal = pending.current ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]) : ctrl.signal;
    jsonRequest<Report>('/api/detail-photos/' + photo + '/report', {signal})
      .then(r => {
        if (ctrl.signal.aborted) return;
        setReport(r); update({report:r.parts.length>0}); setError('');
      })
      .catch(e => {
        if (!ctrl.signal.aborted) setError(signal.aborted ? '读取报告超时，请重试。' : errorText(e));
      });
    return () => ctrl.abort();
  }, [photo, revision, opened, attempt, update]);

  useEffect(() => {
    const panel = container.current;
    const visible = panel && panel.getClientRects().length > 0 && !panel.closest('[hidden]') && new URLSearchParams(location.search).get('report') === '1';
    if (opened && report && visible) revealRecord(panel);
    if (opened && (report || error)) {
      pending.current?.(!!visible && !!report && !error);
      pending.current = null;
    }
  }, [opened, report, error]);

  return <section ref={container} className="report-panel" id="case-report">
    <div className="report-intro">
      <div className="row"><FileText size={20} aria-hidden="true"/><div><h3>本次会勘报告</h3><small>按主照片汇总各选区最新复核与补拍证据</small></div></div>
      <button onClick={() => display(!opened)}>{opened ? '收起本次会勘报告' : '生成本次会勘报告'}</button>
    </div>
    {opened && <div className="report-body">
      {report && <p className="muted">{report.parts.some(p=>p.version)
        ? '两名角色可能使用同一个模型。系统检查文字冲突，仍须逐项对照裁剪核图。'
        : '目前仅保存照片与选区，尚无复核结果。导出的记录保留这一状态。'}</p>}
      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => retry(n => n + 1)}><RotateCcw size={14} aria-hidden="true"/>重试读取报告</button>}>{error}</Notice>}
      {!report && !error && <Loading>正在汇总会勘报告…</Loading>}
      {report && <>
        <div className="row"><button onClick={()=>saveJson(report,'会勘报告.json')}>导出报告 JSON</button><ReportActions report={report}/><a className="btn primary" href={'/?case=' + photo + '&region=' + (report.parts[0]?.region || 1)}>查看修缮记录</a></div>
        {!!report.parts.length && <FieldReturn key={report.photo_id + String(report.generated)} report={report}/>}
        <ReportContents report={report}/>
      </>}
    </div>}
  </section>;
}
