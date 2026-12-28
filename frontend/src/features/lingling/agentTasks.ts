import type {dispatchAgent} from '../agents/bridge';

type Intent = Parameters<typeof dispatchAgent>[0];
type Kind = NonNullable<Intent['kind']>;
export type AgentChoice = Kind | 'choose';
export const taskShortcuts: {kind: Kind; label: string}[] = [
  {kind: 'model', label: '建模'},
  {kind: 'review', label: '复核'},
  {kind: 'survey', label: '会勘'},
  {kind: 'report', label: '报告'},
  {kind: 'advice', label: '修缮建议'},
];

const questions = /[?？]|吗|么|呢|谁|如何|怎样|能否|是否|可否|请问|哪里|哪个|哪些|多少|多久|为什么|什么意思|需要什么|流程|教程|步骤|原理|用途|区别|解释|介绍|讲讲|说说|假如|如果|例如|比如|示例|能不能|可不可以|是不是/;
const negative = /不要|别|不用|不想|不需|不必|不准|不许|取消|停止|禁止|暂缓|无需|勿|拒绝/;
const sensitive = /密钥|凭证|令牌|密码|口令|配对码|token|api[-_]?key|bearer|sk-[\w-]{8,}/;
const unsafe = /删除|清空|抹除|覆盖|替换原|授权|撤销|绕过|跳过|免审|审批|批准|采用|付费|扣费|付款|支付|外发|上传|发送|发给|发到|发往|转发|共享|公开|联网|云端|命令|脚本|powershell|cmd\.exe|shell|:\/\/|[a-z]:[\\/]|[;&|]/;
const recipient = /(?:让|请|找|交给|委托|指派|安排|派给|叫|用)(?:agent|灵灵|智能体)|^agent/;
const delegate = /(?:让|请|叫|找|交给|委托|安排|派给|用|指派|麻烦)(?:agent|智能体)|^agent(?:请|帮|替|给|为|做|执行|处理|接管)/;
const request = /^(?:请|麻烦|帮我|帮忙|给我|为我|替我|我要|我想|开始|进行|生成|导出|新建|创建|制作|整理|起草|拟定|写|输出|出一份|做|重新|对当前|给当前|根据|基于|派单|分派任务|建(?:一|个|斗|立|木|大|座|根|模$)|(?:复核|会勘)(?:当前|这|选区|照片|一次|一下|$))/;
const navigation = /打开|进入|前往|回到|切换|查看|定位|找(?:出|到)|看看/;

function component(q: string): Intent['component'] {
  if (/斗[拱栱]|铺作/.test(q)) return 'dougong';
  if (/立柱|柱子|木柱|柱身|柱础/.test(q)) return 'column';
  if (/大殿|殿堂|正殿|厅堂/.test(q)) return 'hall';
}

// Undefined means ordinary conversation. A blocked request must not fall through to chat or navigation.
export function agentRequest(text: string, choice?: AgentChoice, region?: number | null): {intent: Intent} | {error: string} | undefined {
  const notes = text.trim();
  const q = notes.normalize('NFKC').toLowerCase().replace(/[\s,。!~、]/g, '');
  const named = recipient.test(q);
  const directed = named || request.test(q.replace(/^灵灵/, ''));
  const topic = /建模|模型|复核|会勘|报告|修缮建议|修复建议|派单|分派|委托/.test(q);

  if ((choice || named || (topic && directed)) && (unsafe.test(q) || sensitive.test(q))) {
    return {error: '请移除凭证、外发或敏感操作。这里只能准备待确认的任务。'};
  }
  if (!choice && (questions.test(q) || (navigation.test(q) && !delegate.test(q)))) return;
  if (negative.test(q) && (choice || named || topic)) return {error: '未派单。需要委托时，请明确写出要做的事。'};
  if (!choice && !directed) return;

  const part = component(q);
  const report = /报告|会勘汇总/.test(q);
  const advice = /(?:修缮|修复|维护|保护)(?:的)?(?:建议|意见)/.test(q);
  const model = /建模|(?:生成|制作|做|建|绘制).*模型/.test(q)
    || (!!part && /建(?:立|造|个|一|出)|重建/.test(q));
  const kinds: Kind[] = [];
  if (model) kinds.push('model');
  if (/复核|核对选区/.test(q) && !report) kinds.push('review');
  if (advice) kinds.push('advice');
  if (report) kinds.push('report');
  if (/会勘(?!报告|记录|资料|结果|证据|结论|汇总)/.test(q) && !advice) kinds.push('survey');
  if (kinds.length > 1 && (!choice || choice === 'choose')) {
    return {error: '一次请先选一项任务，再核对选区和参数。'};
  }
  const kind = choice && choice !== 'choose' ? choice : kinds[0];
  if (!choice && !kind && !/交给agent|委托agent|派单|分派任务/.test(q)) {
    if (delegate.test(q)) return {error: '这项委托暂不支持。可以选择建模、复核、会勘、报告或修缮建议。'};
    return;
  }
  const areas = q.matchAll(/(?:r-?|选区(?:编号)?)(\d+)|(?:第)?(\d+)(?:号|个)选区/g);
  for (const area of areas) {
    if (Number(area[1] || area[2]) !== region) {
      return {error: '指定编号与当前选区不符。请在照片会勘中切换选区，再交给 Agent。'};
    }
  }
  return {intent: {
    source: 'lingling',
    ...(kind && {kind}),
    ...(part && (kind === 'model' || kind === 'advice') && {component: part}),
    ...(notes && {notes}),
  }};
}
