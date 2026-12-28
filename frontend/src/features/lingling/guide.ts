import {navigateTo, type Section} from '../../lib/router';
import {parts} from '../viewer/hall';
import {readScene, type Command, type LedgerRef} from './scene';

export const titles: Record<Section,string> = {
  agents:'Agent 协作中心', desk:'照片会勘', gallery:'三维展厅', case:'祈年殿案例', archive:'数字档案',
  tingyu:'听雨书院', settings:'设置', downloads:'下载客户端', workbench:'修缮工作台',
};

const routes: [Section, RegExp, string][] = [
  ['gallery',/三维展厅|3d\s*展厅|听雨轩|展厅/i,'/?viewer=sample'],
  ['tingyu',/听雨书院|书院|保护决策/,'/?scene=tingyu'],
  ['case',/祈年殿/,'/?story=qinian'],
  ['desk',/照片会勘|首页/,'/'],
  ['archive',/数字档案|档案馆/,'/?archive=1'],
  ['settings',/设置/,'/?settings=1'],
];

export function commands(section: Section): Command[] {
  const links = routes.filter(([id]) => id !== section).map(([id, match, href]) => ({
    label:'打开' + titles[id], match, run: () => navigateTo(href), result:'已切换到' + titles[id] + '。',
  }));
  return [...(readScene()?.commands ?? []), ...links];
}

export function resolve(input: string, items: Command[], previous: string[]) {
  const q = input.replace(/^(灵灵[，,！ ]*)?/, '').replace(/[。！!~\s]/g,'');
  if (/别|不|取消|禁止|如何|怎么|什么|为什么|解释|介绍|讲讲|原理|用途|区别|假如|如果|能否|会怎样|吗|[?？]|或者|还是|之后|然后|除非|分析|说说|比较|建议/.test(q)) return;
  if (/多少|几天|多久|是否|可否|好了没|报价|费用|造价|查询|查一?下|需要几/.test(q)) return;
  const exact = items.find(a => a.label === q);
  if (exact) return exact;
  if (!/^(请|帮我|麻烦|给我|带我|我想|我想要|看看|查看|看一下|找|定位|切换|打开|前往|进入|显示|去|跳到|回到|回|放大|缩小|恢复|揭|拆|掀|高亮|聚焦|执行|开始|进行|申请|那你帮我|那就)/.test(q)) return;
  let target = q;
  if (/它|那个|这个/.test(q) && /找|定位|看看|聚焦|高亮/.test(q)) {
    const name = previous.map(s => parts.find(([name]) => s.includes(name))?.[0]).find(Boolean);
    if (name) target = target.replace(/它|那个|这个/, name);
  }
  const matches = items.filter(a => a.match.test(target));
  // Only offer a write through the original confirmation dialog on an explicit action request.
  const action = matches.find(a => a.confirm);
  if (action) return matches.filter(a => a.confirm).length === 1 && /^(请)?(帮我|开始|执行|进行|申请|打开)/.test(q) ? action : undefined;
  const specific=matches.find(a=>a.label==='揭顶' || a.label==='独看斗拱');
  if (specific && matches.every(a => a===specific || a.label==='定位歇山屋顶' || a.label==='定位斗拱')) return specific;
  if (matches.length===2 && matches.some(a=>a.label==='放大')) return matches.find(a=>a.label.startsWith('定位'));
  if (matches.length === 1) return matches[0];
}

const notes: [RegExp, string][] = [
  [/漫步|走路|跑步|不动|招手|悬停|怎么找灵灵/, '灵灵默认在首页漫步，在工具页停靠。点「更多 → 灵灵漫步」切换。若之前拖动固定过她，到「助手选项」点「恢复全站漫步」。退出安静模式，最小化聊天，把鼠标移开并离开输入框。低性能模式、静止和系统减少动态也会让她停步。'],
  [/烟雨|画卷|背景|帧率|掉帧|画质|星夜|换天气/, '打开「设置 → 界面意境」，可以选风景、天气和 4K 超清画质。天气默认每秒 60 帧，展开「高级设置」可调帧率或跟随屏幕。画面静止时，先检查动态背景、低性能模式和系统的减少动态设置。'],
  [/你好|你是谁|灵灵在吗/, '修缮师好，我是灵灵。可以陪你读照片、找构件，或去听雨书院核对预算。'],
  [/斗拱|斗栱/, '斗拱是柱头或额枋上层层叠起的木构件。斗像小木座，栱像横托臂，一起承托出檐，把上部荷载传给柱子。在听雨轩说“帮我找到斗拱”，就能近看它的交搭。'],
  [/榫卯/, '榫是木件凸出的部分，卯是与它配合的孔槽。两者咬合后能限制木件相对移动。观察时可以先看接缝有没有张开。'],
  [/书院|修缮进度|预算|工期/, '听雨书院是一场保护决策推演。20 万元、30 天内，要综合考虑屋面、木构架和墙体。先核对证据与应急预留，再比较行动顺序和验收结果。'],
  [/祈年殿|误判/, '先独立观察 R-01，写下看得清和看不清的地方。再对照另一张照片和模型原话，检查它的判断能否被照片支持。'],
  [/揭顶|梁架|分解|展厅|听雨轩/, '听雨轩的「揭顶」能移开屋盖，方便从上方看梁架。「结构分解」会沿竖向拉开各层，适合观察柱网、铺作和屋盖的关系。'],
  [/三维|建模|修复预览/, '会勘后先复核选区证据，再推演修缮。图片编辑服务可以生成效果预览，确认版本后可到工作台核对建模输入。推测的背面不能作为施工依据。'],
  [/设置|密钥/, '在设置中找到文字会商，填写服务地址、模型和密钥。请不要把密钥粘贴到对话里。'],
  [/会勘|补拍|照片|档案|怎么开始/, '在照片会勘中选择 JPG、PNG 或静态 WebP，框选关注部位再开始观察。需要补拍时，在新图上重新圈定同一部位。稍后可从数字档案继续复核。'],
];

export function localAnswer(q:string, status:string) {
  if (/当前|现在|选中|进度|还剩|下一步|这个|预算/.test(q) && status.includes(' · ')) return status;
  return notes.find(([pattern]) => pattern.test(q))?.[1] ?? parts.find(([n]) => q.includes(n))?.[4] ??
    '本地手册里还没有这个问题的答案。可以问我如何会勘照片、查看斗拱，或试试下方的快捷操作。';
}

export type KnowledgeSource = {id:string; title:string; source:string; evidence?:string};
export type Turn = {role:'assistant'|'user'; content:string; source?:string; sources?:KnowledgeSource[]; sticker?:string; stopped?:boolean;
  ledger?: LedgerRef; receipt?:boolean};

/** The local reference is never serialized into a model request. */
export function historicalLabel(turn:Turn, current?:LedgerRef):string {
  if(!turn.ledger)return '';
  if(turn.ledger.session!==current?.session)return current?'其他书院档案':'书院历史记录';
  return turn.ledger.revision===current.revision?'':'历史记录 · 第 '+turn.ledger.revision+' 版';
}
type ReplyInfo = {local?:boolean; sources?:KnowledgeSource[]};

function request(mode:'chat'|'knowledge',history:Turn[],scene:string,signal:AbortSignal) {
  return fetch('/api/lingling/'+mode, {
    method:'POST', headers:{'Content-Type':'application/json'}, signal,
    body:JSON.stringify({knowledge:true,scene:scene.slice(0,900), history:history.filter(t=>!t.stopped && t.content).slice(-10)
      .map(({role,content})=>({role,content:content.slice(0,2000)}))}),
  });
}

function references(value:unknown):KnowledgeSource[] {
  if(!Array.isArray(value))return [];
  return value.filter(item=>item && typeof item.id==='string' &&
    typeof item.title==='string' && typeof item.source==='string').slice(0,3)
    .map(({id,title,source,evidence})=>({id,title,source,
      evidence:typeof evidence==='string'?evidence.slice(0,220):undefined}));
}

export async function queryHandbook(history:Turn[],scene:string,signal:AbortSignal) {
  // On a remote deployment the user's local-only preference must still
  // work without sending their question or history to the host.
  if(!['127.0.0.1','localhost','[::1]'].includes(location.hostname)) return null;
  // A subject change can be followed by a second, elliptical question.
  const questions=history.filter(t=>t.role==='user' && !t.stopped).slice(-3);
  const response=await request('knowledge',questions,scene,signal);
  if(!response.ok)throw Error('项目资料暂不可用。');
  const result=await response.json();
  return {answer:typeof result.answer==='string'?result.answer as string:'',sources:references(result.sources)};
}

export async function ask(history:Turn[], scene:string, signal:AbortSignal, append:(text:string)=>void):Promise<ReplyInfo> {
  const response = await request('chat',history,scene,signal);
  if (!response.ok || !response.body) throw Error('文字服务暂不可用。');
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const {value, done} = await stream.read();
      if (done) throw Error('回答传输中断。');
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw Error(event.error);
        if (event.done) return {local:event.local===true,sources:references(event.sources)};
        if (event.text) append(event.text);
      }
    }
  } finally { await stream.cancel().catch(()=>{}); }
}

// 可选语音适配层。未安装时不访问麦克风，不渲染无效控件。
export interface VoiceAdapter {
  listen(signal:AbortSignal): Promise<string>;
  speak(text:string, signal:AbortSignal, onMouth:(level:number)=>void): Promise<void>;
}
