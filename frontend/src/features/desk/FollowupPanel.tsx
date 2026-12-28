import type {Verdict} from '../../ui/PositionDecision';
import {useEffect, useRef, useState} from 'react';
import {Focus} from 'lucide-react';
import {errorText, jsonRequest, postJson, putFile} from '../../lib/api';
import {readPhoto, type Box, type Photo} from '../../lib/photo';
import {BoxPicker} from '../../ui/BoxPicker';
import {CaptureCheck} from './CaptureCheck';
import {RetakeWorkspace} from './RetakeWorkspace';
import {Fold, Notice, Tag, verdictTone} from '../../ui/kit';
export {BoxPicker} from '../../ui/BoxPicker';
export {ReportContents, SurveyReport, type Report} from './SurveyReport';

export type Source = {photo_id: string; box: Box; pixels: number[]; original: string; crop: string; thumbnail?: string};
export type Item = {
  review_note?: string; source_version?: number; outcome?: string; id: string; kind: string; status: string; judgment: string; evidence: string;
  reason?: string; previous?: string; previous_status?: string; carried_forward?: boolean;
  evidence_sources?: {photo_id: string; crop: string; pixels: number[]}[];
};
export type Version = {
  feedback_type?: string; version: number; mode: string; name: string; images: Source[]; primary: Source;
  items: Item[]; questions: string[]; retake?: string; reason?: string; match?: string;
};
type Ticket = {feedback_type?: string; id: string; base: number; mode: string; reason: string; state: string; error: string | null; spec: {form: object; images: Source[]} | null};
type Archive = {versions: Version[]; requests: Ticket[]};

export function EvidenceStrip({sources}: {sources: Source[]}) {
  return <div className="follow-evidence">{sources.map((s, i) => <figure key={s.crop + i}>
    <a href={s.crop} target="_blank" rel="noreferrer"><img src={s.thumbnail || s.crop} alt={i ? '第二选区裁剪' : '原选区裁剪'}/></a>
    <figcaption>{i ? '第二份证据' : '第一份证据'} · <a href={s.original} target="_blank" rel="noreferrer">查看全图 ↗</a></figcaption>
  </figure>)}</div>;
}

export function VersionJudgments({selected}: {selected: Version}) {
  return <div className="stack">
    {selected.items.map(i => <section className="judgment-card" key={i.id}>
      <div className="spread">
        <strong>{i.id} · {i.kind} · {i.outcome || i.status}</strong>
        <Tag tone={verdictTone(i.outcome || i.status)}>{i.outcome || i.status}</Tag>
      </div>
      {i.carried_forward && <p>沿用 V{i.source_version}，本轮未复核</p>}
      {!i.carried_forward && i.previous && <p><b>原判断</b>　{i.previous}（{i.previous_status}）</p>}
      <p><b>{i.carried_forward ? '原有依据' : i.previous ? '新证据' : '画面依据'}</b>　{i.evidence}</p>
      <p><b>{i.carried_forward ? '沿用判断' : i.previous ? '更新后的判断' : '初次判断'}</b>　{i.judgment}</p>
      {i.review_note ? <p className="retake"><b>转人工核对</b>　{i.review_note}</p>
        : i.reason && <p><b>变化依据</b>　{i.reason}</p>}
    </section>)}
    {selected.questions.map((q, idx) => <p className="retake" key={idx}><b>仍待查明</b>　{q}</p>)}
  </div>;
}

export function FollowupPanel({photo, seq, name, locate, notify, onLatest, focus, locateSource}: {
  locateSource?: (s: Source) => void;
  focus?: {id: string; reason: string; mode?: string};
  photo: Photo; seq: number; name: string;
  locate: (b: Box) => void; notify: () => void; onLatest: (seq: number, box: Box, frozen: boolean) => void;
}) {
  const base = '/api/detail-photos/' + photo.id + '/regions/' + seq + '/followups';
  const [archive, setArchive] = useState<Archive | null>(null);
  const [mode, setMode] = useState(focus ? (focus.mode || '补图') : '');
  const [feedbackType, setFeedbackType] = useState('描述不准确');
  const [target, setTarget] = useState(focus?.id || '');
  const [reason, setReason] = useState(focus?.reason || '');
  const [second, setSecond] = useState<Photo | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [fix, setFix] = useState(false);
  const [fixed, setFixed] = useState<Box | null>(null);
  const [match, setMatch] = useState<Verdict|''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<number | null>(null);
  const generation = useRef(0);
  const lock = useRef(false);

  const active = archive?.requests.find(r => ['待提交', '失败', '复核中'].includes(r.state));
  const latest = archive?.versions.at(-1);
  const selected = archive?.versions.find(v => v.version === view) || latest;

  useEffect(() => {
    const ctrl = new AbortController();
    jsonRequest<Archive>(base, {signal: ctrl.signal}).then(setArchive).catch(e => {if (!ctrl.signal.aborted) setError(errorText(e));});
    const invalidatePending = () => {generation.current++;};
    return () => {ctrl.abort(); invalidatePending();};
  }, [base]);

  useEffect(() => {
    if (latest && archive) onLatest(seq, latest.primary.box, archive.requests.length > 0);
  }, [latest, archive, seq, onLatest]);

  useEffect(() => () => {if (second) URL.revokeObjectURL(second.url);}, [second]);

  useEffect(() => {
    if (active?.state !== '复核中') return;
    let ignore = false;
    const id = setInterval(() => {
      jsonRequest<Archive>(base).then(data => {
        if (ignore) return;
        setArchive(data);
        if (data.requests.find(r => r.id === active.id)?.state !== '复核中') notify();
      }).catch(() => {});
    }, 1500);
    return () => {ignore = true; clearInterval(id);};
  }, [active?.state, active?.id, base, notify]);

  function reset() {
    generation.current++;
    setSecond(null); setBox(null); setFixed(null); setFix(false); setMatch(''); setMode(''); setView(null);
  }

  async function act(action: () => Promise<Archive>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const data = await action();
      setArchive(data); reset(); notify();
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false; setBusy(false);
    }
  }

  async function choose(file?: File) {
    if (lock.current) return;
    const tag = ++generation.current;
    setSecond(null); setBox(null); setMatch(''); setError('');
    if (!file) return;
    try {
      const next = await readPhoto(file);
      if (tag !== generation.current) {URL.revokeObjectURL(next.url); return;}
      if (next.id === photo.id) {
        URL.revokeObjectURL(next.url);
        throw Error('这是同一份文件，请选择另一张照片，或使用纠正原图选区。');
      }
      setSecond(next);
    } catch (e) {
      if (tag === generation.current) setError(errorText(e, '无法读取照片'));
    }
  }

  async function submit() {
    if (!active) return;
    await act(async () => {
      let body = active.spec?.form;
      if (!body) {
        if (active.mode === '补图' && second) await putFile('/api/detail-photos/' + second.id, second.file, second.mime);
        body = {second_photo: second?.id || null, second_box: box, original_box: fixed, match: match || null};
      }
      return postJson<Archive>(base + '/' + active.id + '/submit', body);
    });
  }

  if (!latest) return error ? <Notice tone="danger" role="alert">{error}</Notice> : null;
  const adjusting = active?.mode === '纠正选区' || active?.feedback_type === '位置不准确' || fix;
  const canSend = active?.spec || ((active?.mode === '纠正选区' || active?.mode === '观察纠正' || (second && box && match)) && (!adjusting || fixed));

  return <section className="follow-panel" aria-label={name + '补图与版本'}>
    <div className="spread">
      <h4>补图与判断沿革</h4>
      <Tag>当前 V{latest.version}</Tag>
    </div>

    {archive?.versions.some(v => v.mode === '观察纠正' && v.items.some(i => i.outcome === '修正原判断')) &&
      <Notice tone="warn" role="note">本部位判断已修正，相关修复建议需要重新确认。已生成效果图和模型保留原版本，请在修缮记录中核对。</Notice>}

    {!active && !mode && <div className="row follow-actions">
      <button className="small" disabled={busy} onClick={() => {setMode('补图'); setReason(latest.retake || '请从地面换一处视角，补拍该部位及两侧边界。');}}>请求补图</button>
      <button className="small" disabled={busy} onClick={() => {setMode('观察纠正'); setTarget(latest.items[0]?.id || ''); setReason('');}}>纠正这条观察</button>
      <button className="small" disabled={busy} onClick={() => {setMode('纠正选区'); setReason('原图框选范围需要纠正。');}}>纠正原图选区</button>
    </div>}

    {!active && mode && <div className="follow-form">
      {mode === '观察纠正' && <>
        <Notice tone="plain">反馈是待核查信息，复核员可能修正、保留或仍然无法判断。</Notice>
        <div className="fields">
          <label className="field">需要核查的判断
            <select value={target} onChange={e => setTarget(e.target.value)}>{latest.items.map(i => <option key={i.id} value={i.id}>{i.id} · {i.judgment}</option>)}</select>
          </label>
          <label className="field">反馈类型
            <select value={feedbackType} onChange={e => setFeedbackType(e.target.value)}>{['位置不准确', '描述不准确', '可能是原有设计', '其他'].map(t => <option key={t}>{t}</option>)}</select>
          </label>
        </div>
      </>}
      <label className="field">{mode === '补图' ? '补图目的或拍摄建议' : '纠正原因'}
        <input value={reason} maxLength={320} onChange={e => setReason(e.target.value)}/>
      </label>
      <div className="row">
        <button className="primary small" disabled={busy || !reason.trim()} onClick={() => act(() => postJson<Archive>(base, {mode, reason, base_version: latest.version, target_claim_id: mode === '观察纠正' ? target : focus?.id || null, feedback_type: mode === '观察纠正' ? feedbackType : null}))}>保存{mode}请求</button>
        <button className="small" disabled={busy} onClick={() => setMode('')}>返回</button>
      </div>
    </div>}

    {active && <div className="follow-form">
      <div className="spread">
        <b>{active.mode} · {active.state}</b>
        {active.feedback_type && <Tag>{active.feedback_type}</Tag>}
      </div>
      <p>{active.reason}</p>

      {!active.spec && active.mode === '补图' && <>
        <RetakeWorkspace key={active.id} photo={photo} name={name} second={second}
          version={latest.version} busy={busy} choose={file=>void choose(file)}
          first={fix ? fixed ?? undefined : latest.primary.photo_id===photo.id ? latest.primary.box : undefined}
          value={box} change={next=>{setBox(next);setMatch('');}} match={match} decide={setMatch}/>
        {match && match !== '同一处' && <Notice tone="warn" role="status">尚未确认同一部位，请核对原图与补图，或重新框选；记录结果不会调用复核模型。</Notice>}
        <label className="check follow-check"><input type="checkbox" checked={fix} onChange={e => {setFix(e.target.checked); setFixed(null); setBox(null); setMatch('');}}/>同时纠正原图选区</label>
      </>}

      {!active.spec && active.mode === '观察纠正' && active.feedback_type !== '位置不准确' &&
        <label className="check"><input type="checkbox" checked={fix} onChange={e => {setFix(e.target.checked); setFixed(null);}}/>同时重选位置（不选则沿用当前选区）</label>}

      {!active.spec && adjusting && <>
        <p className="muted">虚线为原选区，请在原图上拖出纠正后的范围。</p>
        <BoxPicker photo={photo} value={fixed} change={b => {setFixed(b); setBox(null); setMatch('');}} label="纠正原图框选" reference={latest.primary.box}/>
      </>}

      {!active.spec && active.mode === '补图' && second && box && match !== '不同处' &&
        <CaptureCheck photo={second} box={box} prior={match === '同一处' && (!fix || fixed)
          ? {photo, box: fixed || latest.primary.box} : undefined}/>}
      {active.spec && <EvidenceStrip sources={active.spec.images}/>}
      {active.error && <Notice tone="danger" role="alert">{active.error}</Notice>}

      <div className="row">
        <button className="primary" disabled={busy || active.state === '复核中' || !canSend} onClick={submit}>
          {busy || active.state === '复核中' ? '复核中…' : active.spec ? '重试更新判断' : active.mode === '补图' && match && match !== '同一处' ? '记录确认结果' : '提交证据并更新判断'}
        </button>
        <button disabled={busy || active.state === '复核中'} onClick={() => act(() => postJson<Archive>(base + '/' + active.id + '/cancel', {}))}>取消本次请求</button>
      </div>
    </div>}

    {error && <p className="region-failure" role="alert">{error}</p>}

    {archive?.requests.filter(r => r.state === '未合并').map(r => <Fold key={r.id} summary={`补图未合并 · ${(r.spec?.form as {match?: string})?.match || ''}`}>
      <p style={{marginBottom: 10}}>部位关系未获确认，保留 V{r.base} 的判断。</p>
      {r.spec && <EvidenceStrip sources={r.spec.images}/>}
    </Fold>)}

    {archive && archive.versions.length > 0 && <Fold className="version-book" open={archive.versions.length > 1 || undefined} summary={`查看观察版本（${archive.versions.length}）`}>
      <div className="version-tabs">
        {archive.versions.map(v => <button className="small" key={v.version} aria-pressed={selected?.version === v.version} onClick={() => setView(v.version)}>V{v.version} · {v.mode}</button>)}
      </div>
      {selected && <div className="version-body" data-version={selected.version}>
        {selected.reason && <p className="inset"><b>用户反馈／本次原因</b>　{selected.feedback_type ? selected.feedback_type + ' · ' : ''}{selected.reason}{selected.match ? ' · 用户确认：' + selected.match : ''}</p>}
        <div><button className="small" onClick={() => locateSource ? locateSource(selected.primary) : locate(selected.primary.box)}><Focus size={14} aria-hidden="true"/>定位 V{selected.version} 原图选区</button></div>
        <EvidenceStrip sources={selected.images}/>
        <VersionJudgments selected={selected}/>
      </div>}
    </Fold>}
  </section>;
}
