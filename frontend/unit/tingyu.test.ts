import {afterEach, describe, expect, test, vi} from 'vitest';
import {tingyuApi} from '../src/features/tingyu/api';
import {latestConsultation, watchJob} from '../src/features/tingyu/consultations';
import type {Consultation, Job} from '../src/features/tingyu/types';

const entry: Consultation = {
  mode: 'demo', label: '示例', status: '等待用户选择', revision: 2, opinions: [], plans: [], tools: [],
};
const running: Job = {id: 'unit-job', status: 'running', progress: '工具执行'};

test('恢复当前局面最近一条有效会商，不借用其他版本或失败记录', () => {
  const latest: Consultation = {...entry, label: '新意见', mode: 'ai'};
  const records: Consultation[] = [
    entry, latest, {...latest, revision: 3}, {...latest, status: 'cancelled'}, {...latest, status: 'error'},
  ];
  expect(latestConsultation(records, 2)).toBe(latest);
  expect(latestConsultation(records, 1)).toBeUndefined();
});

describe('会商轮询', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test('慢请求不重叠，完成后不再发起请求', async () => {
    vi.useFakeTimers();
    const pending = vi.spyOn(tingyuApi, 'poll')
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(running), 2000)))
      .mockResolvedValueOnce({...running, status: 'done', result: entry});
    const receive = vi.fn(async () => {});
    const fail = vi.fn();
    const stop = watchJob(running.id, receive, fail);
    await vi.advanceTimersByTimeAsync(2600);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(receive).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(pending).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenCalledTimes(2);
    expect(fail).not.toHaveBeenCalled();
    stop();
  });

  test('用户取消后，即使已有响应迟到，也不会覆盖当前局面', async () => {
    vi.useFakeTimers();
    const pending = vi.spyOn(tingyuApi, 'poll').mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve(running), 20)),
    );
    const receive = vi.fn(async () => {});
    const fail = vi.fn();
    const stop = watchJob(running.id, receive, fail);
    await vi.advanceTimersByTimeAsync(650);
    stop();
    expect(pending.mock.calls[0][1].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(receive).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
    expect(pending).toHaveBeenCalledTimes(1);
  });

  test('响应中的任务编号不匹配时拒绝显示并停止轮询', async () => {
    vi.useFakeTimers();
    const pending = vi.spyOn(tingyuApi, 'poll').mockResolvedValue({...running, id:'other'});
    const receive = vi.fn(async () => {});
    const fail = vi.fn();
    const stop = watchJob(running.id, receive, fail);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringContaining('编号不一致')}));
    expect(receive).not.toHaveBeenCalled();
    expect(pending).toHaveBeenCalledTimes(1);
    stop();
  });

  test('读取失败只上报一次，停止自动重试', async () => {
    vi.useFakeTimers();
    const error = new Error('模拟中断');
    const pending = vi.spyOn(tingyuApi, 'poll').mockRejectedValue(error);
    const receive = vi.fn(async () => {});
    const fail = vi.fn();
    const stop = watchJob(running.id, receive, fail);
    await vi.advanceTimersByTimeAsync(3000);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(fail).toHaveBeenCalledWith(error);
    expect(receive).not.toHaveBeenCalled();
    stop();
  });
});
