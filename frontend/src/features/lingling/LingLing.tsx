import {createPortal} from 'react-dom';
import {useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode} from 'react';
import {ArrowUp, Bell, BellOff, BookOpen, Check, ChevronRight, Copy, Ellipsis, Expand, EyeOff, Footprints, MessageCircle, Minus, RotateCcw, Shrink, Square, Trash2, Workflow, X} from 'lucide-react';
import type {Section} from '../../lib/router';
import {ask, commands, historicalLabel, localAnswer, queryHandbook, resolve, titles, type Turn} from './guide';
import {currentWorkspace, dispatchAgent, useAgentAvailable} from '../agents/bridge';
import {agentRequest, taskShortcuts, type AgentChoice} from './agentTasks';
import {useScene, type Command, type LedgerRef} from './scene';
import {Portrait, Sticker, previewArt} from './Portrait';
import {motionSheet} from './CelMotion';
import {useMotionAllowed, usePanelMotion} from './motion';
import {useRoaming} from './roaming';
import {useHoverChat} from './hoverChat';
import './roaming.css';
import './lingling.css';
import './hoverChat.css';

type Position = {x:number;y:number};
type Placement = 'auto'|'dock'|'roam';
type Preferences = {hidden:boolean;quiet:boolean;offline:boolean;position?:Position;placement:Placement};
const storageKey = 'gujian.lingling.v1';
const ledgerChanged = 'lingling-ledger-changed';
function preferences():Preferences {
  const defaults:Preferences = {hidden:false,quiet:false,offline:true,placement:'auto'};
  try {
    // The previous release saved walk:false even before a first interaction.
    // Keep manual pins, quiet/hidden choices and explicit walking across upgrades.
    const {walk,...saved}=JSON.parse(localStorage.getItem(storageKey) || '{}');
    return {...defaults,placement:walk?'roam':'auto',...saved};
  }
  catch {return defaults;}
}
// 正片开始后再利用空闲带宽。角色仍在片尾挂载，避免占用预热和播放的绘制时间。
export function prepareAssistant() {
  const prefs=preferences();
  if(prefs.hidden)return;
  const still=new Image();
  still.src=previewArt;
  if(prefs.quiet||prefs.position||prefs.placement==='dock'||
     (navigator as Navigator & {connection?:{saveData:boolean}}).connection?.saveData)return;
  const sheet=new Image();
  sheet.fetchPriority='low';
  sheet.src=motionSheet;
}
function clamp({x,y}:Position) {
  const large=innerWidth>720 && innerHeight>490;
  const bar=document.querySelector('.sidebar-nav')?.getBoundingClientRect();
  const floor=bar && bar.top>0 && bar.bottom>=innerHeight-1 ? bar.top : innerHeight;
  return {x:Math.max(5,Math.min(innerWidth-(large?146:72),x)),y:Math.max(5,Math.min(floor-(large?212:100),y))};
}
const welcome:Record<Section,string> = {
  agents:'在这里可以分派任务、核对结果，也可以让我帮你准备工单。',
  desk:'修缮师好，我是灵灵。今天从一张照片开始，还是先去听雨轩看看斗拱？',
  gallery:'抬头看看檐下。想看斗拱怎样交搭，还是揭开屋顶看梁架？',
  tingyu:'书院里有三处需要关注。我们可以先核对预算和工期，再选一项行动。',
  case:'先看照片，再看模型怎么说。试着分开记录你能确认的和仍有疑问的地方。',
  archive:'要继续上次的会勘吗？从档案里找到照片，就能回到当时的观察记录。',
  settings:'文字会商、照片观察和建模分别配置。请把密钥留在设置里。',
  downloads:'这里可以选择适合设备的客户端。也可以继续在网页里会勘。',
  workbench:'先核对生成输入与已复核的证据。模型没拍到的背面需要谨慎判断。',
};
function Icon({label,children,onClick}:{label:string;children:ReactNode;onClick:()=>void}) {
  return <button type="button" className="ll-icon" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}
function Answer({turn,ledger,compact=false}:{turn:Turn;ledger?:LedgerRef;compact?:boolean}) {
  const [copied,setCopied]=useState('');
  const history=historicalLabel(turn,ledger);
  return <div className={'ll-turn '+turn.role}>
    {turn.source && <small>{history?history+' · ':''}{history && turn.source==='工作台实况'?'书院账目':turn.source}</small>}
    {!compact && turn.sticker && <Sticker id={turn.sticker}/>}
    <div className="ll-text">{turn.content.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g).map((part,i)=>
      part.startsWith('**') && part.endsWith('**') ? <b key={i}>{part.slice(2,-2)}</b> :
      part.startsWith('\x60') && part.endsWith('\x60') ? <code key={i}>{part.slice(1,-1)}</code> : part)}</div>
    {!!turn.sources?.length && <details className="ll-sources" onToggle={e=>{
      if(e.currentTarget.open)e.currentTarget.scrollIntoView({block:'nearest'});
    }}>
      <summary><BookOpen size={13}/>查阅资料 · {turn.sources.length}<ChevronRight size={13}/></summary>
      {turn.sources.map(({id,title,source,evidence})=><div key={id}>
        <b>{title}</b><small>{source}</small>
        {evidence && !turn.content.includes(evidence) && <p>{evidence}</p>}
      </div>)}
    </details>}
    {!compact && turn.role==='assistant' && turn.content && <div className="ll-tools">
      <Icon label="复制回答" onClick={async()=>{
        try {await navigator.clipboard.writeText(history?history+'\n'+turn.content:turn.content); setCopied('已复制');}
        catch {setCopied('请选中文字复制');}
        setTimeout(()=>setCopied(''),1800);
      }}>{copied==='已复制'?<Check/>:<Copy/>}</Icon>{copied}
    </div>}
  </div>;
}

export default function LingLing({section,motionSlot}:{section:Section;motionSlot:HTMLDivElement|null}) {
  const scene = useScene();
  const agentAvailable = useAgentAvailable();
  const [dispatchNote, setDispatchNote] = useState('');
  const [prefs,save]=useState(preferences);
  const [menu,options]=useState(false);
  const wasOpen=useRef(false);
  const motion=useMotionAllowed(prefs.quiet);
  const {dock,card,open,closing,wide,showArt,show,expand}=usePanelMotion(motion);
  const [confirmClear,clearPrompt]=useState(false);
  const [turns,update]=useState<Turn[]>([]);
  const [draft,edit]=useState(''), [busy,loading]=useState(false);
  const [mood,react]=useState('hello');
  const [leaving,leave]=useState('');
  const ledger=scene?.ledger;
  const origin=ledger?{session:ledger.session,revision:ledger.revision}:undefined;
  const previousLedger=useRef<typeof ledger>(undefined);
  const [panel,setPanel]=useState<Position>();
  const [bubble,hint]=useState('');
  const pending=useRef<AbortController|null>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const log=useRef<HTMLDivElement>(null);
  const drag=useRef<{x:number;y:number;left:number;top:number;moved:boolean}|null>(null);
  const status=scene?.status || titles[section];
  const [dragging,dragTo]=useState<Position>();
  const [summoned, setSummoned] = useState(false);
  useEffect(() => setSummoned(false), [section]);
  const focusMode = section === 'agents' && !summoned;
  const pin=dragging||(focusMode ? undefined : prefs.position);
  // 默认在首页的留白处散步。进入会勘或展厅时让出操作区，手动漫步仍跨页生效。
  const autoWalk=prefs.placement==='auto'&&motion&&section==='desk'&&!scene?.draft;
  const roaming=!focusMode&&!pin&&!prefs.hidden&&(autoWalk||prefs.placement==='roam');
  const docked=prefs.hidden||(!pin&&!roaming);
  const walking=motion&&roaming;
  const launchFrom=useRef<DOMRect|null>(null);
  const actionLabel=docked?(motion?'开启灵灵漫步':'移到工作台'):'停靠灵灵';
  const full=motion || (section==='desk' && !scene?.draft);
  const peek=useHoverChat(dock,!open&&!closing&&!dragging&&!prefs.hidden&&!prefs.quiet,busy||!!draft||!!leaving,motion);
  useRoaming(dock,section,roaming,walking,open||closing||busy||!!bubble||!!peek.position);
  useLayoutEffect(()=>{
    const start=launchFrom.current;
    launchFrom.current=null;
    const el=dock.current;
    if(!el||!start||!motion||open||closing)return;
    const end=el.getBoundingClientRect();
    const x=start.left-end.left+(start.width-end.width)/2;
    const y=start.top-end.top+(start.height-end.height)/2;
    const jump=el.animate([
      {transform:'translate('+x+'px,'+y+'px) scale(.65)',opacity:.65},
      {transform:'translate('+x*.38+'px,'+(y*.38-24)+'px) scale(.86)',offset:.52},
      {transform:'none',opacity:1}
    ],{duration:425,easing:'cubic-bezier(.22,.68,.3,1)'});
    return ()=>jump.cancel();
  },[docked,motion,open,closing,dock]);
  const actions=commands(section);
  const last=turns.at(-1);
  const mode=busy ? (last?.content?'talk':'think') : draft?'listen':mood;
  const shortcuts: string[] = section==='gallery' ?
    (status.startsWith('灰瓦屋') ? ['正面视角','俯视图','恢复视角'] : ['定位斗拱','揭顶','结构分解','恢复视角']) :
    section==='tingyu' ? ['当前进度','现在预算够不够验收？','查看木构架',...(scene?.commands.filter(c=>c.confirm).slice(0,2).map(c=>c.label)||[])] :
    section==='case'?['如何复核误判？','打开数字档案','打开三维展厅']:
    ['怎么开始会勘？','打开三维展厅','打开听雨书院'];
  const recent=turns.filter(t=>t.role==='user'&&!historicalLabel(t,ledger)).slice(-3).reverse().map(t=>t.content);
  const suggestions=last?.source==='智能问答' && !busy && !historicalLabel(last,ledger) ?
    actions.filter(a=>last.content.includes('**'+a.label+'**') && !shortcuts.includes(a.label)).slice(0,1) : [];
  if (section==='gallery') {
    const target=resolve('帮我找到它',actions,[...recent,status]);
    if(target && target.label!=='定位斗拱') shortcuts.unshift(target.label);
  }
  useLayoutEffect(()=>{
    try {
      localStorage.setItem(storageKey,JSON.stringify(prefs));
      window.dispatchEvent(new Event('gujian-preference-change'));
    } catch {/* session only */}
  },[prefs]);
  useEffect(()=>{
    function resize(){setPanel(undefined);save(p=>p.position?{...p,position:clamp(p.position)}:p);}
    resize();
    window.addEventListener('resize',resize);
    return ()=>{window.removeEventListener('resize',resize);pending.current?.abort();};
  },[]);
  useEffect(()=>{
    const timer=setTimeout(()=>react('idle'),3000);
    return ()=>clearTimeout(timer);
  },[mood]);
  useEffect(()=>{
    if (!bubble) return;
    const timer=setTimeout(()=>hint(''),3800);
    return ()=>clearTimeout(timer);
  },[bubble]);
  useEffect(()=>{
    if(open && innerWidth>660) input.current?.focus({preventScroll:true});
    if(!open && wasOpen.current)dock.current?.querySelector('button')?.focus({preventScroll:true});
    wasOpen.current=open;
  },[open,dock]);
  useEffect(()=>{
    if(menu) card.current?.querySelector<HTMLElement>('.ll-menu button')?.focus({preventScroll:true});
    function escape(e:KeyboardEvent){
      if(!open||e.key!=='Escape'||document.querySelector('dialog[open]'))return;
      if(menu){options(false);card.current?.querySelector<HTMLElement>('[aria-label="助手选项"]')?.focus({preventScroll:true});}
      else if(wide)expand(false); else show(false);
    }
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[open,wide,menu,card,expand,show]);
  useEffect(()=>{
    const element=log.current;
    if(element) element.scrollTop=element.scrollHeight;
  },[turns,open,peek.position]);
  useEffect(()=>{
    const prior=previousLedger.current;
    previousLedger.current=ledger;
    if(prior && pending.current && (prior.session!==ledger?.session || prior.revision!==ledger.revision)){
      pending.current.abort(ledgerChanged);
      update(old=>{
        const tail=old.at(-1);
        if(tail?.role!=='assistant'||tail.ledger?.session!==prior.session||tail.ledger.revision!==prior.revision)return old;
        return [...old.slice(0,-1),{...tail,content:tail.content||'书院档案已更新，已停止生成。',source:'已停止',stopped:true}];
      });
    }
    if(!ledger||!prior||prior.session!==ledger.session||ledger.revision<=prior.revision)return;
    const {session,revision,passed,receipt}=ledger;
    const action=ledger.steps>prior.steps;
    if(action){hint(passed?'书院通过验收啦！':'行动已记录');react('joy');}
    if(pending.current&&!pending.current.signal.aborted)return;
    const content=(passed?'书院通过验收啦！':action?'行动已记入书院档案。':'')+receipt;
    update(old=>{
      // Coalesce consecutive automatic receipts, never replace a reply to a question.
      const tail=old.at(-1);
      const keep=tail?.receipt && tail.ledger?.session===session?old.slice(0,-1):old;
      return [...keep.slice(-39),{role:'assistant',content,source:'工作台反馈',sticker:passed?'16':'22',
        ledger:{session,revision},receipt:true}];
    });
  },[ledger]);
  useEffect(()=>leave(''),[section]);

  function relocate(placement:Placement,close=false) {
    setSummoned(placement === "roam");
    peek.close();
    if(!open)launchFrom.current=dock.current?.getBoundingClientRect()||null;
    save(p=>({...p,position:undefined,hidden:false,placement}));
    setPanel(undefined);
    if(close){options(false);show(false);}
  }
  function dragStart(e:PointerEvent<HTMLElement>){
    if(e.button!==0 || (open && (wide || innerWidth<=720 || (e.target as Element).closest('button'))))return;
    if(!open)peek.close();
    const {left,top}=e.currentTarget.closest('.ll')!.getBoundingClientRect();
    drag.current={left,top,x:e.clientX,y:e.clientY,moved:false};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent<HTMLElement>){
    const d=drag.current;
    if(!d||!e.currentTarget.hasPointerCapture(e.pointerId))return;
    const x=e.clientX-d.x,y=e.clientY-d.y;
    if(Math.hypot(x,y)<5 && !d.moved)return;
    d.moved=true;
    if(open){
      const {width,height}=e.currentTarget.closest('.ll')!.getBoundingClientRect();
      setPanel({x:Math.max(5,Math.min(innerWidth-width-5,d.left+x)),y:Math.max(5,Math.min(innerHeight-height-5,d.top+y))});
      return;
    }
    if(prefs.hidden)return;
    dragTo(clamp({x:d.left+x,y:d.top+y}));
  }
  function drop(e:PointerEvent<HTMLElement>) {
    const d=drag.current;
    if(!d?.moved||prefs.hidden)return;
    dragTo(undefined);
    const mast=document.querySelector('.mast')?.getBoundingClientRect();
    const nav=document.querySelector('.sidebar-nav')?.getBoundingClientRect();
    if((mast&&e.clientY<=mast.bottom)||(nav&&nav.bottom>=innerHeight-1&&e.clientY>=nav.top)){
      relocate('dock');return;
    }
    const position=clamp({x:d.left+e.clientX-d.x,y:d.top+e.clientY-d.y});
    save(p=>({...p,position}));
  }
  function perform(action:Command, history:Turn[]){
    try {
      const address=location.href;
      action.run();
      if(action.label.startsWith('打开') && address===location.href && section==='settings'){
        update([...history,{role:'assistant',content:'请先处理设置页的未保存修改。',source:'工作台反馈'}]);
        show(false);
        return;
      }
      update([...history,{role:'assistant',content:action.result,source:'工作台反馈',
        ledger:origin,
        sticker:action.confirm?'11':action.label.startsWith('定位')?'08':'22'}]);
      expand(false);
      react('joy');
      if(action.confirm || innerWidth<760) {peek.close();show(false);hint(action.result);}
    } catch {
      react('oops');
      update([...history,{role:'assistant',content:'没有执行成功，请等当前页面载入后重试。',source:'工作台反馈',ledger:origin,sticker:'18'}]);
    }
  }

  // Never add tasks or rejected instructions to turns. Later AI chat includes the recent turns.
  function handoff(text: string, choice?: AgentChoice) {
    const match = agentRequest(text, choice, currentWorkspace()?.target.region);
    if (!match) return false;
    if ('error' in match) setDispatchNote(match.error);
    else if (!agentAvailable) setDispatchNote('当前工作台未连接 Agent 协作。请在本机工作台打开，委托没有发出。');
    else {
      setDispatchNote('');
      options(false);
      edit('');
      peek.close();
      // The modal takes over immediately. Do not leave a hidden closing animation
      // blocking the next hover if the user dismisses the handoff straight away.
      show(false, true);
      dispatchAgent(match.intent);
    }
    return true;
  }
  function taskButton(compact = false) {
    return <button type="button" className="ll-delegate" disabled={busy || !!leaving} aria-haspopup="dialog"
      title="带上当前输入，在协作面板确认任务" onClick={() => handoff(draft, 'choose')}>
      {!compact && <Workflow size={14} aria-hidden="true"/>}交给 Agent
    </button>;
  }

  async function send(text:string, retry=false) {
    const q=text.trim();
    if(!q || pending.current || leaving)return;
    options(false);
    setDispatchNote('');
    if (!retry && handoff(q)) return;
    const prior=retry?turns.slice(0,-2):turns;
    const history:Turn[]=[...prior.slice(-39),{role:'user',content:q,ledger:origin}];
    // Questions and replies share the revision at dispatch, including late streaming chunks.
    const context=history.filter(turn=>!historicalLabel(turn,ledger));
    if(!retry)edit('');
    const action = !retry && resolve(q,actions,[...recent,status]);
    if(action && scene?.draft && action.label.startsWith('打开') && action.label!=='打开设置'){
      leave(action.label);return;
    }
    if(action){perform(action,history);return;}
    const answer=(content:string,source:string,sticker?:string,stopped=false,sources?:Turn['sources'],trial?:LedgerRef['trial'])=>
      update([...history,{role:'assistant',content,source,sticker,stopped,sources,
        ledger:origin?{...origin,trial}:undefined}]);
    const tail=prior.at(-1);
    const lastTrial=tail && !historicalLabel(tail,ledger)?tail.ledger?.trial:undefined;
    const live=scene?.readFacts?.(q,lastTrial);
    if(live){
      const {text,trial,...details}=live;
      answer(text,trial?'书院试算':'工作台实况','13',false,undefined,trial?details:undefined);
      react('talk');return;
    }
    if(/^(现在|查询|查看|帮我看看|我的|当前)*(进度|选中的是|修缮进度|状态|还剩多少预算|选中了|选中对象)/.test(q) && scene){
      answer(status,'工作台实况','13');react('talk');return;
    }
    const controller=new AbortController();
    pending.current=controller;loading(true);
    answer('',prefs.offline?'正在查阅手册…':'灵灵正在思考…','04');
    const {signal}=controller;
    let result='';
    // The ledger effect has already marked the old turn and appended the new receipt.
    // Never restore an earlier history over that receipt when a stale request settles.
    const stopped=()=>{if(signal.reason!==ledgerChanged)answer(result||'已停止生成。','已停止',undefined,true);};
    async function handbook(reason=''){
      // The knowledge endpoint only searches local project material. Fall
      // back to the bundled notes if the app server itself is unavailable.
      const match=await queryHandbook(context,status,signal).catch(()=>null);
      if(signal.aborted)return stopped();
      const grounded=match===null?localAnswer(q,status):match.answer||
        '本地手册里没找到足够依据。可以补充页面名和你要做的事，例如“照片会勘怎样只框一处？”';
      answer(grounded,'本地手册'+reason,reason?'19':'14',false,match?.answer?match.sources:undefined);
      react(reason?'oops':'talk');
    }
    try {
      if(prefs.offline){await handbook();return;}
      const info=await ask(context,status+'。当前可选操作：'+actions.map(a=>a.label).join('、'),signal,text=>{
        if(!signal.aborted){result+=text; answer(result,'智能问答');}
      });
      if(signal.aborted)return stopped();
      answer(result,info.local?'本地手册':'智能问答',info.local?'14':undefined,false,info.sources);
      react('talk');
    } catch (error) {
      if(signal.aborted)stopped();
      else if(result)answer(result,'连接中断 · 回答不完整','20',true);
      else {
        const why=error instanceof Error && error.message.startsWith('请先')?error.message:'文字服务暂不可用。';
        await handbook(' · '+why);
      }
    } finally {pending.current=null;loading(false);}
  }

  const confirmation=leaving && <div className="ll-prompts"><span>离开会勘可能丢失未保存的照片与选区。</span>
    <button onClick={()=>leave('')}>留在这里</button>
    <button onClick={()=>{
      const command=actions.find(a=>a.label===leaving);
      leave('');
      if(command)perform(command,[...turns,{role:'user',content:leaving}]);
    }}>仍要{leaving}</button></div>;
  function composer(compact=false){
    const request = draft.trim() && agentRequest(draft, undefined, currentWorkspace()?.target.region);
    const caption = request && 'intent' in request
      ? agentAvailable ? '本机识别委托 · 回车核对任务，确认后再派单' : '协作未连接 · 委托仅留在本机'
      : prefs.offline ? '仅查本地资料 · 不发送给模型' : '提问会发送近期对话和场景摘要 · AI 回答仅供参考';
    return <>
      {!compact && agentAvailable && !leaving &&
        <div className="ll-delegation" role="group" aria-label="常用 Agent 任务">
          {taskButton()}
          {taskShortcuts.map(({kind, label}) =>
            <button type="button" key={kind} disabled={busy} aria-haspopup="dialog"
              onClick={() => handoff(draft, kind)}>{label}</button>)}
        </div>}
      {dispatchNote && <p className="ll-dispatch-note" role="status">{dispatchNote}</p>}
      <div className="ll-input">
        <textarea ref={compact?undefined:input} aria-label="询问灵灵" placeholder={compact?'直接问我，回车发送…':agentAvailable?'问我古建知识，或说“帮我复核当前选区”':'问我古建知识，或告诉我想看哪里…'} rows={compact?1:2} maxLength={1200}
          value={draft} onChange={e=>{edit(e.target.value);setDispatchNote('');}}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send(draft);}}}/>
        {busy?<Icon label="停止生成" onClick={()=>pending.current?.abort()}><Square size={14}/></Icon>:
          <button className="ll-icon" aria-label="发送给灵灵" disabled={!draft.trim()||!!leaving} onClick={()=>send(draft)}><ArrowUp/></button>}
      </div>
      <small className="ll-caption">{caption}</small>
    </>;
  }
  return <>
  <div ref={dock} data-docked={docked} inert={open} aria-hidden={open} data-pinned={!!pin&&!prefs.hidden} data-roam={roaming} className={'ll ll-dock'+(!docked&&!prefs.hidden?' ll-roaming':'')+(prefs.hidden?' ll-hidden':'')} style={pin&&!prefs.hidden?
    {left:pin.x,top:pin.y,bottom:'auto',right:'auto'}:undefined} {...peek.launcher}>
    {bubble&&!peek.position&&!prefs.quiet&&!prefs.hidden && <div className="ll-hint" data-progress={section==='tingyu'&&!!ledger?.steps}>{bubble}</div>}
    <button className="ll-launch" title={peek.position?undefined:'灵灵 · 拖动可固定位置'} aria-label="打开灵灵助手" aria-expanded={open} aria-haspopup="dialog" onPointerDown={dragStart} onPointerMove={move} onPointerUp={drop} onPointerCancel={()=>dragTo(undefined)}
      onClick={e=>{if(e.detail && drag.current?.moved)return;show(true);react('hello');}}>
      {prefs.hidden ? <MessageCircle size={19}/> : <>
        {docked?<svg className="ll-headshot" aria-hidden="true" viewBox="196 0 766 766"><image href={previewArt} width="1159" height="1358"/></svg>:<Portrait full={full} walking={walking} mood={mode} quiet={!motion||open}/>}
        {walking && <svg className="ll-orb" aria-hidden="true" viewBox="196 0 766 766">
          <image href={previewArt} width="1159" height="1358"/>
        </svg>}
        <span>灵灵</span>
      </>}
    </button>
  </div>

  {!prefs.hidden && !docked && <div className="ll ll-homing" hidden={open||closing}>
    <button aria-label="与灵灵对话" title="灵灵" aria-haspopup="dialog" onClick={()=>{peek.close();show(true);react('hello');}}>
      <svg className="ll-headshot" aria-hidden="true" viewBox="196 0 766 766"><image href={previewArt} width="1159" height="1358"/></svg>
      <span>灵灵</span>
    </button>
  </div>}
  {motionSlot && !prefs.hidden && createPortal(
    <button type="button" className="bare" aria-label={motion?'灵灵漫步':'灵灵移到工作台'}
      aria-pressed={!docked} onClick={()=>relocate(docked?'roam':'dock',open)}>
      <Footprints size={18} aria-hidden="true"/>{motion?'灵灵漫步':'灵灵移到工作台'}
      <small aria-hidden="true">{docked?'关':'开'}</small>
    </button>,motionSlot)}

  {peek.position && <section ref={peek.ref} role="dialog" aria-label="灵灵随问" className="ll ll-peek"
    style={peek.position.style} data-side={peek.position.side} data-edge={peek.position.fromTop?'top':'bottom'}
    data-motion={motion} inert={peek.closing} {...peek.hover} onBlur={peek.away}>
    <header>
      <strong>灵灵</strong><small>{titles[section]}</small>
      {agentAvailable && taskButton(true)}
      <Icon label="打开完整对话" onClick={()=>show(true)}><Expand/></Icon>
      <Icon label="关闭随问" onClick={peek.close}><X/></Icon>
    </header>
    <div ref={log} className="ll-log" role="log" aria-label="随问记录">
      {turns.length ? turns.slice(-2).map((turn,i)=><Answer key={turns.length+i} turn={turn} ledger={ledger} compact/>) : welcome[section]}
    </div>
    {confirmation}
    {composer(true)}
  </section>}

  {(open||closing) && <section ref={card} inert={closing} className={'ll ll-panel'+(wide?' ll-wide':'')} role="dialog" aria-label="灵灵助手"
    style={panel&&!wide?{top:panel.y,left:panel.x,bottom:'auto',right:'auto'}:undefined}>
    <header onPointerDown={dragStart} onPointerMove={move}>
      <div className="ll-title">
        <Portrait mood={mode} quiet={!motion}/>
        <div className="ll-name"><strong>灵灵</strong><small>{titles[section]} · {prefs.offline?'本地手册':'智能修缮助手'}</small></div>
      </div>
      <div className="ll-actions">
        <Icon label="助手选项" onClick={()=>{options(!menu);clearPrompt(false);}}><Ellipsis/></Icon>
        <Icon label={wide?'收起大窗':'展开大窗'} onClick={()=>expand(!wide)}>{wide?<Shrink/>:<Expand/>}</Icon>
        <Icon label="最小化灵灵" onClick={()=>{show(false);options(false);}}><Minus/></Icon>
      </div>
      {menu && <div className="ll-menu">
        <button onClick={()=>save({...prefs,offline:!prefs.offline})}>{prefs.offline?<Check/>:<MessageCircle/>}{prefs.offline?'切换至智能问答':'仅使用本地手册'}</button>
        <button onClick={()=>save({...prefs,quiet:!prefs.quiet})}>{prefs.quiet?<Bell/>:<BellOff/>}{prefs.quiet?'退出安静模式':'安静模式'}</button>
        <button onClick={()=>relocate(roaming?'dock':'roam')}><Footprints/>{roaming?'暂停全站漫步':'恢复全站漫步'}</button>
        <button onClick={()=>relocate('auto',true)}><RotateCcw/>恢复默认位置</button>
        <button onClick={()=>{save({...prefs,hidden:!prefs.hidden});show(false);options(false);}}><EyeOff/>{prefs.hidden?'显示角色':'隐藏角色，保留入口'}</button>
        <button disabled={busy || !turns.length} onClick={()=>{if(!confirmClear){clearPrompt(true);return;}update([]);options(false);}}><Trash2/>{confirmClear?'确认清空本次对话':'清空对话'}</button>
      </div>}
    </header>
    {showArt && <aside className="ll-art" aria-hidden={!wide}><Portrait full large={wide} mood={mode} quiet={!motion}/><strong>灵灵</strong><span>古建修缮局 · 小师妹</span></aside>}
    <div className="ll-chat" onClick={()=>options(false)}>
      <div className="ll-location">
        <div title={status}><span/>{status.split('。')[0]}</div>
        {!prefs.hidden&&<button type="button" onClick={()=>relocate(docked?'roam':'dock',true)}>
          {docked?<Footprints size={15}/>:<RotateCcw size={15}/>}{actionLabel}
        </button>}
      </div>
      <div ref={log} className="ll-log" role="log" aria-label="聊天记录">
        <div className="ll-intro"><b>修缮随问</b><p>{welcome[section]}</p></div>
        {turns.map((t,i)=><Answer key={i} turn={t} ledger={ledger}/>)}
        {!busy && last && turns.at(-2)?.role==='user' && !historicalLabel(last,ledger) &&
          last.source!=='工作台反馈' && last.source!=='工作台实况' && last.source!=='书院试算' &&
          <button className="ll-retry" onClick={()=>send(turns.at(-2)!.content,true)}><RotateCcw size={13}/>重新回答</button>}
      </div>
      {confirmation || <div className="ll-prompts">{[...suggestions.map(a=>a.label),...shortcuts].map(q=><button key={q}
          disabled={busy || (section==='gallery'&&!actions.some(a=>a.label===q))} onClick={()=>send(q)}>{q}<ChevronRight size={12}/></button>)}</div>}
      {composer()}
    </div>
  </section>}
  </>;
}
