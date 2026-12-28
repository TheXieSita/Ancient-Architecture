import {yuan} from '../../lib/format';
import {ACTION_NAMES} from './constants';
import type {CompletionCheck, VisibleState, Workbench} from './types';
import {hasPlanReference, reserveTrial, type TrialContext} from './reserveTrial';

type Account = Pick<VisibleState, 'spent'|'remaining'|'reserve'|'day'|'deadline'|'revision'>;
type Facts = Account & Partial<Pick<VisibleState,'surveyed'|'evidence'|'evidence_ids'|'timber_fixed'|'replaced'|'acceptance'>>;

// Both the automatic receipt and a follow-up must use the same committed account.
export function budgetReceipt(state:Account, routes?:CompletionCheck):string {
  const available=state.remaining-state.reserve;
  const funds=available>=0?'可用 '+yuan(available):'余额比预留少 '+yuan(-available);
  const detail=routes?.status==='ready'?'有 '+routes.feasible+' 种顺序可以验收。':
    routes?.status==='blocked'?outcome(routes):'';
  return '书院第 '+state.revision+' 版 · 应急预留 '+yuan(state.reserve)+'，'+funds+'。'+
    '已用 '+state.day+'/'+state.deadline+' 天。'+detail;
}

// A local lookup only. A hypothetical, quote or edit must not look like a current balance.
const hypothetical = /增加|降低|减少|设置|取消|不要|预留成|改[为成动到]|调[到成整高低]|执行|确认|帮我[留存]|重新|假[设如]|如果|要是|若是|建议|应该|合适|上限|下限|最多能留/;
const unrelated = /(?:上|(?<![当目])前)(?:[一1个]?[局轮版次]|个项目)|第[0-9零一二三四五六七八九十两百]+[版局轮]|昨天|刚才|以前|之前|历史|收费|模型|服务|接口|真实|施工|现场|怎么|如何|为什么|哪[儿里]|对比|区别|撤销|去掉|减半|翻倍|加倍/;
const quote = /修补|屋[面顶]|临时防护|调查|木构|处理墙|墙体|替换|挡雨|修墙|价格|报价|询价|造价|基础费|单价|材料|单项|人工|块砖|哪[个条套]方案/;
const userValue = /[0-9零一二三四五六七八九十两百千]+万|[0-9零一二三四五六七八九十两百千][0-9,.]*[元块]|[¥$]|不(?:再)?预?留|(?:多|少)预?留|预留.{0,5}[0-9零一二三四五六七八九十两百千]/;
const outsideBudget = /买|购置|采购|设备|换瓦|折扣|折价|涨价|借款|利息|运费|报销|奖金|保住|原件|预留不变/;
const context = /当前|目前|这[次局轮会儿]|本[局轮次]|现[在有]|已经|还[有能差剩]|剩[余下]|(?:预算|资金|经费)[剩余]|我的|截至|实际预留|应急[金预]|预留[金款]|扣除预留|余额|已用|已花|已支出|书院/;
const inquiry = /多少|多长|几个|几天|几[元块]|多久|余[额款]|查[看询]|看一下|看看|几种|几条|够|可用|能不能|还差|有解|可行|能验收|能否通过|能过/;
const feasibility = /够|能否|能不能|可行|有解|能过|差多少|差几[元块]|缺口|还差/;

function outcome(routes:CompletionCheck):string {
  switch(routes.status) {
    case 'pending':
      return '需先完成局部调查，再核算能否通过验收。';
    case 'finished':
      return '当前已经通过验收。';
    case 'blocked':
      return routes.gap==null?'当前条件下没有能通过验收的顺序。':'满足验收的最省路线仍差 '+yuan(routes.gap)+'。';
    case 'ready': {
      const best=routes.options.reduce<typeof routes.options[number]|undefined>(
        (a,b)=>!a||b.spent<a.spent?b:a,undefined);
      const total='按已应用的限制，有 '+routes.feasible+' 种顺序可以验收。';
      if(!best?.actions.length)return total;
      return total+'最低总支出 '+yuan(best.spent)+'，共 '+best.day+' 天。可先核对「'+ACTION_NAMES[best.actions[0]]+'」。';
    }
  }
}

// Read the committed revision only. Pending inputs are deliberately absent from this API.
export function readBudget(question:string, state:Account, routes?:CompletionCheck):string|undefined {
  if (!question.trim() || question.length>140) return;
  const q=question.normalize('NFKC').replace(/\s+/g,'');
  const aboutCost=/预算|余款|经费|资金|费用|剩[下余]的?钱/.test(q)&&feasibility.test(q);
  if(hasPlanReference(q)||!(context.test(q)||aboutCost)||!inquiry.test(q)||[hypothetical,unrelated,quote,userValue,outsideBudget].some(re=>re.test(q)))return;
  const schedule=/工期|天数|第几天|[还已用]了?几天|还[能有剩].{0,3}天/.test(q);
  const amounts=aboutCost||/预[留算]|应急|机动|余[额款]|结余|资金|经费|花了|花掉|已花|[还已](?:能|有|剩|用|差).{0,5}[元钱块]|支出|剩多少钱/.test(q);
  const options=/验收|顺序|路线|有解|无解|可行方案/.test(q)
    || (amounts && feasibility.test(q));
  if(!amounts&&!schedule&&!options)return;
  const lines:string[]=[];
  if (amounts||options) {
    if(/总预算|初始预算|全部预算/.test(q))lines.push('总预算 '+yuan(state.spent+state.remaining)+'。');
    const available=state.remaining-state.reserve;
    lines.push('应急预留 '+yuan(state.reserve)+'。已支出 '+yuan(state.spent)+'，余额 '+yuan(state.remaining)+'。');
    lines.push(available>=0?'扣除预留后可用 '+yuan(available)+'。':'余额比预留少 '+yuan(-available)+'。');
  }
  if(schedule)lines.push('已用 '+state.day+' 天，期限 '+state.deadline+' 天，还剩 '+Math.max(0,state.deadline-state.day)+' 天。');
  if(options&&routes)lines.push(outcome(routes));
  return '书院第 '+state.revision+' 版 · '+lines.join('')+'\n只读取已生效的决策记录。';
}

function timberFacts(q:string,state:Facts):string|undefined {
  if(!/木构|木件|木料/.test(q)||!/几件|多少|件数|受损范围|受损情况/.test(q)||
     !/受损|损坏|破损|损伤|木构件|木件/.test(q)||
     /钱|元|费用|工期|几天|预算|预留|报价|成本|单价|价格|方案|执行|帮我|假设|假如|如果|要是|(?:能|可以|会)保?留|要替换|要修补/.test(q))return;
  const prefix='书院第 '+state.revision+' 版 · ';
  const record=state.evidence?.find(e=>e.id==='e-survey'&&e.region==='timber');
  if(!state.surveyed)return prefix+'木构件受损范围尚未查明，需先完成局部调查。';
  if(!state.evidence_ids?.includes('e-survey')||!record)
    return prefix+'当前还没有可核对的局部调查记录，无法确认木构件受损件数。';
  // The visible record contains the survey count. Neither replacements nor
  // the number of unresolved regions measures original damage.
  const finding=record.text.split('。')[0]+'。';
  if(!state.timber_fixed)return prefix+finding+'木构件问题尚未处理。';
  const count=state.acceptance?'原木构件保留 '+state.acceptance.retained+' 件，已替换 '+state.replaced+' 件。':'';
  return prefix+'木构件问题已处理，当前待处理 0 件。'+count+(/调查|当时/.test(q)?'调查时的记录为「'+finding+'」':'');
}

export function readAccount(question:string,state:Facts,routes?:CompletionCheck,previous?:number|TrialContext,
                            plans?:Workbench['plans']):(TrialContext & {text:string;trial:boolean})|undefined {
  if(question.length>140)return;
  const q=question.normalize('NFKC').replace(/\s+/g,'');
  if(unrelated.test(q)||outsideBudget.test(q))return;
  const timber=timberFacts(q,state);
  if(timber)return {text:timber,trial:false};
  if(quote.test(q))return;
  const trial=routes&&reserveTrial(q,state,routes,previous,plans);
  if(trial)return {...trial,trial:true};
  const text=readBudget(q,state,routes);
  if(text)return {text,trial:false};
}
