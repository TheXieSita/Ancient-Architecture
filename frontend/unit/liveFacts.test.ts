import {expect, test} from 'vitest';
import {readAccount, readBudget} from '../src/features/tingyu/liveFacts';
import {reserveLimit} from '../src/features/tingyu/reserveTrial';
import type {CompletionCheck, Workbench} from '../src/features/tingyu/types';

const state = Object.freeze({spent:15000, remaining:185000, reserve:55000, day:3, deadline:30, revision:4});
const ready:CompletionCheck = {status:'ready',feasible:2,outcomes:1,options:[
  {spent:145000,day:19,retained:8,rain_damage:false,count:2,actions:['protect','roof','timber_replace','wall'],available:0},
]};

test('只报已提交的余额、可用额、工期和版本',()=>{
  for (const q of ['现在应急预算预留多少？','我还剩多少钱','预算剩多少','目前已经花了多少','扣除预留后可用资金还有多少？']) {
    const report = readBudget(q,state,ready);
    for(const fact of ['第 4 版','预留 ¥55,000','已支出 ¥15,000','余额 ¥185,000','可用 ¥130,000'])expect(report).toContain(fact);
    expect(report).not.toContain('临时防护');
  }
  expect(readBudget('现在还剩几天？',state)).toContain('已用 3 天，期限 30 天，还剩 27 天');
});

test('路线信息取自同一版的搜索，调查前不提前给解，阻塞时区分预算和其他限制',()=>{
  const q='现在预算够不够验收？';
  const before=readBudget(q,state,{status:'pending'});
  expect(before).toContain('先完成局部调查');
  expect(before).not.toContain('145,000');
  const found=readBudget(q,state,ready);
  for(const fact of ['2 种顺序','¥145,000','共 19 天','临时防护'])expect(found).toContain(fact);
  const after=readBudget('现在还差多少钱才能验收？',{...state,reserve:55001,revision:5},{status:'blocked',gap:1});
  for(const fact of ['第 5 版','¥55,001','¥129,999','仍差 ¥1。'])expect(after).toContain(fact);
  expect(after).not.toContain('临时防护');
  expect(readBudget(q,state,{status:'blocked',gap:null})).toContain('没有能通过验收');
  expect(readBudget(q,state,{status:'finished'})).toContain('已经通过验收');
});

test('假设、外部费用、指定行动、旧账、与当前局面无关的提问不被截获',()=>{
  for(const q of ['改成3万还剩多少？','如果现在预留五万够不够？','上次还剩多少预算？','帮我留多少应急金合适',
      '现在模型收费多少？','现在执行临时防护多少钱','本局屋面处理还要几天','现在预算要怎么设置？','当前现场还有多少钱',
      '我现在还差几块砖','目前还差多少题','現在￥３００够不够','现在预算预留 123,456 元还有多少','当前进度','']) {
    expect(readBudget(q,state,ready),q).toBeUndefined();
  }
});

test('口语问余款、验收或缺口时读取相同的实时核算',()=>{
  for (const q of ['当前预算够验收吗？','预算还够吗','剩下的费用还够我通过验收吗？','本局资金够不够？']) {
    expect(readAccount(q,state,ready)?.text,q).toContain('有 2 种顺序');
    expect(readAccount(q,state,ready)?.trial).toBe(false);
  }
});

test('从已核对的最低支出或缺口推回同一预留上限，只试算不应用',()=>{
  const current=Object.freeze({...state,reserve:55001});
  const blocked={status:'blocked' as const,gap:1};
  expect(reserveLimit(current,blocked)).toBe(55000);
  expect(reserveLimit(state,{...ready,options:[{...ready.options[0],spent:170000},...ready.options]})).toBe(55000);
  expect(readAccount('要想不超预算，最多能留多少应急款？',current,blocked)?.text).toContain('最多可预留 ¥55,000');
  for(const q of ['那少留一块钱够吗？','如果预留五万五千元够吗','预留 5.5 万元呢？','预留５５，０００元能否验收？']){
    const answer=readAccount(q,current,blocked);
    expect(answer?.text,q).toContain('实际预留 ¥55,001 未改动');
    expect(answer?.text,q).toContain('刚好够验收');
    expect(answer?.reserve).toBe(55000);
  }
  expect(readAccount('那再多留一元呢？',current,blocked,55000)?.text).toContain('还差 ¥1');
  expect(readAccount('如果预留五万五千零一元够吗',state,ready)?.text).toContain('还差 ¥1');
  expect(readAccount('预留 5 万块钱够吗',current,blocked)?.text).toContain('还余 ¥5,000');
  expect(readAccount('最多能预留多少？',state,{status:'pending'})?.text).toContain('先完成局部调查');
  expect(readAccount('最多能预留多少？',state,{status:'blocked',gap:null})?.text).toContain('也没有能通过验收的顺序');
  expect(readAccount('最多能预留多少？',state,{status:'finished'})?.text).toContain('当前已通过验收');
});

test('试算拒绝含糊、过期、混合约束、单项报价和要求直接执行的问法',()=>{
  for(const q of ['帮我留五万','上次最多能留多少？','如果预留1,34元够吗','能预留-2万吗',
      '现场预留二万可以吗','预留五万或六万够吗','工期十天预留三万呢？','屋顶最多能留多少应急款？',
      '如果预留一半够吗','如果留两天够吗','调低预留一块砖够吗','假设预留3.01234万够吗？']){
    expect(readAccount(q,state,ready),q).toBeUndefined();
  }
});

test('区分相对增减、调至目标值、不预留和原账，不把其他版本当成本局',()=>{
  const current={...state,reserve:55001}, blocked={status:'blocked' as const,gap:1};
  const ask=(q:string,prior?:number)=>readAccount(q,current,blocked,prior);
  expect(ask('那多预留一元够吗？')?.reserve).toBe(55002);
  expect(ask('那再多预留一元呢？',55000)?.reserve).toBe(55001);
  expect(ask('如果预留比现在少一元，能验收吗？')?.reserve).toBe(55000);
  expect(ask('预留涨一元可行吗？')?.reserve).toBe(55002);
  expect(ask('当前局面预算够吗？')?.text).toContain('仍差 ¥1');
  expect(ask('预留减少到55000元够不够？')?.reserve).toBe(55000);
  expect(ask('把应急预留调低至五万元能验收吗')?.reserve).toBe(50000);
  expect(ask('现在不预留够不够验收？')?.reserve).toBe(0);
  expect(ask('最多还能多留多少应急金？')?.text).toContain('需先少留 ¥1');
  expect(ask('当前总预算是多少？')?.text).toContain('总预算 ¥200,000');
  for(const q of ['如果总预算减少一万元，预留不变，还够吗？','上一局的应急预留是多少？',
    '第2版预算够验收吗？','第一版预算够吗？','前一版预留多少应急金？','现在取消预留能验收吗？',
    '如果留五千块瓦够吗？','如果预留一万，费用再涨呢？','现在预算够买设备吗？']){
    expect(ask(q),q).toBeUndefined();
  }
});

test('口语金额须有确定含义，歧义只澄清，不作为下次试算的基数',()=>{
  for(const q of ['能不能留五万应急金','可不可以留5万元作为应急款？','预留五万块钱够吗']){
    expect(readAccount(q,state,ready)?.reserve,q).toBe(50000);
  }
  for(const q of ['如果预留五万五够吗','如果预留一万五够吗','现在预留一千五够吗？','预留5万5呢？']){
    const reply=readAccount(q,state,ready);
    expect(reply?.text,q).toContain('完整金额');
    expect(reply?.text).not.toMatch(/够验收|还差|还余|¥/);
    expect(reply?.reserve).toBeUndefined();
    expect(readAccount('五万五千元',state,ready,reply)?.reserve).toBe(55000);
  }
  expect(readAccount('五万五千元',state,ready)).toBeUndefined();
  expect(readAccount('预留十九万够吗',state,ready)?.text).toContain('¥0 到 ¥185,000');
});

const survey={
  ...state,surveyed:true,timber_fixed:false,replaced:0,evidence_ids:['e-survey'],
  evidence:[{id:'e-survey',region:'timber' as const,kind:'场景证据',title:'局部调查记录',
    text:'调查确认：统计的 10 件木构件中有 2 件局部受损，范围限于两处节点。本场景允许保留修补或局部替换。'}],
  acceptance:{passed:false,total:10,retained:10,checks:[],explanation:''},
};

test('木构件件数只取本版已公开的局部调查记录，处理后区分调查和现状',()=>{
  const q='局部调查后共有几件木构件受损？';
  for(const unavailable of [{surveyed:false},{evidence:[]},{evidence_ids:[]}]){
    const reply=readAccount(q,{...survey,...unavailable},ready);
    expect(reply?.text).toContain('局部调查');
    expect(reply?.text).not.toMatch(/10 件|2 件/);
  }
  for(const query of [q,'现在受损的木构件有多少件？','木构架有几件受损？']){
    expect(readAccount(query,survey,ready)?.text).toContain('10 件木构件中有 2 件局部受损');
  }
  const other={...survey,evidence:[{...survey.evidence[0],text:'统计的 12 件木构件中有 3 件受损。'}]};
  expect(readAccount(q,other,ready)?.text).toContain('12 件木构件中有 3 件受损');
  for(const replaced of [0,2]){
    const processed={...survey,revision:7,timber_fixed:true,replaced,acceptance:{...survey.acceptance,retained:10-replaced}};
    const current=readAccount('现在还有多少件木构件受损？',processed,ready)?.text;
    for(const fact of ['第 7 版','已处理','待处理 0 件','保留 '+(10-replaced)+' 件','替换 '+replaced+' 件'])expect(current).toContain(fact);
    expect(current).not.toContain('2 件局部受损');
    expect(readAccount(q,processed,ready)?.text).toContain('调查时');
  }
  for(const query of ['上次调查有几件木构件受损？','局部调查要多少钱','受损木构件替换多少钱','执行木构件修补要多少预算']){
    expect(readAccount(query,survey,ready),query).toBeUndefined();
  }
});

function preset(id:string,title:string,limit:number,reserve:number=state.reserve):Workbench['plans'][number] {
  const legal=limit>=reserve;
  return {id,title,description:'',impact:'',
    preview:{legal,status:legal?'可执行':'非法',action_ids:['wall'],steps:legal?[{id:'wall',cost:state.remaining-limit,days:4,status:'已检查'}]:[],
      remaining:legal?limit:state.remaining,cost:legal?state.remaining-limit:0,days:4,end_day:7,unknowns:[],errors:[],
      acceptance:legal?{...survey.acceptance,passed:true}:null},
    budget_gap:legal?undefined:{needed:reserve-limit,total_spent:200000-limit,total_days:7,max_reserve:limit}};
}
const presets=[preset('retain','保留优先',30000),preset('efficient','节用优先',50000)];

test('缺口、能过和独立字母按当前面板卡片判断，不能误用全局最省路线',()=>{
  const ask=(q:string)=>readAccount(q,survey,ready,undefined,presets);
  expect(ask('方案A差多少钱')?.text).toContain('还差 ¥25,000');
  expect(ask('方案 B 的预算缺口是多少？')?.text).toContain('还差 ¥5,000');
  expect(ask('方案B预留55000能过吗')?.text).toContain('还差 ¥5,000');
  for(const name of ['计划A如果','预案 Ａ','按路线a','选A','我选A','如果用A','只考虑A','如果采用A']){
    const reply=ask(name+'预留三万元能验收吗？');
    expect(reply?.planId,name).toBe('retain');
    expect(reply?.text,name).toContain('刚好够验收');
  }
  expect(ask('用 B，预留55000元够吗？')?.text).toContain('还差 ¥5,000');
  expect(ask('按路线C预留55000元能过吗？')?.text).toContain('一个方案');
  for(const q of ['建议选计划A吗，预留五万元能过吗？','帮我应用预案B，预留三万能过吗？','计划A的报价差多少钱？',
    '推荐方案B吗，预算够吗？','启动方案A预算够吗？','计划B单价差多少？']){
    expect(ask(q),q).toBeUndefined();
  }
});

test('问指定方案按整条预演核算，不用受阻小计或其他顺序的最低支出',()=>{
  const ask=(q:string)=>readAccount(q,survey,ready,undefined,presets);
  for(const [name,limit,gap] of [['方案A','30,000','25,000'],['保留优先方案','30,000','25,000'],
    ['方案 Ｂ','50,000','5,000'],['b方案','50,000','5,000'],['节用优先','50,000','5,000']]){
    for(const query of [name+'能留多少钱？','预留55000元，按'+name+'够吗？',name+'现在预算够吗？']){
      const answer=ask(query);
      expect(answer?.text,query).toContain('最多可预留 ¥'+limit);
      expect(answer?.text,query).toContain('还差 ¥'+gap);
      expect(answer?.text).not.toContain('刚好够验收');
    }
  }
  const legal=preset('efficient','节用优先',42000,25000);
  const check=readAccount('方案A能留多少钱？',{...survey,reserve:25000},ready,undefined,[legal]);
  expect(check?.text).toContain('最多可预留 ¥42,000');
  expect(check?.text).toContain('还余 ¥17,000');
  expect(readAccount('方案A最多能留多少？',survey,{status:'pending'},undefined,presets)?.text).toContain('先完成局部调查');
  const incomplete={...presets[0],budget_gap:undefined};
  expect(readAccount('方案A最多能留多少？',survey,ready,undefined,[incomplete])?.text).not.toContain('最多可预留');
});

test('连续追问既沿用试算金额也沿用指定方案，明说全局时重新查搜索结果',()=>{
  const ask=(q:string,previous?:{reserve?:number;planId?:string})=>readAccount(q,survey,ready,previous,presets);
  const global=ask('预留四万元够吗？');
  const first=ask('那方案 A 呢？',global);
  expect(first?.text).toContain('还差 ¥10,000');
  expect(ask('还差多少钱？',first)?.text).toContain('还差 ¥10,000');
  const second=ask('那方案B呢？',first);
  expect(second?.text).toContain('还余 ¥10,000');
  const more=ask('那再多留一万元呢？',second);
  expect(more?.text).toContain('刚好够验收');
  expect(more?.reserve).toBe(50000);
  expect(ask('那预留三万元呢？',first)?.text).toContain('刚好够验收');
  const unclear=ask('那留五万五应急金够吗？',first);
  expect(ask('30000元',unclear)?.text).toContain('刚好够验收');
  expect(ask('全局最多能预留多少？',more)?.text).toContain('最多可预留 ¥55,000');
  expect(ask('预算剩多少',first)?.text).toContain('余额 ¥185,000');
  for(const q of ['方案A和B预留55000元够吗？','预留55000元，按方案C够吗？','按保留优先和节用优先预留5万够吗？',
    '按方案甲预留五万元够吗？','按方案A（节用优先）预留5万够吗']){
    const reply=ask(q,first);
    expect(reply?.text,q).toContain('一个方案');
    expect(reply?.text).not.toMatch(/最多可预留|刚好够验收/);
  }
  for(const q of ['上一局方案A预留5万够吗？','执行方案B预留5万够吗？','方案A工期10天预留三万呢？','方案B预留5万或6万够吗？']){
    expect(ask(q),q).toBeUndefined();
  }
});
