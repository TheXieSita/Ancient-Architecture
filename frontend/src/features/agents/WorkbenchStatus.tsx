import {useEffect, useState} from 'react';
import {ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, KeyRound, Monitor, RefreshCw} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {message, request, stamp, useDesk} from './api';
import {pages, type AgentTarget} from './bridge';
import type {Command} from './RemotePage';
import './workbench-status.css';

type Session = {page:AgentTarget['page']; region:number | null; actions:Command['action'][]; updated:number};
const states = {succeeded:'页面已确认', failed:'未完成', queued:'待派发', dispatched:'等候页面确认', cancelled:'已停止', expired:'已过期'};
type Entry = {action:string; status:keyof typeof states; updated:number};
type Report = {sessions:Session[]; recent:Entry[]};
const commands = {
  focus_region:'定位选区', show_report:'打开报告', show_task:'展示任务', show_version:'展示模型', show_advice:'展示建议',
};
const tools:Record<string,string> = {
  read_agent_guide:'读取使用指南', project_context:'读取项目上下文', list_workbenches:'查询工作台',
  control_workbench:'提交页面操作', get_workbench_command:'查询页面回执', component_library:'查阅构件资料',
  read_photo:'读取照片预览', list_tasks:'查询任务', get_task:'读取任务', list_assignments:'查询委派',
  submit_plan:'提交计划', create_task:'创建任务', edit_task_draft:'修改任务草稿', control_task:'控制任务',
  list_versions:'查询模型版本', read_asset:'读取资产', import_glb:'导入 GLB', draft_advice:'起草建议',
  submit_advice:'提交建议', archive_report:'读取档案报告',
};

function useWorkbenchReport(project:string) {
  const [report,setReport]=useState<Report>();
  const [error,setError]=useState('');
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let timer=0;
    let pending:AbortController | undefined;
    function stop() {
      window.clearTimeout(timer);
      pending?.abort();
    }
    async function sync() {
      stop();
      if (document.hidden) return;
      const controller = pending = new AbortController();
      try {
        const result=await request<Report>('/p/'+project+'/workbench/status',undefined,
          AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]));
        if (controller.signal.aborted) return;
        setReport(result);
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        setReport(undefined);
        setError(message(e));
      } finally {
        if (!controller.signal.aborted) timer=window.setTimeout(sync,3000);
      }
    }
    void sync();
    document.addEventListener('visibilitychange',sync);
    window.addEventListener('online',sync);
    return ()=>{
      stop();
      document.removeEventListener('visibilitychange',sync);
      window.removeEventListener('online',sync);
    };
  },[project,attempt]);
  return {report,error,refresh:()=>retry(n=>n+1)};
}

function Activity({entries}:{entries:Entry[]}) {
  const [page,select]=useState(0);
  const index=Math.min(page,Math.max(0,Math.ceil(entries.length/3)-1));
  return <section aria-label="最近 MCP 调用" className="ac-mcp-log">
    <div className="ac-mcp-line"><h3>最近调用与回执</h3>
      {entries.length>3 && <div className="ac-mcp-pager">
        <button aria-label="上一页调用" disabled={!index} onClick={()=>select(index-1)}><ChevronLeft/></button>
        <small>{index+1} / {Math.ceil(entries.length/3)}</small>
        <button aria-label="下一页调用" disabled={index*3+3>=entries.length} onClick={()=>select(index+1)}><ChevronRight/></button>
      </div>}
    </div>
    {!entries.length && <p>还没有调用记录。客户端配置好后，先让它读取使用指南和项目上下文。</p>}
    <ol>{entries.slice(index*3,index*3+3).map(({action,status,updated},i)=>{
      const command=commands[action as Command['action']];
      const result=status==='succeeded' && !command ? (action==='control_workbench'?'已提交':'调用成功') : states[status];
      return <li key={i}>
        <span>{command||tools[action]||action}<code>{action}</code></span>
        <time title={stamp(updated)} dateTime={new Date(updated*1000).toISOString()}>{stamp(updated)}</time>
        <small data-status={status}>{result}</small>
      </li>;
    })}</ol>
  </section>;
}

export function WorkbenchStatus({close,authorize,href}:{close:()=>void;authorize:()=>void;href:string}) {
  const {data:{project,grants},disabled}=useDesk();
  const {report,error,refresh}=useWorkbenchReport(project.id);
  const allowed=grants.filter(g=>g.scopes.includes('workbench')&&!g.revoked&&g.expires*1000>Date.now());
  const count=report?.sessions.length;
  return <Modal title="MCP 工作台连接" onClose={close} className="ac-modal ac-mcp">
    <div className="ac-stack">
      <div className="ac-mcp-line">
        <h3><Monitor/>{project.name}</h3>
        <button onClick={refresh} title="刷新工作台状态"><RefreshCw/>刷新</button>
      </div>
      <section className="ac-mcp-summary">
        {error ? <p role="alert">{error}</p> : report ?
          <>
            <div className="ac-mcp-line"><strong>{count ? <><CheckCircle2/>{count} 个页面允许接管</> : '当前没有页面允许接管'}</strong>
              <small>有效接管授权 {allowed.length} 份</small>
            </div>
            {report.sessions.map(({page,region,actions,updated},i)=><div className="ac-mcp-session" key={i}>
              <strong>{pages[page]} · {region?'选区 '+region:'整张照片'}</strong>
              <small>最近响应　{stamp(updated)}</small>
              <p>{actions.map(a=>commands[a]).join('、')||'当前无可用操作'}</p>
            </div>)}
            {!count && <p>{allowed.length?'在项目页面点击「调用 Agent」，选择「本页接管」，再允许接管。切到后台或离开页面会停止接管。':
              '新建授权时勾选「操作已允许接管的工作台页面」。配置好 MCP 客户端后，再到目标页面开启「本页接管」。'}</p>}
          </> : <p role="status">正在向本机服务核对工作台状态…</p>}
        <div className="ac-mcp-line">
          {allowed.length ? <a className="ac-link" href={href} onClick={close}>打开本项目照片<ArrowUpRight/></a>
            : <button onClick={authorize} disabled={disabled}><KeyRound/>新建接管授权</button>}
          <small>仅本项目 · 页面接管最长 10 分钟</small>
        </div>
      </section>
      {report && <Activity entries={report.recent}/>}
      <p className="ac-mcp-policy">有任务权限的 Agent 可修改自己创建且尚未执行的本地草稿。人工修改后，Agent 不能继续改写。付费、发送资料和采用模型仍需你审批。</p>
    </div>
  </Modal>;
}
