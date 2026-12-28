import './lib/native';
import {AgentProvider, PairWorkbench, useWorkbenchLock} from './features/agents/bridge';
import {centerLink, centerOrigin} from './lib/agentCenter';
import {Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import {installLinkInterceptor, isReplayCase, routeGroup, routeSection} from './lib/router';
import {useAtmosphere} from './lib/atmosphere';
import {Sidebar} from './ui/Shell';
import {AtmosphereBackdrop} from './ui/AtmosphereBackdrop';
const Opening=lazy(()=>import('./features/opening/OpeningScene').then(m=>({default:m.Opening})));
import {shouldOpen} from './features/opening/preferences';
import {finishStartup} from './features/opening/curtain';
import './styles/studio.css';
import './styles/pageMotion.css';
import './styles/museum.css';
import './styles/agent-entry.css';
import {pressFeedback} from './ui/pressFeedback';
import {PhotoWorkspace,loadSettings} from './features/desk/PhotoWorkspace';
import {CaseReplay} from './features/cases/CaseReplay';

function RouteLoading() {
  return <div className="route-loading" role="status">正在展开卷宗…</div>;
}

// Keep imports lazy, without a Suspense fallback delaying the first visit by
// another 300 ms. Leaving a route cancels only its subscription to the import.
function page(load:()=>Promise<{default:ComponentType}>) {
  let state: {default:ComponentType} | {error:unknown} | undefined;
  let request: Promise<void> | undefined;
  const read = () => state;
  function subscribe(notify:()=>void) {
    if (state) return () => {};
    let active = true;
    request ??= load().then(module=>{state=module;}, error=>{state={error};});
    request.then(()=>{if (active) notify();});
    return ()=>{active=false;};
  }
  function Route() {
    const current = useSyncExternalStore(subscribe,read);
    if (!current) return <RouteLoading/>;
    if ('error' in current) throw current.error;
    const View = current.default;
    return <View/>;
  }
  return Object.assign(Route,{preload(){subscribe(()=>{})();}});
}

const ClientDownloads = page(()=>import('./features/downloads/ClientDownloads').then(m=>({default:m.ClientDownloads})));
const ModelWorkbench = page(()=>import('./features/project/ModelWorkbench').then(m=>({default:m.ModelWorkbench})));
const CaseDetail = page(()=>import('./features/cases/CaseDetail').then(m=>({default:m.CaseDetail})));
const QinianStory = page(()=>import('./features/cases/QinianStory').then(m=>({default:m.QinianStory})));
const loadViewer=()=>import('./features/viewer/SampleViewer').then(m=>({default:m.SampleViewer}));
const SampleViewer = lazy(loadViewer);
const Tingyu = page(()=>import('./features/tingyu/Tingyu').then(m=>({default:m.Tingyu})));
const Archive = page(()=>import('./features/archive/Archive'));
const loadLingLing = ()=>import('./features/lingling/LingLing');
const LingLing = lazy(loadLingLing);
function prepareAssistant() {
  void loadLingLing().then(module=>module.prepareAssistant()).catch(()=>{ /* 不影响序章，片尾按需加载。 */ });
}

class Boundary extends Component<{children:ReactNode},{failed:boolean}> {
  state = {failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    return this.state.failed ? <div className="page"><div className="sheet stack" role="alert"><h2>页面暂时无法打开</h2><p>请检查本地服务或网络，再重新载入。</p><button onClick={()=>location.reload()}>重新载入</button> <a href="/">回到首页</a></div></div> : this.props.children;
  }
}
const loadCenter = () => import('./features/agents/AgentCenter');
const AgentCenter = lazy(loadCenter);
const pair = routeSection() === 'agents' ? new URLSearchParams(location.hash.slice(1)).get('pair') : null;
if (pair !== null) history.replaceState(history.state, '', location.pathname + location.search);
let initialCode = pair;

function Collaboration() {
  const [origin, resolve] = useState<string | null>();
  const [code] = useState(initialCode);
  useEffect(() => {
    const previous = document.title;
    document.title = '古建修缮局 · Agent 协作中心';
    initialCode = null;
    let active = true;
    void centerOrigin().then(url => {
      if (!active) return;
      if (url && url !== location.origin) location.replace(centerLink(url));
      else resolve(url);
    });
    return () => {active = false;document.title = previous;};
  }, []);
  if (origin === undefined) return <RouteLoading/>;
  if (!origin) return <main className="page"><div className="sheet stack" role="alert">
    <h2>此服务未启用 Agent 协作中心</h2><p>请在本机项目目录运行「打开联动工作台.cmd」。</p>
    <a href="/">返回照片会勘</a>
  </div></main>;
  return <AgentCenter code={code}/>;
}

function pageFor(search: string) {
  if (routeSection(search) === 'agents') return Collaboration;
  const q = new URLSearchParams(search);
  if (q.has('archive')) return Archive;
  if (q.has('downloads')) return ClientDownloads;
  if (q.has('modelProject')) return ModelWorkbench;
  if (q.get('story') === 'qinian') return QinianStory;
  if (q.has('case')) return CaseDetail;
  if (window.qinianOffline || q.get('replay') === 'qinian') return CaseReplay;

  if (q.get('scene') === 'tingyu') return Tingyu;
  return PhotoWorkspace;
}

function prefetch(event:React.SyntheticEvent) {
  if (document.hidden || window.qinianOffline || (navigator as Navigator & {connection?:{saveData:boolean}}).connection?.saveData) return;
  const el=(event.target as Element).closest<HTMLAnchorElement>('a[href]');
  if(!el||el.origin!==location.origin||el.pathname!=='/'||el.download||el.target==='_blank')return;
  if (event.type==='pointerover' && (event as React.PointerEvent).relatedTarget instanceof Node && el.contains((event as React.PointerEvent).relatedTarget as Node)) return;
  if(routeSection(el.search)==='agents'){void loadCenter().catch(()=>{});return;}
  if(routeSection(el.search)==='settings'){void loadSettings().catch(()=>{});return;}
  if(routeSection(el.search)==='gallery') {void loadViewer().catch(()=>{});return;}
  const target=pageFor(el.search);
  if('preload' in target && typeof target.preload==='function')target.preload();
}

function AppRoot() {
  const [motionSlot,setMotionSlot] = useState<HTMLDivElement|null>(null);
  const [opening,setOpening] = useState(shouldOpen);
  useLayoutEffect(() => {
    // 完整序章为异步模块，等它接手幕布，避免模块加载期间短暂露出工作台。
    if (opening !== 'full') return finishStartup();
    const guard = window.setTimeout(finishStartup, 10000);
    return () => window.clearTimeout(guard);
  }, [opening]);
  const close = useCallback(()=>setOpening(false),[]);
  const [search, setSearch] = useState(() => location.search);

  useEffect(() => {
    const uninstall = installLinkInterceptor();
    const sync = () => {setSearch(location.search); close();};
    const play = ()=>setOpening('replay');
    window.addEventListener('play-scroll', play);
    window.addEventListener('appnav', sync);
    return () => {
      uninstall();
      window.removeEventListener('play-scroll',play);
      window.removeEventListener('appnav', sync);
    };
  }, [close]);

  const section = routeSection(search);
  const groupKey = routeGroup(search);
  const gallery = section==='gallery';
  const [visitedGallery, rememberGallery] = useState(gallery);
  useLayoutEffect(()=>{if(gallery)rememberGallery(true);},[gallery]);
  const locked=useWorkbenchLock();
  const q=new URLSearchParams(search);
  const localData=section==='settings'||section==='downloads'||section==='workbench'||
    section==='tingyu'||(section==='desk' && q.has('photo'))||
    (section==='case' && q.has('case') && !['retake-clear','retake-blur'].includes(q.get('case')!));
  const View=localData && locked!==false ? (locked===null ? RouteLoading : PairWorkbench) : pageFor(search);
  // Private case details belong to the archive in navigation. Keep their 'case'
  // workspace for the pairing check, contextual agent commands and evidence layout.
  const navigation=section==='case' && q.has('case') && !isReplayCase(q.get('case')) ? 'archive' : section;
  const atmo = useAtmosphere(section);

  return <div className="app-layout" data-section={section} onPointerOver={prefetch} onFocusCapture={prefetch}>
    {!window.qinianOffline && <AtmosphereBackdrop atmo={atmo} paused={!!opening || atmo.weather==="clear"}/>}
    <Sidebar section={navigation} motionSlot={setMotionSlot} offline={!!window.qinianOffline} atmo={atmo}/>
    <div className="app-main" onPointerDownCapture={pressFeedback}>
      {!gallery && <div key={section === 'agents' ? search : groupKey} className="page-enter">
        <Boundary><Suspense fallback={<RouteLoading/>}><View/></Suspense></Boundary>
      </div>}
      {(gallery || visitedGallery) && <div className="page-enter gallery-host" hidden={!gallery} inert={!gallery}>
        <Boundary><Suspense fallback={<RouteLoading/>}><SampleViewer active={gallery}/></Suspense></Boundary>
      </div>}
    </div>
    {opening && <Suspense fallback={null}><Opening mode={opening} phase={atmo.time} strength={atmo.strength} close={close}
      onPlaying={opening==='full' && section==='desk' && !q.has('photo') ? prepareAssistant : undefined}/></Suspense>}
    {!opening && !window.qinianOffline && <AssistantBoundary><Suspense fallback={null}><LingLing section={section} motionSlot={motionSlot}/></Suspense></AssistantBoundary>}
  </div>;
}

class AssistantBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state = {failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? null : this.props.children;}
}

const root = createRoot(document.getElementById('root')!);
root.render(<Boundary><AgentProvider><AppRoot/></AgentProvider></Boundary>);
