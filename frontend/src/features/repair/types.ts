import {postJson} from '../../lib/api';
import type {Box} from '../../lib/photo';

export type Scope = '整栋外观' | '局部构件';
export type Reference = {id: string; scope: Scope; label: string; photo: string; box: string};
export type Review = {id: string; opinion: Record<string, string | {判断: string; 效果图依据: string; 截图依据: string}>; model: string};
export type Quality = '快速预览' | '高质量生成';
export type Preview = {
  service: string;
  configured: boolean;
  parameters: Record<string, unknown>;
  images: {width: number; height: number; sha256: string; thumb: string; warning?: string}[];
};
export type Job = {
  directions?: Record<string, string>;
  quality: string;
  parameters: Record<string, unknown>;
  framing?: Box | null;
  service?: string;
  id: string;
  state: string;
  progress: number;
  error: string | null;
  remote: string;
  scope: Scope;
  views: string[];
  reviews: Review[];
};
export type Version = {
  audit?: {service: string; model: string; elapsed: number | null; adopted: number | null};
  id: string;
  box: Box;
  created: number;
  prompt: string;
  jobs: Job[];
  views: Reference[];
};
export type Probe = {ok: boolean; host: string; ip: string | null; layer: string; detail: string; advice: string; elapsed_ms: number};

export const REPAIR_ROOT = '/api/repair';
export const postRepair = <T = unknown>(path: string, body: object) => postJson<T>(REPAIR_ROOT + path, body);
