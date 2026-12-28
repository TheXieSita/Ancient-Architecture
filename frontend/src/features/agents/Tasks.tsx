import {useRef, useState, type FormEvent} from 'react';
import {ArrowUpRight, ChevronDown, ClipboardList, FilePenLine, Pause, Play, Plus, Scan, Square} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {boxStyle, regionLabel} from '../../lib/photo';
import {components, kinds, labels, stamp, useAction, useDesk, type Attachment, type Draft, type Task, type Outcome, type Snapshot, type Grant} from './api';
import {Events} from './Records';
import './compose.css';

const defaults: Draft = {
  kind: 'model', title: '殿堂初模', agent: 'blender', component: 'hall', width_m: 12, bays: 3,
  region: null, optimize: true, inspect: true, notes: '', source: null,
};
const title = (d: Draft) => d.kind !== 'model' ? kinds[d.kind] : d.component === 'import' ? '已有模型复验' : components[d.component] + '初模';
const draftSteps = (d: Draft) => d.kind === 'model'
  ? [d.agent === 'mcp' && '外部接单配色', d.agent === 'codex' && '审批后规划', 'Blender 建模', '重开验证', d.inspect && '独立质检', '人工审阅'].filter(Boolean)
  : d.kind === 'survey' ? ['人工审批', '照片会勘', '人工核对']
  : d.kind === 'advice' ? ['核对证据', '查阅构件资料', '起草补采建议', '人工复核']
  : ['读取证据', kinds[d.kind], '人工核对'];

function canDelegate(g: Grant) {
  return !g.revoked && g.expires > Date.now() / 1000 && ['read','tasks','models'].every(k => g.scopes.includes(k));
}

function unavailable(draft: Draft, data: Snapshot) {
  if (draft.agent === 'mcp' && !data.grants.some(g => g.id === draft.assignee && canDelegate(g))) {
    return '原授权已失效，请更换执行方。';
  }
  if (draft.kind === 'model' && !data.agents.some(a => a.id === 'blender' && a.available)) {
    return '未检测到 Blender，请检查安装后重新探测。';
  }
  if (draft.agent !== 'mcp' && !data.agents.some(a => a.id === draft.agent && a.available)) {
    return '执行方不可调度，请更换或重新探测。';
  }
  return '';
}

export function Editor({task, region, close, saved, initial}: {
  initial?: Partial<Draft>;
  task?: Task; region: number | null; close: () => void; saved: (t: Task) => void;
}) {
  const {data, disabled, post} = useDesk();
  const {project, agents, versions, imports} = data;
  const [draft, set] = useState<Draft>(task?.draft ?? {...defaults, ...initial, region});
  const [attachment, attach] = useState<Attachment>();
  const {act, error, pending} = useAction();
  const idempotency = useRef({body: '', key: ''});
  const model = draft.kind === 'model';
  const imported = draft.component === 'import';
  const area = project.regions.find(r => r.number === draft.region);
  const sources = [...versions.map(v => ({id: v.id, name: 'V' + v.number + '　' + v.title})), ...imports];
  if (attachment && !sources.some(s => s.id === attachment.id)) sources.unshift(attachment);
  const agent = agents.find(a => a.id === draft.agent);
  const delegates = data.grants.filter(canDelegate);
  const external = draft.agent === 'mcp';
  const assigned = delegates.find(g => g.id === draft.assignee);
  const reason = unavailable(draft, data);
  const approval = draft.kind === 'survey' || draft.agent === 'codex';
  const current = task && data.tasks.find(t => t.id === task.id);
  const changed = !!task && (current?.status !== 'draft' || current.updated !== task.updated);
  const blocked = disabled || pending || changed;

  function change(fields: Partial<Draft>) {
    set(d => {
      const next = {...d, ...fields};
      if (!('title' in fields) && d.title === title(d)) next.title = title(next);
      return next;
    });
  }
  function importFile(file: File) {
    act(async () => {
      if (!/\.glb$/i.test(file.name) || file.size > 24 * 1024 * 1024 || !file.size) throw Error('请选择 24 MiB 以内的 GLB 文件。');
      const imported = await post<Attachment>('/imports', file.slice(0, file.size, 'model/gltf-binary'));
      attach(imported);
      change({component: 'import', source: imported.id});
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const run = !task && (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'run';
    act(async () => {
      if (!draft.title.trim()) throw Error('请填写任务名称。');
      const problem = unavailable(draft, data);
      if (run && problem) throw Error(problem);
      if (draft.region && !area) throw Error('选区已变化，请重新选择。');
      const body = JSON.stringify({draft, run});
      if (idempotency.current.body !== body) idempotency.current = {body, key: crypto.randomUUID()};
      const result = task ? await post<Task>('/tasks/' + task.id + '/edit', {draft, expected_updated: task.updated})
        : await post<Task>('/tasks', {draft, run, key: idempotency.current.key});
      saved(result);
    });
  }
  return <Modal title={task ? '编辑任务' : '新建任务'} onClose={close} className="ac-modal ac-compose">
    <form onSubmit={submit} className="ac-stack">
      <fieldset disabled={pending} className="ac-editor-fields ac-stack">
        <div className="ac-stack">
          <div className="ac-evidence">
            <div><img src={project.photo} alt={project.name + ' 证据原图'}/>{area?.box && <span style={boxStyle(area.box)}/>}</div>
            <label className="field">{project.name} · 证据范围
              <select value={draft.region ?? ''} required={draft.kind === 'survey'} onChange={e => change({region: +e.target.value || null})}>
                <option value="">{draft.kind === 'survey' ? '请选择会勘选区' : '整张照片'}</option>
                {project.regions.map(r => <option key={r.number} value={r.number}>{regionLabel(r.number)}　{r.name}</option>)}
              </select>
              {draft.kind === 'survey' && !project.regions.length && <small>请先在工作台框选并保存证据。</small>}
            </label>
          </div>
          <div className="ac-fields">
            <label className="field">任务类型
              <select value={draft.kind} onChange={e => {
                const kind = e.target.value as Draft['kind'];
                change({kind, assignee: null, agent: kind === 'model' ? 'blender' : 'archivist', source: null, component: 'hall',
                  width_m: defaults.width_m, bays: defaults.bays,
                  region: draft.region});
              }}>{Object.entries(kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
            </label>
            <label className="field">任务名称<input required maxLength={100} value={draft.title} onChange={e => change({title: e.target.value})}/></label>
          </div>
          <label className="field">分派给
            <select value={external ? 'mcp/' + draft.assignee : draft.agent} onChange={e => {
              const [agent, id] = e.target.value.split('/');
              change({agent: agent as Draft['agent'], assignee: id ?? null});
            }}>
              {agents.filter(a => model ? ['blender', 'codex'].includes(a.id) : a.id === 'archivist').map(a =>
                <option key={a.id} value={a.id} disabled={!a.available || (imported && a.id === 'codex')}>{a.name}{!a.available && '（不可调度）'}</option>)}
              {model && !imported && delegates.map(g => <option key={g.id} value={'mcp/' + g.id}>外部 MCP · {g.label}（{g.id.slice(0,6)}）</option>)}
              {external && !assigned && <option value={'mcp/' + draft.assignee} disabled>原授权已失效，请更换</option>}
            </select>
            <small>{external ? '等待外部客户端接单并提交配色和依据，可附形制建议，随后由本机 Blender 建模。此处不会自动发起云端调用。' : agent?.detail}</small>
          </label>
        </div>
        <div className="ac-stack">
          {draft.kind === 'advice' && <label className="field">参考构件
            <select value={draft.component} onChange={e => change({component: e.target.value as Draft['component']})}>
              {Object.entries(components).filter(([id]) => id !== 'import').map(([id,name]) => <option value={id} key={id}>{name}</option>)}
            </select>
            <small>依据这张照片的会勘记录和本机构件资料，整理补充取证建议，不给出施工结论。</small>
          </label>}
          {model && <>
            <div className="ac-fields">
              <label className="field">构件
                <select value={draft.component} onChange={e => {
                  const component = e.target.value as Draft['component'];
                  change({component, ...(component === 'import' ? {agent: 'blender', assignee: null} as const : {}), source: component === 'import' ? sources[0]?.id ?? null : null,
                    bays: component === 'hall' ? defaults.bays : 1,
                    width_m: {hall: 12, column: .8, dougong: 1.5, import: draft.width_m}[component]});
                }}>
                  {Object.entries(components).map(([k, v]) => <option value={k} key={k}>{v}</option>)}
                </select>
              </label>
              <label className="field">外包总宽（米）
                <input required type="number" min=".2" max="50" step="any" value={draft.width_m || ''} onChange={e => change({width_m: +e.target.value})}/>
              </label>
              {draft.component === 'hall' && <label className="field">开间数
                <input required type="number" min="1" max="7" value={draft.bays || ''} onChange={e => change({bays: +e.target.value})}/>
              </label>}
            </div>
            {imported && <div className="ac-stack">
              <label className="field">引用模型
                <select required value={draft.source ?? ''} onChange={e => change({source: e.target.value || null})}>
                  <option value="">请选择已有版本或导入 GLB</option>
                  {sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label className="field">导入 GLB（最多 24 MiB）
                <input type="file" accept=".glb" disabled={blocked} onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) importFile(file);
                  e.target.value = '';
                }}/>
                <small>选择后立即保存到本项目，生成时另存为新版本。</small>
              </label>
            </div>}
            <div className="row">
              <label className="ac-check"><input type="checkbox" checked={draft.optimize} onChange={e => change({optimize: e.target.checked})}/>优化网格</label>
              <label className="ac-check"><input type="checkbox" checked={draft.inspect} onChange={e => change({inspect: e.target.checked})}/>追加独立质检</label>
            </div>
          </>}
          <label className="field">随附记录（项目授权方可读，请勿填写凭证）
            <textarea maxLength={1200} rows={2} value={draft.notes} onChange={e => change({notes: e.target.value})}/>
          </label>
        </div>
      <div className="ac-note">
        <b>{draftSteps(draft).join(' → ')}</b>
        <p>{external ? '外部客户端可能向服务商发送授权资料，请核对授权范围。' : approval ? '涉及外发或费用，须另行审批。' : '在本机执行。'}{model && '形制、尺度和材质均为推测，须现场复核。'}</p>
      </div>
      </fieldset>
      {changed && !pending && <p role="alert">这份草稿已更新或已提交，请关闭后重新核对。</p>}
      {reason && <p role="status">{reason}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="ac-actions">
        <button type="submit" value="save" disabled={blocked} className={task ? 'primary' : ''}>
          {pending ? '处理中…' : task ? '保存更改' : '保存草稿'}
        </button>
        {!task && <button className="primary" type="submit" value="run" disabled={blocked || !!reason}>
          {external ? '提交分派' : approval ? '提交审批' : '创建并运行'}
        </button>}
      </div>
    </form>
  </Modal>;
}

export function Result({result}: {result: Outcome}) {
  const form = result.plan?.form;
  return <div className="ac-result">
    {result.text && <article><b>{result.status || '待复核'}</b><p>{result.text}</p>
      {result.uncertainty && <p>{result.uncertainty}</p>}</article>}
    {result.plan?.rationale && <p>规划依据　{result.plan.rationale}</p>}
    {form && <article>
      <b>推测形制 · 待人工复核</b>
      {form.component === 'hall' && <>
        <p>山面出檐 / 单间柱距　{form.eave_ratio}　{form.eave_basis}</p>
        <p>脊檐高差 / 单间柱距　{form.rise_ratio}　{form.rise_basis}</p>
      </>}
      {form.component === 'column' && <p>柱总高 / 总宽　{form.height_ratio}　{form.height_basis}</p>}
      {form.component === 'dougong' && <p>斗拱总深 / 总宽　{form.depth_ratio}　{form.depth_basis}</p>}
      <p>待核　{form.uncertainty}</p>
    </article>}
    {result.palette && <div className="row">
      {result.palette.map((rgb,i) => <span key={i}><i style={{backgroundColor: 'rgb(' + rgb.join(',') + ')'}}/>
        {['木作','瓦面','石材'][i]}　{rgb.join(' / ')}</span>)}
    </div>}
    {result.inspection && <p>独立质检{result.inspection.passed ? '通过' : '未通过'}　{result.inspection.checks.join('、')}</p>}
    {result.decision && <p>{result.decision}</p>}
    {result.parts?.length === 0 && <p>当前证据范围内还没有会勘记录。</p>}
    {result.parts?.map(part => <article key={part.region}>
      <b>{regionLabel(part.region)}　{part.name}　{part.version ? '会勘 V' + part.version : ''}</b>
      {part.supported.map((text,i) => <p key={i}>已支持　{text}</p>)}
      {part.open.map((text,i) => <p key={i}>待核实　{text}</p>)}
      {!!part.pending?.length && <p>人工复核清单　{part.pending.map(item => item.id).join('、')}</p>}
    </article>)}
  </div>;
}

export function TaskActions({task: t, edit}: {task: Task; edit: () => void}) {
  const {post, notify, disabled, data} = useDesk();
  const {act, pending, error} = useAction();
  const [approval, confirm] = useState(false);
  const ready = !disabled && !pending;
  const reason = ['draft', 'paused', 'failed', 'approval'].includes(t.status) ? unavailable(t.draft, data) : '';
  const run = (action: string) => act(async () => {
    const next = await post<Task>('/tasks/' + t.id + '/' + action);
    notify(next.draft.title + ' · 操作已提交');
    confirm(false);
  });
  return <>
    {reason && <p role="status">{reason}</p>}
    <div className="row ac-task-actions">
      {t.status === 'draft' && <>
        <button disabled={!ready} onClick={edit}><FilePenLine/>编辑</button>
        <button disabled={!ready || !!reason} onClick={() => run('run')} className="primary"><Play/>运行</button>
      </>}
      {t.status === 'approval' && !!t.approval && <button className="primary" disabled={!ready} onClick={() => confirm(true)}>核对审批</button>}
      {['queued','running'].includes(t.status) && <button disabled={!ready} onClick={() => run('pause')}><Pause/>暂停</button>}
      {['paused','failed'].includes(t.status) && <button className="primary" disabled={!ready || !!reason} onClick={() => run('resume')}>
        <Play/>{t.status === 'failed' ? '重试' : '恢复'}
      </button>}
      {!['completed','cancelled'].includes(t.status) &&
        <button disabled={!ready} onClick={() => run('cancel')}><Square/>{t.status === 'approval' ? '拒绝并停止' : '停止'}</button>}
      {pending && <small role="status">正在提交…</small>}
    </div>
    {error && !approval && <p role="alert">{error}</p>}
    {approval && t.status === 'approval' && t.approval && <Modal title="核对本次审批" onClose={() => confirm(false)} className="ac-modal">
      <div className="ac-stack">
        <b>{t.draft.title}</b><small>{t.id}　{t.draft.region ? regionLabel(t.draft.region) : '整张照片'}</small>
        <p className="ac-note">{t.approval}</p>
        <p>授权仅适用于本次任务及所列数据，不会自动批准其他请求。</p>
        {error && <p role="alert">{error}</p>}
        <div className="ac-actions"><button onClick={() => confirm(false)}>暂不批准</button>
          <button className="primary" disabled={!ready || !!reason} onClick={() => run('approve')}>批准本次请求</button>
        </div>
      </div>
    </Modal>}
  </>;
}

export function Tasks({region, active, setActive, showVersion, openArea, invalidArea}: {
  invalidArea: boolean;
  region: number | null; active?: string; setActive: (id: string) => void;
  showVersion: (id: string) => void; openArea: () => void;
}) {
  const {data, disabled, notify} = useDesk();
  const [editor, edit] = useState<Task | 'new' | null>(null);
  const [history, showHistory] = useState(false);
  const [details, showDetails] = useState<string>();
  const [log, showLog] = useState<string>();
  const {tasks, project, agents, versions} = data;
  const ordered = [...tasks].sort((a,b) => b.updated - a.updated);
  const latest = ordered.find(t => ['running','approval','queued','paused','waiting'].includes(t.status)) ?? ordered[0];
  const task = ordered.find(t => t.id === (details || log || active)) ?? latest;
  const version = versions.find(v => v.task_id === task?.id);
  const actor = agents.find(a => a.id === task?.draft.agent);
  const area = project.regions.find(r => r.number === region);
  return <aside className="ac-tasks">
    <header className="spread">
      <h2>任务分派</h2>
      <button className="primary" disabled={disabled || invalidArea} onClick={() => edit('new')}><Plus/>新建任务</button>
    </header>
    <button className="ac-reference" onClick={openArea}>
      <img src={project.photo} alt=""/>
      <span><small>建模与会勘证据</small><b>{invalidArea ? '请重新选择选区' : area ? regionLabel(area.number) + '　' + area.name : '整张照片'}</b></span>
      <span><Scan/>选择证据</span>
    </button>
    <div className="ac-job">
      <div className="spread">
        <h3>项目任务 <small>{tasks.length}</small></h3>
        {!!tasks.length && <button className="quiet" onClick={() => showHistory(true)}>全部任务<ChevronDown/></button>}
      </div>
      {task ? <>
        <div className="ac-task-title" aria-live="polite" aria-atomic="true">
          <strong>{task.draft.title}</strong>
          <span className="ac-tag" data-state={task.status}>{labels[task.status]}</span>
        </div>
        <p>{task.draft.agent === 'mcp' ? '外部 MCP · ' + (data.grants.find(g => g.id === task.draft.assignee)?.label ?? task.draft.assignee?.slice(0,6)) : actor?.name ?? task.draft.agent}　{task.draft.region ? regionLabel(task.draft.region) : '整张照片'}</p>
        {task.stage && <p role="status">{task.stage}</p>}
        {task.error && <p role="alert">{task.error}</p>}
        <TaskActions key={task.id} task={task} edit={() => edit(task)}/>
        <div className="ac-links-row">
          <button className="quiet" onClick={() => showDetails(task.id)}>分派详情与结果<ArrowUpRight/></button>
          {version && <button className="quiet" onClick={() => showVersion(version.id)}>查看 V{version.number}</button>}
        </div>
        {task.id === details && <Modal title={task.draft.title} onClose={() => showDetails(undefined)} className="ac-modal">
          <div className="ac-stack">
          <p>{kinds[task.draft.kind]}　{stamp(task.created)}</p>
          <p>{draftSteps(task.draft).join(' → ')}</p>
          {task.draft.notes && <p>{task.draft.notes}</p>}
          {task.error && <p role="alert">{task.error}</p>}
          {task.result && <Result result={task.result}/>}
          <details><summary>原始参数与结果</summary>
            <pre>{JSON.stringify({任务: task.id, 参数: task.draft, 结果: task.result}, null, 2)}</pre>
          </details>
          </div>
        </Modal>}
        <div className="spread ac-activity-heading">
          <h4 className="ac-log-title">执行记录</h4>
          <button className="quiet" onClick={() => showLog(task.id)}>全部记录<ArrowUpRight/></button>
        </div>
        {task.id === log && <Modal title="任务执行记录" className="ac-modal" onClose={() => showLog(undefined)}>
          <Events task={task.id}/>
        </Modal>}
        <Events task={task.id} compact/>
      </> : <div className="ac-stack ac-empty">
        <ClipboardList/>
        <p>暂无任务。选择照片或选区后，新建任务并分派执行方。</p>
      </div>}
    </div>
    {editor && !invalidArea && <Editor task={editor === 'new' ? undefined : editor} region={region} close={() => edit(null)}
      saved={t => {setActive(t.id); edit(null); notify(t.draft.title + (t.status === 'draft' ? ' · 已保存草稿' : ' · 已提交任务'));}}/>}
    {history && <Modal title="全部任务" onClose={() => showHistory(false)} className="ac-modal">
      {ordered.map(t => <button key={t.id} className="ac-task-row" onClick={() => {setActive(t.id);showHistory(false);}}>
        <span>{t.draft.title}<small>{kinds[t.draft.kind]}　{stamp(t.updated)}</small></span>
        <span className="ac-tag" data-state={t.status}>{labels[t.status]}</span>
      </button>)}
    </Modal>}
  </aside>;
}
