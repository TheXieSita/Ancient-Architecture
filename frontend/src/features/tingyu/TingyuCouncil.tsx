import {ArrowUpRight, LoaderCircle} from 'lucide-react';
import {AnimatedBackground} from '../../ui/primitives/animated-background';
import {ROLE_HINTS, ROLE_ICONS, ROLE_NAMES} from './constants';
import {LocalDiscussion} from './LocalDiscussion';
import type {ActiveJob, CompletionCheck, DiscussionMode, LocalReceipt, Opinion} from './types';

export function TingyuCouncil({
  mode,
  setMode,
  busy,
  disabled,
  finished,
  job,
  opinions,
  localAvailable,
  routes,
  receipt,
  onSurvey,
  onCompare,
  onDiscuss,
  onCancel,
  onOpenEvidence,
  evidenceLabel,
}: {
  mode: DiscussionMode;
  setMode: (m: DiscussionMode) => void;
  busy: string;
  disabled: boolean;
  finished: boolean;
  job: ActiveJob | null;
  opinions?: Opinion[];
  localAvailable: boolean;
  routes?: CompletionCheck;
  receipt?: LocalReceipt;
  onSurvey: () => void;
  onCompare: () => void;
  onDiscuss: () => void;
  onCancel: () => void;
  onOpenEvidence: (id: string) => void;
  evidenceLabel: (id: string) => string;
}) {
  const modes:DiscussionMode[]=localAvailable || mode==='local' ? ['demo','local','ai'] : ['demo','ai'];
  const label={demo:'示例演示',ai:modes.length===3?'服务端 AI':'AI 会商',local:'本机会商'};
  const canStart=mode!=='local'||(localAvailable&&routes?.status==='ready');
  return <aside className="sheet">
    <div className="sheet-head">
      <h2><span className="step-no">02</span>专家会商</h2>
      <small>4 位角色</small>
    </div>
    <div className="sheet-body stack">
      <div className="mode-switch council-mode" role="group" aria-label="会商方式">
        <AnimatedBackground value={mode} className="school-choice">{modes.map(id =>
          <button key={id} data-id={id} className={id===mode?'on':''} aria-pressed={id===mode}
            disabled={!!busy} onClick={()=>{if (id!==mode) setMode(id);}}>{label[id]}</button>
        )}</AnimatedBackground>
      </div>
      {mode==='local'
        ? <LocalDiscussion available={localAvailable} routes={routes} receipt={receipt}
            question={opinions?.at(-1)?.questions?.[0]} onSurvey={onSurvey} onCompare={onCompare}/>
        : <small>{mode === 'demo' ? '预设教学内容，非实时 AI。仅覆盖两条示例路线。'
          : '使用已配置的模型服务，可能产生费用。意见和引用须通过程序校验。'}</small>}

      <div className="stack">
        {busy && <div className="loading council-progress"><LoaderCircle size={15} className="spin" aria-hidden="true"/>
          <span aria-live="polite">{job?.mode==='local'&&job.calls?'第 '+job.calls+' 次 · ':''}{job?.progress || busy}</span>
          {job?.mode==='local' && <span role="timer">已用 {job.elapsed??0} 秒</span>}</div>}
        {canStart && !job && <button className={mode==='local' && opinions?'quiet block':'primary block'}
          disabled={disabled || finished} onClick={onDiscuss}>
          {mode==='local'?(opinions?'重新在本机会商':'发起本机会商'):(opinions ? '重新会商' : '发起专家会商')}
        </button>}
        {job && (
          <button className="small quiet block" onClick={onCancel}>停止本次会商</button>
        )}
        {canStart && <small className="tingyu-centered-note">{opinions ? '会商完成 · 待用户选择' :
          mode==='local'?'仅处理书院局面 · 最长 100 秒 · 不自动执行':'最多两轮 · 专家只建议，行动由你确认'}</small>}
      </div>
      <div className="expert-list">
        {ROLE_NAMES.map((role, i) => {
          const Icon = ROLE_ICONS[i];
          const o = opinions?.filter((x) => x.role === role).at(-1);
          return <article className="expert-card" key={role}>
            <div className="expert-top">
              <span className="expert-avatar" aria-hidden="true"><Icon size={17}/></span>
              <b>{role}</b>
              <small>{o ? '已完成' : busy && job?.role === role ? '分析中' : '待会商'}</small>
            </div>
            {o ? <div className="opinion">
              <p>{o.findings.join(' ')}</p>
              {mode==='local' && i<3 && o.questions?.map((q,j)=><p key={j} className="local-question">追问 · {q}</p>)}
              {mode === 'ai' && <small>专家建议 · 新增推测待验证，现场事实以证据为准</small>}
              {o.replies?.map((r, idx) => <div className="reply-note" key={idx}>
                <b>{r.stance} · {opinions?.find((x) => x.id === r.opinion_id)?.role || r.opinion_id}</b>
                <span>{r.comment}</span>
              </div>)}
              {o.objections?.map((v, idx) => <p className="objection" key={idx}>△ {v}</p>)}
              <div className="citations">
                {o.evidence_ids.map(id => <button key={id} data-evidence-id={id} onClick={() => onOpenEvidence(id)}>{evidenceLabel(id)}<ArrowUpRight size={11} aria-hidden="true"/></button>)}
              </div>
            </div> : <small>{ROLE_HINTS[i]}</small>}
          </article>;
        })}
      </div>

    </div>
  </aside>;
}
