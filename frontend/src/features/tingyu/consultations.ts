import {tingyuApi} from './api';
import type {Consultation, Job} from './types';

/** 其他版本的意见、失败或取消记录仅供复盘，不能代替当前的待确认方案。 */
export function latestConsultation(entries: Consultation[], revision: number) {
  return entries.filter(c => c.revision === revision && c.status === '等待用户选择').at(-1);
}

/** 每次读完进度再安排下一次请求，避免慢请求在取消或切换页面后覆盖最新回复。 */
export function watchJob(
  id: string,
  receive: (job: Job, signal: AbortSignal) => Promise<void>,
  fail: (error: unknown) => void,
) {
  const controller = new AbortController();
  const {signal} = controller;
  async function poll() {
    try {
      const next = await tingyuApi.poll(id, signal);
      if (signal.aborted) return;
      if (next.id !== id) throw new Error('会商任务编号不一致，请重新载入。');
      await receive(next, signal);
      if (!signal.aborted && (next.status === 'queued' || next.status === 'running')) {
        timer = setTimeout(poll, 650);
      }
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  }
  let timer = setTimeout(poll, 650);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
