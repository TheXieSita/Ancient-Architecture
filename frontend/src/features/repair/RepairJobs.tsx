import {useEffect, useState} from 'react';
import {errorText, jsonRequest} from '../../lib/api';
import {replaceDeskLocation} from '../../lib/nav';
import {Fold, Notice, Tag, verdictTone} from '../../ui/kit';
import {Viewer} from '../viewer/Viewer';
import {MeshyRecovery} from './MeshyRecovery';
import {postRepair, REPAIR_ROOT, type Job, type Version} from './types';

export function JobView({job, refresh}: {job: Job; refresh: () => Promise<void>}) {
  const service = job.service || 'Meshy';
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [progress, setProgress] = useState(job.progress);
  useEffect(() => setProgress(job.progress), [job.progress]);
  const [remote, setRemote] = useState('');
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!['处理中', '提交中'].includes(job.state)) return;
    let active = true;
    let timer: number;
    async function sync() {
      if(document.hidden){timer=window.setTimeout(sync,4500);return;}
      try {
        const current = await postRepair<Job>('/jobs/' + job.id + '/sync', {});
        if (!active) return;
        setProgress(current.progress);
        if (current.state !== job.state) {await refresh(); return;}
        timer = window.setTimeout(sync, 4500);
      } catch (e) {
        if (active) {setError(errorText(e)); await refresh().catch(() => {});}
      }
    }
    timer = window.setTimeout(sync, 800);
    return () => {active = false; clearTimeout(timer);};
  }, [job.id, job.state, retry, refresh]);

  return <section className="job-card">
    <div className="spread">
      <h4>{job.scope} · {job.views.length + 1} 张输入</h4>
      <Tag tone={verdictTone(job.state)}>{job.state}</Tag>
    </div>
    {job.state === '处理中' && <p className="row">
      <span>{progress === 100 ? '云端生成已完成 · 正在取回模型' : '服务进度'}</span>
      <progress value={progress} max={100}/>
      <span className="num">{progress}%</span>
    </p>}
    {job.remote && <small className="mono">{service} 任务 {job.remote}</small>}
    {job.error && <Notice tone="danger" role="alert">{job.error}</Notice>}

    {job.state === '提交待核对' && <div className="stack">
      {service === 'Meshy' && <MeshyRecovery jobId={job.id} onSelect={id => {setRemote(id); setVerified(false);}}/>}
      <label className="field">核实的 {service} 任务号
        <input value={remote} onChange={e => {setRemote(e.target.value); setVerified(false);}} placeholder="如已确认未受理，留空"/>
      </label>
      <label className="check">
        <input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)}/>
        {remote ? '我已核实该任务使用本版本的图片和范围' : '我已在 ' + service + ' 账户核实这次提交未受理'}
      </label>
      <div>
        <button className="primary small" disabled={!verified} onClick={async () => {
          setVerified(false);
          try {await postRepair('/jobs/' + job.id + '/reconcile', {remote: remote.trim(), verified: true}); setError(''); await refresh();}
          catch (e) {setError(errorText(e));}
        }}>{remote ? '恢复此外部任务' : '记录未受理，允许重试'}</button>
      </div>
    </div>}

    {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => {setError(''); setRetry(n => n + 1);}}>重试查询</button>}>{error}</Notice>}

    <Fold summary={`生成档案 · ${job.quality}`}>
      <div className="stack">
        <p>{service} · {String(job.parameters.ai_model || job.parameters.model || '早期记录未保存模型版本')}</p>
        {Object.keys(job.parameters).length > 0 && <>
          <pre>{JSON.stringify(job.parameters, null, 2)}</pre>
          <div className="row">{Array.from({length: job.views.length + 1}, (_, i) =>
            <a className="btn small" key={i} href={REPAIR_ROOT + '/jobs/' + job.id + '/inputs/' + i} target="_blank" rel="noreferrer">{i ? '参考照片 ' + i : '实际主输入'}</a>)}</div>
        </>}
      </div>
    </Fold>

    {job.reviews.map(r => <Fold key={r.id} summary={`当前视角复核 · ${r.model}`}>
      <div className="stack">
        <img className="repair-review-img" src={REPAIR_ROOT + '/reviews/' + r.id + '/screenshot'} alt="本次复核截图"/>
        {Object.entries(r.opinion).map(([k, v]) => <div className="inset" key={k}>
          <b>{k}</b>{' '}
          {typeof v === 'string' ? v : <>{v.判断}<br/><small>效果图：{v.效果图依据}</small><br/><small>当前视角：{v.截图依据}</small></>}
        </div>)}
      </div>
    </Fold>)}
  </section>;
}

export function CompareModels({v, refresh}: {v: Version; refresh: () => Promise<void>}) {
  const jobs = v.jobs.filter(j => j.state === '已完成');
  const [left, setLeft] = useState(() => new URLSearchParams(location.search).get('currentModel') || '');
  const [right, setRight] = useState(() => new URLSearchParams(location.search).get('newModel') || '');
  if (!jobs.length) return null;
  const a = jobs.find(j => j.id === left) || jobs[0];
  const alternatives = jobs.filter(j => j.id !== a.id);
  const b = alternatives.find(j => j.id === right) || alternatives.at(-1);

  function pick(side: string, id: string) {
    const url = new URL(location.href);
    url.searchParams.set(side, id);
    replaceDeskLocation(url);
    if (side === 'currentModel') setLeft(id); else setRight(id);
  }

  function panel(label: string, j: Job, options: Job[], side: string) {
    return <section className="compare-pane">
      <label className="field">{label}
        <select value={j.id} onChange={e => pick(side, e.target.value)}>
          {options.map(x => <option key={x.id} value={x.id}>第 {jobs.indexOf(x) + 1} 版 · {x.quality} · {x.scope}</option>)}
        </select>
      </label>
      <Viewer url={REPAIR_ROOT + '/jobs/' + j.id + '/model.glb'} syncGroup={v.id} onReview={async blob => {
        await jsonRequest(REPAIR_ROOT + '/jobs/' + j.id + '/reviews', {method: 'POST', headers: {'Content-Type': 'image/png'}, body: blob});
        await refresh();
      }}/>
    </section>;
  }

  return <section className="stack">
    <h4>外观还原对照</h4>
    <p className="muted">两台相机联动旋转。对齐主立面后核对门窗数量、屋顶轮廓和本次修复部位。未拍摄部分由 AI 推测，本模型用于外观预览；内部结构未知。</p>
    <div className="model-compare">
      <section className="compare-pane">
        <h5>已确认的修复效果图</h5>
        <img src={REPAIR_ROOT + '/versions/' + v.id + '/effect.png'} alt="用于还原对照的确认版本"/>
        <p>{v.prompt}</p>
      </section>
      {panel('当前模型', a, jobs, 'currentModel')}
      {b ? panel('新模型', b, alternatives, 'newModel') : <section className="compare-pane"><h5>新模型</h5><p className="muted">另一组输入或质量档完成后，可在此对照。</p></section>}
    </div>
  </section>;
}
