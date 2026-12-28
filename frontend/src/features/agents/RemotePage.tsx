import {useEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {CircleStop, MonitorCheck} from 'lucide-react';
import {currentWorkspace, type AgentTarget, pages} from './bridge';
import {message, request, type Snapshot} from './api';

export type Lease = {session_id:string; page: AgentTarget['page']; project:string; context?:string; region?:number | null};
export type Command = {command_id:string; action:'focus_region'|'show_report'|'show_task'|'show_advice'|'show_version';
  task_id?:string; version_id?:string; region?:number};
export type Presentation = {data:Snapshot; command:Command};

export function RemotePage({lease, stop, present}: {
  lease: Lease; stop:()=>void; present:(target:AgentTarget, presentation:Presentation)=>void;
}) {
  const [status, display] = useState('');
  const [ready, mark] = useState(false);
  useEffect(() => {
    const {session_id,project,page,context} = lease;
    const prefix = '/p/' + project;
    let alive = true, timer = 0;
    const controller = new AbortController();
    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const workspace = () => {
      const view = currentWorkspace();
      if (!view || view.target.project !== context || view.target.page !== page) return;
      return view;
    };
    const close = () => {
      if (!alive) return;
      alive = false;
      controller.abort();
      clearTimeout(timer);
      // Also expires server-side if navigation interrupts the final request.
      void fetch('/api/agent' + prefix + '/workbench/close', {method:'POST', mode:'same-origin', redirect:'error',
        keepalive:true, headers:{'X-Agent-UI':'1','Content-Type':'application/json'},body:JSON.stringify({session_id})}).catch(()=>{});
    };
    const exit = () => {close();stop();};
    const canPresent = () => alive && !document.hidden && workspace() && !document.querySelector('dialog[open]');
    async function execute(command:Command) {
      const view = workspace();
      if (!view || !canPresent()) return false;
      if (command.action === 'focus_region') {
        if (!command.region || context !== project || !view.handlers?.focus_region) return false;
        if (!await view.handlers.focus_region(command.region)) return false;
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        return alive && document.querySelector('.detail-highlight')?.getAttribute('data-region') === String(command.region);
      }
      if (command.action === 'show_report') {
        if (context !== project || !view.handlers?.show_report) return false;
        return view.handlers.show_report();
      }
      const data = await request<Snapshot>(prefix + '/state', undefined, signal());
      if (!canPresent() || data.project.id !== project ||
          !data.grants.some(g => !g.revoked && g.expires > Date.now()/1000 && g.scopes.includes('workbench'))) return false;
      if (command.action === 'show_task' && !data.tasks.some(t => t.id === command.task_id)) return false;
      if (command.action === 'show_version' && !data.versions.some(v => v.id === command.version_id)) return false;
      const attr = command.action === 'show_task' ? 'data-wb-task' : command.action === 'show_version' ? 'data-wb-version' : 'data-wb-advice';
      const expected = command.task_id ?? command.version_id ?? 'true';
      flushSync(() => present({...view.target, project}, {data, command}));
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const shown = () => document.querySelector('dialog.wb-dock[open] [' + attr + ']');
      if (command.action !== 'show_version') return shown()?.getAttribute(attr) === expected;
      // Do not acknowledge a poster or an unavailable 3D asset as an interactive model.
      const until = performance.now() + 9000;
      while (alive && performance.now() < until) {
        const element = shown();
        if (!element || element.getAttribute(attr) !== expected) return false;
        const state = element.querySelector('.ac-model')?.getAttribute('data-load');
        if (state === 'error' || state === 'ready') return state === 'ready';
        await new Promise(resolve => setTimeout(resolve,100));
      }
      return false;
    }
    async function poll() {
      const view = workspace();
      if (!view) {exit(); return;}
      const actions = ['show_task','show_advice','show_version'];
      if (context === project && view.handlers?.focus_region) actions.push('focus_region');
      if (context === project && view.handlers?.show_report) actions.push('show_report');
      try {
        const region = context === project ? view.target.region ?? null : lease.region ?? null;
        const result = await request<{command:Command|null}>(prefix + '/workbench/poll',
          {session_id, page, region, actions}, signal());
        if (!alive) return;
        mark(true);
        if (result.command) {
          const cmd = result.command;
          const ok = await execute(cmd).catch(() => false);
          if (!alive) return;
          await request(prefix + '/workbench/ack', {session_id,command_id:cmd.command_id,ok}, signal());
          display(ok ? '已响应' : '当前页面忙或目标不可用');
        }
        if (alive) timer = window.setTimeout(poll,1300);
      } catch (error) {
        if (!alive) return;
        close();mark(false);display('已断开 · ' + message(error));
      }
    }
    const expiry = setTimeout(exit,600000);
    const leave = () => {if (document.hidden) exit();};
    window.addEventListener('pagehide',exit);
    document.addEventListener('visibilitychange',leave);
    void poll();
    return () => {
      close();clearTimeout(expiry);
      window.removeEventListener('pagehide',exit);
      document.removeEventListener('visibilitychange',leave);
    };
  }, [lease, stop, present]);
  return <aside className="wb-live" data-active={ready}>
    <MonitorCheck size={17}/><span role="status">{pages[lease.page]} · {ready ? '接管已开启 ' : status ? '' : '正在请求接管'}{status}</span>
    <button onClick={stop}><CircleStop size={16}/>{!ready && status ? '收起' : '停止接管'}</button>
  </aside>;
}
