import {useState} from 'react';
import {errorText, jsonRequest} from '../../lib/api';
import {dateTime} from '../../lib/format';
import {Notice, Tag} from '../../ui/kit';

type Candidate = {id: string; status: string; created: number | null; near_submission: boolean; thumbnail: string | null};
type Results = {endpoint: string; submitted_at: number; tasks: Candidate[]; notice: string};

const LABELS: Record<string, string> = {
  SUCCEEDED: '已生成', PENDING: '排队中', IN_PROGRESS: '生成中', FAILED: '失败', CANCELED: '已取消',
};

export function MeshyRecovery({jobId, onSelect}: {jobId: string; onSelect: (id: string) => void}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<Results | null>(null);

  async function lookup() {
    setBusy(true); setError('');
    try {setData(await jsonRequest<Results>('/api/repair/jobs/' + jobId + '/candidates'));}
    catch (e) {setError(errorText(e, '任务查询失败'));}
    finally {setBusy(false);}
  }

  return <div className="meshy-recovery">
    <h4>在本页找回生成结果</h4>
    <p>无需打开 Meshy 付费日志。先查询已有任务，恢复后本页会继续获取模型并显示 3D。</p>
    <div>
      <button type="button" className="small" disabled={busy} onClick={lookup}>
        {busy ? '正在读取已有任务…' : error ? '重试查询已有任务' : '查询 Meshy 已有任务（不生成）'}
      </button>
    </div>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    {data && <div className="stack">
      <small>查询接口：{data.endpoint} · 本次提交 {dateTime(data.submitted_at)}</small>
      <p>{data.notice}</p>
      {!data.tasks.length && <p className="muted">未查到近期任务。请核对当前 Meshy API Key 所属账号与服务地区；不要直接认定未受理。</p>}
      <div>
        {data.tasks.map(t => <article className="meshy-candidate" key={t.id}>
          {t.thumbnail && <img src={t.thumbnail} alt="Meshy 已有任务预览，仅用于人工核对"/>}
          <div style={{flex: 1, minWidth: 180}} className="stack">
            <div className="row"><strong>{LABELS[t.status] || t.status}</strong><Tag tone={t.near_submission ? 'ok' : undefined}>{t.near_submission ? '时间相近，仍需核对图片' : '与本次提交时间不同'}</Tag></div>
            <small>{t.created ? dateTime(t.created) : '创建时间未知'}</small>
            <small className="mono wrap-any">{t.id}</small>
          </div>
          <button type="button" className="small" onClick={() => onSelect(t.id)}>选择并核对这个任务</button>
        </article>)}
      </div>
    </div>}
    <small>Meshy 中国站和国际站的账号/任务记录请分别核对。选中后仍需确认图片一致，不会自动关联旧模型。</small>
  </div>;
}
