import {AgentEntry} from '../agents/bridge';
import {AnimatedBackground} from '../../ui/primitives/animated-background';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ArrowUpRight, BookOpen, Check, ChevronRight, Clock3, Ellipsis, History, Landmark,
  Pause, Play, ScanSearch, ShieldCheck, Wallet, Workflow, X,
} from 'lucide-react';
import {errorText} from '../../lib/api';
import {requestId} from '../../lib/crypto';
import {money} from '../../lib/format';
import {saveJson} from '../../lib/native';
import {Shell} from '../../ui/Shell';
import {Loading, Modal, Notice, PageHead, Tag} from '../../ui/kit';
import {REGION_IDS, REGION_NAMES} from './constants';
import {tingyuApi} from './api';
import {budgetReceipt, readAccount} from './liveFacts';
import {PlanComparison} from './PlanComparison';
import {latestConsultation, watchJob} from './consultations';
import type {Action, ActiveJob, Consultation, Dialog, DiscussionMode, RegionId, SessionSummary, Workbench} from './types';
import {TingyuCouncil} from './TingyuCouncil';
import {RainEvent, TingyuElevation} from './TingyuElevation';
import {TingyuHistory} from './TingyuHistory';
import './tingyu.css';
import {useAssistantScene, type Command} from '../lingling/scene';

const views = [
  {id: 'work', label: '现场与决策', icon: Landmark},
  {id: 'history', label: '决策档案', icon: History},
  {id: 'knowledge', label: '保护知识卡', icon: BookOpen},
] as const;
type View = typeof views[number]['id'];

function ViewSelector({tab, select, count}: {tab: View; select: (tab: View) => void; count: number}) {

  function move(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = views.length - 1;
    const destination = event.key === 'ArrowRight' ? (index + 1) % views.length
      : event.key === 'ArrowLeft' ? (index + last) % views.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (destination < 0) return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll('button')[destination]?.focus({preventScroll:true});
    select(views[destination].id);
  }
  return <nav className="tingyu-tabs" aria-label="书院视图切换">
    <div className="tingyu-switch">
      <AnimatedBackground value={tab} className="school-choice">
      {views.map(({id, label, icon: Icon}, index) =>
        <button type="button" key={id} data-id={id} className={tab === id ? 'active' : ''}
          aria-current={tab === id ? 'page' : undefined}
          onClick={() => select(id)} onKeyDown={event => move(event, index)}>
          <Icon size={15} aria-hidden="true"/>{label}
          {id === 'history' && <span className="tab-count">{count}</span>}
        </button>)}
      </AnimatedBackground>
    </div>
  </nav>;
}

export function Tingyu() {
  const [data, setData] = useState<Workbench | null>(null);
  const [initialSid] = useState(() => localStorage.getItem('tingyu-session') || '');
  // 只有新档案完整加载后才切换请求目标，避免失败时把旧页面的操作送到别的项目。
  const sid = data?.session.id ?? initialSid;
  const [region, setRegion] = useState<RegionId>('roof');
  const [selection, select] = useState<{sid: string; revision: number; id: Action['id']} | null>(null);
  const [tab, setTab] = useState<View>('work');
  const [mode, setMode] = useState<DiscussionMode>('demo');
  const [busyLabel, setBusy] = useState('载入档案');
  const running=useRef(false);
  const tray=useRef<HTMLDivElement>(null);
  const [compare,setCompare]=useState(false);
  const [checklist,showChecks]=useState(false);
  const [focus,setFocus]=useState<'actions'|'council'>('actions');
  function focusPanel(next:'actions'|'council') {
    setCompare(false);
    setFocus(next);
    requestAnimationFrame(()=>{
      const panel=tray.current;
      if (!panel) return;
      panel.scrollTop=0;
      if(next==='council')panel.querySelector<HTMLElement>('.mode-switch .on')?.focus({preventScroll:true});
      if(innerWidth<=980)panel.closest('.school-panel')?.scrollIntoView({block:'start'});
    });
  }
  function switchPlans(show:boolean) {
    setCompare(show);
    requestAnimationFrame(()=>{
      const el=document.querySelector<HTMLElement>(show?'.school-plans':'.school-tools button[aria-pressed=true]');
      el?.focus({preventScroll:true});
      if(innerWidth<=980) {
        document.querySelector(show?'.school-plans':'.school-work')?.scrollIntoView({block:'start'});
      } else window.scrollTo({top:0,behavior:'instant'});
    });
  }
  function selectRegion(id: RegionId) {
    if (region !== id) select(null);
    setRegion(id);
    focusPanel('actions');
  }

  const [error, setError] = useState('');
  const [consult, setConsult] = useState<Consultation | null>(null);
  const [modal, setModal] = useState<Dialog | null>(null);
  const [reserve, setReserve] = useState('0');
  const [note, setNote] = useState('');
  const constraintSession = useRef('');
  const [replay, setReplay] = useState(0);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [job, setJob] = useState<ActiveJob | null>(null);
  const busy = busyLabel || (job ? '恢复会商进度' : '');

  const refresh = useCallback(async (id: string, restore = false, signal?: AbortSignal) => {
    const d = await tingyuApi.workbench(id, signal);
    if (signal?.aborted) return;
    if (d.session.id !== id) throw new Error('读取的档案编号与当前项目不符，请重新载入。');
    // A free-text reserve overrides the number input. Never carry it into a new file or branch.
    if (constraintSession.current !== id) {
      constraintSession.current = id;
      setNote('');
    }
    setData(d);
    setReserve(String(d.session.state.reserve));
    const saved = latestConsultation(d.session.consultations, d.session.state.revision);
    setConsult(saved ?? null);
    if (saved) {
      setMode(saved.mode);
      if (restore) setFocus('council');
    }
    return d;
  }, []);

  const run = useCallback(async (fn: () => Promise<unknown>, label = '规则计算中') => {
    if (running.current) return;
    running.current = true;
    setBusy(label);
    setError('');
    try {await fn();}
    catch (e) {setError(errorText(e));}
    finally {running.current = false; setBusy('');}
  }, []);

  const start = useCallback(() => run(async () => {
    const session = await tingyuApi.create();
    await refresh(session.id);
    localStorage.setItem('tingyu-session', session.id);
    setTab('work'); setCompare(false); setFocus('actions'); setReplay(0);
  }, '建立档案'), [refresh, run]);

  const restoreSession = useCallback((id: string) => run(async () => {
    await refresh(id, true);
    localStorage.setItem('tingyu-session', id);
    setReplay(0);
    const active = await tingyuApi.active(id);
    if (active) {setConsult(null); setJob(active); setMode(active.mode ?? 'ai'); setFocus('council');}
  }, '恢复档案'), [refresh, run]);

  useEffect(() => {
    if (initialSid) void restoreSession(initialSid);
    else void start();
  }, [initialSid, restoreSession, start]);

  useEffect(() => {
    if (tab !== 'history') return;
    const controller = new AbortController();
    tingyuApi.list(controller.signal).then(setSessions).catch(e => {
      if (!controller.signal.aborted) setError(errorText(e));
    });
    return () => controller.abort();
  }, [tab, sid]);

  const jobId = job?.id;
  useEffect(() => {
    if (!jobId) return;
    return watchJob(jobId, async (next, signal) => {
      if (next.status === 'running' || next.status === 'queued') {
        setJob(next);
        return;
      }
      const latest = await refresh(sid, false, signal);
      if (!latest) return;
      if (next.status === 'done') {
        if (next.result.revision === latest.session.state.revision) setConsult(next.result);
        else setError('会商对应的局面已改变；结果已存档，请在当前局面重新会商。');
      } else {
        if (next.mode === 'local') {setMode('local'); setConsult(null);}
        setError(next.error || '会商已停止，可重新发起。');
      }
      setJob(null);
    }, error => {setError(errorText(error)); setJob(null);});
  }, [jobId, sid, refresh]);

  const state = data?.session.state;
  const actions: Action[] = data?.actions || [];
  const available = state && !busy && !modal && !data?.session.paused && !state.acceptance.passed;
  useAssistantScene(state ? {
    section: 'tingyu',
    ledger: {session:sid, revision:state.revision, steps:state.done.length,
      passed:state.acceptance.passed, receipt:budgetReceipt(state,data?.route_check)},
    readFacts:(question,previous)=>readAccount(question,state,data?.route_check,previous,activePlans),
    status: '听雨书院 · ' + REGION_NAMES[region] + '。剩余预算 ' + state.remaining + ' 元，应急预留 ' + state.reserve +
      ' 元。已用 ' + state.day + '/' + state.deadline + ' 天，未解决 ' + state.unresolved + ' 个区域。' +
      (data?.session.paused ? '已暂停。' : state.acceptance.passed ? '已通过验收。' : state.surveyed ? '调查已完成。' : '木构架尚待调查。') +
      actions.filter(a => a.region === region).map(a => a.name + '：' + (a.legal ? a.cost + ' 元、' + a.days + ' 天' : a.reasons.join('，'))).join('。'),
    commands: !available ? [] : [
      ...actions.filter(a => a.legal).map((a): Command => ({
        label: a.name, match: new RegExp(a.name.replace('木构件', '')), confirm: true,
        result: '已打开「' + a.name + '」确认单。请核对 ' + a.cost + ' 元和 ' + a.days + ' 天的影响，尚未提交。',
        run() { setTab('work'); setCompare(false); setFocus('actions'); setRegion(a.region); askAction(a); },
      })),
      ...REGION_IDS.map(id => ({
        label: '查看' + REGION_NAMES[id], match: new RegExp(REGION_NAMES[id]), result: '已选中' + REGION_NAMES[id] + '。可以查看对应的现场证据。',
        run() { setTab('work'); selectRegion(id); requestAnimationFrame(() => document.querySelector('.region-detail')?.scrollIntoView({block:'center'})); },
      })),
    ],
  } : undefined);

  if (!data) {
    return <Shell section="tingyu">
      <main className="boot">
        <Landmark size={44} strokeWidth={1.4} aria-hidden="true"/>
        <h1>听雨书院</h1>
        {busy&&<Loading>{busy}…</Loading>}
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
        <div className="row">
          <button disabled={!!busy} onClick={() => sid ? restoreSession(sid) : start()}>重新载入</button>
          <button className="primary" disabled={!!busy} onClick={start}>新建档案</button>
        </div>
      </main>
    </Shell>;
  }

  const s = data.session.state;
  const session = data.session;
  const knowledge = data.knowledge;
  const finished = s.acceptance.passed;
  const opinions = consult && consult.revision === s.revision ? consult.opinions : undefined;
  const activePlans = consult && consult.revision === s.revision ? consult.plans : data.plans;
  const disabled = !!busy || session.paused;
  const selected = selection?.sid === sid && selection.revision === s.revision
    ? data.actions.find(a => a.id === selection.id && a.region === region && a.legal) : undefined;
  const statusLabel = (id: RegionId) => s[`${id}_fixed`] ? '已处理' : id === 'timber' ? (s.surveyed ? '调查已完成' : '范围待调查') : '待处理';

  async function mutate(payload: {paused: boolean} | {reserve: number}) {
    await tingyuApi.change(sid, {...payload, key: requestId(), revision: s.revision});
    await refresh(sid);
  }
  function askAction(action: Action) {
    // 确认框保留本次请求的幂等键，用户重试时继续使用。
    setModal({type: 'action', action, request: {key: requestId(), revision: s.revision, action_id: action.id}});
  }
  async function executeAction() {
    if (modal?.type !== 'action') return;
    await run(async () => {
      await tingyuApi.act(sid, modal.request);
      await refresh(sid); setModal(null);
    }, '工具执行 · 正在提交行动');
  }
  async function discuss() {
    if (mode === 'demo') {
      await run(async () => {setConsult(await tingyuApi.demo(sid)); await refresh(sid);}, '示例演示 · 读取预设意见');
    } else if (mode === 'local') {
      if (!data?.local_council || data.route_check?.status !== 'ready') return;
      await run(async () => {
        const active=await tingyuApi.startLocal(sid, s.revision);
        setConsult(null);
        setJob(active);
      }, '本机会商启动中');
    } else {
      await run(async () => {setJob(await tingyuApi.start(sid));}, '模型等待 · 会商启动中');
    }
  }
  async function applyConstraint() {
    let value = reserve.trim() ? Number(reserve) : NaN;
    if (note.trim()) {
      const m = note.trim().match(/^(?:保留|预留)\s*(\d+(?:\.\d+)?)\s*(万)?元(?:应急预算|应急资金)?[。！]?$/);
      if (!m) {setError('目前可识别“保留 3 万元应急预算”。其他要求尚未转换成规则约束，请改用金额输入。'); return;}
      const [whole, fraction=''] = m[1].split('.');
      const places = m[2] ? 4 : 0;
      value = /[1-9]/.test(fraction.slice(places)) ? NaN :
        Number(whole + fraction.slice(0,places).padEnd(places,'0'));
      if (!Number.isSafeInteger(value)) {setError('请输入非负整数金额（元）。'); return;}
      setReserve(String(value));
    }
    if (!Number.isSafeInteger(value) || value < 0) {setError('请输入非负整数金额（元）。'); return;}
    await run(() => mutate({reserve: value}), '检查应急预算约束');
  }
  async function branch(index: number) {
    await run(async () => {
      const b = await tingyuApi.branch(sid, index);
      await refresh(b.id);
      localStorage.setItem('tingyu-session', b.id);
      setReplay(0); setTab('work');
    }, '建立独立分支');
  }
  const sources = [...s.evidence, ...knowledge];
  function evidenceLabel(id: string) {
    return sources.find(e => e.id === id)?.title || '证据未收录';
  }
  function openEvidence(id: string) {
    const e = sources.find((x) => x.id === id);
    if (e) setModal({type: 'evidence', evidence: e});
  }

  const checklistButton=<button className="small school-checks" aria-haspopup="dialog"
    onClick={()=>showChecks(true)}><ShieldCheck aria-hidden="true" size={15}/>验收清单
    <span>{s.acceptance.checks.filter((c)=>c.passed).length} / {s.acceptance.checks.length}</span></button>;
  return <Shell section="tingyu">
    <main className="page tingyu-page">
      <PageHead
        title={<span className="row school-title">听雨书院
          <Tag tone={finished ? 'ok' : 'info'}>{finished ? '已完成验收' : '保护修缮项目'}</Tag>
          <Tag>{mode === 'demo' ? '示例演示 · 无需密钥' : mode === 'local' ? '本机会商 · 离线' : 'AI 会商 · 真实模型'}</Tag>
        </span>}
        lead="教学推演，预算与工期为场景设定。"
        aside={<div className="row school-head-actions">
          <AgentEntry register className="small" target={{page:'tingyu', kind:'advice'}}/>
          <details className="school-operations"
            onBlur={e => {if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;}}
            onKeyDown={e => {
              if (e.key !== 'Escape' || !e.currentTarget.open) return;
              e.stopPropagation();
              e.currentTarget.open = false;
              e.currentTarget.querySelector('summary')?.focus();
            }}>
            <summary className="btn small" role="button" aria-label="项目操作">
              <Ellipsis size={18} aria-hidden="true"/><span>项目操作</span>
            </summary>
            <div onClick={e => {
              const menu = e.currentTarget.closest('details');
              if (menu) {menu.open = false; menu.querySelector('summary')?.focus();}
            }}>
              <button className="small" disabled={!!busy} onClick={() => run(() => mutate({paused: !session.paused}))}>
                {session.paused ? <Play size={14} aria-hidden="true"/> : <Pause size={14} aria-hidden="true"/>}
                {session.paused ? '继续项目' : '暂停项目'}
              </button>
              <button className="small" disabled={!!busy} onClick={() => setModal({type: 'new'})}>
                开启新项目<ArrowUpRight size={14} aria-hidden="true"/>
              </button>
            </div>
          </details>
        </div>}
      />
      <ViewSelector tab={tab} select={setTab} count={session.records.length}/>
      <section className="tingyu-metrics" aria-label="项目状态概览">
        <div>
          <span className="m-label"><Wallet size={15} aria-hidden="true"/>剩余预算</span>
          <strong>¥{money(s.remaining)}<small>/ 200,000</small></strong>
          <p className="school-budget-line"><span>已支出 ¥{money(s.spent)}</span><span aria-hidden="true"> · </span><span>应急预留 ¥{money(s.reserve)}</span></p>
        </div>
        <div>
          <span className="m-label"><Clock3 size={15} aria-hidden="true"/>已用工期</span>
          <strong>{s.day}<small>/ 30 天</small></strong>
          <p>顺序施工 · 剩余 {30 - s.day} 天</p>
        </div>
        <div>
          <span className="m-label"><ScanSearch size={15} aria-hidden="true"/>未解决问题</span>
          <strong>{s.unresolved}<small>/ 3 个区域</small></strong>
          <p>{s.surveyed ? '调查信息已获得' : '木构架异常范围尚待调查'}</p>
        </div>
        <div>
          <span className="m-label"><Workflow size={15} aria-hidden="true"/>当前阶段</span>
          <strong className="phase">{session.paused ? '项目已暂停' : finished ? '验收完成' : !s.surveyed ? '现场调查' : '方案执行'}</strong>
          <p>{finished ? '所有必要条件已通过程序检查' : s.done.length + ' 次关键行动已记录'}</p>
        </div>
      </section>
      {tab === 'work' && !compare && <RainEvent state={s}/>}

      {tab==='work' && session.records.length>0 && <div className="last-decision" role="status">
        <b>最近行动　{session.records.at(-1)?.name}</b>
        <span>累计支出 ¥{money(s.spent)} · 用时 {s.day} 天</span>
        <button className="small" onClick={()=>{setReplay(session.records.length);setTab('history')}}>回看变化</button>
      </div>}


      {error && <Notice tone="danger" role="alert" action={<button className="small quiet" onClick={() => setError('')} aria-label="关闭错误"><X size={16} aria-hidden="true"/></button>}>{error}</Notice>}
      {session.paused && <Notice tone="warn">项目已暂停，现场与档案可继续查看。在「项目操作」中选择「继续项目」恢复操作。</Notice>}

      {tab === 'work' && <div key="work" className="stack-lg panel-flip">
        {finished && <Notice tone="ok" action={<button className="small primary" onClick={() => setTab('history')}>复盘与分支比较</button>}>
          <div className="stack">
            <h2 className="tingyu-finish-title">书院重启，修缮有据。</h2>
            <p>验收通过 · 支出 ¥{money(s.spent)} · 用时 {s.day} 天 · 原木构件保留 {s.acceptance.retained} / 10 件</p>
            <small>{s.acceptance.explanation}</small>
          </div>
        </Notice>}

        <div className="tingyu-grid school-work" hidden={compare}>
          <section className="sheet">
            <div className="sheet-head">
              <h2><span className="step-no">01</span>现场勘看</h2>
              <small>点击立面区域，查看证据与行动</small>
              {checklistButton}
            </div>

            <TingyuElevation state={s} region={region} onSelectRegion={selectRegion} statusLabel={statusLabel}/>

          </section>
          <div className="school-panel">
            <nav className="school-tools" aria-label="现场工具">
              <button aria-pressed={focus==='actions'} onClick={()=>focusPanel('actions')}>证据与行动</button>
              <button aria-pressed={focus==='council'} onClick={()=>focusPanel('council')}>专家会商</button>
              <button onClick={()=>switchPlans(true)}>比较方案<ChevronRight size={15}/></button>
            </nav>
            <div ref={tray} className="school-tray" data-focus={focus}>
            <div className="region-detail">
              <div className="spread">
                <h3 className="row">{REGION_NAMES[region]}<Tag tone={s[`${region}_fixed`] ? 'ok' : region === 'timber' && !s.surveyed ? 'warn' : 'danger'}>{statusLabel(region)}</Tag></h3>
                <small>现场证据与可选行动</small>
              </div>
              <div className="evidence-list">
                {s.evidence.filter((e) => e.region === region && e.id !== 'e-weather').map((e) =>
                  <button key={e.id} data-evidence-id={e.id} onClick={() => openEvidence(e.id)}>
                    <span className="timeline-copy">{e.text}</span>
                    <ArrowUpRight size={14} aria-hidden="true"/>
                  </button>)}
              </div>
              <div className="actions-list">
                {data.actions.filter((a) => a.region === region).map((a) => <div className="action-row" key={a.id}>
                  <div className="action-row-copy">
                    <div className="row"><b>{a.name}</b><small className="num">¥{money(a.cost)} · {a.days} 天</small></div>
                    <p>{a.reasons.length ? a.reasons.join('；') : a.impact}</p>
                  </div>
                  <button className="small" disabled={!a.legal || disabled || finished}
                    aria-pressed={selected?.id === a.id}
                    aria-label={a.name + (s.done.includes(a.id) ? '已完成' : selected?.id === a.id ? '取消选择' : '选择行动')}
                    onClick={() => select(selected?.id === a.id ? null : {sid, revision: s.revision, id: a.id})}>
                    {s.done.includes(a.id) ? '已完成' : selected?.id === a.id ? '取消选择' : '选择行动'}
                  </button>
                </div>)}
              </div>
              {!finished && <div className="school-selected" data-avoid>
                <div aria-live="polite">
                  <b>已选行动{selected ? ' · ' + selected.name : ''}</b>
                  <small>{selected
                    ? '费用 ¥' + money(selected.cost) + ' · 工期 ' + selected.days + ' 天'
                    : '选择行动后，核对费用与工期。'}</small>
                </div>
                <button className="primary" disabled={!selected || disabled} onClick={() => selected && askAction(selected)}>
                  执行<ChevronRight size={16} aria-hidden="true"/>
                </button>
              </div>}
            </div>
          <TingyuCouncil
            mode={mode}
            setMode={m => {setMode(m); setConsult(null);}}
            busy={busy}
            disabled={disabled}
            finished={finished}
            job={job}
            opinions={opinions}
            localAvailable={!!data.local_council}
            receipt={consult?.local_receipt}
            routes={data.route_check}
            onSurvey={()=>selectRegion('timber')}
            onCompare={()=>switchPlans(true)}
            onDiscuss={discuss}
            onCancel={() => run(async () => {
              if (!job) return;
              const result = await tingyuApi.cancel(job.id);
              if (result.status === 'running' || result.status === 'queued') return;
              setJob(null);
              if (result.status !== 'done') setError(result.error || '会商已停止，可重新发起。');
              await refresh(sid);
              if (result.mode === 'local' && result.status !== 'done') {setMode('local'); setConsult(null);}
            }, '正在停止会商')}
            onOpenEvidence={openEvidence}
            evidenceLabel={evidenceLabel}
          />
            </div>
          </div>
        </div>

        <section className="sheet school-plans" hidden={!compare} tabIndex={-1} aria-label="比较修缮方案">
          <div className="sheet-head">
            <h2><span className="step-no">03</span>比较修缮方案</h2>
            <small>规则引擎预演 · 只执行你确认的下一步</small>
            <div className="row">{checklistButton}<button className="small" onClick={()=>switchPlans(false)}>返回现场</button></div>
          </div>
          <div className="constraint-bar">
            <div className="constraint-copy">
              <b>给决策留一点余地</b>
              <p>显式约束会影响所有行动与方案检查。</p>
            </div>
            <label className="field constraint-note">补充要求
              <input aria-label="补充要求" value={note} onChange={e => setNote(e.target.value)} placeholder="例如：保留 3 万元应急预算"/>
            </label>
            <label className="field constraint-num">预留 ¥（应急预算金额）
              <input aria-label="应急预算金额" type="number" min="0" max="200000" value={reserve} onChange={e => {setReserve(e.target.value); setNote('');}}/>
            </label>
            <button disabled={disabled} onClick={applyConstraint}>应用约束</button>
          </div>

          <PlanComparison data={data} plans={activePlans} disabled={disabled||finished} confirm={askAction}/>
        </section>

        {checklist && <Modal title="验收清单" className="school-check-dialog" onClose={()=>showChecks(false)}>
          <p>按当前项目进度逐项核对验收条件。</p>
          <div className="acceptance-checks">
            {s.acceptance.checks.map((c) => <span className={'check-pill' + (c.passed ? ' checked' : '')} key={c.label}>
              {c.passed ? <Check size={14} aria-hidden="true"/> : <span className="check-dot" aria-hidden="true"/>}
              <span className="visually-hidden">{c.passed?'已满足':'尚未满足'}</span>{c.label}
            </span>)}
          </div>
        </Modal>}
      </div>}

      {tab === 'history' && (
        <TingyuHistory
          sid={sid}
          session={session}
          sessions={sessions}
          replay={replay}
          setReplay={setReplay}
          busy={busy}
          onExport={() => run(async () => {
            const exp = await tingyuApi.export(sid);
            saveJson(exp, '听雨书院-' + sid.slice(0, 8) + '.json');
          })}
          onBranch={branch}
          onSwitchSession={restoreSession}
          onOpenEvidence={openEvidence}
          evidenceLabel={evidenceLabel}
        />
      )}

      {tab === 'knowledge' && <section key="knowledge" className="stack-lg panel-flip">
        <div className="canvas-head">
          <h2>修缮之前，先读懂保护。</h2>
          <p className="muted">真实保护原则与教学游戏设定分开存档。知识卡是教学释义，不构成工程设计建议。</p>
        </div>
        <div className="knowledge-grid">
          {data.knowledge.map((k) => <article className="sheet knowledge-card" key={k.id}>
            <Tag tone="info">{k.kind}</Tag>
            <h3>{k.title}</h3>
            <p>{k.text}</p>
            <small>{k.source} · 已核对 {k.verified}</small>
            <div><a href={k.url} target="_blank" rel="noreferrer">阅读原始文献 ↗</a></div>
          </article>)}
        </div>
        <div className="sheet knowledge-card">
          <h3>游戏设定的边界</h3>
          <p>听雨书院是虚构建筑。20 万元、30 天、一次降雨和行动效果都是版本化教学参数。木构件保留件数仅统计场景中的 10 件构件，不是文化价值分数。建筑图形由本项目绘制，未使用外部图片。</p>
        </div>
      </section>}

      {modal && <Modal
        title={modal.type === 'action' ? modal.action.name : modal.type === 'new' ? '开启新的修缮项目' : modal.evidence.title}
        label={modal.type === 'action' ? '确认行动' : modal.type === 'new' ? '新建项目' : '证据详情'}
        closeLabel="关闭弹窗"
        onClose={() => {if (!busy) setModal(null);}}>
        {modal.type === 'action' ? <div className="stack-lg">
          <div className="facts">
            <div><small>本次扣费</small><b>¥{money(modal.action.cost)}</b></div>
            <div><small>顺序推进工期</small><b>{modal.action.days}<em>天</em></b></div>
          </div>
          <p>{modal.action.explanation}</p>
          <p>{modal.action.impact}</p>
          <small>费用与时间在执行成功时一次性结算。跨过第 8 天会按规则处理降雨。</small>
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
          <button className="primary block" disabled={disabled} onClick={executeAction}>确认执行</button>
        </div> : modal.type === 'new' ? <div className="stack-lg">
          <p>当前档案将保留，随时可在“决策档案”中切换恢复。</p>
          <button className="primary block" disabled={!!busy} onClick={() => {setModal(null); void start();}}>创建新档案</button>
        </div> : <div className="stack">
          <div><Tag tone="info">{modal.evidence.kind}</Tag></div>
          <p>{modal.evidence.text}</p>
          <small>{'source' in modal.evidence ? modal.evidence.source : '听雨书院场景记录 v' + s.scenario_version}</small>
          {'url' in modal.evidence && <div><a href={modal.evidence.url} target="_blank" rel="noreferrer">查看原始文献 ↗</a></div>}
        </div>}
      </Modal>}
    </main>
  </Shell>;
}
