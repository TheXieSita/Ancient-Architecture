import {useEffect, useState} from 'react';
import {Check, ChevronDown, ChevronRight, Info} from 'lucide-react';

export type Milestones = {editing:boolean; regionBusy:boolean; saved:boolean; reviewed:boolean; report:boolean; decision:boolean; repair:boolean; model:boolean; eligible:boolean};
export const initial:Milestones = {editing:false, regionBusy:false, saved:false, reviewed:false, report:false, decision:false, repair:false, model:false, eligible:false};
export type Update = (patch:Partial<Milestones>)=>void;

const labels=['上传','观察','选区','报告','决策','修复','3D'];
const hints=['选择现场照片，也可直接拖到取景框。','点击开始观察，或直接框选需要复核的细节。','在原图拖出矩形并命名，保存后可回看对应裁剪。','打开报告，核对最新复核与补拍记录。','按已复核的证据建立教学推演。','在观察卡中选择修复范围，核对费用后生成预览。','核对效果版本和参考图，确认费用后再建模。'];
const observationHints = {
  idle:hints[1],
  offline:'未配置视觉服务。可先框选细节，在本机检查清晰度并保存选区。',
  waiting:'正在等待观察结果，可框选或停止等待。',
  ready:'对照原图核实观察结果，再框选要复核的细节。',
  stopped:'已停止等待。可继续框选，重新观察会再次提交原图。',
  error:'观察未完成。可查看错误后重试，或直接框选细节。',
};
export function Workflow({state:s,phase,go,photo,observation}:{state:Milestones;phase:number;go:(step:number)=>string|undefined;photo:boolean;observation:keyof typeof observationHints}) {
  const [reason,setReason]=useState('');
  const [expanded,expand]=useState(false);
  useEffect(()=>setReason(''),[phase,observation,s.saved,s.editing,s.regionBusy,s.reviewed,s.eligible]);
  const canReview=s.saved&&!s.editing&&!s.regionBusy;
  const hint=(i:number)=>{
    if(i===1)return observationHints[observation];
    if(i===2){
      if(s.regionBusy)return '正在处理选区，请稍候。';
      if(canReview)return s.reviewed?'选区已保存。打开报告核对证据与复核意见。':'选区已保存。可查看报告、导出复拍单，或继续框选。';
      if(!s.editing)return '点「框选细节」，选出需要复核的部位。';
    }
    if(i===3&&!s.reviewed)return '报告会标明尚未观察的选区。可导出图文记录或现场复拍单。';
    return hints[i];
  };
  const done=[photo,observation==='ready',s.saved&&!s.editing,s.report,s.decision,s.repair,s.model];
  const enabled=[true,photo,photo,canReview,s.reviewed&&!s.editing,s.saved&&!s.editing,s.eligible&&!s.editing];
  const reasons=['','请先选择照片。','请先选择照片。','保存选区后可打开报告。','请先完成至少一处选区的初审与复核。','先保存一处选区，再从对应观察卡进入修复。','请先打开对应选区的修复预览，选择已经人工采用或已有建模任务的版本。'];
  function visit(i:number) {
    if(!enabled[i]){
      setReason(i>2&&s.editing?'请先保存或取消正在框选的选区。':s.regionBusy?'正在处理选区，请稍候。':reasons[i]);
      return;
    }
    const message=go(i);
    setReason(message||'');
    if(!message)expand(false);
  }
  const regionNext=s.regionBusy?'处理选区':s.editing?'保存选区':s.saved?'查看报告':'框选细节';
  const next=phase===1 ? {idle:'开始观察', offline:'框选细节', waiting:'等待回复', ready:'核对观察', stopped:'框选细节', error:'查看提示'}[observation]
    : ['选择照片','',regionNext,'核对报告','比较方案','核对预览','检查模型'][phase];
  return <div className="workflow" data-expanded={expanded}>
    <button type="button" className="workflow-toggle" aria-expanded={expanded} aria-controls="workflow-steps"
      onClick={()=>expand(!expanded)}>
      第 {phase+1} / {labels.length} 步 · {labels[phase]}<ChevronDown size={15} aria-hidden/>
      <span aria-hidden><i style={{width:((phase+1)/labels.length*100)+'%'}}/></span>
    </button>
    <div id="workflow-steps" className="workflow-track">
    <ol aria-label="会勘操作流程">{labels.map((label,i)=><li key={label} className={done[i]?'past':''}>
      <button type="button" className="bare" aria-current={i===phase?'step':undefined} title={enabled[i]?hint(i):reasons[i]} data-locked={!enabled[i]} onClick={()=>visit(i)}>
        <span>{done[i]?<Check size={15} aria-label="已完成"/>:'0'+(i+1)}</span>{label}
      </button>
    </li>)}</ol>
    <div className="workflow-next">{phase===2&&canReview
      ? <button type="button" className="small" onClick={()=>visit(3)}>{next}<ChevronRight size={15} aria-hidden/></button>
      : <>下一步<strong>{next}</strong></>}</div>
    </div>
    <p role="status" data-locked={!!reason}><Info aria-hidden size={16}/>{reason || hint(phase)}</p>
  </div>;
}
