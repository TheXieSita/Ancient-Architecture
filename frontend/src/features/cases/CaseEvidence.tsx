import {useState} from 'react';
import {ZoomIn} from 'lucide-react';
import {boxStyle} from '../../lib/photo';
import {pad2} from '../../lib/format';
import {Modal, Tag, verdictTone} from '../../ui/kit';
import {ArchiveTimes, type ArchiveDates} from '../../ui/ArchiveTimes';
import type {Source} from '../desk/FollowupPanel';
import {Viewer} from '../viewer/Viewer';

export type CaseJob = {
  id: string;
  version: string;
  state: string;
  updated?: number;
  scope: string;
  inputs: {slot: number; url: string; sha256: string}[];
};

/** 仅切换当前照片及其对应选框，不把两次拍摄的坐标相互套用。 */
export function EvidencePlate({original, supplement, region, version, locate, showSupplement, select, action}: {
  original: Source & ArchiveDates;
  supplement?: Source;
  action?: React.ReactNode;
  region: number;
  version?: number;
  showSupplement: boolean;
  select: (supplement: boolean) => void;
  locate: (sources: Source[]) => void;
}) {
  const current = showSupplement && supplement ? supplement : original;
  const label = current === original ? '原始照片' : '补拍照片';
  const sources = supplement ? [original, supplement] : [original];
  return <section className="case-paper case-plate" aria-label="原图与独立选区">
    <div className="case-section-head">
      <h2>{label}与选区 · R-{pad2(region)}</h2>
      {action}
      <div className="row">
        <button className="small" onClick={() => locate([current])}><ZoomIn size={16} aria-hidden="true"/>放大原图与选区</button>
        {supplement && <button className="small primary" onClick={() => locate(sources)}>并排核对两组选区</button>}
      </div>
    </div>
    <button type="button" className="bare case-main-photo" aria-label={'放大查看' + label} onClick={() => locate([current])}>
      <span className="case-photo">
        <img key={current.original} src={current.original} alt={label} decoding="async"
          onLoad={e=>{e.currentTarget.dataset.ready='true';}}/>
        <span className="case-box" style={boxStyle(current.box)}>
          <span data-outside={!!supplement && current.box.top >= .15}>R-{pad2(region)}</span>
        </span>
      </span>
    </button>
    <div className="case-strip">
      {sources.map((s, i) => <button type="button" key={s.photo_id + i}
        className="bare case-thumbnail"
        aria-pressed={supplement ? current === s : undefined}
        title={supplement ? '切换至这张照片的整图' : '查看原图和裁剪'}
        onClick={() => supplement ? select(i === 1) : locate([s])}>
        <img src={s.crop} alt={i ? '补拍选区裁剪' : '初图选区裁剪'}/>
        <span><b>{i ? '补图 V' + version : '初图'}</b>
          <small>{s.pixels[2] - s.pixels[0]} × {s.pixels[3] - s.pixels[1]} px</small>
        </span>
      </button>)}
    </div>
    {!supplement && <small><ArchiveTimes {...original}/></small>}
  </section>;
}

export function EvidenceDialog({sources, close}: {sources: (Source & ArchiveDates)[]; close: () => void}) {
  return <Modal wide className="case-dialog" title="当时的照片与选区" onClose={close} closeLabel="关闭证据">
    <div className="case-dialog-grid">
      {sources.map((s, i) => <figure className="case-dialog-card" key={i}>
        <div className="spread">
          <h3>证据 {i + 1}</h3>
          <div className="row">
            <a href={s.original} target="_blank" rel="noreferrer">查看原图</a>
            <a href={s.crop} target="_blank" rel="noreferrer">查看原尺寸裁剪</a>
          </div>
        </div>
        <div className="case-photo">
          <img src={s.original} alt={'证据原图 ' + (i + 1)}/>
          <span className="case-box" style={boxStyle(s.box)}>选区</span>
        </div>
        <img className="case-crop" src={s.crop} alt={'当时裁剪 ' + (i + 1)}/>
        <figcaption>
          <span className="mono">照片 {s.photo_id.slice(0, 12)} · 像素框 {s.pixels.join('，')}</span>
          {('photo_registered_at' in s || 'region_saved_at' in s) && <><br/><ArchiveTimes {...s}/></>}
        </figcaption>
      </figure>)}
    </div>
  </Modal>;
}

export function ModelRecord({job, version}: {job: CaseJob; version: string}) {
  const [open, setOpen] = useState(false);
  const valid = job.version === version;
  return <div className="stack">
    <div className="spread">
      <p>任务 <span className="mono">{job.id}</span> · {job.scope}</p>
      <Tag tone={verdictTone(job.state)}>{job.state}</Tag>
    </div>
    <p>实际效果版本：{valid ? <span className="mono">{version}</span> : '关联不明，不能确认为本版本'}</p>
    <div>
      <button className="small" disabled={!valid} onClick={() => setOpen(!open)}>
        {open ? '收起模型与输入' : '查看模型及当时输入'}
      </button>
    </div>
    {open && <div className="stack">
      {job.state === '已完成' ? <Viewer url={'/api/repair/jobs/' + job.id + '/model.glb'}/> : <p className="muted">尚无可加载的模型文件。</p>}
      <h4>任务存档的实际输入</h4>
      {job.inputs.length
        ? <div className="case-pair">{job.inputs.map(i => <figure key={i.slot}>
          <a href={i.url} target="_blank" rel="noreferrer"><img className="case-input" src={i.url} alt={'模型实际输入 ' + i.slot}/></a>
          <figcaption className="mono">输入 {i.slot + 1} · SHA-256 {i.sha256}</figcaption>
        </figure>)}</div>
        : <p className="muted">输入图片未存档，无法核对；不会用当前最新效果图替代。</p>}
      <small>未拍摄部分由 AI 推测，本模型用于外观预览。</small>
    </div>}
  </div>;
}
