import {createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Workflow} from 'lucide-react';
import {centerOrigin} from '../../lib/agentCenter';
import {routeSection} from '../../lib/router';
import type {Draft} from './api';
import './entries.css';

export const pages = {desk:'照片会勘', repair:'构件修缮', archive:'修缮档案', case:'案例卷宗', model:'三维工作台', gallery:'3D 展厅', tingyu:'听雨书院'};
type Intent = {kind?: Draft['kind']; component?: Exclude<Draft['component'],'import'>; title?: string; notes?: string; source?: 'lingling'};
export type AgentTarget = Intent & {page: keyof typeof pages; project?: string; region?: number | null};
type Handlers = {
  focus_region?: (n:number) => boolean | Promise<boolean>;
  show_report?: () => boolean | Promise<boolean>;
};
const available = createContext(false);
const workspaces = new Map<symbol,{target: AgentTarget; handlers?: Handlers; owner?: 'agents'}>();
let launch: ((target:AgentTarget)=>void) | undefined;
const Panel = lazy(() => import('./WorkbenchPanel'));
export const useAgentAvailable = () => useContext(available);
const workbenchLock = createContext<boolean|null>(null);
export const useWorkbenchLock = () => useContext(workbenchLock);
export const PairWorkbench = lazy(()=>import('./AgentCenter').then(m=>({default:m.PairWorkbench})));

export function currentWorkspace() {
  const section = routeSection();
  const page = section === 'workbench' ? 'model' : section;
  const list = Array.from(workspaces.values()).reverse();
  if (section === 'agents') return list.find(w => w.owner === 'agents');
  return (page === 'desk' && list.find(w => w.target.page === 'repair')) ||
    list.find(w => !w.owner && w.target.page === page);
}

// Register committed views only. The cached 3D viewer stays mounted when hidden.
export function useAgentWorkspace(target: AgentTarget | null, handlers?: Handlers, owner?: 'agents') {
  useLayoutEffect(() => {
    if (!target) return;
    const key = Symbol();
    workspaces.set(key, {target,handlers,owner});
    return () => {workspaces.delete(key);};
  });
}

export function dispatchAgent(intent: Intent) {
  const target = currentWorkspace()?.target;
  launch?.({...target, page:target?.page ?? 'desk', ...intent});
}

export function AgentEntry({target, register, label = '调用 Agent', className = '', handlers}: {
  target: AgentTarget; register?:boolean; label?:string; className?:string; handlers?:Handlers;
}) {
  const enabled = useAgentAvailable();
  useAgentWorkspace(enabled && register ? target : null, handlers);
  if (!enabled) return null;
  return <button type="button" className={'agent-entry-local ' + className}
    onClick={event => {event.stopPropagation(); launch?.(target);}}><Workflow size={16} aria-hidden/>{label}</button>;
}

export function AgentProvider({children}: {children:ReactNode}) {
  const [enabled, setEnabled] = useState(false);
  const [locked, setLocked] = useState<boolean|null>(null);
  const [target, setTarget] = useState<AgentTarget | null>();
  useEffect(() => {
    let active = true, needsPair = false, paired = false;
    function unlock() {
      paired = true;
      setLocked(false);
    }
    window.addEventListener('gujian-paired',unlock);
    void centerOrigin(value=>{needsPair=value;}).then(origin => {
      if (!active) return;
      setLocked(needsPair && !paired);
      if (origin !== location.origin) return;
      launch = setTarget;
      setEnabled(true);
    });
    return () => {
      active = false;
      launch = undefined;
      window.removeEventListener('gujian-paired',unlock);
    };
  }, []);
  // The local launcher can pair a second tab while this one is open.
  useEffect(()=>{
    if (!locked) return;
    let active=true;
    function refresh() {
      if (!document.hidden) void centerOrigin(value=>{if(active && !value)setLocked(false);});
    }
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      active=false;
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[locked]);
  return <available.Provider value={enabled}>
    <workbenchLock.Provider value={locked}>{children}</workbenchLock.Provider>
    {target !== undefined && createPortal(<Suspense fallback={null}>
      <Panel target={target} change={setTarget}/>
    </Suspense>, document.body)}
  </available.Provider>;
}
