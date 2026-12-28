import type {Update} from '../desk/Workflow';
import {useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref} from 'react';
import {ArrowRight, CheckCircle2, ClipboardList, Users} from 'lucide-react';
import {errorText, jsonRequest, postJson} from '../../lib/api';
import {requestId} from '../../lib/crypto';
import {Fold, Loading, Notice, Tag, verdictTone} from '../../ui/kit';
import './project.css';

import type {Source} from '../desk/FollowupPanel';

type Constraints = {budget: number; reserve: number; deadline: number};
type Preview = {action_ids: string[]; cost: number; days: number; legal: boolean; errors: string[]};
type Plan = {id: string; title: string; preview: Preview};
type Evidence = {
  id: string; name: string; link: string; region: number; version: number; kind: string;
  judgment: string; basis: string; status: string; images: Source[]; source_version?: number; carried_forward?: boolean;
};
type Opinion = {
  id: string; role: string; short_rationale: string; evidence_ids: string[]; questions: string[];
  replies: {opinion_id: string; stance: string; comment: string}[];
};
type Project = Constraints & {
  revision: number; spent: number; day: number; done: string[]; stale: boolean; evidence: Evidence[];
  actions: Record<string, {name: string; effect: string; cost: number; days: number; requires: string[]}>;
  action_checks: Record<string, Preview>; plans: Plan[];
  decisions: {event?: string; action_id?: string; before?: Constraints; after?: Constraints; cost?: number; days?: number}[];
  consultations: {id: string; revision: number; status: string; progress: string; error?: string;
    opinions: Opinion[]; tools: unknown[]; result?: {plans: Plan[]}}[];
};

export type ProjectNavigation={open:()=>void};

export function PhotoProject({ref,update,photo, onEnter, onExit, scene, expanded = false}: {
  ref?:Ref<ProjectNavigation>; onExit?:()=>void;
  update?: Update; photo: string; onEnter: () => void; scene?: ReactNode; expanded?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(expanded);
  const panel=useRef<HTMLElement>(null);
  function enter(){
    setOpen(true);
    onEnter();
  }
  useImperativeHandle(ref,()=>({
    open(){
      enter();
      requestAnimationFrame(()=>{
        const el=panel.current;
        if(!el)return;
        if(matchMedia('(min-width:961px)').matches)el.scrollTop=0;
        else el.scrollIntoView({block:'start'});
      });
    },
  }));
  const [data, setData] = useState<Project | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [budget, setBudget] = useState(200000);
  const [reserve, setReserve] = useState(30000);
  const [days, setDays] = useState(30);
  const [chosen, setChosen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState('');
  const lock = useRef(false);
  const pending = useRef<{id: string; key: string} | null>(null);
  const base = '/api/photo-projects/' + photo;

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    fetch(base)
      .then(async r => {
        if (r.status === 404) return null;
        if (!r.ok) throw Error('无法读取照片决策档案');
        return r.json();
      })
      .then(p => {if (active) setData(p);})
      .catch(e => {if (active) setError(errorText(e));})
      .finally(() => {if (active) setLoading(false);});
    return () => {active = false;};
  }, [base, open]);

  useEffect(()=>{if(data)update?.({decision:data.done.includes('review') && !data.stale});},[data,update]);

  const active = data?.consultations.find((j) => j.status === 'running');
  const activeId = active?.id;
  useEffect(() => {
    if (!activeId) return;
    const c = new AbortController();
    const t = setInterval(() => {
      jsonRequest<Project>(base, {signal: c.signal})
        .then((next) => setData((old) => old && old.revision > next.revision ? old : next))
        .catch(e => {if (!c.signal.aborted) setError(errorText(e));});
    }, 1200);
    return () => {clearInterval(t); c.abort();};
  }, [activeId, base]);

  async function post(path: string, body: object = {}) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      setData(await postJson<Project>(base + path, body));
      setChosen(null);
      return true;
    } catch (e) {
      setError(errorText(e, '请求失败，可重试'));
      return false;
    } finally {
      setBusy(false); lock.current = false;
    }
  }

  const current = data?.consultations.at(-1);
  const proposed = current?.status === 'done' && current.revision === data?.revision ? current.result?.plans : data?.plans;

  async function execute() {
    if (!chosen || !data) return;
    if (!pending.current || pending.current.id !== chosen) pending.current = {id: chosen, key: requestId()};
    if (await post('/execute', {action_id: chosen, key: pending.current.key, revision: data.revision})) pending.current = null;
  }

  return <section ref={panel} className="photo-project">
    <div className="project-entry">
      <div className="project-entry-copy">
        <span className="project-entry-icon" aria-hidden="true"><ClipboardList size={20}/></span>
        <div>
          <h2>从现场证据，走向修缮决策</h2>
          <p className="muted">以当前照片已完成复核的证据建立教学档案，与四位专家比较方案，再由你确认下一步。</p>
        </div>
      </div>
      <button className="primary" onClick={() => {if(open){setOpen(false);onExit?.();}else enter();}}>
        {open ? '收起决策工作台' : '进入照片修缮决策'}<ArrowRight size={16} aria-hidden="true"/>
      </button>
    </div>

    {open && <div className="project-body">
      <Notice tone="plain">照片判断来自实际会勘。下方预算、工期与行动均为教学模拟；不会自动施工、修改原图或提交付费生成。</Notice>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}

      {loading ? <Loading>正在读取决策档案…</Loading> : !data ? <div className="stack-lg">
        {scene}
        <form className="project-create" onSubmit={e => {e.preventDefault(); void post('', {budget, reserve, deadline: days});}}>
          <h3>建立教学推演</h3>
          <p className="muted">请先完成至少一处选区的初审与复核，再以此照片的真实证据创建教学决策档案。</p>
          <div className="fields">
            <label className="field">教学预算（元）<input type="number" required min={0} max={10000000} value={budget} onChange={e => setBudget(+e.target.value)}/></label>
            <label className="field">应急储备（元）<input type="number" required min={0} max={budget} value={reserve} onChange={e => setReserve(+e.target.value)}/></label>
            <label className="field">教学工期（天）<input type="number" required min={1} max={365} value={days} onChange={e => setDays(+e.target.value)}/></label>
          </div>
          <div><button className="primary" disabled={busy}>使用当前照片与复核记录创建</button></div>
        </form>
      </div> : <>
        <div className="facts">
          <div><small>剩余教学资金</small><b>¥{(data.budget - data.spent).toLocaleString()}</b></div>
          <div><small>模拟进度</small><b>{data.day}<em>/ {data.deadline} 天</em></b></div>
          <div><small>应急储备</small><b>¥{data.reserve.toLocaleString()}</b></div>
          <div><small>已完成步骤</small><b>{data.done.length}</b></div>
        </div>

        <div className="project-constraint-bar">
          <button className="small" disabled={busy || !!active} onClick={() => {setBudget(data.budget); setReserve(data.reserve); setDays(data.deadline); setSaved(''); setError(''); setEditing(!editing);}}>
            {editing ? '取消编辑' : '编辑预算与工期'}
          </button>
          <span>总预算 ¥{data.budget.toLocaleString()} · 已支出 ¥{data.spent.toLocaleString()}</span>
          {active && <small>会商结束后可修改</small>}
          {saved && <Tag tone="ok"><span role="status">{saved}</span></Tag>}
        </div>

        {editing && <form className="project-create" onSubmit={async e => {
          e.preventDefault();
          if (await post('/constraints', {budget, reserve, deadline: days, revision: data.revision})) {
            setEditing(false);
            setSaved('已保存，方案已重新核算。已有会商保留为历史，可重新发起。');
          }
        }}>
          <h3>调整教学预算与工期</h3>
          <p className="muted">修改总额与上限，已支出 ¥{data.spent.toLocaleString()}、已用 {data.day} 天及已完成步骤保留。保存不会发起模型调用。</p>
          <div className="fields">
            <label className="field">总预算（元）<input type="number" required step={1} min={data.spent + reserve} max={10000000} value={budget} onChange={e => setBudget(+e.target.value)}/></label>
            <label className="field">应急储备（元）<input type="number" required step={1} min={0} max={Math.max(0, budget - data.spent)} value={reserve} onChange={e => setReserve(+e.target.value)}/></label>
            <label className="field">总工期（天）<input type="number" required step={1} min={Math.max(1, data.day)} max={365} value={days} onChange={e => setDays(+e.target.value)}/></label>
          </div>
          <div className="row">
            <button className="primary small" disabled={busy || !!active}>{busy ? '正在保存…' : '保存预算与工期'}</button>
            <button type="button" className="small" disabled={busy} onClick={() => {setEditing(false); setError('');}}>取消修改</button>
          </div>
        </form>}

        {data.stale && <Notice tone="warn" role="alert" action={<button className="small primary" disabled={busy || !!active} onClick={() => post('/sync')}>同步最新证据并重新决策</button>}>
          照片证据已更新，旧会商可能不再适用。
        </Notice>}

        <div className={scene ? 'model-decision-grid' : 'stack-lg'}>
          <div className="stack-lg">
            {scene}
            <Fold className="project-evidence" summary={`01 · 调查与证据档案（${data.evidence.length} 条）`}>
              <div className="stack">{data.evidence.map((e) => <article className="inset stack" key={e.id}>
                <div className="spread">
                  <a href={e.link}>{e.id} · {e.name} ↗</a>
                  <Tag tone={verdictTone(e.status)}>{e.status}</Tag>
                </div>
                <p>{e.judgment}</p>
                <small>{e.basis}</small>
                {e.carried_forward && <strong>沿用 V{e.source_version}，本轮未复核</strong>}
                {e.source_version && <div className="row">{e.images.map((source, index) =>
                  <a key={source.crop} href={source.crop} target="_blank" rel="noreferrer">
                    V{e.source_version} · {index ? '补拍' : '原图'}裁剪 ↗
                  </a>)}</div>}
              </article>)}</div>
            </Fold>
          </div>

          <aside className="stack">
            <div className="spread">
              <h3 className="row"><Users size={19} aria-hidden="true"/>02 · 四位专家会商</h3>
              <button className="small primary" disabled={busy || !!active || data.stale} onClick={() => post('/consultations')}>
                {active ? '专家会商中…' : '发起真实 AI 会商'}
              </button>
            </div>
            <p className="muted">勘察员 → 保护顾问 → 预算员 → 施工协调员。无密钥也可使用下方明确标注的规则方案。</p>
            {active && <Notice tone="info" role="status">{active.progress} · 最多两轮，保留各角色意见和工具核算记录。</Notice>}
            {current?.error && <Notice tone="danger" role="alert">{current.error} 可重新发起会商，已完成意见仍在历史中。</Notice>}
            {current && current.revision !== data.revision && <Notice tone="plain">以下会商属于旧局面 V{current.revision}，仅作历史参考。当前行动按最新规则核算，可重新会商。</Notice>}
            <div className="council-grid">
              {['勘察员', '保护顾问', '预算员', '施工协调员'].map(role => {
                const o = current?.opinions.filter((x) => x.role === role).at(-1);
                return <article className="council-card" key={role}>
                  <div className="spread"><h4>{role}</h4>{o && <Tag>{o.id}</Tag>}</div>
                  {o ? <>
                    <p>{o.short_rationale}</p>
                    {o.replies.map((r) => <small key={r.opinion_id}><b>{r.stance} {r.opinion_id}：</b>{r.comment}</small>)}
                    <div className="row">{o.evidence_ids.map((id: string) => <a className="mono" key={id} href={data.evidence.find((e) => e.id === id)?.link || '#'}>{id}</a>)}</div>
                    {o.questions.length > 0 && <small>待确认：{o.questions.join('；')}</small>}
                  </> : <p className="muted">尚无本轮有效意见</p>}
                </article>;
              })}
            </div>
          </aside>
        </div>

        <div className="stack">
          <div className="spread">
            <h3>03 · 比较方案，逐步决策</h3>
            <Tag tone={current?.status === 'done' && current.revision === data.revision ? 'info' : undefined}>
              {current?.status === 'done' && current.revision === data.revision ? 'AI 整合方案 · 已由程序核算' : '规则方案 · 预定义教学路线，不是实时 AI 意见'}
            </Tag>
          </div>
          <div className="project-plans">
            {proposed?.map((p) => <article className="project-plan-card" key={p.id}>
              <h4>{p.title}</h4>
              <p>{p.preview.action_ids.map((a: string) => data.actions[a]?.name || a).join(' → ') || '本路线已完成'}</p>
              <b>¥{p.preview.cost.toLocaleString()} · {p.preview.days} 天</b>
              <small style={{color: p.preview.legal ? 'var(--malachite)' : 'var(--cinnabar-ink)'}}>
                {p.preview.legal ? '符合当前教学预算与依赖约束' : p.preview.errors.join('；')}
              </small>
            </article>)}
          </div>

          <div className="project-actions">
            {Object.entries(data.actions).map(([id, a]) => <button
              key={id} aria-pressed={chosen === id}
              disabled={busy || !!active || data.stale || data.done.includes(id) || !data.action_checks?.[id]?.legal}
              title={data.action_checks?.[id]?.errors.join('；')}
              onClick={() => setChosen(id)}>
              <strong>{data.done.includes(id) ? '✓ ' : ''}{a.name}</strong>
              <small>¥{a.cost.toLocaleString()} · {a.days} 天</small>
            </button>)}
          </div>

          {chosen && <div className="decision-confirm">
            <b>确认下一步：{data.actions[chosen].name}</b>
            <p>{data.actions[chosen].effect}</p>
            <small>前置步骤：{data.actions[chosen].requires.map((a: string) => data.actions[a].name).join('、') || '无'}。确认后扣除教学预算并按顺序推进模拟工期。</small>
            <div><button className="primary" disabled={busy || !!active || data.stale} onClick={execute}>确认执行这一步模拟</button></div>
          </div>}

          {data.done.includes('review') && <Notice tone="ok">
            <span className="row"><CheckCircle2 size={18} aria-hidden="true"/>教学路线已完成：支出 ¥{data.spent.toLocaleString()}，用时 {data.day} 天。真实建筑风险仍需调查，本结果不是工程验收。</span>
          </Notice>}
        </div>

        <Fold summary="04 · 决策与会商历史">
          <div className="stack">
            {data.decisions.map((d, i: number) => <p className="inset" key={i}>
              {d.event || (d.action_id && data.actions[d.action_id]?.name)}
              {d.cost != null && ` · ¥${d.cost} / ${d.days}天`}
              {d.before && d.after && ` · 总预算 ¥${d.before.budget.toLocaleString()} → ¥${d.after.budget.toLocaleString()}；储备 ¥${d.before.reserve.toLocaleString()} → ¥${d.after.reserve.toLocaleString()}；工期 ${d.before.deadline} → ${d.after.deadline} 天`}
            </p>)}
            {data.consultations.map((j) => <Fold flat key={j.id} summary={`会商 ${j.id.slice(0, 8)} · ${j.status} · 局面 V${j.revision}`}>
              <pre>{JSON.stringify({opinions: j.opinions, tools: j.tools}, null, 2)}</pre>
            </Fold>)}
          </div>
        </Fold>

        <div><a href={'/?photo=' + photo + '&report=1'}>返回会勘报告，选择具体部位生成修复效果与 3D ↗</a></div>
      </>}
    </div>}
  </section>;
}
