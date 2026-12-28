import {isReplayCase} from '../../lib/router';
import {AgentEntry} from '../agents/bridge';
import {ImageLens} from '../../ui/ImageLens';
import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, Download, Focus, Scan} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {dateTime, pad2} from '../../lib/format';
import type {ArchiveDates} from '../../ui/ArchiveTimes';
import {boxStyle, type Box} from '../../lib/photo';
import {Shell} from '../../ui/Shell';
import {Fold, Loading, Notice, Tag, verdictTone} from '../../ui/kit';
import {itemEvidence} from '../desk/evidenceSources';
import {VersionJudgments, type Source, type Version} from '../desk/FollowupPanel';
import {EvidenceDialog, EvidencePlate, ModelRecord, type CaseJob} from './CaseEvidence';
import {CaseRetake} from './CaseRetake';
import {CasePosition} from './CasePosition';
import {CaseTools, modelName, useChapterRail} from './CaseTools';
import './cases.css';

type Row = {id: string; title: string; time?: number; body: React.ReactNode};
type Repair = {needs_reconfirmation?: {version: number; claim_id: string}[]; id: string; box: Box; created: number; prompt: string; audit?: {adopted?: number}; jobs: CaseJob[]};
type RetakeRequest = {id: string; state: string; reason: string; error?: string; created?: number; spec?: {images: Source[]}};
type Claim = {id: string; kind: string; text: string; boundary_note?: string;
  claim_id?: never; basis?: never; verdict?: never; correction?: never};
type Check = {claim_id: string; basis: string; verdict: string; correction?: string;
  id?: never; kind?: never; text?: never; boundary_note?: never};
export type Survey = {
  photo_id: string; region: number;
  calls?: {id: string; model: string; start?: number; end?: number; request?: {context?: {photo_id: string; pixels?: number[]}}}[];
  observer?: {call_id: string; claims: Claim[]; checks?: never; retake?: never};
  reviewer?: {call_id: string; checks: Check[]; claims?: never; retake?: string};
};
type Case = {
  name: string; photo: string; region: number; source: Source & ArchiveDates; survey?: Survey;
  follow: {versions: Version[]; requests?: RetakeRequest[]};
  repairs: Repair[];
  edition?: {
    method: string;
    supported: string[];
    open: string[];
    annotations?: {id: string; source: string; claim_id: string; call_id?: string; title: string; detail: string}[];
  };
  credits?: {credit: string; source: string}[];
};

const reviewWords = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', {granularity: 'word'}) : null;

function reviewExcerpt(basis: string, original: string) {
  // Display a whole original sentence. Never infer whether a wording change
  // is a change in the evidence or silently remove a negation.
  const sentences = basis.split(/(?<=[。！？])/).filter(Boolean);
  const text = sentences.find(s => /无法|未见|难以|不能|不足|不清|不符/.test(s))
    || sentences.find(s => !original.includes(s)) || sentences[0] || basis;
  if (!reviewWords) return <p>{text}</p>;
  return <p>{[...reviewWords.segment(text)].map(({segment, index, isWordLike}) =>
    isWordLike && segment.length > 1 && original && !original.includes(segment)
      ? <mark key={index}>{segment}</mark> : segment)}</p>;
}

export function CaseDetail() {
  const q = new URLSearchParams(location.search);
  const id = q.get('case') || '';
  const seq = Number(q.get('region') || 1);
  const replay = isReplayCase(id);
  const [focus, setFocus] = useState<{id: string; reason: string; mode?: string} | undefined>();
  const [data, setData] = useState<Case | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [evidence, setEvidence] = useState<Source[] | null>(null);
  const [position, setPosition] = useState<Version | null>(null);
  const [plate, setPlate] = useState<{version?: number; supplement: boolean}>({supplement: false});
  const [active, setActive] = useState(replay ? 'case-event-看图员' : 'case-event-photo');
  const timeline = useRef<HTMLDivElement>(null);
  const rail = useChapterRail(id);

  useEffect(() => {
    const c = new AbortController();
    setError(''); setData(null);
    async function load() {
      if (!replay) {setData(await jsonRequest<Case>('/api/cases/' + encodeURIComponent(id) + '/' + seq, {signal: c.signal})); return;}
      if (id.startsWith('retake-')) {setData(await jsonRequest<Case>('/examples/retake/' + id + '.json', {signal: c.signal})); return;}
      const r = await jsonRequest<{title: string; survey: Survey; history: {versions: Version[]};
        assets: (Source & {credit: string; source: string})[]; edition: Case['edition']} >('/examples/qinian/record.json', {signal: c.signal});
      const local = (s: Source) => {
        const a = r.assets.find((x) => x.photo_id === s.photo_id && x.pixels.join() === s.pixels.join());
        if (!a) throw Error('回放缺少对应选区素材');
        return {...s, original: '/examples/qinian/' + a.original, crop: '/examples/qinian/' + a.crop};
      };
      const versions = r.history.versions.map((v: Version) => ({...v, primary: local(v.primary), images: v.images.map(local)}));
      setData({name: r.title, photo: r.survey.photo_id, region: r.survey.region, source: versions[0].primary, survey: r.survey, follow: {versions}, repairs: [], edition: r.edition, credits: r.assets});
    }
    void load().catch(e => {if (!c.signal.aborted) setError(errorText(e));});
    return () => c.abort();
  }, [id, seq, replay, retry]);

  useEffect(() => {
    const pane = timeline.current;
    const nav = pane?.querySelector('nav');
    if (!pane || !nav) return;
    const records = [...pane.querySelectorAll<HTMLElement>('.case-section')].reverse();
    const external = ['retake-form', 'case-edition'].map(id => document.getElementById(id));
    const update = () => {
      const navBounds = nav.getBoundingClientRect();
      const edge = Math.max(navBounds.height, navBounds.bottom) + 18;
      const outside = external.find(el => el && el.getBoundingClientRect().top <= Math.max(edge, innerHeight * .25));
      const current = records.find(el => el.getBoundingClientRect().top <= edge);
      setActive((outside || current || records.at(-1))?.id || '');
    };
    const observer = new ResizeObserver(update);
    records.forEach(el => observer.observe(el));
    pane.addEventListener('scroll', update, {passive: true});
    window.addEventListener('scroll', update, {passive: true});
    update();
    return () => {
      observer.disconnect();
      pane.removeEventListener('scroll', update);
      window.removeEventListener('scroll', update);
    };
  }, [data]);

  function locate(s: Source[]) {
    if (!s.length || !data) return;
    // 仅为同一原图、同一选区的历史引用显示首次登记信息。补图有自己的裁剪和时间。
    const original = data.source;
    setEvidence(s.map(image => image.photo_id === original.photo_id && image.crop === original.crop &&
      image.pixels.join() === original.pixels.join() ? original : image));
  }

  function suggestion(claim: string, basis: string, source: Source[], latest: boolean) {
    const guidance = '在地面安全位置换角度补拍，让目标及两侧边界清晰入镜，避免遮挡、逆光和失焦。';
    const advice = '请在地面安全位置换角度补拍“' + (data?.name || '此部位') + '”，让目标及两侧边界清晰入镜，避免遮挡、逆光和失焦；核对问题：' + basis;
    return <div className="retake stack">
      {!replay && <p><b>证据不足的原因：</b>{basis}</p>}
      <p><b>补拍建议：</b>{guidance}</p>
      <div className="row">
        <button className="small" disabled={!source.length} onClick={() => locate(source)}><Focus size={14} aria-hidden="true"/>核对补拍部位</button>
        {!replay && latest
          ? <button className="small primary" onClick={() => {setFocus({id: claim, reason: advice.slice(0, 320)}); setTimeout(() => document.getElementById('retake-form')?.scrollIntoView({block: 'start'}), 0);}}>针对 {claim} 上传补拍照片</button>
          : <small>{replay ? '案例回放：仅展示已保存的补拍和判断。' : '这是历史判断，请在最新版本中继续补拍。'}</small>}
      </div>
    </div>;
  }

  const rows: Row[] = [];
  if (data) {
    const sources = [data.source, ...data.follow.versions.flatMap(v => v.images)];
    const survey = data.survey;
    if (!replay) {
      rows.push({
        id: 'photo', title: '原图首次登记', time: data.source.photo_registered_at ?? undefined,
        body: <p className="muted">照片编号 {data.photo.slice(0, 12)} · 归档时间不代表拍摄时间。</p>,
      }, {
        id: 'region', title: '选区首次保存', time: data.source.region_saved_at ?? undefined,
        body: <div className="stack">
          <p>R-{pad2(data.region)} · {data.name}　像素框 [{data.source.pixels.join(', ')}]</p>
          {!survey && !data.follow.versions.length && <p className="muted">仅保存了选区，尚无初审或复核意见。</p>}
          <div><button className="small" onClick={() => locate([data.source])}><Focus size={14} aria-hidden="true"/>核对原图与选区</button></div>
        </div>,
      });
    }
    for (const role of survey ? ['看图员', '复核员'] : []) {
      const opinion = role === '看图员' ? survey?.observer : survey?.reviewer;
      const call = survey?.calls?.find((c) => c.id === opinion?.call_id);
      const context = call?.request?.context;
      const source = context ? sources.find(s => s.photo_id === context.photo_id && s.pixels.join() === context.pixels?.join()) : replay ? data.source : undefined;
      rows.push({
        id: role, title: role === '看图员' ? '看图员初审' : '复核员意见', time: call?.end || call?.start,
        body: opinion ? <div className="stack">
          {(opinion.claims || opinion.checks).map((x: Claim | Check, i: number) => <div className="stack" key={i}>
            <button className="bare case-opinion" disabled={!source} onClick={() => locate(source ? [source] : [])}>
              <span className="row"><b>{x.id || x.claim_id}</b><Tag tone={verdictTone(x.verdict || x.kind)}>{x.kind || x.verdict}</Tag></span>
              {x.claim_id && replay
                ? reviewExcerpt(x.basis, survey?.observer?.claims.find(c => c.id === x.claim_id)?.text || '')
                : <p>{x.text || x.basis}</p>}
              {x.correction && <p><b>修正：</b>{x.correction}</p>}
              {x.boundary_note && <small>{x.boundary_note}</small>}
              <small><Focus size={14} aria-hidden="true"/>{source ? '点击定位当时选区' : '当时选区关联缺失'}</small>
            </button>
            {x.claim_id && replay && <Fold flat summary={'查看 ' + x.claim_id + ' 复核全文'}>
              <p>{x.basis}</p>
              <small>高亮仅表示摘录中的措辞与初审不同，复核结论以存档原话为准。</small>
            </Fold>}
            {!replay && <div><button className="small" onClick={() => {setFocus({id: x.id ?? x.claim_id, reason: '', mode: '观察纠正'}); setTimeout(() => document.getElementById('retake-form')?.scrollIntoView(), 0);}}>纠正这条观察 · {x.id || x.claim_id}</button></div>}
            {x.verdict === '证据不足' && source && suggestion(x.claim_id, x.basis, [source], data.follow.versions.at(-1)?.items.some(it => it.id === x.claim_id && it.status === '证据不足') === true)}
          </div>)}
          {opinion.retake && <p className="retake"><b>地面补拍建议：</b>{opinion.retake}</p>}
          <details className="case-tech">
            <summary title={'调用 ' + (opinion.call_id || '编号未存档')}>模型 · {modelName(call?.model)}</summary>
            <span>调用 {opinion.call_id || '编号未存档'} · {call?.model || '模型名未存档'}</span>
          </details>
        </div> : <p className="muted">缺少此阶段的有效输出。</p>,
      });
    }

    for (const v of data.follow.versions.filter(v => v.version > 1)) {
      const prevVersion = data.follow.versions.find(old => old.version === v.version - 1);
      rows.push({
        id: 'follow' + v.version,
        title: (v.mode === '观察纠正' ? '用户纠正与复核 V' : '补图与更新判断 V') + v.version,
        time: (v as Version & {created?: number}).created,
        body: <div className="stack">
          <p className="inset">{[v.feedback_type, v.reason, v.match].filter(Boolean).join(' · ')}</p>
          {v.items.map(i => {
            const current = itemEvidence(i, v, data.follow.versions);
            const previous = prevVersion?.items.find(old => old.id === i.id);
            const oldImages = previous && prevVersion ? itemEvidence(previous, prevVersion, data.follow.versions) : [];
            return i.carried_forward ? <div className="stack" key={i.id}>
              <button className="bare case-opinion" disabled={!current.length} onClick={() => locate(current)}>
                <b>{i.id} · 沿用 {i.source_version ? 'V' + i.source_version : '历史判断'}，本轮未复核</b>
                <p>{i.judgment}</p><p>{i.evidence}</p>
                <small><Focus size={14} aria-hidden="true"/>{current.length ? '查看原有依据' : '原有依据未能定位，请核对档案'}</small>
              </button>
              {i.status === '证据不足' && suggestion(i.id, i.evidence, current, v.version === data.follow.versions.at(-1)?.version)}
            </div> : <div className="stack" key={i.id}>
              <button className="bare case-opinion" disabled={!current.length} onClick={() => locate(current)}>
                <span className="row"><b>{i.id} · 模型复核</b><Tag tone={verdictTone(i.outcome || i.status)}>{i.outcome || i.status}</Tag></span>
                <div className="case-opinion-box">
                  <div><small><b>原判断</b> · {i.previous_status || '状态未存档'}</small><p>{i.previous || '未存档'}</p></div>
                  <div><small><b>更新判断</b> · {i.status}</small><p>{i.judgment}</p></div>
                </div>
                <p><b>图像依据：</b>{i.evidence}</p>
                {previous?.evidence === i.evidence &&
                  <p className="retake" role="note">复核沿用了上一版依据，未说明补图新增线索；需人工核对，不能据此排除疑问。</p>}
                {i.reason && <p>{i.reason}</p>}
                <small><Focus size={14} aria-hidden="true"/>{current.length ? '查看两张照片各自的选区' : '本轮依据未能定位，请核对档案'}</small>
              </button>
              <div className="row follow-actions">
                <button className="small" disabled={!oldImages.length} onClick={() => locate(oldImages)}><Focus size={14} aria-hidden="true"/>定位旧结论证据</button>
                <button className="small" onClick={() => locate(current.slice(1))} disabled={current.length < 2}><Focus size={14} aria-hidden="true"/>定位补拍新证据</button>
              </div>
              {i.status === '证据不足' && suggestion(i.id, i.reason || i.evidence, current, v.version === data.follow.versions.at(-1)?.version)}
            </div>;
          })}
          <p className="inset"><b>仍有哪些疑问：</b>{v.questions.join('；') || '本次没有新增疑问，不代表排除所有风险。'}</p>
          {!replay && <div><a className="btn small" href={'/?photo=' + data.photo + '&region=' + data.region + '&repair=' + data.region + '&repairText=' + encodeURIComponent(v.items.map(i => i.judgment).join('；'))}>根据新结论准备下一版修复（需重新确认）</a></div>}
          <Fold summary="完整版本意见"><VersionJudgments selected={v}/></Fold>
        </div>,
      });
    }

    for (const request of data.follow.requests || []) {
      if (request.state === '已完成') continue;
      rows.push({
        id: request.id, title: '补拍请求 · ' + request.state, time: request.created,
        body: <div className="stack">
          <p>{request.reason}</p>
          {request.error && <Notice tone="danger" role="alert">{request.error}</Notice>}
          <p className="muted">本请求未形成新判断，原意见保持不变。</p>
          {request.spec && <div><button className="small" onClick={() => locate(request.spec!.images)}>查看本次提交的两份证据</button></div>}
        </div>,
      });
    }

    const ordered = [...data.repairs].sort((a, b) => a.created - b.created);
    for (const [i, v] of ordered.entries()) {
      const effect = '/api/repair/versions/' + v.id + '/effect.png';
      rows.push({
        id: v.id, title: '修复前后对比 · V' + (i + 1), time: v.created,
        body: <div className="stack">
          <p>{v.prompt}</p>
          {!!v.needs_reconfirmation?.length && <Notice tone="danger" role="alert">
            需要重新确认：同部位判断已修正（{v.needs_reconfirmation.map(x => 'V' + x.version + ' / ' + x.claim_id).join('、')}）。旧记录未保存逐条建议依赖，保守提示本部位修复建议重新确认；效果图与模型仍属于原版本。
          </Notice>}
          <small className="mono">不可变版本 {v.id}</small>
          <div className="case-pair">
            <figure><div className="case-photo"><img src={data.source.original} alt="修复前原图"/><span className="case-box" style={boxStyle(v.box)}>修复选区</span></div><figcaption>修复前 · 本版本选区</figcaption></figure>
            <figure><img className="case-input" src={effect} alt={'修复效果 V' + (i + 1)}/><figcaption>效果版本 V{i + 1}</figcaption></figure>
          </div>
          <details className="fold"><summary>同步放大与滑动对照</summary><ImageLens original={data.source.original} effect={effect}/><p>AI 修复预览仅供示意，不能替代工程设计与专业保护方案。</p></details>
        </div>,
      });
      if (v.audit?.adopted) {
        rows.push({
          id: v.id + 'adopt', time: v.audit.adopted, title: '用户确认采用 · V' + (i + 1),
          body: <div className="stack"><img className="case-input" src={effect} alt="用户确认的效果图"/><p>已确认版本 <span className="mono">{v.id}</span>，不会随新效果生成而改变。</p></div>,
        });
      }
      for (const j of v.jobs) rows.push({id: j.id, title: '3D 任务 · 最后状态记录', time: j.updated, body: <ModelRecord job={j} version={v.id}/>});
    }
  }

  const known = rows.filter(r => r.time != null).sort((a, b) => a.time! - b.time!);
  const unknown = rows.filter(r => r.time == null);

  const latest = data?.follow.versions.at(-1);
  const selectedVersion = data?.follow.versions.find(v => v.version === plate.version) || latest;
  const controlled = id === 'retake-clear' || id === 'retake-blur';
  const jump = (target: string, version?: number) => {
    setActive(target);
    if (replay && target.startsWith('case-event-')) {
      setPlate({version, supplement: !!version});
    }
    const element = document.getElementById(target);
    element?.focus({preventScroll: true});
    const pane = element?.closest<HTMLElement>('.case-records');
    if (element && pane && pane.scrollHeight > pane.clientHeight) {
      const toolbar = pane.querySelector('nav')?.offsetHeight || 0;
      pane.scrollTop += element.getBoundingClientRect().top - pane.getBoundingClientRect().top - toolbar;
    } else {
      element?.scrollIntoView({block: 'start'});
    }
  };
  const renderRow = (r: Row) => <section className="case-section" id={'case-event-' + r.id} tabIndex={-1} key={r.id}>
    <div className="case-section-head"><h2>{r.title}</h2>{r.time != null && <time dateTime={new Date(r.time * 1000).toISOString()}>{dateTime(r.time)}</time>}</div>
    {r.body}
  </section>;

  return <Shell section={replay ? 'case' : 'archive'}>
    <main className="page case-desk case-page">
      <header className="case-heading case-heading-tools">
        <div className="case-title">
          <h1>{controlled && data?.name.startsWith('祈年殿 · ')
            ? <>祈年殿<span className="case-subtitle">{data.name.slice('祈年殿 · '.length)}</span></>
            : data?.name || '修缮案例详情'}</h1>
          <div className="case-context">
            <a aria-label="返回会勘报告" href={replay ? '/?replay=qinian#4' : '/?photo=' + id + '&report=1'}><ArrowLeft size={14} aria-hidden="true"/><span>返回<span className="case-context-long">会勘</span>报告</span></a>
            <span>{replay ? '案例回放 · 已保存结果 · 无需密钥' : '修缮记录 · 历史保留'}</span>
          </div>
        </div>
        {data && <CaseTools>
          <AgentEntry register className="small case-agent" target={replay
            ? {page:'case', kind:'review'}
            : {page:'case', project:data.photo, region:data.region, kind:'review'}}/>
          {replay && <a className="btn small" href={id === 'qinian' ? '/examples/qinian/record.json' : '/examples/retake/' + id + '.json'}
            download={id === 'qinian' ? 'record.json' : id + '.json'}>
            <Download size={16} aria-hidden="true"/>下载本案例记录 JSON
          </a>}
        </CaseTools>}
        {replay && <nav className="case-switcher chapter-rail" aria-label="案例回放切换" ref={rail}>
            <a href="/?story=qinian" aria-label="三分钟找错导览"><span className="chapter-detail">三分钟</span>找错导览</a>
            <a href="/?case=qinian" aria-current={id === 'qinian' ? 'page' : undefined}>原案例</a>
            <a href="/?case=retake-clear" aria-label="清晰补图验证回放" aria-current={id === 'retake-clear' ? 'page' : undefined}>清晰补图<span className="chapter-detail">验证回放</span></a>
            <a href="/?case=retake-blur" aria-label="模糊补图验证回放" aria-current={id === 'retake-blur' ? 'page' : undefined}>模糊补图<span className="chapter-detail">验证回放</span></a>
        </nav>}
      </header>
      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => setRetry(n => n + 1)}>重试读取</button>}>{error}</Notice>}
      {!data && !error && <Loading>正在读取修缮案例档案…</Loading>}

      {data && <>
        <div className="case-workspace" data-archive={replay}>
          <EvidencePlate original={data.source} region={data.region} locate={locate}
            supplement={replay ? selectedVersion?.images[1] : undefined} version={selectedVersion?.version}
            action={replay && selectedVersion?.mode === '补图' && selectedVersion.images.length === 2 &&
              selectedVersion.images[0].photo_id === data.source.photo_id &&
              selectedVersion.images[0].pixels.join() === data.source.pixels.join() &&
              <button type="button" className="small case-position-start" aria-haspopup="dialog"
                onClick={() => setPosition(selectedVersion)}><Scan size={16} aria-hidden="true"/>核对位置</button>}
            showSupplement={plate.supplement} select={supplement => setPlate({...plate, supplement})}/>
          <div className="case-paper case-records" role="region" aria-label="会勘时间线" ref={timeline} tabIndex={replay ? 0 : undefined}>
            {controlled && <div className="case-caution" role="note">
              <Tag tone="danger">模型判断未通过验收</Tag>
              <h2>{id === 'retake-blur' ? '模糊补图仍不足以确认字样' : '补图可见匾面，模型仍描述遮挡'}</h2>
              <p>{id === 'retake-blur'
                ? 'V3 的模糊补图无法证实模型所说的遮挡。存档中的“支持”是模型原话，字样和边界仍待核实。'
                : 'V2 可见蓝底、金框和“祈年殿”三字。模型沿用了初图的灰块描述，复核结论与画面不符。'}</p>
              <small>受控测试：初图人为遮挡，模糊补图经过加工。两图年份、机位不同。</small>
            </div>}
            {id === 'qinian' && <Notice tone="warn">这份模型记录含匾字、红柱和两图关系的误读，请与人工校注对照。</Notice>}
            <nav className="case-jumps" aria-label="定位记录">
              {!replay && <>
                <button className="bare" aria-current={active === 'case-event-photo' ? 'location' : undefined} onClick={() => jump('case-event-photo')}>原图登记</button>
                <button className="bare" aria-current={active === 'case-event-region' ? 'location' : undefined} onClick={() => jump('case-event-region')}>选区保存</button>
              </>}
              {data.survey && <>
                <button className="bare" aria-current={active === 'case-event-看图员' ? 'location' : undefined} onClick={() => jump('case-event-看图员')}>初审</button>
                <button className="bare" aria-current={active === 'case-event-复核员' ? 'location' : undefined} onClick={() => jump('case-event-复核员')}>复核</button>
              </>}
              {data.follow.versions.filter(v => v.version > 1).map(v =>
                <button key={v.version} className="bare" aria-current={active === 'case-event-follow' + v.version ? 'location' : undefined} onClick={() => jump('case-event-follow' + v.version, v.version)}>{v.mode} V{v.version}</button>)}
              {data.edition && <button className="bare" aria-current={active === 'case-edition' ? 'location' : undefined} onClick={() => jump('case-edition')}>人工校注</button>}
              {!replay && latest && <button className="bare" aria-current={active === 'retake-form' ? 'location' : undefined} onClick={() => jump('retake-form')}>补拍与重新复核</button>}
            </nav>
            <div className="case-timeline">{known.map(renderRow)}</div>
            {!!unknown.length && <div className="case-timeline">
              <div className="canvas-head">
                <h2>时间未存档的阶段</h2>
                <p className="muted">以下按流程与版本关系展示，不能确认与其他事件的精确先后。</p>
              </div>
              {unknown.map(renderRow)}
            </div>}
          </div>
        </div>

        {data.edition && <section className="case-section case-paper case-edition" id="case-edition" tabIndex={-1}>
          <div className="case-section-head"><h2>对图校注 · 保留原判断</h2><Tag tone="info">人工核对</Tag></div>
          <p className="muted">{data.edition.method}</p>
          <div className="stack">
            {[...data.edition.supported, ...data.edition.open].map((s, i) => <p className="inset" key={i}>{s}</p>)}
            <div className="case-annotations">{data.edition.annotations?.map(a => <article key={a.id}>
              <div className="spread"><strong>{a.title}</strong><Tag tone="info">{a.source}</Tag></div>
              <p>{a.detail}</p>
            </article>)}</div>
          </div>
        </section>}

        {(!data.repairs.length || !data.repairs.some(v => v.audit?.adopted) || !data.repairs.some(v => v.jobs.length)) &&
          <section className="case-paper case-section case-completeness">
            {replay && <>
              <div className="case-section-head">
                <h2>演示档案完整度</h2>
                <a href="/?viewer=sample&revision=refined">单独查看原创灰瓦屋示例模型（非本案例生成）</a>
              </div>
              <p>原图、选区、初审、复核和补拍意见已保存。演示资料缺少原图登记和选区保存时间，修复到建模的完整流程尚未验证。</p>
            </>}
            <div className="case-missing-grid">
              {!data.repairs.length && <section className="case-missing"><h2>修复前后对比</h2><p>缺少修复效果图。</p></section>}
              {!data.repairs.some(v => v.audit?.adopted) && <section className="case-missing"><h2>用户确认的效果图</h2><p>尚无已存档的人工采用记录。</p></section>}
              {!data.repairs.some(v => v.jobs.length) && <section className="case-missing"><h2>对应的 3D 模型</h2><p>本案例尚无 3D 任务或 GLB，不使用其他案例模型补齐。</p></section>}
            </div>
          </section>}

        {!replay && data.follow.versions.length > 0 &&
          <CaseRetake source={data.follow.versions.at(-1)!.primary} seq={data.region} name={data.name} focus={focus} locate={locate} done={() => {setFocus(undefined); setRetry(n => n + 1);}}/>}

        <footer className="case-paper case-notes">
          <p><b>信息边界：</b>结构安全、内部腐朽、维修费用仍属未知。</p>
          {data.credits && data.credits.length > 0 && (
            <div className="row">
              {data.credits.map((a, i) => (
                <small key={i}>
                  {i > 0 && <span aria-hidden="true"> · </span>}
                  <a href={a.source} target="_blank" rel="noreferrer">{a.credit}</a>
                </small>
              ))}
            </div>
          )}
        </footer>
      </>}

      {evidence && <EvidenceDialog sources={evidence} close={() => setEvidence(null)}/>}
      {position && <CasePosition version={position} controlled={controlled}
        previous={controlled && position.version>2
          ? data?.follow.versions.find(item=>item.version===position.version-1) : undefined}
        close={() => setPosition(null)}/>}
    </main>
  </Shell>;
}
