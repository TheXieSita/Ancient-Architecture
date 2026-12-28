/** 数据字段对应 backend/engine.py、store.py 和 jobs.py。 */
import type {REGION_IDS, ROLE_NAMES} from './constants';

export type RegionId = typeof REGION_IDS[number];
type Role = typeof ROLE_NAMES[number];
type ActionId = 'protect' | 'survey' | 'roof' | 'timber_repair' | 'timber_replace' | 'wall';

type Card = {id: string; title: string; kind: string; text: string};
type Evidence = Card & {region: RegionId};
type Knowledge = Card & {source: string; url: string; verified: string};

type Snapshot = {
  day: number;
  spent: number;
  reserve: number;
  revision: number;
  protected: boolean;
  surveyed: boolean;
  roof_fixed: boolean;
  timber_fixed: boolean;
  wall_fixed: boolean;
  rain_damage: boolean;
  replaced: number;
  done: ActionId[];
  events: string[];
  evidence_ids: string[];
};

type Acceptance = {
  passed: boolean;
  checks: {label: string; passed: boolean}[];
  retained: number;
  total: number;
  explanation: string;
};

// 已保存的历史节点只有快照。验收、余额、现场证据由规则引擎在读取当前局面时补齐。
export type VisibleState = Snapshot & {
  scenario_version: string;
  budget: number;
  deadline: number;
  remaining: number;
  unresolved: number;
  evidence: Evidence[];
  acceptance: Acceptance;
};

type Quote = {cost: number; days: number};
export type Action = Quote & {
  id: ActionId;
  name: string;
  region: RegionId;
  explanation: string;
  impact: string;
  prerequisites: string[];
  reasons: string[];
  legal: boolean;
};

type EventRecord = {day: number; id: string; message: string};
type Change = {before: Snapshot[keyof Snapshot]; after: Snapshot[keyof Snapshot]};
type RecordEntry = Quote & {
  index: number;
  kind: 'action' | 'constraint' | 'pause';
  state: Snapshot;
  name: string;
  events: EventRecord[];
  changes?: Record<string, Change>;
  impact?: string;
};

type Preview = Quote & {
  legal: boolean;
  status: '非法' | '待确认' | '可执行';
  action_ids: ActionId[];
  remaining: number;
  end_day: number;
  steps: (Quote & {id: ActionId; status: string; events?: EventRecord[]})[];
  errors: string[];
  unknowns: string[];
  acceptance: Acceptance | null;
};

export type Completion = {
  spent:number; day:number; retained:number; rain_damage:boolean; count:number;
  actions:ActionId[]; available:number;
};
export type CompletionCheck =
  | {status:'pending'|'finished'}
  | {status:'blocked'; gap:number|null}
  | {status:'ready'; feasible:number; outcomes:number; options:Completion[]};

export type PlanCheck =
  | {result:'invalid'|'pending'|'frontier'|'finished'}
  | {result:'incomplete'; missing:string[]}
  | {result:'alternative'; actions:ActionId[]; savings:number; days:number; extra:number};
type Plan = {
  id: string; title: string; description: string; impact: string; preview: Preview; constraint_check?: PlanCheck;
  origin?: 'engine' | 'model'; route?: string;
  budget_gap?: {needed:number; total_spent:number; total_days:number; max_reserve:number};
};
export type Opinion = {
  id: string;
  role: Role;
  findings: string[];
  questions?: string[];
  evidence_ids: string[];
  objections: string[];
  replies: {opinion_id: string; stance: '支持' | '反对' | '补充条件' | '请求核算'; comment: string}[];
};

type ToolEntry = {
  name: string;
  result: Preview | VisibleState | Action[] | Evidence[] | Knowledge[] | {error: string};
};

export type LocalReceipt = {
  model: string;
  turns: {role:Role; tool:boolean; seconds?:number; completed:boolean; input:string; output?:string}[];
};
export type DiscussionMode = 'demo' | 'ai' | 'local';
export type Consultation = {
  mode: DiscussionMode;
  local_receipt?: LocalReceipt;
  label: string;
  revision: number;
  status: '等待用户选择' | 'error' | 'cancelled';
  opinions: Opinion[];
  plans: Plan[];
  tools: ToolEntry[];
  error?: string;
};

type Progress = {
  id: string; progress: string; role?: Role | '系统检查'; mode?: 'local';
  calls?:number; elapsed?:number;
};
export type ActiveJob = Progress & ({status: 'queued'} | {status: 'running'});
export type Job = ActiveJob
  | (Progress & {status: 'done'; result: Consultation})
  | (Progress & {status: 'cancelled' | 'error'; error: string});

export type Session = {
  id: string;
  parent: string | null;
  paused: boolean;
  initial_state: Snapshot;
  state: VisibleState;
  records: RecordEntry[];
  consultations: Consultation[];
};

export type SessionSummary = Pick<Session, 'id' | 'parent'> & Pick<Snapshot, 'day' | 'spent'>;
export type Workbench = {
  session: Session; actions: Action[]; plans: Plan[]; knowledge: Knowledge[];
  route_check?:CompletionCheck; local_council?:boolean;
};
export type ActionRequest = {key: string; revision: number; action_id: ActionId};
export type Dialog =
  | {type: 'action'; action: Action; request: ActionRequest}
  | {type: 'evidence'; evidence: Knowledge | Evidence}
  | {type: 'new'};
