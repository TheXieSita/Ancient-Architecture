import {Fragment} from 'react';
import {ChevronRight, ShieldCheck} from 'lucide-react';
import {money, yuan} from '../../lib/format';
import {Fold} from '../../ui/kit';
import {PlanVerdict, RouteCheck} from './RouteCheck';
import type {Action, Workbench} from './types';

type Plan = Workbench['plans'][number];
type Context = {
  data: Workbench;
  disabled: boolean;
  confirm: (action:Action)=>void;
};

function PlanNumbers({plan, reserve}:{plan:Plan; reserve:number}) {
  const {preview:v,budget_gap:gap}=plan;
  const partial=!v.legal && v.steps.length<v.action_ids.length;
  if(gap)return <>
    <div className="plan-numbers budget-gap">
      <div><small>全程总支出</small><b>{yuan(gap.total_spent)}</b></div>
      <div><small>总工期</small><b>{gap.total_days}<em>天</em></b></div>
      <div><small>预留缺口</small><b>{yuan(gap.needed)}</b></div>
    </div>
    <p className="plan-clarification">仅在副本中去掉预留限制，按原顺序算到验收。最多可留 {yuan(gap.max_reserve)}，未更改本局预留。</p>
    {partial && <p className="plan-partial">受阻前小计 · 已算 {v.steps.length}/{v.action_ids.length} 步，{yuan(v.cost)}，{v.days} 天。</p>}
  </>;
  return <div className="plan-numbers">
    <div><small>{partial?'受阻前小计':v.legal?'预计后续费用':'公开报价合计'}</small><b>{yuan(v.cost)}</b></div>
    <div><small>{partial?'已算用时':'预计用时'}</small><b>{v.days}<em>天</em></b></div>
    <div>{partial
      ? <><small>已算步数</small><b>{v.steps.length}/{v.action_ids.length}</b></>
      : plan.origin && v.acceptance?.passed
        ? <><small>扣预留后可用</small><b>{yuan(v.remaining-reserve)}</b></>
        : <><small>{v.legal?'预计结余':'报价后余额'}</small><b>{yuan(v.remaining)}</b></>}</div>
  </div>;
}

function PlanCard({data,plan,index,disabled,confirm}:Context & {plan:Plan;index:number}) {
  const s=data.session.state;
  const {preview:v,origin}=plan;
  const next=data.actions.find(a=>a.id===v.action_ids[0]);
  const rejected=origin==='model'&&!v.acceptance?.passed;
  const checked=v.steps.length;
  const partial=!v.legal&&checked<v.action_ids.length;
  const action=(id:string)=>data.actions.find(a=>a.id===id);
  return <article className="plan">
    <div className="plan-title">
      <span className="plan-letter">{String.fromCharCode(65+index)}</span>
      <h3>{plan.title}</h3>
      <span className={'plan-status'+(!v.legal?' invalid':'')}>{v.legal?v.status:plan.budget_gap?'预留不足':'不可执行'}</span>
    </div>
    {origin && <strong className="local-source">{origin==='engine'
      ? '引擎候选 · 模型选择讨论顺序'
      : rejected?'模型拟定的对照未达验收条件':'模型另拟对照 · 引擎已核算'}</strong>}
    <p className="muted">{origin && v.acceptance?.passed
      ? '预计共支出 ¥'+money(s.spent+v.cost)+'，总工期 '+v.end_day+' 天，保留 '+v.acceptance.retained+' 件原材。'
      : plan.description}</p>
    <PlanNumbers plan={plan} reserve={s.reserve}/>
    <div className="sequence">
      {v.action_ids.map((id,j)=><Fragment key={id+'-'+j}>
        {j>0&&<ChevronRight size={13} aria-hidden/>}
        <span data-blocked={partial&&j===checked} data-pending={partial&&j>checked}>
          {partial&&j===checked?'受阻 · ':partial&&j>checked?'未算 · ':''}{action(id)?.name||id}
        </span>
      </Fragment>)}
    </div>
    {v.legal&&<p className="row tingyu-plan-impact"><ShieldCheck size={15} aria-hidden/>{origin
      ? '费用与工期由引擎预演，实际行动逐步确认。':plan.impact}</p>}
    {v.unknowns.map((u,j)=><p className="retake" key={j}>待确认 · {u}</p>)}
    {v.errors.map((e,j)=><p className="region-failure" key={j}>{e}</p>)}
    {v.steps.length>0&&<Fold flat summary="前置条件与逐项检查">
      <div className="stack">{v.steps.map((step,j)=><p key={j} className="tingyu-step-line">
        <b>{action(step.id)?.name} · {step.status}</b><br/>
        <span>{yuan(step.cost)} · {step.days} 天</span><br/>
        <span className="muted">{action(step.id)?.prerequisites.join('；')||'无额外前置条件'}</span>
      </p>)}</div>
    </Fold>}
    {plan.constraint_check&&<PlanVerdict check={plan.constraint_check}/>}
    <div className="plan-foot">
      <button className={index===0?'primary block':'block'} disabled={disabled||rejected||!v.legal||!next?.legal}
        onClick={()=>next&&confirm(next)}>
        {!v.legal?'当前条件下不可执行':rejected?'仅供核对':next?'确认下一步 · '+next.name:'方案已完成'}
      </button>
    </div>
  </article>;
}

export function PlanComparison({plans,...props}:Context & {plans:Plan[]}) {
  const {data,disabled,confirm}=props;
  const check=data.route_check;
  const prioritize=check?.status==='blocked'||(check?.status==='ready'&&plans.every(p=>!p.preview.legal));
  const options=check&&<RouteCheck key={data.session.state.revision} check={check}
    opened={prioritize} disabled={disabled} preview={id=>{
      const next=data.actions.find(a=>a.id===id);
      if(next?.legal)confirm(next);
    }}/>;
  return <>
    {prioritize&&options}
    <div className="plan-grid">
      {plans.map((plan,index)=><PlanCard key={plan.id} plan={plan} index={index} {...props}/>)}
    </div>
    {!prioritize&&options}
  </>;
}
