import {useCallback, useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {BookOpenCheck, Boxes, Cable, CircleStop, ClipboardList, Copy, Eye, EyeOff, FileImage, ImagePlus, KeyRound, RefreshCw, ShieldCheck, Sun, Moon, ChevronDown} from 'lucide-react';
import {readPhoto} from '../../lib/photo';
import {pairingFile} from '../../lib/agentCenter';
import {Desk, message, request, SessionExpired, useAction, type Project, type Snapshot} from './api';
import {Scene} from './Scene';
import {Versions, type ViewMode} from './Versions';
import {Tasks} from './Tasks';
import {Areas} from './Areas';
import {Access, Audit} from './Records';
import {useAtmosphere} from '../../lib/atmosphere';
import {useAgentWorkspace} from './bridge';
import {AnimatedBackground} from '../../ui/primitives/animated-background';
import './center.css';
import './landscape.css';
import './workspace.css';
import './pairing.css';

const sections = [
  {text: '协作工作台', icon: Boxes},
  {text: '连接与授权', icon: Cable},
  {text: '费用与审计', icon: BookOpenCheck},
];

type LocalPairProps = {inline?: boolean; photo?: {url:string; file:File}; cancel?:()=>void};
export function PairWorkbench(props:LocalPairProps) {
  const [pending,wait]=useState(false);
  const [error,fail]=useState('');
  async function connect(code:string) {
    if(pending)return;
    wait(true);
    fail('');
    try {await request('/pair',{code});}
    catch (e) {fail(message(e));}
    finally {wait(false);}
  }
  const pair=<Pair {...props} workbench pending={pending} error={error} connect={connect}/>;
  if (props.inline) return pair;
  return <main className="ac ac-integrated" data-gate="true">
    <div className="ac-paper">{pair}</div>
  </main>;
}

const steps = [
  {icon: FileImage, title: '照片', detail: '选择一张现场照片，框出要核对的构件。'},
  {icon: ShieldCheck, title: '授权', detail: '在当前项目中，按需授予外部 Agent 权限。'},
  {icon: ClipboardList, title: '派单', detail: '核对选区、执行方和任务内容，再决定是否运行。'},
  {icon: Boxes, title: '版本验收', detail: '逐版对照照片和任务记录，由你决定是否采用。'},
];

function PairGuide() {
  const [model, setModel] = useState(false);
  return <section className="ac-pair-guide">
    <div className="spread">
      <h2>{model ? '示范模型' : '协作流程'}</h2>
      <button type="button" className="quiet small" onClick={()=>setModel(!model)}>
        {model ? <ClipboardList aria-hidden/> : <Boxes aria-hidden/>}
        {model ? '返回协作流程' : '查看示范模型'}
      </button>
    </div>
    {model ? <Scene><strong>听雨轩</strong><span>公开示范模型</span></Scene> :
      <ol>{steps.map(({title, detail, icon:Icon})=>
        <li key={title}><span><Icon aria-hidden/></span><div><h3>{title}</h3><p>{detail}</p></div></li>
      )}</ol>}
  </section>;
}

function Pair({error, pending, connect, workbench, inline, photo, cancel}: LocalPairProps & {
  error: string; pending: boolean; connect: (code: string) => void; workbench?: boolean;
}) {
  const codeId = useId();
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState('');
  useEffect(()=>{
    function conceal() { if (document.hidden) setShow(false); }
    document.addEventListener('visibilitychange',conceal);
    return ()=>document.removeEventListener('visibilitychange',conceal);
  },[]);
  useEffect(()=>{
    if (!copied) return;
    const timer = window.setTimeout(()=>setCopied(''),3500);
    return ()=>window.clearTimeout(timer);
  },[copied]);
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(pairingFile());
      setCopied('已复制配对文件路径。');
    } catch {
      setCopied('复制失败，请手动选择并复制路径。');
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code')).trim();
    setShow(false);
    if (code) connect(code);
    e.currentTarget.reset();
  }
  const form=<form className={inline?'archive-pair':'ac-stack'} onSubmit={submit}>
    {!inline && <div className="ac-secure"><ShieldCheck/>仅限本机访问</div>}
    <h2>{inline && <ShieldCheck aria-hidden/>}{workbench?'配对后访问本机资料':'连接协作工作台'}</h2>
    <p>{window.desktopFiles ? '在本地档案目录里' : '在项目文件夹里'}找到配对码文件，复制本次配对码。</p>
    <div className="ac-pair-path">
      <code>{pairingFile()}</code>
      <button type="button" className="quiet small" onClick={copyPath}><Copy aria-hidden/>复制路径</button>
    </div>
    {copied && <small role="status">{copied}</small>}
    <div className="field">
      <label htmlFor={codeId}>本机配对码</label>
      <div className="ac-pair-code">
        <input id={codeId} name="code" type={show?'text':'password'} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={100} required disabled={pending} placeholder="粘贴配对码"/>
        <button type="button" className="quiet small" aria-label={show?'隐藏配对码':'显示配对码'} aria-pressed={show} disabled={pending} onClick={()=>setShow(!show)}>
          {show ? <EyeOff aria-hidden/> : <Eye aria-hidden/>}{show ? '隐藏' : '显示'}
        </button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={pending}><KeyRound/>{pending ? '正在连接…' : '配对并进入'}</button>
    {location.port === '8000' && <p className="ac-launch-tip">也可双击「打开联动工作台.cmd」自动配对。</p>}
    {cancel && <button type="button" className="quiet" disabled={pending} onClick={cancel}>取消，返回选图</button>}
    <small>{inline?'配对码仅限本机使用，请勿分享。':'配对码仅可使用一次，请勿分享。'}</small>
  </form>;
  if (inline) return form;
  return <div className="ac-gate ac-pairing">
    <div className="ac-intro">
      <h1>{photo?'现场照片':workbench?'本机工作台':'Agent 协作中心'}<span>。</span></h1>
      <p>{photo?'原图仅在浏览器内预览。配对后可继续会勘。':workbench?
        '配对后继续当前操作。外部 Agent 仍需单独授权。':'从现场照片出发，分派建模任务，逐版核对构件与证据。'}</p>
    </div>
    {photo ? <figure className="ac-scene ac-pair-photo">
      <img src={photo.url} alt={'待会勘的本机原图：'+photo.file.name}/>
      <figcaption>{photo.file.name}</figcaption>
    </figure> : <PairGuide/>}
    {form}
  </div>;
}

async function importPhoto(input: File) {
  const photo = await readPhoto(input);
  URL.revokeObjectURL(photo.url);
  return request<Project>('/projects', input.slice(0, input.size, photo.mime));
}

function Workspace({id, projects, changeProject, expire, night, toggleLight}: {
  night: boolean; toggleLight: () => void;
  id: string; projects: Project[]; changeProject: (id: string, add?: Project) => void; expire: () => void;
}) {
  const [section, open] = useState(() => {
    const tab = new URLSearchParams(location.search).get('tab');
    return tab === 'connections' ? 1 : tab === 'audit' ? 2 : 0;
  });
  function switchSection(index: number) {
    const url = new URL(location.href);
    if (index === 0) url.searchParams.delete('tab');
    else url.searchParams.set('tab', index === 1 ? 'connections' : 'audit');
    history.replaceState(history.state, '', url);
    window.dispatchEvent(new Event('agent-selection'));
    open(index);
  }
  const [areaOpen, openArea] = useState(false);
  const [pane, showPane] = useState<'versions'|'tasks'>(() => new URLSearchParams(location.search).has('task') ? 'tasks' : 'versions');
  // A missing or malformed explicit reference must never turn into a whole-photo job.
  const [area, selectArea] = useState<number | null>(() => {
    const query = new URLSearchParams(location.search);
    if (!query.has('region')) return null;
    const value = query.get('region')!;
    return query.get('project') === id && /^[1-9]\d{0,5}$|^1000000$/.test(value)
      && query.getAll('region').length === 1 ? Number(value) : -1;
  });
  function applyArea(n: number | null) {
    const url = new URL(location.href);
    url.searchParams.set('project', id);
    if (n === null) url.searchParams.delete('region');
    else url.searchParams.set('region', String(n));
    history.replaceState(history.state, '', url);
    window.dispatchEvent(new Event('agent-selection'));
    selectArea(n);
    openArea(false);
  }
  const [version, focusVersion] = useState(() => new URLSearchParams(location.search).get('version') ?? '');
  const [preferred, prefer] = useState('');
  const [activeTask, selectTask] = useState<string | undefined>(() => new URLSearchParams(location.search).get('task') ?? undefined);
  const [mode, switchView] = useState<ViewMode>('model');
  const [data, update] = useState<Snapshot>();
  const [failure, fail] = useState('');
  const [notice, notify] = useState('');
  const refresh = useRef<() => Promise<void>>(async () => {});
  const file = useRef<HTMLInputElement>(null);
  const {act, pending, error} = useAction();
  const prefix = '/p/' + encodeURIComponent(id);
  const reload = () => refresh.current();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 5200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let timer: number;
    let previous: Snapshot | undefined;
    let requestId = 0;
    async function sync() {
      window.clearTimeout(timer);
      const current = ++requestId;
      let delay = 4500;
      try {
        const fresh = await request<Snapshot>(prefix + '/state', undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
        if (signal.aborted || current !== requestId) return;
        if (fresh.project.id !== id) throw Error('项目与所选档案不符，已阻止操作。');
        // Initially open the adopted version. New output may follow automatically until the user pins a version.
        const latest = fresh.versions[0]?.id;
        if (!previous || previous.adopted !== fresh.adopted) prefer(fresh.adopted ?? latest ?? '');
        else if (latest && latest !== previous.versions[0]?.id) prefer(latest);
        previous = fresh;
        update(fresh);
        fail('');
        if (fresh.tasks.some(t => t.status === 'queued' || t.status === 'running')) delay = 1100;
      } catch (e) {
        if (signal.aborted || current !== requestId) return;
        if (e instanceof SessionExpired) return expire();
        fail(message(e));
      }
      if (!signal.aborted && !document.hidden) timer = window.setTimeout(sync, delay);
    }
    refresh.current = sync;
    void sync();
    function resume() {
      if (!document.hidden) reload();
      else window.clearTimeout(timer);
    }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [prefix, id, expire]);

  // Only explicitly selected project references reach the client context. Never send form drafts.
  const shownVersion = data?.versions.find(v => v.id === version)?.id
    ?? data?.versions.find(v => v.id === preferred)?.id ?? data?.versions[0]?.id ?? null;
  const invalidArea = !!data && area !== null && !data.project.regions.some(r => r.number === area);
  const ready = !!data && !failure && !invalidArea;
  useAgentWorkspace(ready ? {page:'desk', project:id, region:area, kind:'model'} : null, undefined, 'agents');
  const photoPage = data && data.project.page + (area && !invalidArea ? '&region=' + area : '');
  const [contextError, contextStatus] = useState('');
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const fields = {section: ['workbench', 'connections', 'audit'][section], region: area, version: shownVersion};
    let retry: number;
    async function publish() {
      try {
        await request(prefix + '/context', fields, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (!controller.signal.aborted) contextStatus('');
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof SessionExpired) return expire();
        contextStatus('暂未同步当前选区与视图，正在重试。');
        retry = window.setTimeout(publish, 4500);
      }
    }
    void publish();
    return () => {controller.abort(); window.clearTimeout(retry);};
  }, [ready, area, section, shownVersion, prefix, expire]);

  async function post<T>(path: string, body: object = {}): Promise<T> {
    const route = path === '/regions' ? '/api/detail-photos/' + encodeURIComponent(id) + '/regions' : prefix + path;
    try {
      const result = await request<T>(route, body);
      // Keep the initiating control busy until the snapshot reflects the write.
      await reload();
      return result;
    } catch (e) {
      if (e instanceof SessionExpired) expire();
      else reload();
      throw e;
    }
  }

  function upload(input: File) {
    act(async () => {
      try {
        const record = await importPhoto(input);
        changeProject(record.id, record);
        if (record.id === id) {reload();notify('这张照片已在当前项目。');}
      } catch (e) {
        if (e instanceof SessionExpired) expire();
        throw e;
      }
    });
  }
  return <>
    <div className="ac-work">
      <header className="ac-context">
      <h1 className="visually-hidden">Agent 协作中心</h1>
      <nav aria-label="协作中心导航">
        <AnimatedBackground value={String(section)} className="ac-tab-marker">
          {sections.map(({text, icon: Icon}, i) => <button key={i} data-id={String(i)} aria-current={i === section ? 'page' : undefined}
            onClick={() => switchSection(i)}><Icon/>{text}</button>)}
        </AnimatedBackground>
      </nav>
        <label className="ac-project">
          <span>当前档案</span>
          <select value={id} aria-label="选择照片项目" disabled={pending} onChange={e => changeProject(e.target.value)}>
            {projects.map(p => <option value={p.id} key={p.id}>{p.id === id ? data?.project.name ?? p.name : p.name}</option>)}
          </select><ChevronDown/>
        </label>
        <input hidden type="file" accept="image/jpeg,image/webp,image/png" aria-label="上传照片" ref={file} onChange={e => {
          const input = e.target.files?.[0];
          if (input) upload(input);
          e.target.value = '';
        }}/>
        <button className="ac-upload" aria-label="导入照片" title="导入照片" disabled={pending} onClick={() => file.current?.click()}>
          <ImagePlus/>{pending ? '处理中…' : '导入照片'}
        </button>
        {data && <div className="ac-context-meta">
          <a className="ac-link" aria-label="照片会勘" title="返回当前照片会勘" href={photoPage} ><FileImage/>照片会勘</a>
          <button className="quiet" aria-label="刷新项目" title="刷新项目" onClick={reload}><RefreshCw/></button>
        </div>}
        <div className="ac-emergency">
      <button className="ac-light" onClick={toggleLight} title={night ? '切换日景' : '切换夜景'} aria-label={night ? '切换日景' : '切换夜景'}>{night ? <Sun/> : <Moon/>}</button>
      <button className="ac-halt" aria-label="全部停止" disabled={!data || pending}
        title="停止当前项目的活动任务，撤销本项目全部授权" onClick={() => act(async () => {
          await post('/stop');
          notify('本项目活动任务已停止，全部授权已撤销。');
        })}><CircleStop/>全部停止</button></div>
      </header>
      {invalidArea && <div className="ac-note spread" role="alert">当前档案中找不到指定选区，请重新选择证据后再建任务。<button onClick={() => {switchSection(0);openArea(true);}}>重新选择</button></div>}
      {failure && <div className="ac-note spread" role="alert">{failure} {data && '当前显示最后一次读取结果。'}<button onClick={reload}>重新读取</button></div>}
      {error && <p className="ac-note" role="alert">{error}</p>}
      {contextError && <p role="status">{contextError}</p>}
      {notice && <p className="ac-toast" role="status">{notice}</p>}
      {!data ? !failure && <p role="status">正在读取项目记录…</p> :
        <Desk.Provider value={{data, disabled: !!failure, post, notify}}>
          {section === 0 && <div className="ac-pane-toggle" role="group" aria-label="工作区面板">
            <button aria-pressed={pane === 'versions'} onClick={() => showPane('versions')}>模型与照片</button>
            <button aria-pressed={pane === 'tasks'} onClick={() => showPane('tasks')}>任务分派</button>
          </div>}
          <div className="ac-board" data-pane={pane} hidden={section !== 0} inert={section !== 0}>
            <Versions active={shownVersion} select={vid => {
              focusVersion(vid);
              selectTask(data.versions.find(v => v.id === vid)?.task_id);
            }} mode={mode} switchView={switchView} area={invalidArea ? null : area} photoPage={photoPage!}/>
            {section === 0 && <Tasks invalidArea={invalidArea} region={invalidArea ? null : area} active={activeTask} setActive={selectTask} showVersion={id => {
              focusVersion(id);
              switchView('model');
              showPane('versions');
            }} openArea={() => openArea(true)}/>}
          </div>
          {section === 1 ? <Access key={data.project.id} photoPage={photoPage || data.project.page}/> : section === 2 ? <Audit/> : null}
          {areaOpen && <Areas active={invalidArea ? null : area} select={applyArea} close={() => openArea(false)}/>}
        </Desk.Provider>}

    </div>
  </>;
}

export default function AgentCenter({code}: {code: string | null}) {
  const atmo = useAtmosphere('agents');
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, choose] = useState('');
  const [empty, markEmpty] = useState(false);
  const first = useAction();
  const [pair, requirePair] = useState(false);
  const [error, fail] = useState('');
  const [pending, wait] = useState(true);
  const init = useRef(false);
  async function connect(value?: string | null) {
    wait(true);
    fail('');
    try {
      if (value) await request('/pair', {code: value});
      if (value && new URLSearchParams(location.search).get('home') === '1') {
        location.replace('/');
        return;
      }
      const list = await request<Project[]>('/projects');
      markEmpty(list.length === 0);
      requirePair(false);
      if (!list.length) return;
      const wanted = new URLSearchParams(location.search).get('project');
      const initial = wanted ? list.find(p => p.id === wanted) : list[0];
      setProjects(list);
      choose(initial?.id ?? '');
      if (!initial) fail('当前档案库中没有这张照片，请返回工作台核对，或重新选择档案。');
    } catch (e) {
      if (e instanceof SessionExpired) requirePair(true);
      if (!(e instanceof SessionExpired) || value) fail(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!init.current) {init.current = true;void connect(code);}
  }, [code]);
  function switchProject(id: string, add?: Project) {
    fail('');
    if (add) setProjects(p => [add, ...p.filter(x => x.id !== id)]);
    choose(id);
    const url = new URL(location.href);
    url.searchParams.set('project', id);
    if (selected !== id) for (const key of ['region', 'task', 'version']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
    window.dispatchEvent(new Event('agent-selection'));
  }
  const expire = useCallback(() => {
    choose('');
    setProjects([]);
    requirePair(true);
    fail('会话已失效，请重新配对。');
  }, []);
  return <main className="ac ac-integrated" data-gate={pair || !selected ? 'true' : undefined}>
    <div className="ac-paper">
    {pair ? <Pair pending={pending} connect={connect} error={error}/> :
      empty && !selected ? <div className="ac-gate">
            <div className="ac-intro"><h1>Agent 协作中心</h1></div>
        <Scene><strong>听雨轩</strong><span>公开示范模型</span></Scene>
        <div className="ac-stack ac-first">
          <h2>建立首个照片项目</h2>
          <p>选取一张可用于会勘的照片，保存到本机后即可框选证据、分派任务。</p>
          <label className="field">导入照片
            <input type="file" accept="image/jpeg,image/webp,image/png" disabled={first.pending} onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) first.act(async () => {
                try {
                  const photo = await importPhoto(file);
                  switchProject(photo.id, photo);
                } catch (error) {
                  if (error instanceof SessionExpired) expire();
                  throw error;
                }
              });
            }}/>
          </label>
          <small>JPG、PNG 或静态 WebP，最多 10 MiB 和 2400 万像素。</small>
          {first.pending && <p role="status">正在导入…</p>}
          {first.error && <p role="alert">{first.error}</p>}
        </div>
      </div> : selected ? <>
        {error && <p className="ac-note" role="alert">{error}</p>}
        <Workspace key={selected} id={selected} projects={projects} changeProject={switchProject} expire={expire}
          night={atmo.time === 'night'} toggleLight={() => atmo.setPicture(atmo.time === 'night' ? 'day' : 'night')}/>
      </> : <div className="ac-loading">

        {pending ? <p role="status">正在连接本机协作服务…</p> : <><p role="alert">{error}</p>
          {projects.length ? <select aria-label="选择照片项目" defaultValue="" onChange={e => switchProject(e.target.value)}>
            <option value="" disabled>请选择照片档案</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select> : <button onClick={() => connect()}>重新连接</button>}</>}
      </div>}
    </div>
  </main>;
}
