import {AgentEntry} from '../agents/bridge';
import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, BookOpen, Download, ExternalLink, Focus, ZoomIn} from 'lucide-react';
import {boxStyle} from '../../lib/photo';
import {Shell} from '../../ui/Shell';
import {Fold, Loading, Notice, Tag, verdictTone} from '../../ui/kit';
import {CaseTools, useChapterRail} from './CaseTools';
import {SurveyPanel, type Survey} from '../desk/SurveyPanel';
import {VersionJudgments, type Source, type Version} from '../desk/FollowupPanel';
import {ReportContents, type Report} from '../desk/SurveyReport';
import './cases.css';

const FOLDER = '/examples/qinian/';
const STAGES = ['初次观察与复核', '请求补图', '更新判断', '会勘报告'];
type Asset = {photo_id: string; original: string; crop: string; pixels: number[]; credit: string; source: string};
export type RecordFile = {
  title: string; edition: {method: string; supported: string[]; open: string[]};
  assets: Asset[]; survey: Survey; history: {versions: Version[]};
  calls: {id: string; model: string; state: string; request: {input: {image_order: string[]}}}[];
  report: Report;
};

function stageIndex() {
  const n = Number(location.hash.slice(1));
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n - 1 : 0;
}

function Figure({source, label}: {source: Source; label: string}) {
  const [left, top, right, bottom] = source.pixels;
  return <figure className="replay-figure">
    <figcaption>
      <b>{label}</b>
      <a href={source.original} target="_blank" rel="noreferrer">查看原图<ExternalLink size={14} aria-hidden="true"/></a>
    </figcaption>
    <a className="replay-image" href={source.original} target="_blank" rel="noreferrer" aria-label={'放大查看' + label}>
      <img src={source.original} alt={label + '全图'}/>
      <span className="detail-highlight" style={boxStyle(source.box)}><span>R-01</span></span>
    </a>
    <a className="replay-crop" href={source.crop} target="_blank" rel="noreferrer">
      <img src={source.crop} alt={label + '真实裁剪'}/>
      <span>
        <b><ZoomIn size={16} aria-hidden="true"/>查看局部原尺寸</b>
        <small>局部尺寸 {right - left} × {bottom - top} px</small>
      </span>
    </a>
    <details className="case-tech"><summary>技术详情</summary>像素框 {source.pixels.join(', ')}</details>
  </figure>;
}

/** A review can be returned in a different order. Match it by claim ID only. */
function pairedReading(survey: Survey, locate: () => void) {
  const {observer, reviewer} = survey;
  if (!observer || !reviewer) return;
  const checks = new Map(reviewer.checks.map(check => [check.claim_id, check]));
  const ordered = observer.claims.map(claim => ({claim, check: checks.get(claim.id)}));
  if (ordered.some(row => !row.check) || ordered.length !== reviewer.checks.length) return;
  return <div className="replay-ledger">
    <div className="reading-head">
      <div><h4>看图员 · 初步观察</h4><button className="small" onClick={locate}><Focus size={14} aria-hidden="true"/>初审定位</button></div>
      <div><h4>复核员 · 逐条复核</h4><button className="small" onClick={locate}><Focus size={14} aria-hidden="true"/>复核定位</button></div>
    </div>
    {ordered.map(({claim, check}) => check && <section className="reading-row" key={claim.id} aria-label={claim.id + ' 初审与复核'}>
      <div>
        <div className="reading-label"><b>{claim.id}</b><span>初审</span>{claim.kind === '事实' ? '可见事实' : '待验证的推测'}</div>
        <p>{claim.text}</p>
        {claim.boundary_note && <small>{claim.boundary_note}</small>}
      </div>
      <div>
        <div className="reading-label"><b>{check.claim_id}</b><span>复核</span>
          <Tag tone={verdictTone(check.verdict)}>{check.verdict}</Tag>
          {claim.kind === '推测' && check.verdict === '支持' && '仍属推测'}
        </div>
        {check.review_note && <p className="retake"><b>转人工核对</b>　{check.review_note}</p>}
        <p>{check.basis}</p>
        {check.correction && <p><b>修正为</b> {check.correction}</p>}
      </div>
    </section>)}
    {!observer.claims.some(c => c.kind === '推测') && <p className="muted">待验证的推测 · 未提出</p>}
    {!!observer.limitations.length && <div className="reading-limits">
      <h4>观察限制</h4>
      {observer.limitations.map((text, i) => <p key={i}>{text}</p>)}
    </div>}
  </div>;
}

export function CaseReplay() {
  const [data, setData] = useState<RecordFile | null>(null);
  const [stage, setStage] = useState(stageIndex);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [files, setFiles] = useState<Record<string, string>>({});
  const evidence = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const rail = useChapterRail(stage);
  function locate() {
    evidence.current?.focus({preventScroll: true});
    evidence.current?.scrollIntoView({block: 'center'});
  }

  useEffect(() => {
    const change = () => {
      setStage(stageIndex());
      window.scrollTo({top: 0, behavior: 'instant'});
      requestAnimationFrame(() => stageRef.current?.focus({preventScroll: true}));
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const urls: string[] = [];
    async function load() {
      setError('');
      const offline = window.qinianOffline;
      if (offline) {
        const local: Record<string, string> = {};
        for (const [name, encoded] of Object.entries(offline.images)) {
          const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], {type: name.endsWith('.png') ? 'image/png' : 'image/jpeg'}));
          urls.push(url); local[name] = url;
        }
        const recordUrl = URL.createObjectURL(new Blob([JSON.stringify(offline.record, null, 2)], {type: 'application/json'}));
        urls.push(recordUrl); local['record.json'] = recordUrl;
        setFiles(local); setData(offline.record);
      } else {
        const response = await fetch(FOLDER + 'record.json', {signal: controller.signal});
        if (!response.ok) throw Error();
        const record: RecordFile = await response.json();
        if (!controller.signal.aborted) setData(record);
      }
    }
    load().catch(() => {if (!controller.signal.aborted) setError('示例档案读取失败，请检查示例文件是否完整。');});
    return () => {controller.abort(); urls.forEach(u => URL.revokeObjectURL(u));};
  }, [attempt]);

  const file = (name: string) => files[name] || FOLDER + name;
  const local = (s: Source): Source => {
    const a = data!.assets.find(x => x.photo_id === s.photo_id && x.pixels.join() === s.pixels.join())!;
    return {...s, original: file(a.original), crop: file(a.crop), thumbnail: undefined};
  };

  const latest = data?.history.versions[1];
  const report = data && {
    ...data.report,
    parts: data.report.parts.map(p => ({
      ...p, images: p.images.map(local),
      evidence_history: p.evidence_history.map(h => ({...h, images: h.images.map(local)})),
    })),
  };

  return <Shell section="case" offline={!!window.qinianOffline}>
    <main className="page case-desk replay-page">
      <header className="case-heading case-heading-tools">
        <div className="case-title">
          <h1>祈年殿正面匾额</h1>
          <div className="case-context">
            <span>四步回放 · 读取已保存的会勘意见，免密钥</span>
          </div>
        </div>
        {!window.qinianOffline && <CaseTools>
          <AgentEntry register className="small case-agent" target={{page:'case', kind:'review'}}/>
          <a className="btn small" href="/">进入实时分析<ArrowRight size={15} aria-hidden="true"/></a>
        </CaseTools>}
        <nav className="replay-stages chapter-rail" aria-label="回放步骤" ref={rail}>
          {STAGES.map((name, i) => <a key={name} href={'#' + (i + 1)} aria-current={stage === i ? 'step' : undefined}>
            <span>0{i + 1}</span> {name}
          </a>)}
        </nav>
      </header>
      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => setAttempt(i => i + 1)}>重新读取</button>}>{error}</Notice>}
      {!data && !error && <Loading>正在打开档案…</Loading>}

      {data && latest && report && <>
        <section key={stage} className="replay-sheet" aria-labelledby="replay-stage-title" ref={stageRef} tabIndex={-1}>
          <div className="case-section-head">
            <h2 id="replay-stage-title">{stage === 3 ? '会勘报告 · 归档核对版' : STAGES[stage]}</h2>
            <div className="row">
              {stage > 0 && <a className="btn quiet" href={'#' + stage}><ArrowLeft size={15} aria-hidden="true"/>上一步</a>}
              {stage < 3
                ? <button className="primary" onClick={() => {location.hash = String(stage + 2);}}>下一步 · {STAGES[stage + 1]}<ArrowRight size={15} aria-hidden="true"/></button>
                : !window.qinianOffline && <a className="btn primary" href="/?case=qinian">查看修缮记录</a>}
            </div>
          </div>

          {stage === 0 && <div className="replay-observe">
            <div ref={evidence} tabIndex={-1} className="replay-origin">
              <Figure source={local(data.history.versions[0].primary)} label="初次照片"/>

            </div>
            <div className="replay-reading">
              <Notice tone="warn"><b>初审和复核保留模型原话。</b>匾字、红柱描述含误判，请对照裁剪和<a href="#4">人工校注</a>。</Notice>
              <SurveyPanel survey={data.survey} locate={locate} comparison={pairedReading(data.survey, locate)}/>
            </div>
          </div>}

          {stage === 1 && <div className="replay-intent">
            <p><b>补图目的：</b>{latest.reason}</p>
            <p className="muted">用户在两张照片分别框选，确认结果为“{latest.match}”。两张存档照片摄于不同年份，仅对照同一部位的可见细节。</p>
          </div>}

          {(stage === 1 || stage === 2) && <div className="replay-pair">
            {latest.images.map((s, i) => <Figure key={s.photo_id} source={local(s)} label={i ? '补充照片' : '初次照片'}/>)}
          </div>}

          {stage === 2 && <>
            <Notice tone="warn"><b>归档提示：</b>下方为复核原话。字样转写、红柱及两图关系存在误判，见下一步的对图校注。</Notice>
            <div className="version-body"><VersionJudgments selected={latest}/></div>
            <Fold summary="查看补图复核调用">
              <div className="stack">{data.calls.map(c => <p className="mono" key={c.id}>{c.model} · {c.state} · {c.id}<br/>输入顺序：{c.request.input.image_order.join('、')}</p>)}</div>
            </Fold>
          </>}

          {stage === 3 && <div className="report-body">
            <p className="muted">{data.edition.method}</p>
            <ReportContents report={{...report, parts: report.parts.map(p => ({...p, supported: data.edition.supported, open: data.edition.open}))}}/>
            <Fold summary="当时自动生成的报告（含误判）"><ReportContents report={report}/></Fold>
          </div>}
          {stage < 3 && <div className="replay-continue">
            <span>已读到第 {stage+1} 步末尾</span>
            <a className="btn primary" href={'#' + (stage + 2)}>继续 · {STAGES[stage + 1]}<ArrowRight size={16} aria-hidden="true"/></a>
          </div>}
        </section>

        <footer className="replay-notes">
          <div className="row">
            <BookOpen size={18} aria-hidden="true"/>
            <b>素材与原始记录</b>
            <p className="row">{data.assets.map((a, i) => <span key={a.photo_id}>{i ? '近景：' : '远景：'}<a href={a.source} target="_blank" rel="noreferrer">{a.credit}</a></span>)}</p>
            <div><a className="btn small" href={file('record.json')} download="祈年殿会勘档案.json"><Download size={14} aria-hidden="true"/>下载本次完整记录</a></div>
          </div>
        </footer>
      </>}
    </main>
  </Shell>;
}
