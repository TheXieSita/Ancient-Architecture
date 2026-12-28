import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {
  ArrowLeftRight, Bookmark, BookmarkCheck, Check, ChevronDown, ChevronRight, CircleCheck,
  CircleDashed, ClipboardCheck, Columns3, Download, History, House, Landmark, MessagesSquare, PanelsTopLeft,
  RotateCcw, ScanSearch, ShieldCheck, Undo2, Wrench, X,
} from 'lucide-react';
import {money, yuan} from '../../lib/format';
import {ACTION_NAMES, REGION_NAMES} from './constants';
import {TingyuElevation, RainEvent} from './TingyuElevation';
import {RouteCheck} from './RouteCheck';
import type {Action, CompletionCheck, RegionId, Session, VisibleState} from './types';
import './tingyu.css';
import './academyLesson.css';

type Id = Action['id'];
type Preset = Pick<Action, 'name' | 'cost' | 'days' | 'legal'> & {remaining: number; actions: Id[]};
type Page = {
  state: VisibleState;
  actions: Action[];
  last: Pick<Session['records'][number], 'name' | 'days' | 'cost' | 'events' | 'impact'> | null;
  routes: [number, CompletionCheck][];
  presets?: Preset[];
};
type Run = {page: Page; reserve: number};
type Popup = {kind: 'step'; action: Action} | {kind: 'review' | 'replace' | 'reset' | 'checks' | 'replay'};
type Proposal = {name: string; ids: Id[]} & (
  {status: 'invalid'; problems: string[]} | {status: 'alternative'; savings: number; days: number} |
  {status: 'frontier'}
);
type Recording = {
  question: string;
  mentions: number;
  others: {role: string; text: string; source: string}[];
  proposals: Proposal[];
  budget: {ids: Id[]; passed: boolean; problems: string[]};
};
type ReplayCase = {actions: Id[]; reserve: number; search: Recording; plain: Recording};
type Recordings = {model: string; oldCases: number; oldComplete: number; cases: ReplayCase[]};

declare const __ACADEMY_DATA__: string;
const {pages, recordings}: {pages: Record<string, Page>; recordings: Recordings} = JSON.parse(
  new TextDecoder().decode(Uint8Array.from(atob(__ACADEMY_DATA__), char => char.charCodeAt(0)))
);
const scenario = pages.opening.state;
const icons = {
  protect: ShieldCheck, survey: ScanSearch, roof: House, timber_repair: Wrench,
  timber_replace: Columns3, wall: PanelsTopLeft,
};

function pageFor(done: Id[]) {
  return pages[done.join('/') || 'opening'];
}

function sequence(ids: Id[]) {
  return ids.map(id => ACTION_NAMES[id]).join(' → ') || '未开始';
}

// Every price is non-negative. The Python solver records the first integer
// reserve that rules out each group of paths. Inside an interval only the
// actual balance (or shortfall) changes. Never edit the shared snapshots.
function checkAt({page, reserve}: Run): CompletionCheck {
  let [start, check] = page.routes[0];
  for (const interval of page.routes) {
    if (interval[0] > reserve) break;
    [start, check] = interval;
  }
  const delta = reserve - start;
  if (check.status === 'ready') return {...check, options: check.options.map(
    row => ({...row, available: row.available - delta})
  )};
  if (check.status === 'blocked' && check.gap !== null) return {...check, gap: check.gap + delta};
  return check;
}

function allowed(run: Run, action: Action) {
  return !run.page.state.acceptance.passed && action.legal && action.cost + run.reserve <= run.page.state.remaining;
}

function regionStatus(s: VisibleState, id: RegionId) {
  if (s[(id + '_fixed') as 'roof_fixed' | 'timber_fixed' | 'wall_fixed']) return '已处理';
  if (id === 'timber') return s.surveyed ? '已调查' : '待调查';
  if (id === 'roof' && s.protected) return '已防护';
  return '待处理';
}

function Frame({title, wide, close, children}: {
  title: string; wide?: boolean; close: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="dialog-heading" className={wide ? 'wide' : ''}
    onCancel={e => {e.preventDefault(); close();}}>
    <div className="dialog-title">
      <h2 id="dialog-heading">{title}</h2>
      <button className="round" aria-label="关闭" onClick={close}><X aria-hidden size={19}/></button>
    </div>
    {children}
  </dialog>;
}

function ConfirmStep({run, action: a, close, confirm}: {
  run: Run; action: Action; close: () => void; confirm: () => void;
}) {
  const s = run.page.state;
  const rain = !s.events.length && s.day + a.days >= 8;
  const shielded = s.protected || s.roof_fixed;
  const redundant = a.id === 'protect' && (s.roof_fixed || s.events.length > 0);
  return <Frame title={a.name} close={close}>
    <p>{a.explanation}</p>
    <dl className="quote">
      <div><dt>本步支出</dt><dd>{yuan(a.cost)}</dd></div>
      <div><dt>本步用时</dt><dd>{a.days} 天</dd></div>
      <div><dt>扣除预留后可用</dt><dd>{yuan(s.remaining - run.reserve - a.cost)}</dd></div>
      <div><dt>完成时已用</dt><dd>{s.day + a.days} 天</dd></div>
    </dl>
    <p>{a.impact}</p>
    {rain && <p className={shielded ? 'notice' : 'notice alert'}>
      本步跨过第 8 天，先结算降雨，再完成行动。
      {shielded ? '已有防护或已处理屋面，无新增雨损。' : '此时仍无遮护，墙体处理会增加 15,000 元和 2 天。'}
    </p>}
    {redundant && <p className="notice alert">本轮已处理屋面或降雨已过。此时加设防护仍会消耗费用和工期，无法改变雨损。</p>}
    <div className="dialog-actions">
      <button onClick={close}>取消</button>
      <button className="primary" onClick={confirm} disabled={!allowed(run, a)}>确认这一步</button>
    </div>
  </Frame>;
}

function ActionList({run, preview}: {run: Run; preview: (id: Id) => void}) {
  const {state: s, actions} = run.page;
  const candidates = actions.filter(a => !s.done.includes(a.id) && !(s.timber_fixed && a.id.startsWith('timber_')));
  const available = candidates.filter(a => allowed(run, a));
  const locked = candidates.filter(a => !allowed(run, a));
  return <div className="action-list">
    <p className="hint">{!available.length ? '当前没有可选行动。请调整预留或撤销上一步。'
      : !s.done.length && available.some(a => a.id === 'survey')
        ? '每次确认一步。先调查可试算预留、看会商回放。' : '选一项核对影响，确认后才会推进。'}</p>
    {available.map(a => {
      const Icon = icons[a.id];
      return <button key={a.id} className="action" data-action={a.id} onClick={() => preview(a.id)}>
        <Icon size={21} aria-hidden/>
        <strong>{a.name}</strong>
        <span>{yuan(a.cost)}<small>{a.days} 天</small></span>
        <ChevronRight size={17} aria-hidden/>
      </button>;
    })}
    {!!locked.length && <details className="requirements" key={s.done.join('/')} open={!available.length}>
      <summary>暂不可选的 {locked.length} 项<ChevronDown aria-hidden size={16}/></summary>
      {locked.map(a => {
        const gap = a.cost + run.reserve - s.remaining;
        const reasons = [...a.reasons];
        if (gap > 0) reasons.push('扣除预留后还差 ' + yuan(gap));
        return <div className="locked" key={a.id} data-locked={a.id}>
          <b>{a.name}</b><span>{yuan(a.cost)}　{a.days} 天</span>
          <p>{reasons.join('。')}。</p>
        </div>;
      })}
    </details>}
  </div>;
}

function Planner({run, check, preview}: {run: Run; check: CompletionCheck; preview: (id: Id) => void}) {
  const {state: s, presets = []} = run.page;
  const feasible = (p: Preset) => p.legal && p.remaining >= run.reserve;
  return <div className="planner">
    {check.status === 'pending' && <p className="hint">木构架的受损范围尚未查明。先查看图中的木构架，再决定何时调查。</p>}
    {check.status === 'ready' && !presets.some(feasible) && <p className="notice">
      两个预设都超出可用预算，调整顺序仍有 {check.feasible} 种走法能通过教学验收。
    </p>}
    <RouteCheck check={check} preview={preview} opened/>
    {!!presets.length && <>
      <h3>两种预设顺序</h3>
      {presets.map(p => <div key={p.name} className="preset">
        <div><strong>{p.name}</strong>
          <span>共 {yuan(s.spent + p.cost)}　{s.day + p.days} 天</span>
        </div>
        <p>{sequence(p.actions)}</p>
        <button disabled={!feasible(p)} onClick={() => preview(p.actions[0])}>
          {!p.legal ? '条件不符' : p.remaining < run.reserve ? '还差 ' + yuan(run.reserve - p.remaining)
            : '核对首步 · ' + ACTION_NAMES[p.actions[0]]}
        </button>
      </div>)}
    </>}
  </div>;
}

function ReplayNumbers({proposal, run}: {proposal: Proposal; run: Run}) {
  const {name, ids} = proposal;
  if (proposal.status === 'invalid') return <li className="rejected">
    <p><b>{name}</b><span>{sequence(ids)}</span></p>
    <small>{proposal.problems.join('。')}</small>
  </li>;
  const end = pageFor([...run.page.state.done, ...ids]).state;
  return <li>
    <p><b>{name}</b><span>{sequence(ids)}</span></p>
    <div className="replay-metrics">
      <strong>保留 {end.acceptance.retained} 件</strong><span>共 {end.day} 天</span>
      <span>支出 {yuan(end.spent)}</span><span>可用 {yuan(end.remaining - run.reserve)}</span>
      <span>{end.rain_damage ? '有雨损' : '无新增雨损'}</span>
    </div>
    {proposal.status === 'alternative' && <small>通过验收。搜索还找到一条能省 {yuan(proposal.savings)}、提前 {proposal.days} 天的顺序。</small>}
  </li>;
}

function ReplayContent({run, entry}: {run: Run; entry: ReplayCase}) {
  const [guided, switchGuide] = useState(true);
  const check = checkAt(run);
  const record = guided ? entry.search : entry.plain;
  const blocked = check.status === 'blocked';
  const repeatedAcross = guided && !blocked ? recordings.cases.filter(c =>
    c.search.question === record.question && c.search.proposals.every(p => p.status === 'frontier')
  ).length : 0;
  return <>
    <div className="switch" role="group" aria-label="会商实测条件">
      <button aria-pressed={guided} onClick={() => switchGuide(true)}>给出搜索结果</button>
      <button aria-pressed={!guided} onClick={() => switchGuide(false)}>未给搜索结果</button>
    </div>
    <section className="replay-turn" key={String(guided)}>
      <p className="hint">{guided ? (blocked ? '引擎已告知无解。模型排列两组对照并追问约束。'
        : '引擎提供两条路线，模型只选讨论顺序并提出问题。') : '模型自行排列两条后续路线并追问，再由引擎核算。'}</p>
      <div aria-live="polite">
        <h3>施工协调员的原问</h3>
        <blockquote>{record.question}</blockquote>
        {record.mentions > 1 && <p className="hint">本次会商中，同一句问了 {record.mentions} 次。
          {repeatedAcross > 1 && '有 ' + repeatedAcross + ' 个可验收案例的最后一问完全相同。'}
        </p>}
      </div>
      <h3>规则引擎复核</h3>
      {blocked ? <p className="notice alert">
        当前没有可验收的顺序。{check.gap !== null && '最少还差 ' + yuan(check.gap) + '。'}下列对照均未通过，无法给出完整报价。
      </p> : <p className="hint">顺序只列后续行动，支出和天数按全程计算。可用金额已扣除应急预留。</p>}
      <ol className="replay-plans">{record.proposals.map(p =>
        <ReplayNumbers key={p.name} proposal={p} run={run}/>
      )}</ol>
      <details className="replay-other">
        <summary>查看预算试算和其他追问<ChevronDown size={16} aria-hidden/></summary>
        <div className="budget-attempt">
          <b>预算员先送检的顺序</b>
          <p>{sequence(record.budget.ids)}</p>
          <p>{record.budget.passed ? '该顺序能通过验收。' : record.budget.problems.join('。')}</p>
          <small>这次试算发生在协调员提交两条最终顺序之前。</small>
        </div>
        <p className="hint">相同问句只列一次。资料标题来自场景记录和教学知识卡。</p>
        {record.others.map(q => <p key={q.text}><b>{q.role}</b>{q.source && <small>{q.source}</small>}<span>{q.text}</span></p>)}
      </details>
    </section>
  </>;
}

function Replay({run, entry, close}: {run: Run; entry?: ReplayCase; close: () => void}) {
  const examples = recordings.cases.filter(c => c !== entry);
  const directions = <ul className="case-directions">{examples.map(c => <li key={c.actions.join('/') + c.reserve}>
    <span>{sequence(c.actions)}</span><b>预留 {yuan(c.reserve)}</b>
  </li>)}</ul>;
  return <Frame title="会商回放" wide close={close}>
    <div className="replay">
      <p className="replay-caption"><b>本机模型实测回放，非实时</b><span>{recordings.model}</span></p>
      <p className="current-run">本轮已做 {sequence(run.page.state.done)}　预留 {yuan(run.reserve)}</p>
      {entry ? <>
        <ReplayContent run={run} entry={entry}/>
        <details>
          <summary>如何复现其他记录<ChevronDown size={16} aria-hidden/></summary>
          <p className="hint">从头按对应顺序逐步确认，再设置该行预留。</p>
          {directions}
        </details>
      </> : <>
        <p className="notice">没有与本轮顺序和预留完全相同的实测记录。下列条件仅供复现，不代表本轮建议。</p>
        <h3>从头按顺序确认，再设置预留</h3>
        {directions}
      </>}
      <p className="replay-limit">旧格式下，协调员未能整合前三个角色的意见，{recordings.oldCases} 次会商完成 {recordings.oldComplete} 次。这里只对照同一模型改用分步提问后的 {recordings.cases.length} 个固定场景。
        模型提问可能重复或笼统，不能当作调查结论。回放不会选择方案或改变预留。</p>
      <div className="dialog-actions"><button onClick={close}>返回推演</button></div>
    </div>
  </Frame>;
}

function Checklist({state}: {state: VisibleState}) {
  return <>
    <ul className="criteria">{state.acceptance.checks.map(c => {
      const Icon = c.passed ? CircleCheck : CircleDashed;
      return <li key={c.label} className={c.passed ? 'satisfied' : ''}>
        <Icon size={18} aria-hidden/>{c.label}<small>{c.passed ? '满足' : '待完成'}</small>
      </li>;
    })}</ul>
    <p className="hint">{state.acceptance.explanation}</p>
  </>;
}

function results({page: {state: s}, reserve}: Run) {
  return {
    '总支出': yuan(s.spent),
    '应急预留': yuan(reserve),
    '可用金额': yuan(s.remaining - reserve),
    '已用时间': s.day + ' 天',
    '原件保留': s.acceptance.retained + ' / ' + s.acceptance.total + ' 件',
    '预设降雨': !s.events.length ? '未发生' : s.rain_damage ? '墙体增损' : '无新增雨损',
    '教学验收': s.acceptance.passed ? '通过' : '未通过',
    '行动顺序': sequence(s.done),
  };
}

function contrast(current: Run, saved: Run) {
  const a = current.page.state, b = saved.page.state;
  const change = (value: number, unit: string) => value === 0 ? '相同' : (value < 0 ? '少 ' : '多 ') + money(Math.abs(value)) + ' ' + unit;
  return '与保留方案相比，当前支出' + change(a.spent - b.spent, '元') + '，用时' +
    change(a.day - b.day, '天') + '，原件保留量' + change(a.acceptance.retained - b.acceptance.retained, '件') + '。' +
    (a.acceptance.passed && b.acceptance.passed ? '' : '有方案尚未通过教学验收，以上仅比较当前进度。');
}

function historyOf({page: {state: s}}: Run) {
  return s.done.map((_, index) => {
    const {state, last} = pageFor(s.done.slice(0, index + 1));
    return '第 ' + state.day + ' 天　' + last!.name + '　' + yuan(last!.cost) + ' / ' + last!.days + ' 天。' +
      last!.impact + last!.events.map(e => e.message).join('');
  });
}

function exportRecord(run: Run, saved: Run | null) {
  const lines = ['听雨书院推演课', '场景 ' + scenario.scenario_version + '　总预算 ' + yuan(scenario.budget) + '　工期 ' + scenario.deadline + ' 天',
    '本地教学模拟，仅供比较。费用、天气和建筑均为场景设定，不能作为施工依据。', ''];
  function add(name: string, value: Run) {
    lines.push(name);
    for (const [k, v] of Object.entries(results(value))) lines.push(k + '　' + v);
    lines.push('', '行动明细', ...historyOf(value), '', '已知证据');
    for (const e of value.page.state.evidence) lines.push(e.title + '　' + e.text);
    lines.push('', '验收核对');
    for (const c of value.page.state.acceptance.checks) lines.push((c.passed ? '满足　' : '待完成　') + c.label);
    lines.push('', value.page.state.acceptance.explanation, '');
  }
  if (saved) {
    lines.push(contrast(run, saved), '');
    add('保留方案', saved);
  }
  add('当前方案', run);
  const href = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], {type: 'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = href;
  link.download = saved ? '听雨书院-方案对照.txt' : '听雨书院-本轮记录.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}

function Review({run, saved: previous, close}: {run: Run; saved: Run | null; close: () => void}) {
  // Do not reveal an earlier run's findings after undoing the investigation.
  const pending = previous?.page.state.surveyed && !run.page.state.surveyed;
  const saved = pending ? null : previous;
  const metrics = results(run);
  const prior = saved && results(saved);
  return <Frame title="记录与对照" wide close={close}>
    <p className="hint">{pending ? '上轮方案仍在。完成本轮局部调查后，即可查看和导出两轮对照。'
      : saved ? contrast(run, saved) : '将本轮留作对照，撤销或重置后再推演，就能在这里比较两套方案。'}</p>
    <table>
      <thead><tr><th scope="col">比较项</th>{prior && <th scope="col">保留方案</th>}<th scope="col">当前方案</th></tr></thead>
      <tbody>{(Object.keys(metrics) as Array<keyof typeof metrics>).map(key => <tr key={key}>
        <th scope="row">{key}</th>{prior && <td>{prior[key]}</td>}<td>{metrics[key]}</td>
      </tr>)}</tbody>
    </table>
    {([['当前方案', run], ['保留方案', saved]] as const).map(([title, value]) => value && value.page.last &&
      <details key={title} className="run-history">
        <summary>{title}明细<ChevronDown aria-hidden size={16}/></summary>
        <ol>{historyOf(value).map(row => <li key={row}>{row}</li>)}</ol>
      </details>
    )}
    <p className="hint">记录只保留到关闭或刷新本页。导出的文本包含已知证据、行动明细和验收结果。</p>
    <div className="dialog-actions">
      <button onClick={close}>返回</button>
      <button className="primary" onClick={() => exportRecord(run, saved)}>
        <Download size={17} aria-hidden/>{saved ? '导出对照' : '导出本轮记录'}
      </button>
    </div>
  </Frame>;
}

function Gallery({page, region, select}: {page: Page; region: RegionId; select: (id: RegionId) => void}) {
  const {state: s, last} = page;
  const evidence = s.evidence.filter(e => e.region === region && e.kind === '场景证据').reverse();
  const retained = s.acceptance.retained;
  const heading = s.acceptance.passed ? '本轮修缮已完成' : !s.events.length
    ? '雨来之前，先做什么？' : s.rain_damage ? '雨后，修墙成本增加' : '降雨已过，未添新损';
  return <section className="gallery" aria-label="听雨书院修缮现场">
    <div className="gallery-heading">
      <h2>{heading}</h2>
      <a className="jump" href="#decide">{s.acceptance.passed ? '看结果' : '去决策'}<ChevronDown size={15} aria-hidden/></a>
      <span>{s.acceptance.passed ? '已通过教学验收' : '在 ' + s.deadline + ' 天内完成三处修缮，尽量保留原件。'}</span>
    </div>
    <TingyuElevation state={s} region={region} onSelectRegion={select} statusLabel={id => regionStatus(s, id)}/>
    <div key={region + s.revision} className="observations" aria-live="polite">
      {evidence.map(e => <p key={e.id}><b>{e.title}</b>{e.text}</p>)}
      {last && <p className="receipt"><b>上一步　{last.name}</b>支出 {yuan(last.cost)}，用时 {last.days} 天。
        {s.timber_fixed && region === 'timber' && '现保留 ' + retained + ' 件原木构件。'}
        {last.events.map(e => e.message)}
      </p>}
    </div>
    <div className="rain-guide">
      <RainEvent state={s}/>
      <svg className="ruler" viewBox="0 0 604 24" role="img" aria-label={'已用 ' + s.day + ' 天，第 8 天降雨，工期 ' + s.deadline + ' 天'}>
        <path d="M2 11H602" stroke="currentColor" opacity=".36"/>
        {Array.from({length: s.deadline + 1}, (_, day) =>
          <line key={day} x1={day * 20 + 2} x2={day * 20 + 2} y1={day % 5 === 0 ? 4 : 8}
            y2={day % 5 === 0 ? 18 : 14} stroke="currentColor" opacity=".5"/>)}
        <path d="M162 0V22" stroke="currentColor" strokeWidth="2"/>
        <path d={'M2 11H' + (s.day * 20 + 2)} stroke="currentColor" strokeWidth="3"/>
        <circle cx={s.day * 20 + 2} cy="11" r="5" fill="currentColor"/>
      </svg>
      <p>第 8 天先结算降雨，再结算当天完成的行动。</p>
    </div>
  </section>;
}

function Lesson() {
  const [page, setPage] = useState(pages.opening);
  const [amount, setAmount] = useState('0');
  const [region, select] = useState<RegionId>('roof');
  const [plans, setPlans] = useState(false);
  const [popup, show] = useState<Popup | null>(null);
  const [saved, save] = useState<Run | null>(null);
  const [note, say] = useState('');
  const decision = useRef<HTMLElement>(null);
  const s = page.state;
  const finished = s.acceptance.passed;
  const run = {page, reserve: Number(amount)};
  const valid = /^\d+$/.test(amount) && run.reserve <= s.remaining;
  const check = valid ? checkAt(run) : null;
  const close = () => show(null);
  const units = s.acceptance.checks.filter(c => c.passed).length;
  const same = saved?.page === page && saved.reserve === run.reserve;
  const changed = s.done.length > 0 || amount !== '0';
  const canReview = valid && s.surveyed && !finished;
  const entry = canReview ? recordings.cases.find(c => pageFor(c.actions) === page && c.reserve === run.reserve) : undefined;

  function preview(id: Id) {
    const action = page.actions.find(a => a.id === id);
    if (valid && action && allowed(run, action)) show({kind: 'step', action});
  }
  function move(next: Page, target: RegionId, message: string) {
    close();
    setPage(next);
    select(target);
    setPlans(false);
    say(message);
    requestAnimationFrame(() => {
      const target = innerWidth < 900 ? document.querySelector<HTMLAnchorElement>('.jump') : decision.current;
      target?.focus({preventScroll: true});
      window.scrollTo({top: 0});
    });
  }
  function execute(a: Action) {
    if (!valid || !allowed(run, a)) return;
    const next = pageFor([...s.done, a.id]);
    move(next, a.region, '');
  }
  function undo() {
    if (!s.done.length) return;
    const prior = pageFor(s.done.slice(0, -1));
    const id = s.done[s.done.length - 1];
    move(prior, page.actions.find(a => a.id === id)!.region, '已撤销' + page.last!.name + '，应急预留不变。');
  }
  function keep() {
    if (!valid) return;
    save(run);
    close();
    say('已保留本轮。撤销或重置后，可在「记录与对照」比较两套方案。');
  }
  function chooseSave() {
    if (saved) show({kind: 'replace'});
    else keep();
  }
  function tryReserve() {
    setAmount(run.reserve === 55000 ? '55001' : '55000');
    setPlans(true);
    say('');
  }

  return <>
    <a href="#decide" className="skip">跳到行动选择</a>
    <header>
      <div className="identity"><Landmark aria-hidden size={25}/><h1>听雨书院推演课</h1><span>离线教学</span></div>
      <nav aria-label="推演工具">
        <button onClick={undo} disabled={!s.done.length}><Undo2 aria-hidden size={17}/>撤销</button>
        <button onClick={() => show({kind: 'reset'})} disabled={!changed}><RotateCcw aria-hidden size={16}/>重置</button>
        <button onClick={chooseSave} disabled={!s.done.length || !valid || same}>
          {saved ? <BookmarkCheck aria-hidden size={17}/> : <Bookmark aria-hidden size={17}/>}
          {same ? '已保留' : saved ? '更新对照' : '留作对照'}
        </button>
        <button onClick={() => show({kind: 'review'})} className="primary" disabled={!valid}>
          {saved ? <ArrowLeftRight aria-hidden size={17}/> : <History aria-hidden size={17}/>}记录与对照
        </button>
      </nav>
    </header>
    <main>
      <Gallery page={page} region={region} select={select}/>
      <section className="decision" id="decide" aria-label="推演决策" tabIndex={-1} ref={decision}>
        <div role="status" className="announcement" aria-atomic="true">
          {note || (page.last ? '完成' + page.last.name + '。' + REGION_NAMES[region] + '已更新。' : '')}
        </div>
        <div className="totals">
          <div><span>本轮可用</span><strong data-value="available">{valid ? yuan(s.remaining - run.reserve) : '待核对'}</strong></div>
          <div><span>已用工期</span><strong data-value="day">{s.day}<small> / {s.deadline} 天</small></strong></div>
        </div>
        <div className="balance">总预算 {yuan(s.budget)}<span>已支出 <b data-value="spent">{yuan(s.spent)}</b></span></div>
        <label className="reserve">
          <span>应急预留<small>预留部分不可支出</small></span>
          <input aria-label="应急预留（元）" aria-invalid={!valid} inputMode="numeric" value={amount}
            aria-describedby={valid ? undefined : 'amount-error'} disabled={finished}
            onChange={e => {setAmount(e.target.value); say('');}} onFocus={e => e.currentTarget.select()}/>
          <span>元</span>
        </label>
        {!valid && <p className="error" id="amount-error" role="alert">请输入 0 至 {money(s.remaining)} 之间的整数，单位为元。</p>}
        {page === pages.survey && valid && <div className="experiment">
          <span>多留 1 元，结果会变吗？</span>
          <button onClick={tryReserve}>{run.reserve === 55000 ? '多留 1 元' : run.reserve === 55001 ? '少留 1 元' : '试留 55,000 元'}</button>
        </div>}
        {note && <p className="hint saved-note">{note}</p>}
        {canReview && <button className="replay-link" onClick={() => show({kind: 'replay'})}>
          <MessagesSquare size={18} aria-hidden/>会商回放
          <span>{entry ? '本局有实测' : '查看复现条件'}</span><ChevronRight size={15} aria-hidden/>
        </button>}
        {!finished ? <>
          <div className="switch" role="group" aria-label="选择推演方式">
            <button aria-pressed={!plans} onClick={() => setPlans(false)}>选择行动</button>
            <button aria-pressed={plans} onClick={() => setPlans(true)}>方案核算
              {check?.status === 'ready' && <small>{check.feasible} 种</small>}
            </button>
          </div>
          {check && (plans ? <Planner run={run} check={check} preview={preview}/> :
            <>
              {check.status === 'blocked' && <RouteCheck check={check}/>}
              <ActionList run={run} preview={preview}/>
            </>)}
          <button className="check-button" onClick={() => show({kind: 'checks'})} disabled={!valid}>
            <ClipboardCheck aria-hidden size={18}/>教学验收 <span>{units} / {s.acceptance.checks.length} 项</span>
            <ChevronRight aria-hidden size={16}/>
          </button>
        </> : <div className="completed">
          <h2><CircleCheck aria-hidden size={24}/>已通过教学验收</h2>
          <p>支出 {yuan(s.spent)}，用时 {s.day} 天，保留 {s.acceptance.retained} 件原木构件。
            {s.rain_damage ? '降雨增加了墙体处理的费用和工期。' : '本轮避开了新增雨损。'}</p>
          <Checklist state={s}/>
          {saved ? <button className="primary" onClick={() => show({kind: 'review'})}><ArrowLeftRight aria-hidden size={17}/>查看方案对照</button> :
            <button className="primary" onClick={chooseSave}><Bookmark aria-hidden size={17}/>保留这套方案</button>}
        </div>}
      </section>
    </main>
    <footer>
      <span>古建修缮局　教学场景 {s.scenario_version}</span>
      <span>本机按场景规则推演，图示与费用仅供教学，不可作为施工依据。刷新或关闭页面会清空记录。</span>
    </footer>
    {popup?.kind === 'step' && <ConfirmStep run={run} action={popup.action} close={close} confirm={() => execute(popup.action)}/>}
    {popup?.kind === 'checks' && <Frame title="教学验收条件" close={close}><Checklist state={s}/></Frame>}
    {popup?.kind === 'review' && <Review run={run} saved={saved} close={close}/>}
    {popup?.kind === 'replay' && canReview && <Replay run={run} entry={entry} close={close}/>}
    {popup?.kind === 'reset' && <Frame title="重新开始这一轮？" close={close}>
      <p>本轮行动和预留将清零。{saved ? '已保留的对照方案会留下。' : '如需对照，请先取消并选择「留作对照」。'}</p>
      <div className="dialog-actions"><button onClick={close}>取消</button>
        <button className="primary" onClick={() => {setAmount('0'); move(pages.opening, 'roof', '已重置本轮。');}}>确认重置</button>
      </div>
    </Frame>}
    {popup?.kind === 'replace' && <Frame title="替换已保留的方案？" close={close}>
      <p>只保留一套对照方案。替换后，先前的方案将无法从本页恢复。</p>
      <div className="dialog-actions"><button onClick={close}>取消</button>
        <button className="primary" onClick={keep}><Check aria-hidden size={17}/>确认替换</button>
      </div>
    </Frame>}
  </>;
}

const host = document.getElementById('lesson')!;
// A double-click can straddle opening or closing a dialog. The second click
// then targets a different button at the same coordinates. Keep normal rapid
// interaction within each surface and keyboard activation (detail 0) intact.
let lastClickInDialog = false;
host.addEventListener('click', event => {
  const inDialog = event.target instanceof Element && !!event.target.closest('dialog');
  if (event.detail > 1 && inDialog !== lastClickInDialog) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  lastClickInDialog = inDialog;
}, true);
createRoot(host).render(<Lesson/>);
