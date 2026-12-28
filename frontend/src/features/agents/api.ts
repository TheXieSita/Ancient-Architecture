import type {Box} from '../../lib/photo';
import {createContext, useContext, useRef, useState} from 'react';

export type Project = {
  id: string; name: string; photo: string; regions: {number: number; name: string; box?: Box}[]; page: string;
};
export type Draft = {
  title: string;
  kind: 'model' | 'report' | 'review' | 'survey' | 'advice';
  agent: 'blender' | 'archivist' | 'codex' | 'mcp';
  assignee?: string | null;
  component: 'hall' | 'dougong' | 'column' | 'import';
  width_m: number;
  bays: number;
  optimize: boolean;
  region: number | null;
  source: string | null;
  notes: string;
  inspect: boolean;
};
export type Outcome = {
  text?: string; uncertainty?: string; source?: {title: string}; status?: string;
  plan?: {rationale?: string; form?: {uncertainty:string} & (
    {component:'hall'; eave_ratio:number; eave_basis:string; rise_ratio:number; rise_basis:string} |
    {component:'column'; height_ratio:number; height_basis:string} |
    {component:'dougong'; depth_ratio:number; depth_basis:string}
  )} | null;
  palette?: number[][] | null;
  inspection?: {passed: boolean; checks: string[]} | null;
  decision?: string;
  parts?: {
    region: number; name: string; version: number; supported: string[]; open: string[];
    pending?: {id: string; judgment: string; status: string}[];
  }[];
};
export type Task = {
  id: string;
  status: 'waiting' | 'draft' | 'approval' | 'queued' | 'running' | 'paused' | 'cancelled' | 'failed' | 'completed';
  draft: Draft; created: number; updated: number; stage: string; attempt: number;
  error: string | null; result: Outcome | null; cost: number | null; currency?: 'CNY' | 'USD' | null; approval: string | null;
};
export type Version = {
  id: string; task_id: string; title: string; created: number; number: number;
  decision: 'pending' | 'adopted' | 'rejected' | 'history';
  quality: {
    passed: boolean; triangles: number; materials: number; components: number; dimensions: number[]; warnings: string[];
    blend_reopened?: boolean; glb_reopened?: boolean; consistent?: boolean;
    missing_textures?: number; missing_uv?: number; textures?: number; invalid_uv_faces?: number;
    zero_area_faces?: number; open_edges?: number; nonmanifold_edges?: number;
  };
  params: Draft; files: {glb: string; blend: string; preview: string; report: string};
};
export type Grant = {id: string; label: string; scopes: string[]; expires: number; revoked: boolean};
export type Attachment = {id: string; name: string};
export type Snapshot = {
  project: Project; tasks: Task[]; versions: Version[]; grants: Grant[];
  agents: {id: string; name: string; available: boolean; detail: string; capabilities: string[]}[];
  events: {id: number; task_id: string | null; created: number; actor: string; message: string}[];
  adopted: string | null; revision: number; imports: Attachment[];
  suggestions: {author: string; text: string; uncertainty: string; created: number}[];
};

export const labels = {
  waiting: '待接单', draft: '草稿', approval: '待审批', queued: '排队中', running: '执行中', paused: '已暂停',
  cancelled: '已停止', failed: '失败', completed: '已完成',
  pending: '待审阅', adopted: '已采用', rejected: '已拒绝', history: '历史版本',
};
export const kinds = {model: '三维建模', survey: '照片会勘', review: '复核清单', report: '项目报告', advice: '修缮建议'};
export const components = {hall: '殿堂', dougong: '斗拱', column: '立柱', import: '已有模型'};
export const stamp = (seconds: number) => new Date(seconds * 1000).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
export const message = (error: unknown) => error instanceof TypeError ? '无法连接本机服务，请检查服务是否已启动。'
  : error instanceof Error ? error.message : '操作失败，请重试。';

export class SessionExpired extends Error {}

export async function request<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const write = data !== undefined;
  const binary = data instanceof Blob;
  const response = await fetch(path.startsWith('/api/detail-photos/') ? path : '/api/agent' + path, {
    method: write ? 'POST' : 'GET', cache: 'no-store', mode: 'same-origin', redirect: 'error',
    headers: write ? {'X-Agent-UI': '1', 'Content-Type': binary ? data.type : 'application/json'} : {},
    body: write ? (binary ? data : JSON.stringify(data)) : undefined,
    signal: signal ?? AbortSignal.timeout(60000),
  });
  const result = await response.json().catch(() => null);
  const detail = typeof result?.detail === 'string' && result.detail;
  if (response.status === 401) throw new SessionExpired(detail || '会话已失效，请重新配对。');
  if (!response.ok || result === null) throw Error(detail || '读取失败，请检查本机服务（' + response.status + '）。');
  if (path==='/pair' && result.ok===true) window.dispatchEvent(new Event('gujian-paired'));
  return result;
}

export const Desk = createContext<{
  data: Snapshot; disabled: boolean;
  post: <T>(path: string, body?: object) => Promise<T>;
  notify: (text: string) => void;
} | null>(null);

export function useDesk() {
  const value = useContext(Desk);
  if (!value) throw Error('缺少项目');
  return value;
}

// Request errors belong beside the initiating control, including inside modal dialogs.
export function useAction() {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  async function act(operation: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try { await operation(); }
    catch (error) { setError(message(error)); }
    finally { busy.current = false; setPending(false); }
  }
  return {pending, error, act};
}
