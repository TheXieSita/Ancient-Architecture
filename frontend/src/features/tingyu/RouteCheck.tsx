import {useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {yuan} from '../../lib/format';
import {ACTION_NAMES} from './constants';
import type {Action,CompletionCheck,PlanCheck} from './types';
import './routeCheck.css';

export function PlanVerdict({check}:{check:PlanCheck}) {
  if(check.result==='alternative')
    return <p className="route-note">有另一条可验收的顺序，{[
      check.savings>0?'节省 '+yuan(check.savings):'费用不增',
      check.days>0?'缩短 '+check.days+' 天':'工期不增',
      check.extra>0?'多保留 '+check.extra+' 件':'保留件数不减',
    ].join('，')}。可在下方核对。</p>;
  if(check.result==='incomplete')return <p className="route-note">尚不足以通过验收，仍需满足{check.missing.join('、')}。</p>;
  if(check.result==='frontier')return <p className="route-note">按当前规则可通过验收。没有其他顺序能在四项都不变差的同时改善其中一项。</p>;
  return null;
}

type Props={check:CompletionCheck;disabled?:boolean;preview?:(id:Action['id'])=>void;opened?:boolean};

export function RouteCheck({check,disabled,preview,opened=false}:Props){
  const [open,toggle]=useState(opened);
  if(check.status==='finished')return <p className="route-note">当前已通过教学验收。可回看行动，比较不同顺序。</p>;
  if(check.status==='pending')return <p className="route-note">完成局部调查后，可在这里比较所有能通过验收的行动顺序。</p>;
  if(check.status==='blocked')return <p role="status" className="route-note warning">
    {check.gap===null?'按当前工期和行动规则，已无可验收的后续顺序。':
      '按现有预留，最省的可验收顺序还差 '+yuan(check.gap)+'。'}可回到历史节点重新推演。
  </p>;
  if(check.status!=='ready')return null;
  const {feasible,outcomes,options}=check;
  return <details className="route-check" open={open} onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>
      <b>核对全部可行顺序</b><span>{feasible} 种顺序 · {outcomes} 种结果</span><ChevronDown aria-hidden="true" size={17}/>
    </summary>
    {open&&<div className="route-body">
      <p>在当前应急预留下，逐步核算到验收。比较总支出、总天数、原件保留量和雨损，剔除四项均不占优且至少一项更差的结果。同一结果列举一种顺序。</p>
      <div className="route-paths">{options.map(row=><article key={row.actions.join('-')}>
        <div className="route-numbers"><b>保留 {row.retained} 件</b><span>共 {row.day} 天</span><b>总支出 {yuan(row.spent)}</b></div>
        <p>{row.actions.map(id=>ACTION_NAMES[id]).join(' → ')}</p>
        <small>{row.rain_damage?'有雨损':'避开雨损'} · 扣除预留后可用 {yuan(row.available)} · 同结果 {row.count} 种</small>
        {preview&&<button className="small" type="button" disabled={disabled}
          onClick={()=>preview(row.actions[0])}>核对首步 · {ACTION_NAMES[row.actions[0]]}</button>}
      </article>)}</div>
      <p>按教学规则推演，尚未执行。保留件数仅供比较，不衡量文物价值。</p>
    </div>}
  </details>;
}
