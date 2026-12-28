import {yuan} from '../../lib/format';
import type {CompletionCheck, VisibleState, Workbench} from './types';

type Account = Pick<VisibleState, 'spent'|'remaining'|'reserve'|'revision'> & {surveyed?:boolean};
type Plan = Workbench['plans'][number];
export type TrialContext = {reserve?:number;planId?:string;needsAmount?:boolean};
export type Trial = TrialContext & {text:string};

// The search changes the reserve alone, not action costs, rain or deadlines.
// Its least expensive feasible outcome cannot be dominated by a costlier one.
// In a blocked state the server already reports the exact shortfall at reserve R.
export function reserveLimit(state:Account, routes:CompletionCheck):number|undefined {
  let limit:number;
  if (routes.status==='blocked' && routes.gap!=null) limit=state.reserve-routes.gap;
  else if (routes.status==='ready' && routes.options.length)
    limit=state.spent+state.remaining-Math.min(...routes.options.map(option=>option.spent));
  else return;
  if (Number.isSafeInteger(limit)&&limit>=0&&limit<=state.remaining)return limit;
}

// Accept complete amounts only. A truncated numeral such as "一万五" is ambiguous.
function amount(token:string):number|undefined {
  if (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(token))return Number(token.replaceAll(',',''));
  if (/^\d+(?:\.\d{1,4})?万$/.test(token)){
    const [whole,fraction='']=token.slice(0,-1).split('.');
    return Number(whole+fraction.padEnd(4,'0'));
  }
  if(token==='零')return 0;
  const units:Record<string,number>={十:10,百:100,千:1000};
  const digits='零一二三四五六七八九';
  const normalized=token.replaceAll('两','二').replace(/^十/,'一十');
  // In 十九万 the unit 万 applies to the whole leading group, not just 九.
  const group=normalized.match(/^([一二三四五六七八九])(十([一二三四五六七八九])?)?万/);
  const high=group?digits.indexOf(group[1])*(group[2]?10:1)+(group[3]?digits.indexOf(group[3]):0):0;
  const rest=normalized.slice(group?.[0].length??0);
  let result=high*10000, last=10000;
  const parts=rest.matchAll(/(零?)([一二三四五六七八九])(千|百|十)?/g);
  let end=0;
  for(const match of parts){
    if(match.index!==end)return;
    const [part,zero,digit,unit]=match;
    const place=unit?units[unit]:1;
    if(!end&&!group?zero:place>=last||Boolean(zero)!==(last>10*place))return;
    result+=digits.indexOf(digit)*place;
    last=place;
    end+=part.length;
  }
  return end===rest.length?result:undefined;
}

const limitQuestion=/(?:最多|最大|至多|顶多|上限).{0,8}(?:留|应急)|(?:预留|应急).{0,8}(?:最多|最大|至多|上限)|(?:可以|能)预?留多少/;
const moneyPattern=/[0-9零一二三四五六七八九十两百千万]+(?:[.,][0-9]+)*万?/g;
const zeroReserve=/(?:完全|一点也)?不(?:再)?预?留|(?:预留|应急金)(?:变|改|调|降)?(?:成|为|到|至)?零(?:元|块钱?)?(?:[,。?]|$)/;
const deltaPattern=/多预?留|少预?留|增加|减少|调高|调低|降低|提高|上调|下调|加上?|减去?|再预?留|[多少涨降]$/;
const otherChange=/(?:总?预算|支出|成本|费用|经费|造价|天数|余额)(?:如果|再)?(?:[涨降加减变]|增加|调[整高低])|预留不变|保持不变|原件|全部保|保住|工期|涨价|下雨|降雨/;

// Reject assumptions about another variable. For example, a change in total
// budget does not mean that the user wants to change the emergency reserve.
function request(q:string,card:boolean,prior?:TrialContext) {
  // A bare amount is meaningful immediately after we asked for clarification.
  const correction=prior?.needsAmount&&/^(?:我指的是|我是说|是)?[0-9零一二三四五六七八九十两百千万,.]+(?:元|块钱?)?[?。]?$/.test(q);
  const follow=correction||prior?.reserve!==undefined&&/^(?:那|如果|假如|改成|换成)*[0-9一二三四五六七八九十两]/.test(q);
  if(prior?.reserve!==undefined&&/^(?:那|所以)?(?:还?[差缺]多少|(?:预算)?缺口(?:是)?多少|还能剩多少|还余多少|够不够|够吗|能(?:验收|过)吗)(?:元|钱)?[?。]?$/.test(q))
    return {kind:'status' as const};
  if ((!card&&!follow&&!/预留|应急|[多少再能可]留|(?:如果|假如|不|可以)留/.test(q)) ||
      /执行|提交|应用|设置|帮我|帮忙|替我|确认|取消|不要|建议|应该|合适|推荐|要不要|打开|启动|采纳|(?:请|直接|立即)采用|[+\-负%]|[天日月年]|美元|美金|留下/.test(q) ||
      otherChange.test(q))return;
  const maximum=limitQuestion.test(q)||card&&/留多少|上限|最多|剩多少|结余/.test(q);
  const numbers=q.match(moneyPattern)??[];
  if(maximum)return numbers.length ? undefined : {kind:'limit' as const, extra:/多预?留|追加/.test(q)};
  if(!correction&&!/够|能否|能不|可不|能(?:通过|验收|过)|可以|可行|有解|还差|[差缺]多少|缺口|通过|试算|行吗|如果|假[如设]|要是|呢[?？]?$/.test(q))return;
  const zero=zeroReserve.test(q);
  if(zero&&(!numbers.length||numbers.length===1&&numbers[0]==='零'))return {kind:'amount' as const,value:0};
  if(card&&!numbers.length)return {kind:'status' as const};
  if(zero||numbers.length!==1)return;
  const token=numbers[0], start=q.indexOf(token);
  const before=q.slice(0,start), after=q.slice(start+token.length);
  if((!follow&&!/(?:预?留|应急(?:预算|资金|款|金)?|预留(?:金额|资金|款|金))[^,。?]{0,6}$/.test(before)) ||
     !/^(?:块(?:钱|(?=[,。?还够能可行会有呢]|$))|元|(?:作为?|用作|当作)?应急|够|还|能|可|行|会|有|呢|[差缺]多少|缺口|[,?。]|$)/.test(after))return;
  const value=amount(token);
  if(value===undefined&&/[万千百][1-9一二三四五六七八九两]$/.test(token))return {kind:'ambiguous' as const};
  if(value===undefined||!Number.isSafeInteger(value))return;
  // “少预留一元” is relative. “调低到一元” gives a target and must not be subtracted.
  const delta=/(?:到|至|成|为)$/.test(before)?undefined:before.match(deltaPattern)?.[0];
  if(delta)return {kind:'change' as const,value:/少|减|低|降|下调/.test(delta)?-value:value};
  return {kind:'amount' as const,value};
}

const planName=/保留优先|节用优先|(?:保留|节用)(?=方案|预案|计划|路线)|(?<![a-z])[a-z](?![a-z])/gi;
export function hasPlanReference(q:string) {
  // A standalone letter also covers “按路线 A” and “如果用 B”. Never
  // silently price a labelled choice as the cheapest global result.
  return !!q.match(planName)||/(?:方案|计划|预案|路线)[a-z0-9一二三四五甲乙丙丁]|(?:这个|该|这套)方案/i.test(q)
    || /方案/.test(q)&&/按|指定|预留|应急/.test(q)&&!/不限方案|不限定方案/.test(q);
}

// Letter labels come from the current card order, which consultations may change.
function selectPlan(q:string,plans:Plan[],priorId?:string):Plan|undefined {
  const refs=q.match(planName)??[];
  if(!refs.length) {
    if(hasPlanReference(q)&&!/(?:这个|该|这套)方案/.test(q))return;
    return plans.find(p=>p.id===priorId);
  }
  const matches=refs.map(ref=>ref.length===1?plans[ref.toUpperCase().charCodeAt(0)-65]:
    plans.find(p=>p.id===(ref.startsWith('保留')?'retain':'efficient')));
  if(matches.every(p=>p===matches[0]))return matches[0];
}

function planLimit(state:Account,plan:Plan):number|undefined {
  const {budget_gap:gap,preview:v}=plan;
  // A rejected preview stops at the first blocked action. Only the separate
  // full projection with the reserve lifted can price the rest of that plan.
  if(!v.legal&&gap&&gap.max_reserve===state.reserve-gap.needed&&
     gap.total_spent+gap.max_reserve===state.spent+state.remaining)return gap.max_reserve;
  if(v.legal&&v.acceptance?.passed&&!v.unknowns.length&&v.steps.length===v.action_ids.length&&
     v.remaining===state.remaining-v.cost)return v.remaining;
}

/** Read-only arithmetic on a committed search or one displayed plan. */
export function reserveTrial(q:string,state:Account,routes:CompletionCheck,previous?:number|TrialContext,plans:Plan[]=[]):Trial|undefined {
  const prior=typeof previous==='number'?{reserve:previous}:previous;
  const explicit=hasPlanReference(q);
  const inherit=prior?.planId&&!/全局|最省|所有路线|不限方案|不限定方案/.test(q);
  const intent=request(q,explicit,prior);
  if(!intent)return;
  const version='书院第 '+state.revision+' 版 · ';
  const plan=explicit||inherit?selectPlan(q,plans,prior?.planId):undefined;
  if((explicit||inherit)&&!plan)return {text:version+'请指定当前面板中的一个方案，再核算预留。实际预留未改动。'};
  const planId=plan?.id;
  if(intent.kind==='ambiguous')return {text:version+'金额有歧义，请输入完整金额，写明预留总额的元数或补全千、百等单位。实际预留未改动。',planId,needsAmount:true};
  const label=plan?'方案 '+String.fromCharCode(65+plans.indexOf(plan))+'「'+plan.title+'」 · ':'';
  const prefix=version+label+'只读试算，实际预留 '+yuan(state.reserve)+' 未改动。\n';
  if(routes.status==='pending'||state.surveyed===false)return {text:prefix+'需先完成局部调查，才能核算验收所需预算。'};
  if(routes.status==='finished')return {text:prefix+'当前已通过验收。'};
  const limit=plan?planLimit(state,plan):reserveLimit(state,routes);
  if(limit===undefined){
    const reason=plan?'该方案缺少能通过验收的完整预演，无法核定预留上限。':
      routes.status==='blocked'&&routes.gap===null?'即使不预留预算，也没有能通过验收的顺序。':'当前缺少完整的验收核算结果。';
    return {text:prefix+reason,planId};
  }
  const cap=state.spent+state.remaining;
  const basis='总预算 '+yuan(cap)+(plan?'，该方案全程总支出 ':'，满足验收的最低总支出 ')+yuan(cap-limit)+'，最多可预留 '+yuan(limit)+'。';
  const continuing=plan||intent.kind==='status'||/那|再|接着|上[次一]个?试算/.test(q);
  const base=prior?.reserve!==undefined&&!/当前|实际|现在/.test(q)&&continuing?prior.reserve:state.reserve;
  if(intent.kind==='limit'&&(!plan||intent.extra)){
    const extra=limit>=base?'还能多留 '+yuan(limit-base)+'。':'需先少留 '+yuan(base-limit)+' 才够。';
    return {text:prefix+basis+(intent.extra?extra:''),planId,reserve:prior?.reserve};
  }
  const delta=intent.kind==='change';
  const reserve=delta?base+intent.value:intent.kind==='amount'?intent.value:base;
  if(reserve<0||reserve>state.remaining)return {text:prefix+'试算预留应在 ¥0 到 '+yuan(state.remaining)+' 之间。',planId};
  const margin=limit-reserve;
  const result=margin<0?'满足验收还差 '+yuan(-margin)+'。':margin===0?'刚好够验收。':
    (plan?'该方案可验收，还余 ':'有可验收的顺序，最省路线还余 ')+yuan(margin)+'。';
  return {text:prefix+(delta?'从 '+yuan(base)+' 调至 ':'若预留 ')+yuan(reserve)+'，'+result+basis,reserve,planId};
}
