import {ArrowRight, Cpu} from 'lucide-react';
import {yuan} from '../../lib/format';
import type {CompletionCheck, LocalReceipt} from './types';
import './localDiscussion.css';

/** A turn that returned text still has to pass the council's schema/evidence checks. */
export function LocalLog({receipt}:{receipt:LocalReceipt}) {
  const elapsed=receipt.turns.reduce((seconds,turn)=>seconds+(turn.seconds??0),0);
  return <details className="local-log">
    <summary>本机调用记录 · {receipt.turns.length} 次 · {elapsed.toFixed(1)} 秒</summary>
    <small>{receipt.model} · 同一文字模型分角色回答。时间含每次载入。已返回只表示收到文字。</small>
    <ol>
      {receipt.turns.map((turn,index)=><li key={index}>
        <span>{turn.role} · {turn.tool?'选择核算工具':'提交意见'}</span>
        <span>{turn.completed?'已返回':'中断'} {turn.seconds!==undefined && turn.seconds.toFixed(1)+' 秒'}</span>
      </li>)}
    </ol>
    <small>决策档案导出后，可核对每次输入和返回文字的摘要。</small>
  </details>;
}

type Props={
  available:boolean; routes?:CompletionCheck; receipt?:LocalReceipt; question?:string;
  onSurvey:()=>void; onCompare:()=>void;
};

export function LocalDiscussion({available,routes,receipt,question,onSurvey,onCompare}:Props) {
  return <section className="local-discussion" aria-label="本机模型与规则分工">
    {receipt ? <>
      {question && <blockquote><small>协调员追问</small><p>{question}</p></blockquote>}
      {routes?.status==='ready' && <table className="local-outcomes" aria-label="引擎核算的完工结果">
        <thead><tr><th scope="col">引擎候选</th><th scope="col">保留</th>
          <th scope="col">总工期</th><th scope="col">扣预留后</th></tr></thead>
        <tbody>{routes.options.map(({retained,day,available},i)=><tr key={i}>
          <th scope="row">R{i+1}</th><td>{retained} 件</td><td>{day} 天</td><td>{yuan(available)}</td>
        </tr>)}</tbody>
      </table>}
      <button className="primary" onClick={onCompare}>核对方案与费用<ArrowRight size={15} aria-hidden="true"/></button>
      <LocalLog receipt={receipt}/>
    </> : <>
      <b><Cpu size={16} aria-hidden="true"/>Qwen3-VL-2B · 本机文字推理</b>
      {routes?.status==='pending' && <p>先调查木构架。获取现场记录后，再讨论预算和原材取舍。</p>}
      {routes?.status==='pending' && <button onClick={onSurvey}>查看局部调查<ArrowRight size={15} aria-hidden="true"/></button>}
      {routes?.status==='finished' && <p>已经通过验收。可从决策档案查看已保存的意见。</p>}
      {routes?.status==='blocked' && <>
        <p role="status">{routes.gap===null?'按当前工期与顺序无法验收。':
          '要保留当前应急金，还差 '+yuan(routes.gap)+'。'}规则已查完全部顺序，未调用模型。</p>
        <button onClick={onCompare}>核对应急预留<ArrowRight size={15} aria-hidden="true"/></button>
      </>}
      {routes?.status==='ready' && <p>引擎核算 {routes.feasible} 种可行顺序。{routes.options.length>1
        ? '模型选取证据、调用预算工具并追问两案取舍。'
        : '只有一条候选。模型会另拟一案作对照，可能无法通过验收。'}</p>}
    </>}
    {!available && <small>此工作台未启用本机推理。已有记录可回看。</small>}
  </section>;
}
