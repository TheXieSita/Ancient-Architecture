import {useEffect, useState, useSyncExternalStore, type FormEvent} from 'react';
import {Cable, ClipboardCopy, KeyRound, ShieldCheck, BookOpenCheck, Download, ChevronLeft, ChevronRight, RefreshCw, ScrollText, ReceiptText, ListChecks} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {request, labels, stamp, useAction, useDesk, type Grant, type Task} from './api';
import {WorkbenchStatus} from './WorkbenchStatus';
import './records.css';

const permissions: Record<string, string> = {
  read: '读取档案与任务报告', photos: '读取照片预览', models: '读取、导入与下载模型',
  tasks: '创建和控制任务', workflows: '会勘、复核清单与项目报告', advice: '起草和提交修缮建议',
  workbench: '操作已允许接管的工作台页面',
};

export function Authorize({close}: {close: () => void}) {
  const {data, post, disabled} = useDesk();
  const [grant, issued] = useState<Grant & {token: string}>();
  const [copied, copy] = useState('');
  const {act, pending, error} = useAction();
  function allow(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    act(async () => {
      const label = String(form.get('label')).trim();
      if (!label) throw Error('请填写接入方名称。');
      const scopes = ['read', ...form.getAll('scope')];
      issued(await post<Grant & {token: string}>('/grants', {label, minutes: Number(form.get('minutes')), scopes}));
    });
  }
  return <Modal title={grant ? '接入令牌仅显示一次' : '新建项目授权'} onClose={close} className="ac-modal ac-permissions">
    {grant ? <div className="ac-stack">
      <p><b>{grant.label}</b>　有效至 {stamp(grant.expires)}</p>
      <label className="field">仅交给可信的本机客户端
        <input type="password" readOnly value={grant.token} autoComplete="off" onFocus={e => e.target.select()}/>
      </label>
      <div className="row">
        <button onClick={async () => {
          try {await navigator.clipboard.writeText(grant.token);copy('已复制，请妥善保管。');}
          catch {copy('复制失败，请选中令牌后手动复制。');}
        }}><ClipboardCopy/>复制令牌</button>
        <span role="status">{copied}</span>
      </div>
      <ConnectionHelp/>
      <Guide/>
      <button className="primary" onClick={close}>完成</button>
    </div> : <form className="ac-stack" onSubmit={allow}>
      <p>仅授权「{data.project.name}」。外部客户端可能将获准读取的资料发给服务商，请核对接入方和权限范围。</p>
      <div className="ac-fields">
        <label className="field">接入方名称<input name="label" required maxLength={60} placeholder="如，勘察组客户端"/></label>
        <label className="field">有效期（分钟）<input name="minutes" type="number" defaultValue="30" min="1" max="480" required/></label>
      </div>
      <fieldset>
        <legend>允许的操作</legend>
        <div className="ac-privileges">{Object.entries(permissions).map(([id, label]) => <label className="ac-check" key={id}>
          <input type="checkbox" name="scope" value={id} defaultChecked={id === 'read'} disabled={id === 'read'}/>
          <span>{label} <small>{id}</small></span>
        </label>)}</div>
      </fieldset>
      <p className="ac-note">派单需任务权限及对应业务权限。操作页面还需手动开启接管。外部客户端不能审批、采用或拒绝模型，也不能删除原件。</p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={pending || disabled}><KeyRound/>{pending ? '正在生成…' : '生成访问令牌'}</button>
    </form>}
  </Modal>;
}

function ConnectionHelp() {
  const [instance,setInstance]=useState('');
  useEffect(() => {
    const controller = new AbortController();
    void request<{instance:string}>('/instance', undefined, controller.signal)
      .then(info=>{if (!controller.signal.aborted && /^[0-9a-f]{40}$/.test(info.instance)) setInstance(info.instance);})
      .catch(()=>{});
    return ()=>controller.abort();
  }, []);
  const executable = window.desktopFiles?.mcpExecutable;
  return <div className="ac-note">
    {executable ? <>
      <p>在本机 Agent 中添加 MCP 标准输入输出连接，程序选择下方文件，参数填写 <code>--mcp</code>。连接时保持桌面版打开，重启后请更新端口。</p>
      <pre>{executable}</pre>
    </> : <>
      <p>MCP 是供客户端调用结构化工具的协议。在本机客户端配置标准输入输出连接，工作目录设为当前项目根目录。</p>
      <pre>{String.raw`.venv\Scripts\python.exe -m backend.collab.mcp_server`}</pre>
    </>}
    <p>在该连接的环境变量 <code>GUJIAN_AGENT_TOKEN</code> 中填写令牌，将 <code>GUJIAN_AGENT_PORT</code> 设为 {location.port}。实际调用请查审计日志。</p>
    {instance && <><p>可选填 <code>GUJIAN_AGENT_INSTANCE</code> 来核对本次启动。重启服务后请重新复制实例编号。</p><pre>{instance}</pre></>}
  </div>;
}

function Guide({settings = false}: {settings?: boolean}) {
  const {notify} = useDesk();
  const [help, toggle] = useState(false);
  const [manual, show] = useState(false);
  const [copied, confirm] = useState(false);
  const prompt = '请先读取古建修缮局 MCP 资源 gujian://guide/AGENTS.md。不支持资源时调用 read_agent_guide({})，有仓库访问权也可以读根目录 AGENTS.md。读完后调用 project_context({})，核对授权照片和选区。先报告当前范围与待确认事项，不创建任务，不向外发送资料。';
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      if (settings) notify('已复制接入提示，不包含令牌和项目资料。');
      confirm(true);
      show(false);
    } catch {confirm(false);show(true);}
  }

  return <div className="ac-guide">
    <h3><BookOpenCheck/>给外部 Agent 的使用指南</h3>
    <p>首次连接时会提示读取 AGENTS.md。若客户端未读取，可把接入提示发给它。</p>
    <div className="ac-guide-actions">
      {settings && <button onClick={() => toggle(true)}><Cable/>配置 MCP</button>}
      <button onClick={copy}><ClipboardCopy/>复制接入提示</button>
      <a href="/api/agent/guide" className="ac-link" download="AGENTS.md"><Download/>下载 AGENTS.md</a>
    </div>
    {copied && !settings && <small role="status">已复制接入提示，不包含令牌和项目资料。</small>}
    {help && <Modal title="配置 MCP 连接" onClose={() => toggle(false)} className="ac-modal"><ConnectionHelp/></Modal>}
    {manual && <Modal title="复制接入提示" onClose={() => show(false)} className="ac-modal">
      <label className="field">请手动复制接入提示<textarea readOnly rows={6} value={prompt} onFocus={e => e.target.select()}/></label>
    </Modal>}
  </div>;
}

function observeSize(notify: () => void) {
  window.addEventListener('resize',notify);
  return () => window.removeEventListener('resize',notify);
}
function usePageSize() {
  return useSyncExternalStore(observeSize, () =>
    innerWidth < 600 || innerHeight < 750 ? 4 : innerHeight < 850 ? 5 : innerHeight < 950 ? 6 : innerHeight < 1060 ? 7 : 8);
}

// Page the actual snapshot. Always show a valid page after a resize or a shorter refresh.
function usePages<T>(items:T[], size:number, label:string) {
  const [index, go] = useState(0);
  const count = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(index, count - 1);
  const start = page * size;
  const rows = items.slice(start, start + size);
  const controls = count > 1 && <div className="ac-turn" role="group" aria-label={label + '分页'}>
    <small aria-live="polite">{start + 1}–{start + rows.length} / {items.length} 条</small>
    <button className="quiet" disabled={!page} aria-label={label + '上一页'} onClick={() => go(page - 1)}><ChevronLeft/></button>
    <select aria-label={label + '页码'} value={page} onChange={e => go(Number(e.target.value))}>
      {Array.from({length:count}, (_, n) => <option key={n} value={n}>{n + 1} / {count}</option>)}
    </select>
    <button className="quiet" disabled={page === count - 1} aria-label={label + '下一页'} onClick={() => go(page + 1)}><ChevronRight/></button>
  </div>;
  return {rows,controls};
}

function RecordSwitch({names, right, set}: {names:[string,string]; right:boolean; set:(r:boolean) => void}) {
  return <div role="group" aria-label="切换内容" className="ac-record-switch">
    {names.map((name, i) => <button key={name} aria-pressed={right === !!i} onClick={() => set(!!i)}>{name}</button>)}
  </div>;
}

function GrantRow({grant}: {grant: Grant}) {
  const {disabled, post, notify} = useDesk();
  const {act, pending, error} = useAction();
  const [detail, view] = useState(false);
  const state = grant.revoked ? '已撤销' : grant.expires <= Date.now() / 1000 ? '已到期' : '有效';
  return <div className="ac-register-line">
    <button className="bare ac-register-main" onClick={() => view(true)}>
      <strong>{grant.label}</strong>
      <small>{grant.id.slice(0,6)}　{grant.scopes.length} 项权限　有效至 {stamp(grant.expires)}</small>
    </button>
    <span className="ac-tag" data-state={state === '有效' ? 'completed' : 'paused'}>{state}</span>
    {state === '有效' && <button className="quiet" disabled={pending || disabled} onClick={() => act(async () => {
      await post('/grants/' + grant.id + '/revoke');
      notify('已撤销 ' + grant.label + ' 的授权。');
    })}>撤销授权</button>}
    {error && <p role="alert">{error}</p>}
    {detail && <Modal title="查看项目授权" className="ac-modal" onClose={() => view(false)}>
      <div className="ac-stack"><strong>{grant.label}　{state}</strong>
        <small>{grant.id}　有效至 {stamp(grant.expires)}</small>
        <div className="ac-note">{grant.scopes.map(key => <p key={key}>{permissions[key] ?? key}　<small>{key}</small></p>)}</div>
      </div>
    </Modal>}
  </div>;
}

export function Access({photoPage}: {photoPage:string}) {
  const [status,check]=useState(false);
  const {data, disabled, post, notify} = useDesk();
  const {act, pending, error} = useAction();
  const [newGrant, create] = useState(false);
  const [selected, pick] = useState('');
  const [right, choose] = useState(true);
  const size = usePageSize();
  const agents = usePages(data.agents, size === 4 ? 6 : 12, '执行方');
  const grants = usePages(data.grants, Math.max(2, size - 2), '项目授权');
  const current = agents.rows.find(agent => agent.id === selected) ?? agents.rows[0];
  return <div className="ac-records ac-register ac-access">
    <RecordSwitch names={['执行方','项目授权']} right={right} set={choose}/>
    <section data-shown={!right}>
      <div className="ac-register-head"><h2><Cable/>本机执行方 <small>{data.agents.filter(a => a.available).length} 项可调度</small></h2>
        <button disabled={disabled || pending} onClick={() => act(async () => {
          await post('/discover');
          notify('已重新探测本机执行方。');
        })}><RefreshCw/>{pending ? '探测中…' : '重新探测'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <small>本机可自动调度　{data.agents.filter(a => a.available).map(a => a.name).join('、') || '暂无'}</small>
      <p className="ac-note">本机安全探测记录 · 未通过隔离验证的客户端仅记录安装状态。</p>
      <div className="ac-roster">{agents.rows.map(agent =>
        <button key={agent.id} className="bare" aria-pressed={current?.id === agent.id} onClick={() => pick(agent.id)}>
          <span>{agent.name}</span>
          <span className="ac-tag" data-state={agent.available ? 'completed' : 'paused'}>{agent.available ? '可调度' : '仅探测'}</span>
        </button>
      )}</div>
      {agents.controls}
      {current ? <div className="ac-operator" aria-live="polite">
        <h3>{current.name}</h3>
        <p>{current.detail}</p>{!!current.capabilities.length && <small>{current.capabilities.join('　')}</small>}
      </div> : <p>暂未获得执行方信息，请重新探测。</p>}
    </section>
    <section data-shown={right}>
      <div className="ac-register-head"><h2><ShieldCheck/>项目授权</h2>
        <div className="ac-mcp-controls">
          <button aria-haspopup="dialog" onClick={()=>check(true)}><Cable/>连接工作台</button>
          <button className="primary" disabled={disabled} onClick={() => create(true)}><KeyRound/>新建授权</button>
        </div>
      </div>
      <p className="ac-note"><b>标准 MCP 外部客户端接入</b>　兼容该协议的客户端可凭项目授权连接，无需列入本机执行方。</p>
      {grants.rows.length ? <>
        <small>点击名称查看权限。撤销后，该授权下的未完成任务将停止执行。</small>
        <div>{grants.rows.map(g => <GrantRow key={g.id} grant={g}/>)}</div>
        {grants.controls}
      </> : <>
        <p>本项目暂无授权记录。</p>
        <ConnectionHelp/>
      </>}
      <Guide settings={!!grants.rows.length}/>
      {!window.desktopFiles && <button className="quiet" disabled={pending} onClick={() => act(async () => {
        await request('/logout', {});
        location.reload();
      })}>退出本次配对</button>}
    </section>
    {status && <WorkbenchStatus key={data.project.id} href={photoPage} close={()=>check(false)} authorize={()=>{check(false);create(true);}}/>}
    {newGrant && <Authorize close={() => create(false)}/>}
  </div>;
}

export function Events({task, compact}: {task?: string; compact?: boolean}) {
  const {data} = useDesk();
  const entries = data.events.filter(e => !task || e.task_id === task);
  const [selected, open] = useState<typeof entries[number]>();
  const pages = usePages(entries, usePageSize(), '审计日志');
  if (compact) return <ol className="ac-timeline" aria-label="最近执行记录">
    {entries.slice(0,4).map(event => <li key={event.id}>
      <div><strong>{event.actor}</strong><time>{stamp(event.created).slice(-8)}</time></div>
      <p>{event.message}</p>
    </li>)}
    {!entries.length && <li>暂无执行记录。</li>}
  </ol>;
  return <>
    <ol className="ac-timeline ac-ledger" aria-label="项目审计记录">
      {pages.rows.map(event => <li key={event.id}>
        <button className="bare" onClick={() => open(event)}>
          <span><strong>{event.actor}</strong><time>{stamp(event.created)}</time></span>
          <span><span>{event.message}</span>{event.task_id && <small>任务 {event.task_id.slice(0,6)}</small>}</span>
        </button>
      </li>)}
      {!entries.length && <li>暂无执行记录。</li>}
    </ol>
    {pages.controls}
    {selected && <Modal title="审计详情" className="ac-modal" onClose={() => open(undefined)}>
      <div className="ac-stack"><strong>{selected.actor}　<time>{stamp(selected.created)}</time></strong>
        <p>{selected.message}</p>{selected.task_id && <small>任务　{selected.task_id}</small>}
      </div>
    </Modal>}
  </>;
}

function Charge({task, close}: {task: Task; close: () => void}) {
  const {post, disabled, notify} = useDesk();
  const {act, pending, error} = useAction();
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('CNY');
  const [confirm, verify] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirm) return verify(true);
    act(async () => {
      await post('/tasks/' + task.id + '/charge', {amount: Number(amount), currency});
      notify('已记录实付金额，详见审计日志。');
      close();
    });
  }
  return <Modal title="核对实付金额" onClose={close} className="ac-modal">
    <form className="ac-stack" onSubmit={submit}>
      <b>{task.draft.title}　{labels[task.status]}</b>
      <small>任务　{task.id}</small>
      <p>请按服务商账单填写，最多四位小数。提交后仅记录一次，不会发起付款。</p>
      {confirm ? <p className="ac-note">确认记入本次实付金额 <b>{amount} {currency}</b>？提交后无法修改。</p> :
        <div className="ac-fields">
          <label className="field">实付金额
            <input type="number" inputMode="decimal" required min="0" max="1000000" step="0.0001"
              value={amount} onChange={e => setAmount(e.target.value)}/>
          </label>
          <label className="field">账单币种
            <select value={currency} onChange={e => setCurrency(e.target.value)}>
              <option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option>
            </select>
          </label>
        </div>}
      {error && <p role="alert">{error}</p>}
      <div className="ac-actions">
        {confirm && <button type="button" disabled={pending} onClick={() => verify(false)}>返回修改</button>}
        <button className="primary" type="submit" disabled={pending || disabled}>
          {pending ? '记录中…' : confirm ? '确认记账' : '核对账单'}
        </button>
      </div>
    </form>
  </Modal>;
}

function Suggestions({close}: {close:()=>void}) {
  const {data} = useDesk();
  const {rows, controls} = usePages(data.suggestions, 1, '修缮建议');
  return <Modal title="修缮建议" className="ac-modal" onClose={close}>
    {rows.length ? <div className="ac-stack">
      {controls}
      <strong>{rows[0].author}　<time>{stamp(rows[0].created)}</time></strong>
      <p>{rows[0].text}</p><p className="ac-note">待核实　{rows[0].uncertainty}</p>
    </div> : <p>本项目暂无外部建议。</p>}
  </Modal>;
}

function fee(t:Task) {
  if (t.cost === null) return '金额未知';
  return t.currency ? t.cost + ' ' + t.currency : t.cost === 0 ? '未计费' : String(t.cost);
}

export function Audit() {
  const {data} = useDesk();
  const [task, filter] = useState('');
  const [charge, record] = useState<Task>();
  const [selected, show] = useState('');
  const [right, choose] = useState(false);
  const [suggestions, read] = useState(false);
  const {rows, controls} = usePages(data.tasks, usePageSize(), '费用记录');
  const unknown = data.tasks.filter(t => t.cost === null).length;
  const detail = data.tasks.find(t => t.id === selected);
  return <div className="ac-records ac-register">
    <RecordSwitch names={['费用记录','审计日志']} right={right} set={choose}/>
    <section data-shown={!right}>
      <div className="ac-register-head"><h2><ReceiptText/>费用记录</h2>
        <button onClick={() => read(true)}><ListChecks/>修缮建议 · {data.suggestions.length}</button>
      </div>
      <small>近期 {data.tasks.length} 项任务中，{unknown} 项金额未知。外部费用以服务方账单为准。</small>
      <div>
        {rows.map(t => <div key={t.id} className="ac-register-line">
          <button className="bare ac-register-main" onClick={() => show(t.id)}>
            <strong>{t.draft.title}</strong>
            <small>{stamp(t.updated)}　{labels[t.status]}　执行 {t.attempt} 次</small>
          </button>
          <b>{fee(t)}</b>
          {t.cost === null && ['completed','cancelled','failed'].includes(t.status) &&
            <button className="quiet" onClick={() => record(t)}>核对实付金额</button>}
        </div>)}
        {!rows.length && <p>暂无费用记录。</p>}
      </div>
      {controls}
    </section>
    <section data-shown={right}>
      <div className="ac-register-head">
        <h2><ScrollText/>审计日志</h2>
        <label className="ac-ledger-filter">筛选任务<select value={task} onChange={e => filter(e.target.value)}>
          <option value="">全部近期记录</option>
          {task && !data.tasks.some(t => t.id === task) && <option value={task}>已选任务　{task.slice(0,6)}</option>}
          {data.tasks.map(t => <option key={t.id} value={t.id}>{t.draft.title}　{t.id.slice(0,6)}</option>)}
        </select></label>
      </div>
      <Events key={task} task={task}/>
    </section>
    {charge && <Charge task={charge} close={() => record(undefined)}/>}
    {detail && <Modal title="费用详情" className="ac-modal" onClose={() => show('')}>
      <div className="ac-stack">
        <strong>{detail.draft.title}　{fee(detail)}</strong>
        <small>任务　{detail.id}</small>
        <p>{stamp(detail.updated)}　{labels[detail.status]}　执行 {detail.attempt} 次</p>
        {detail.approval && <p className="ac-note">{detail.approval}</p>}
        <button onClick={() => {filter(detail.id);choose(true);show('');}}>查看该任务的审计日志</button>
      </div>
    </Modal>}
    {suggestions && <Suggestions close={() => read(false)}/>}
  </div>;
}
