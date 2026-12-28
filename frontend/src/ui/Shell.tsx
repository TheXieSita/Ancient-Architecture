import {useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type SyntheticEvent} from 'react';
import {createPortal} from 'react-dom';
import {centerLink, centerOrigin} from '../lib/agentCenter';
import {isLocalHost} from '../lib/nav';
import {dispatchAgent, useAgentAvailable} from '../features/agents/bridge';
import {Ellipsis, WandSparkles, Archive, PanelTopClose, PanelTopOpen, CloudSun, BookOpen, Box, Camera, Download, Landmark, Settings, Workflow} from 'lucide-react';
import type {Section} from '../lib/router';
import {WEATHER_META, type AtmosphereView} from '../lib/atmosphere';
import {AnimatedBackground} from './primitives/animated-background';
import {Seal} from './Scroll';
import {Modal} from './kit';

const shortNav:Partial<Record<Section,string>> = {
  desk:'会勘', archive:'档案', case:'祈年殿', tingyu:'书院', gallery:'3D 展厅', agents:'协作',
};
type Destination = {id: Section; href: string; label: string; icon: typeof Camera};
const WORKBENCH: Destination[] = [
  {id: 'desk', href: '/', label: '照片会勘', icon: Camera},
  {id: 'archive', href: '/?archive=1', label: '数字档案', icon: Archive},
];
const TEACHING: Destination[] = [
  {id: 'case', href: '/?story=qinian', label: '祈年殿案例', icon: BookOpen},
  {id: 'tingyu', href: '/?scene=tingyu', label: '听雨书院', icon: Landmark},
  {id: 'gallery', href: '/?viewer=sample', label: '3D 展厅', icon: Box},
];

// Selecting a saved region replaces the current entry without triggering the SPA router.
function watchLocation(sync: () => void) {
  const navigation = (window as Window & {navigation?: EventTarget}).navigation;
  navigation?.addEventListener('currententrychange', sync);
  window.addEventListener('appnav', sync);
  window.addEventListener('agent-selection', sync);
  return () => {
    navigation?.removeEventListener('currententrychange', sync);
    window.removeEventListener('appnav', sync);
    window.removeEventListener('agent-selection', sync);
  };
}

function deskLink() {
  const url = new URL(location.href);
  const id = url.searchParams.get('project') ?? '';
  if (url.searchParams.get('agents') !== '1' || !/^[a-f0-9]{64}$/.test(id)) return '/';
  const region = url.searchParams.get('region') ?? '';
  return '/?photo=' + id + (url.searchParams.getAll('region').length === 1 && /^[1-9]\d{0,5}$|^1000000$/.test(region) ? '&region=' + region : '');
}

/** 横向主导航，保持原有入口、折叠偏好与序章落点。 */
export function Sidebar({section, offline = false, atmo, motionSlot}: {
  section: Section; offline?: boolean; atmo?: AtmosphereView;
  motionSlot: (node: HTMLDivElement | null) => void;
}) {
  const [expanded,setExpanded]=useState(false);
  const more=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!expanded)return;
    const dismiss=()=>setExpanded(false);
    function outside(e:Event){
      if(e.target instanceof Node && !more.current?.contains(e.target))dismiss();
    }
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape')return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      trigger.current?.focus({preventScroll:true});
    }
    // A portaled assistant switch bubbles through LingLing's React tree.
    // Close its containing disclosure from the native click instead.
    const placement=more.current?.querySelector('.assistant-placement');
    function changed(){
      dismiss();
      trigger.current?.focus({preventScroll:true});
    }
    placement?.addEventListener('click',changed);
    document.addEventListener('keydown',escape,true);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    window.addEventListener('appnav',dismiss);
    window.addEventListener('resize',dismiss);
    return ()=>{
      placement?.removeEventListener('click',changed);
      document.removeEventListener('keydown',escape,true);
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      window.removeEventListener('appnav',dismiss);
      window.removeEventListener('resize',dismiss);
    };
  },[expanded]);
  const [compact,setCompact]=useState(()=>{try{return localStorage.getItem('nav-fold')==='1';}catch{return false;}});
  const desktop = !!window.desktopFiles;
  const publicWeb = !desktop && !offline && !isLocalHost();
  const [showClient, setShowClient] = useState(false);
  useEffect(()=>setShowClient(false),[section]);
  const [agentOrigin, setAgentOrigin] = useState<string | null>(null);
  useEffect(() => {
    if (offline) return;
    let active = true;
    void centerOrigin().then(origin => {if (active) setAgentOrigin(origin);});
    return () => {active = false;};
  }, [offline]);
  const current = section === 'workbench' ? 'archive' : section;
  const available = useAgentAvailable();
  const back = useSyncExternalStore(watchLocation, deskLink);
  const agentHref = useSyncExternalStore(watchLocation, () => agentOrigin ? centerLink(agentOrigin) : '');
  const primary: Destination[] = agentOrigin ? [...WORKBENCH,
    {id:'agents', href:agentHref, label:'Agent 协作中心', icon:Workflow}] : WORKBENCH;
  const entries = [...primary, ...TEACHING];
  const navStyle = {'--nav-count':entries.length, '--nav-index':entries.findIndex(item => item.id === current)} as CSSProperties;
  function follow(event:SyntheticEvent<HTMLAnchorElement>) {
    if (agentOrigin && current !== 'agents') event.currentTarget.href = centerLink(agentOrigin);
  }

  const quick=(available || publicWeb) && <button type="button" className="bare agent-quick"
    data-client={publicWeb || undefined} aria-label="调用 Agent" aria-haspopup="dialog"
    onClick={() => available ? dispatchAgent({}) : setShowClient(true)}>
    <WandSparkles size={18} aria-hidden="true"/><span><span className="agent-verb">调用 </span>Agent</span>
  </button>;
  const settings=(id?:string)=><a id={id} href="/?settings=1" aria-label="设置" title="设置"
    aria-current={section === 'settings' ? 'page' : undefined}>
    <Settings size={18} aria-hidden="true"/><span>设置</span>
  </a>;
  return <aside className={'sidebar mast'+(compact&&!offline?' compact':'')} data-agent-nav={agentOrigin && !offline ? '' : undefined} aria-label="工作台导航">
    {offline
      ? <span className="sidebar-brand"><Seal/><span className="brand-text"><span className="brand-name">古建修缮局</span></span></span>
      : <a className="sidebar-brand" href="/" aria-label="古建修缮局 首页">
        <Seal/>
        <span className="brand-text">
          <span className="brand-name">古建修缮局</span>
          <span className="brand-sub">{['case','tingyu','gallery'].includes(section) ? '古建教学实训' : '古建会勘工作台'}</span>
        </span>
      </a>}

    {offline
      ? <span className="shell-tag offline-tag">离线会勘档案</span>
      : <nav id="workbench-nav" className="sidebar-nav" aria-label="主导航" style={navStyle}>
        <AnimatedBackground value={current} className="nav-marker" transition={{type:'tween',duration:.34,ease:[.22,.68,.22,1]}}>
        {entries.map(({id, href, label, icon: Icon}, index) => {
          const refresh = id === 'agents' ? follow : undefined;
          const group = index < primary.length ? '会勘工作台' : '教学实训';
          return <a data-id={id} key={id} title={group + ' · ' + label} aria-label={label}
            aria-description={group} data-group-start={index === primary.length ? '' : undefined}
            href={id === 'desk' ? back : current === id && id === 'agents' ? location.href : href}
            onPointerDown={refresh} onFocus={refresh} onContextMenu={refresh} onClick={refresh}
            aria-current={current === id ? 'page' : undefined}>
            {index===primary.length && <span className="teaching-label" aria-hidden="true">教学实训</span>}
            <Icon size={17} strokeWidth={1.75} aria-hidden="true"/>
            <span data-short={shortNav[id]}>{id === 'agents' ? <><span className="agent-prefix">Agent </span>协作中心</> : label}</span>
          </a>;
        })}</AnimatedBackground>
      </nav>}

    {!offline && <div className="sidebar-tools">
      {quick}
      {settings('desk-settings')}
      <div ref={more} className="toolbar-more">
        <button ref={trigger} className="bare more-trigger" type="button" title="更多" aria-label="更多"
          aria-controls="workbench-tools" aria-expanded={expanded}
          data-active={section==='downloads'||section==='agents'||section==='settings'||undefined}
          onClick={()=>setExpanded(v=>!v)}><Ellipsis size={22} aria-hidden="true"/></button>
        <div className="tools-list" id="workbench-tools" role="group" aria-label="更多工具" hidden={!expanded}
          onClick={e=>{
            const action=(e.target as Element).closest('a,button');
            if(!action)return;
            setExpanded(false);
            if(!action.hasAttribute('aria-haspopup'))trigger.current?.focus({preventScroll:true});
          }}>
          <div className="phone-tools">
            {!publicWeb && quick}
            {agentOrigin && <a href={current==='agents'?location.href:agentHref} onPointerDown={follow} onFocus={follow}
              onClick={follow} onContextMenu={follow} aria-current={current==='agents'?'page':undefined}>
              <Workflow size={18} aria-hidden="true"/>Agent 协作中心
            </a>}
            {settings()}
          </div>
          {atmo && <a href="/?settings=atmosphere" className="weather-link" title={atmo.scene.title+' · '+atmo.shichen}
            aria-label="界面意境设置"><CloudSun size={18} aria-hidden="true"/>界面意境<small>{WEATHER_META[atmo.weather].label}</small></a>}
          <div ref={motionSlot} className="assistant-placement"/>
          <button className="nav-fold bare" aria-controls="workbench-nav" aria-expanded={!compact}
            onClick={()=>{
              setCompact(!compact);
              try {
                localStorage.setItem('nav-fold',compact?'0':'1');
                window.dispatchEvent(new Event('gujian-preference-change'));
              } catch { /* session only */ }
            }}>{compact?<PanelTopOpen size={17}/>:<PanelTopClose size={17}/>}{compact?'展开导航':'折叠导航'}</button>
          {desktop ? <span className="shell-tag">本机工作台</span>
            : <a href="/?downloads=1" aria-current={section === 'downloads' ? 'page' : undefined}>
              <Download size={18} aria-hidden="true"/>下载客户端
            </a>}
        </div>
      </div>
    </div>}
    {showClient && createPortal(
      <Modal className="agent-client" title="接入你的 Agent" onClose={()=>setShowClient(false)}>
        <p>请在 Windows 电脑上下载并安装古建修缮局协作版。打开「Agent 协作中心」，就能接入自己的 Agent，委托它复核照片或生成模型。</p>
        <div className="row">
          <button type="button" className="quiet" onClick={()=>setShowClient(false)}>继续使用网页版</button>
          <a className="btn primary" href="/?downloads=1" onClick={()=>setShowClient(false)}>
            <Download size={17} aria-hidden="true"/>前往下载页
          </a>
        </div>
      </Modal>, document.body)}
  </aside>;
}

export function Shell({children}: {section?: Section; children: ReactNode; offline?: boolean; footer?: boolean}) {
  return <>{children}</>;
}
