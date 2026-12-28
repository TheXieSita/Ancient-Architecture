import {ArrowUpRight, Check, Download, GitBranch} from 'lucide-react';
import {money, pad2} from '../../lib/format';
import {Fold, Notice} from '../../ui/kit';
import {displayValue, STATE_LABELS} from './constants';
import {LocalLog} from './LocalDiscussion';
import type {Session, SessionSummary} from './types';

export function TingyuHistory({
  sid,
  session,
  sessions,
  replay,
  setReplay,
  busy,
  onExport,
  onBranch,
  onSwitchSession,
  onOpenEvidence,
  evidenceLabel,
}: {
  sid: string;
  session: Session;
  sessions: SessionSummary[];
  replay: number;
  setReplay: (n: number) => void;
  busy: string;
  onExport: () => void;
  onBranch: (index: number) => void;
  onSwitchSession: (id: string) => void;
  onOpenEvidence: (id: string) => void;
  evidenceLabel: (id: string) => string;
}) {
  const selected = replay > 0 ? session.records[replay - 1] : undefined;
  const snapshot = selected?.state ?? session.initial_state;
  const changes = selected?.changes ? Object.entries(selected.changes) : [];

  return <section key="history" className="sheet panel-flip">
    <div className="sheet-head">
      <h2>决策回放与分支</h2>
      <button className="small" onClick={onExport}><Download size={14} aria-hidden="true"/>导出本局记录</button>
    </div>
    <div className="sheet-body stack-lg">
      <p className="muted">回放读取保存的快照与会商记录，不重新调用模型。选择节点可保留原局并创建独立分支。</p>
      <div className="archive-grid">
        <div className="timeline-list">
          <button className={replay === 0 ? 'selected' : ''} onClick={() => setReplay(0)}>
            <span className="num">00</span>
            <div><b>初始现场</b><br/><small>预算 ¥200,000 · 第 0 天</small></div>
          </button>
          {session.records.map((r) => <button className={replay === r.index ? 'selected' : ''} key={r.index} onClick={() => setReplay(r.index)}>
            <span className="num">{pad2(r.index)}</span>
            <div className="timeline-copy"><b>{r.name}</b><br/><small>¥{money(r.cost)} · {r.days} 天 · 第 {r.state.day} 天</small></div>
            <Check size={14} aria-hidden="true"/>
          </button>)}
        </div>

        <div className="replay-detail">
          <small>保存快照 · 第 {replay} 个记录节点</small>
          <h3>{replay === 0 ? '一切选择，从这里开始' : selected?.name}</h3>
          <div className="facts">
            <div><small>剩余预算</small><b>¥{money(200000 - (snapshot?.spent || 0))}</b></div>
            <div><small>已用工期</small><b>{snapshot?.day || 0}<em>天</em></b></div>
            <div><small>原木构件保留</small><b>{10 - (snapshot?.replaced || 0)}<em>/ 10</em></b></div>
          </div>
          {replay > 0 && <>
            <p>{selected?.impact}</p>
            {selected?.events?.map((e) => <Notice tone="info" key={e.id}>{e.message}</Notice>)}
            <Fold flat summary="查看状态变化">
              <ul className="tingyu-change-list">{changes.map(([key, v]) =>
                <li key={key}>{STATE_LABELS[key] || key}：{displayValue(v.before)} → {displayValue(v.after)}</li>)}</ul>
            </Fold>
          </>}
          <div><button className="primary" disabled={!!busy} onClick={() => onBranch(replay)}><GitBranch size={15} aria-hidden="true"/>从此处重新决策</button></div>
        </div>
      </div>

      <div className="stack">
        <h3>已保存的会商记录</h3>
        {session.consultations.length === 0
          ? <p className="muted">还没有会商记录。你也可以直接依据规则操作。</p>
          : session.consultations.map((c, i) => <Fold key={i} summary={`${c.label || 'AI 会商'} · 局面版本 ${c.revision} · ${c.status}`}>
            <div className="saved-council">
              {c.error && <p className="region-failure">{c.error}</p>}
              {c.local_receipt && <LocalLog receipt={c.local_receipt}/>}
              {c.opinions?.map((o) => <article key={o.id}>
                <h4>{o.role}</h4>
                <p>{o.findings.join(' ')}</p>
                {c.mode==='local' && o.questions?.map((q,j)=><p key={j} className="local-question">追问 · {q}</p>)}
                {o.objections?.map((v, j) => <p className="objection" key={j}>分歧：{v}</p>)}
                {o.replies?.map((r, j) => <small key={j}>{r.stance} · {c.opinions.find((x) => x.id === r.opinion_id)?.role}：{r.comment}</small>)}
                <div className="citations">{o.evidence_ids?.map(id => <button key={id} data-evidence-id={id} onClick={() => onOpenEvidence(id)}>{evidenceLabel(id)}</button>)}</div>
              </article>)}
              {c.tools?.map(({result}, j) => result && 'cost' in result &&
                <p className="saved-tool" key={j}>{!result.legal && result.steps.length < result.action_ids.length ? '受阻前小计' : '程序核算'}　¥{money(result.cost)} · {result.days} 天 · {result.legal ? result.status : '未通过'}{result.errors.length ? ' · ' + result.errors.join('；') : ''}</p>)}
            </div>
          </Fold>)}
      </div>

      <div className="stack">
        <h3>本地项目与分支比较</h3>
        <div className="session-list">
          {sessions.map((t) => <button key={t.id} disabled={!!busy} onClick={() => onSwitchSession(t.id)}>
            <GitBranch size={15} aria-hidden="true"/>
            <span className="timeline-copy"><b>{t.id === sid ? '当前项目' : t.parent ? '分支项目' : '原始项目'} · {t.id.slice(0, 6)}</b><br/><small>支出 ¥{money(t.spent)} · {t.day} 天</small></span>
            <ArrowUpRight size={14} aria-hidden="true"/>
          </button>)}
        </div>
      </div>
    </div>
  </section>;
}
