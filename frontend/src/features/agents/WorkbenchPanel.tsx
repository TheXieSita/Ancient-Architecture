import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowUpRight, Box, CircleStop, ClipboardCheck, FileText, KeyRound, Scan, ShieldCheck, Wrench} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {boxStyle, regionLabel} from '../../lib/photo';
import {pairingFile} from '../../lib/agentCenter';
import {currentWorkspace, pages, type AgentTarget} from './bridge';
import {RemotePage, type Lease, type Presentation} from './RemotePage';
import {components, Desk, kinds, labels, message, request, SessionExpired, stamp, useDesk,
  type Draft, type Project, type Snapshot, type Task} from './api';
import {Editor, Result, TaskActions} from './Tasks';
import {Authorize, Events} from './Records';
import {Scene} from './Scene';
import './center.css';
import './landscape.css';
import './bridge.css';

type Section = 'order'|'tasks'|'advice'|'versions';
const tabs: Record<Section,string> = {order:'派发任务', tasks:'项目任务', advice:'修缮建议', versions:'模型版本'};
const icons = {review:ClipboardCheck, model:Box, advice:Wrench, report:FileText, survey:Scan};
const help = {review:'列出待核事项', model:'生成独立版本', advice:'起草补采建议', report:'整理现有记录', survey:'单独核对审批'};
const scope = (region?:number|null) => region ? regionLabel(region) : '整张照片';

export default function WorkbenchPanel({target,change}:{target:AgentTarget|null;change:(t:AgentTarget|null)=>void}) {
  const [lease, grant] = useState<Lease>();
  const [presentation, set] = useState<Presentation>();
  const stop = useCallback(() => grant(undefined),[]);
  const close = useCallback(() => {change(null);set(undefined);},[change]);
  const present = useCallback((t:AgentTarget, info:Presentation) => {set(info);change(t);},[change]);
  useEffect(() => {
    const leave = () => {close();stop();};
    window.addEventListener('appnav',leave);
    return () => window.removeEventListener('appnav',leave);
  }, [stop,close]);
  return <>
    {lease && <RemotePage lease={lease} stop={stop} present={present}/>}
    {target && <div className="ac ac-bridge" onClick={e => {
      // Navigating to the current URL is a no-op for the router, so close the dock here.
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
      if (link?.href === location.href && !link.target && !link.hasAttribute('download')) close();
    }}>
      <Modal title={currentWorkspace()?.owner ? 'Agent 协作 · 快速派单' : 'Agent 协作 · ' + pages[target.page]} className="wb-dock" onClose={close}>
        <Connection target={target} presentation={presentation} lease={lease} stop={stop}
          allow={value => {grant(value);close();}}/>
      </Modal>
    </div>}
  </>;
}

type Props = {target:AgentTarget; presentation?:Presentation; lease?:Lease; stop:()=>void; allow:(value:Lease)=>void};
function Connection(props:Props) {
  const {target, presentation} = props;
  const [projects, list] = useState<Project[]>();
  const [id, choose] = useState(target.project || '');
  const [data, update] = useState(presentation?.data);
  const [expired, expire] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState('');
  const [notice, notify] = useState('');
  const [retry, refresh] = useState(0);
  const prefix = '/p/' + id;
  const serial = useRef(0);
  const reject = useCallback((e:unknown) => {
    if (e instanceof SessionExpired) {expire(true);update(undefined);list(undefined);}
    else fail(message(e));
  }, []);
  useEffect(() => {
    if (expired) return;
    const controller = new AbortController();
    const {signal} = controller;
    let timer = 0;
    async function load() {
      const seq = ++serial.current;
      try {
        const timeout = AbortSignal.any([signal,AbortSignal.timeout(12000)]);
        if (!id) {
          const items = await request<Project[]>('/projects',undefined,timeout);
          if (!signal.aborted) list(items);
          return;
        }
        if (!/^[0-9a-f]{64}$/.test(id)) throw Error('照片标识无效，请返回工作台重新选择。');
        const state = await request<Snapshot>(prefix + '/state',undefined,timeout);
        if (seq !== serial.current || signal.aborted) return;
        if (state.project.id !== id) throw Error('照片与请求不符，已中止。');
        update(state);fail('');
      } catch (err) {
        if (!signal.aborted) reject(err);
      } finally {
        if (!signal.aborted && id) timer = window.setTimeout(load,2400);
      }
    }
    void load();
    return () => {controller.abort();clearTimeout(timer);};
  }, [id,expired,prefix,retry,reject]);
  async function post<T>(path:string,body:object={}):Promise<T> {
    try {
      const result = await request<T>(prefix + path,body);
      refresh(n => n+1);
      return result;
    } catch (error) {if (error instanceof SessionExpired) reject(error);throw error;}
  }

  return <div className="ac-stack">
    {target.source === 'lingling' && <div className="wb-note"><b>灵灵代拟 · 待你确认</b>
      <p>{target.notes || '请选择要委托的任务。'}</p><small>原话只作随附记录，实际执行以核对后的参数为准。</small></div>}
    {error && <div role="alert">{error} <button onClick={() => {fail('');refresh(n => n+1);}}>重试</button></div>}
    {expired ? <form className="ac-stack" onSubmit={async e => {
      e.preventDefault();
      if (pending) return;
      const code = String(new FormData(e.currentTarget).get('code')).trim();
      wait(true);fail('');
      try {await request('/pair',{code});expire(false);}
      catch (err) {fail(message(err));}
      finally {wait(false);}
    }}>
      <h3><KeyRound/>配对这台电脑</h3>
      {location.port === '8000' && <p>也可双击本副本的「打开联动工作台.cmd」自动配对并返回首页。</p>}
      <p>请从本副本 <code>{pairingFile()}</code> 复制配对码。配对后可以在这里派发任务，外部接管默认关闭。</p>
      <label className="field">本机配对码<input autoComplete="off" type="password" name="code" required/></label>
      <button disabled={pending} className="primary">{pending ? '正在配对…' : '配对并继续'}</button>
    </form> : !id && projects ? <>
      <p>这个页面没有绑定已保存的照片。请选择本机档案，临时框选和展厅场景不会作为证据发送。</p>
      {projects.map(p => <button key={p.id} className="wb-project" onClick={() => choose(p.id)}>
        <img src={p.photo} alt=""/><span>{p.name}<small>{p.regions.length} 个已保存选区</small></span>
      </button>)}
      {!projects.length && <a href="/?agents=1">去协作中心导入照片</a>}
    </> : data && data.project.id === id ?
      <Desk.Provider value={{data,disabled:!!error,post,notify}}>
        {notice && <p role="status">{notice}</p>}
        <Board {...props} reset={!target.project ? () => {update(undefined);choose('');notify('');} : undefined}/>
      </Desk.Provider> : !error && <p role="status">正在读取本机档案…</p>}
  </div>;
}

function Board({target,presentation,lease,stop,allow,reset}:Props & {reset? :()=>void}) {
  const {data,disabled} = useDesk();
  const {project,tasks,versions} = data;
  const remote = presentation?.command;
  const [tab, view] = useState<Section>(remote?.action === 'show_task' ? 'tasks' : remote?.action === 'show_advice'
    ? 'advice' : remote?.action === 'show_version' ? 'versions' : 'order');
  const [region, select] = useState(target.region ?? null);
  const [kind, choose] = useState<Draft['kind']>(target.kind ?? 'report');
  const [editing, edit] = useState<Task|'new'>();
  const [rights, setRights] = useState(false);
  const [authorizing, authorize] = useState(false);
  const [taskId, inspect] = useState(remote?.task_id);
  const [versionId, preview] = useState(remote?.version_id);
  const task = taskId ? tasks.find(t => t.id === taskId) : tasks[0];
  const version = versionId ? versions.find(v => v.id === versionId) : versions[0];
  const area = project.regions.find(r => r.number === region);
  const broken = region != null && !area;
  const needArea = (kind === 'survey' || (target.source === 'lingling' && /选区|这处|此处|这里|这块/.test(target.notes ?? ''))) && !area;
  const component = target.component ?? 'hall';
  const initial:Partial<Draft> = {kind, component, agent:kind === 'model' ? 'blender' : 'archivist',
    width_m:{hall:12,column:.8,dougong:1.5}[component],bays:component === 'hall' ? 3 : 1,
    title:target.title || (kind === 'model' ? components[component] + '初模' : kinds[kind]),
    notes:target.notes ?? ''};
  const grants = data.grants.filter(g => !g.revoked && g.expires > Date.now()/1000 && g.scopes.includes('workbench') && g.scopes.includes('read'));
  const context = currentWorkspace()?.target;
  const available = !currentWorkspace()?.owner && context && (!context.project || context.project === project.id);
  const drafts = tasks.filter(t => t.draft.kind === 'advice' && t.status === 'completed' && t.result?.text);
  // Keep the task/model's evidence independent from the next order's draft selection.
  const shownRegion = tab === 'tasks' && task ? task.draft.region :
    tab === 'versions' && version ? version.params.region : region;
  const shownArea = project.regions.find(r => r.number === shownRegion);
  const invalidShownRegion = shownRegion != null && !shownArea;
  const query = new URLSearchParams({agents:'1',project:project.id});
  if (shownRegion) query.set('region',String(shownRegion));
  if (tab === 'tasks' && task) query.set('task',task.id);
  if (tab === 'versions' && version) query.set('version',version.id);
  const link = '/?' + query;
  const visibleVersion = tab === 'versions' ? version?.id ?? null : null;
  const [syncError, sync] = useState('');
  useEffect(() => {
    if (disabled || broken || presentation || document.hidden || invalidShownRegion) return;
    const controller = new AbortController();
    const fields = {section:'workbench',region:shownRegion,version:visibleVersion};
    void request('/p/' + project.id + '/context', fields, controller.signal).then(() => sync('')).catch(() => {
      if (!controller.signal.aborted) sync('本次选区未同步到项目上下文，请在派单前核对。');
    });
    return () => controller.abort();
  },[project.id,shownRegion,invalidShownRegion,visibleVersion,broken,disabled,presentation]);
  const model = task && versions.find(v => v.task_id === task.id);
  return <>
    <div className="ac-evidence wb-bound">
      <div><img src={project.photo} alt={project.name}/>{shownArea?.box && <span style={boxStyle(shownArea.box)}/>}</div>
      <div><div className="spread"><b>{project.name}</b>
        {reset && <button className="quiet" onClick={reset}>换档案</button>}</div>
        {tab === 'order' ? <select aria-label="工作台证据范围" value={region ?? ''} onChange={e => select(Number(e.target.value) || null)}>
          {broken && <option value={String(region)}>原选区无效，请重选</option>}
          <option value="">整张照片</option>
          {project.regions.map(r => <option key={r.number} value={r.number}>{scope(r.number)}　{r.name}</option>)}
        </select> : <small>{tab === 'advice' ? '当前项目的全部建议' : shownArea ? scope(shownArea.number) + '　' + shownArea.name
          : shownRegion ? '原选区已不可用' : '整张照片'}</small>}
      </div>
    </div>
    {syncError && <small role="alert">{syncError}</small>}
    {lease && <button className="wb-end" onClick={stop}><CircleStop/>停止接管</button>}
    <nav className="wb-tab" aria-label="协作内容">{(Object.keys(tabs) as Section[]).map(k =>
      <button key={k} aria-pressed={tab === k} onClick={() => view(k)}>{tabs[k]}</button>)}</nav>
    {tab === 'order' && <section className="ac-stack">
      <div className="wb-options">{(Object.keys(icons) as Draft['kind'][]).map(k => {
        const Icon = icons[k];
        return <button key={k} aria-pressed={kind === k} onClick={() => choose(k)}>
          <Icon/><span>{kinds[k]}<small>{help[k]}</small></span></button>;
      })}</div>
      {broken || needArea ? <p role="alert">请先选择已保存的选区。没有可用选区时，请先在照片会勘页框选并保存。</p> :
        <small>{scope(region)} · {kind === 'model' ? '按本机探测结果选择执行方。外部协作者须先获得授权。' :
          kind === 'survey' ? '调用现有会勘流程。' : '由本机档案助手整理。'}{kind === 'survey' && '涉及外发或费用，运行前须另行审批。'}</small>}
      <button className="primary" disabled={disabled || broken || needArea} onClick={() => edit('new')}>核对任务与执行方</button>
    </section>}
    {tab === 'tasks' && <section className="ac-stack">
      <select aria-label="项目任务" value={task?.id ?? ''} onChange={e => inspect(e.target.value)}>
        {!task && <option value="">暂无对应任务</option>}
        {tasks.map(t => <option key={t.id} value={t.id}>{labels[t.status]} · {t.draft.title} · {scope(t.draft.region)} · {t.id.slice(0,6)}</option>)}
      </select>
      {task && <article className="ac-stack" data-wb-task={task.id} key={task.id}>
        <div className="spread"><h3>{task.draft.title}</h3><span className="ac-tag" data-state={task.status}>{labels[task.status]}</span></div>
        <small>{scope(task.draft.region)} · {task.stage} · {stamp(task.updated)}</small>
        {task.draft.notes && <p>{task.draft.notes}</p>}
        {task.error && <p role="alert">{task.error}</p>}
        <TaskActions task={task} edit={() => edit(task)}/>
        {task.result && <Result result={task.result}/>}
        {model && <button onClick={() => {preview(model.id);view('versions');}}>查看模型 V{model.number}</button>}
        <Events task={task.id} compact/>
      </article>}
    </section>}
    {tab === 'advice' && <section className="ac-stack" data-wb-advice="true">
      <h3>项目建议 · 待人工复核</h3>
      {!drafts.length && !data.suggestions.length && <p>尚无建议。你可以在派发任务中选择「修缮建议」。</p>}
      {drafts.map(t => <article key={t.id}><small>{scope(t.draft.region)} · {components[t.draft.component]} · {stamp(t.updated)}</small>
        <Result result={t.result!}/></article>)}
      {data.suggestions.map((s,i) => <article key={i} className="wb-note"><b>{s.author} · {stamp(s.created)}</b>
        <p>{s.text}</p><small>{s.uncertainty}</small></article>)}
    </section>}
    {tab === 'versions' && (version ? <section className="ac-stack" data-wb-version={version.id}>
      <select aria-label="模型版本" value={version.id} onChange={e => preview(e.target.value)}>
        {versions.map(v => <option key={v.id} value={v.id}>V{v.number} · {v.title} · {labels[v.decision]}</option>)}
      </select>
      <Scene key={version.id} url={version.files.glb} preview={version.files.preview} name={version.title}/>
      <small>{scope(version.params.region)} · {version.quality.passed ? '检查通过' : '检查未通过'} · {version.quality.components} 个构件 · {version.quality.triangles} 个三角面</small>
      <p>推测模型，不能作为测绘依据。请在协作中心比对、审阅和采用。</p>
    </section> : <p>暂无对应模型版本。</p>)}
    <div className="wb-links">
      <a href={link}>打开协作中心<ArrowUpRight/></a>
      <a href={link + '&tab=connections'}><ShieldCheck/>管理授权</a>
      {available && !lease && <button className="quiet" onClick={() => setRights(true)} aria-haspopup="dialog">本页接管</button>}
    </div>
    {rights && <Modal title="本页接管" className="ac-modal" onClose={() => setRights(false)}>
    <section className="wb-rights">
      <div className="spread"><h3>{project.name}</h3><button className="quiet" onClick={() => authorize(true)}><KeyRound/>新建授权</button></div>
      <p>{grants.length ? '可接管的授权 · ' + grants.map(g => g.label).join('、') : '尚无接管权限。新建授权时勾选「操作已允许接管的工作台页面」。'}</p>
      <small>开启后可展示项目任务、建议和模型{context?.project && currentWorkspace()?.handlers ? '，定位选区并打开报告' : ''}。切至后台、离开本页或 10 分钟后停止。审批和采用由你决定。</small>
      {!lease && <button disabled={!available || !grants.length || disabled || broken} onClick={() => {
          if (available && context) allow({page:context.page, project:project.id, context:context.project,
            region, session_id:crypto.randomUUID().replaceAll('-','')});
        }}>允许本页接管</button>}
    </section></Modal>}
    {authorizing && <Authorize close={() => authorize(false)}/>}
    {editing && <Editor region={region} initial={initial} task={editing === 'new' ? undefined : editing}
      close={() => edit(undefined)} saved={t => {edit(undefined);inspect(t.id);view('tasks');}}/>}
  </>;
}
