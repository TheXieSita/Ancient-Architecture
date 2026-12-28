import {jsonRequest, postJson} from '../../lib/api';
import type {ActionRequest, ActiveJob, Consultation, Job, Session, SessionSummary, Workbench} from './types';

type Change = {key: string; revision: number} & ({paused: boolean} | {reserve: number});
const session = (id: string) => '/api/sessions/' + encodeURIComponent(id);
const job = (id: string) => '/api/consultations/' + encodeURIComponent(id);

export const tingyuApi = {
  create: () => postJson<Session>('/api/sessions'),
  list: (signal: AbortSignal) => jsonRequest<SessionSummary[]>('/api/sessions', {signal}),
  workbench: (id: string, signal?: AbortSignal) => jsonRequest<Workbench>(session(id) + '/workbench', {signal}),
  change: (id: string, update: Change) => postJson<Session>(
    session(id) + ('paused' in update ? '/pause' : '/constraint'), update),
  act: (id: string, request: ActionRequest) => postJson<Session>(session(id) + '/actions', request),
  branch: (id: string, index: number) => postJson<Session>(session(id) + '/branch', {index}),
  export: (id: string) => jsonRequest<Session>(session(id) + '/export'),
  demo: (id: string) => postJson<Consultation>(session(id) + '/demo'),
  start: (id: string) => postJson<ActiveJob>(session(id) + '/consultations'),
  startLocal: (id: string, revision: number) => postJson<ActiveJob>(
    session(id) + '/consultations/local', {revision}),
  active: (id: string) => jsonRequest<ActiveJob | null>(session(id) + '/consultations/active'),
  poll: (id: string, signal: AbortSignal) => jsonRequest<Job>(job(id), {signal}),
  cancel: (id: string) => postJson<Job>(job(id) + '/cancel'),
};
