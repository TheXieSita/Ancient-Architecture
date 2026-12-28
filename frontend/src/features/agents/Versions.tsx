import {useState} from 'react';
import {Box, CheckCheck, ChevronRight, Columns2, Download, FileCheck2, Image, Rotate3D, Scan, X} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {components, labels, stamp, useAction, useDesk, type Version} from './api';
import {Scene} from './Scene';
import {boxStyle, regionLabel} from '../../lib/photo';

const dimensions = (v: Version) => v.quality.dimensions.map(n => +n.toFixed(3)).join(' × ') + ' m';
const downloads = {glb: 'GLB 模型', blend: 'Blender 工程', report: '检查报告', preview: '预览图'};
const stats = (v: Version) => ({
  '外廓尺寸': dimensions(v), '构件': v.quality.components.toLocaleString(),
  '三角面': v.quality.triangles.toLocaleString(), '材质': v.quality.materials,
});

function Facts({version}: {version: Version}) {
  return <dl className="ac-facts">
    {Object.entries(stats(version)).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
  </dl>;
}

function VersionReview({version: v, revision, close}: {version: Version; revision: number; close: () => void}) {
  const {data, post, notify, disabled} = useDesk();
  const {pending, error, act} = useAction();
  const [decision, choose] = useState<'adopt' | 'reject' | null>(null);
  const [files, showFiles] = useState(false);
  const changed = revision !== data.revision || data.versions.find(x => x.id === v.id)?.decision !== v.decision;
  const task = data.tasks.find(t => t.id === v.task_id);
  const p = v.params;
  function decide(action: 'adopt' | 'reject') {
    act(async () => {
      await post('/versions/' + v.id + '/' + action, {revision});
      notify('V' + v.number + (action === 'adopt' ? ' 已采用。原件和历史版本均保留。' : ' 已拒绝。检查记录仍可查阅。'));
      close();
    });
  }
  return <Modal title={'审阅 V' + v.number + '　' + v.title} onClose={close} className="ac-modal ac-review">
    <div className="ac-stack">
      <div className="spread"><span className="ac-tag" data-state={v.decision}>{labels[v.decision]}</span><small>{stamp(v.created)}</small></div>
      <Facts version={v}/>
      <div role="group" className="ac-review-mode" aria-label="审阅内容">
        <button aria-pressed={!files} onClick={() => showFiles(false)}>检查与审阅</button>
        <button aria-pressed={files} onClick={() => showFiles(true)}>参数与下载</button>
      </div>
      <div className="ac-review-grid" data-files={files}>
        <div className="ac-stack">
          <div className="ac-note">
            <strong>{v.quality.passed ? '通过模型检查' : '模型检查未通过'}</strong>
            {v.quality.consistent && v.quality.blend_reopened && v.quality.glb_reopened &&
              <p>已重开 BLEND 与 GLB，尺寸和构件、三角面、材质、贴图数量一致。</p>}
            {v.quality.warnings.map((w, i) => <p key={i}>{w}</p>)}
            <p>模型存在推测部分，不能用于认定现场结构安全。采用仅标记当前版本，保留原件和会勘记录。</p>
          </div>
          <details className="ac-detail">
            <summary>网格、纹理坐标与贴图</summary>
            <p>零面积面 {v.quality.zero_area_faces ?? '未知'}　开放边 {v.quality.open_edges ?? '未知'}　非流形边 {v.quality.nonmanifold_edges ?? '未知'}</p>
            <p>缺失 UV {v.quality.missing_uv ?? '未知'}　无效 UV 面 {v.quality.invalid_uv_faces ?? '未知'}</p>
            <p>贴图 {v.quality.textures ?? '未知'}　缺失贴图 {v.quality.missing_textures ?? '未知'}</p>
          </details>
        </div>
        <div className="ac-stack">
          <div>
            <h3>证据与参数</h3>
            <p>{data.project.name}　{p.region ? '选区 ' + p.region : '整张照片'}　{components[p.component]}　
              总宽 {p.width_m} m {p.component === 'hall' && ' · ' + p.bays + ' 开间'}</p>
            {p.source && <p>引用模型　{p.source}</p>}
            <p>{p.optimize ? '启用优化' : '保留原网格'}　{p.inspect ? '附加独立质检' : '基础检查'}</p>
            {p.notes && <p>随附记录　{p.notes}</p>}
            <small>任务　{task?.draft.title}　{v.task_id}</small>
          </div>
          <div className="ac-downloads">
            {(Object.keys(downloads) as (keyof typeof downloads)[]).map(k =>
              <a key={k} className="ac-link" href={v.files[k]} download><Download/>{downloads[k]}</a>)}
          </div>
        </div>
      </div>
      <div className="ac-decision" data-files={files}>
        {changed ? <p role="alert">版本已变化，请关闭后重新核对。</p> : (v.decision === 'pending' || v.decision === 'history') &&
          (decision ? <div className="ac-note spread">
            <p>确认{decision === 'adopt' ? '采用' : '拒绝'} V{v.number}「{v.title}」？</p>
            <div className="ac-actions">
              <button disabled={pending} onClick={() => choose(null)}>返回核对</button>
              <button className={decision === 'adopt' ? 'primary' : 'accent'} disabled={pending || disabled}
                onClick={() => decide(decision)}>{pending ? '提交中…' : decision === 'adopt' ? '确认采用' : '确认拒绝'}</button>
            </div>
          </div> : <div className="ac-actions">
            {v.decision === 'pending' && <button disabled={disabled} onClick={() => choose('reject')}><X/>拒绝</button>}
            <button className="primary" disabled={disabled || !v.quality.passed} onClick={() => choose('adopt')}><CheckCheck/>{v.decision === 'history' ? '恢复此版本' : '采用此版本'}</button>
          </div>)}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}

function Compare({current, versions}: {current: Version; versions: Version[]}) {
  const [baseId, select] = useState('');
  const others = versions.filter(v => v.id !== current.id);
  const base = others.find(v => v.id === baseId) ?? others.find(v => v.decision === 'adopted') ?? others[0];
  if (!base) return <p className="ac-note">至少生成两个版本后，可在这里并排检查模型和尺寸。</p>;
  return <div className="ac-compare">
    <div className="spread">
      <label>对照版本<select value={base.id} onChange={e => select(e.target.value)}>
        {others.map(v => <option key={v.id} value={v.id}>V{v.number}　{v.title}</option>)}
      </select></label>
      <p>预览各自取景，请以标注尺寸为准。</p>
    </div>
    <div className="ac-pair-images">
      {[base, current].map(v => <figure key={v.id}>
        <a href={v.files.preview} target="_blank" rel="noreferrer"><img src={v.files.preview} alt={'放大版本 ' + v.number + ' 预览'}/></a>
        <figcaption>V{v.number}　{v.title}　{labels[v.decision]}</figcaption>
      </figure>)}
    </div>
    <table><thead><tr><th>检查项</th><th>V{base.number}</th><th>V{current.number}</th></tr></thead>
      <tbody>{Object.entries(stats(base)).map(([label,value]) => {
        const next = stats(current)[label as keyof ReturnType<typeof stats>];
        return <tr key={label}><th>{label}</th><td>{value}</td><td>{value !== next ? <strong>{next}</strong> : next}</td></tr>;
      })}</tbody>
    </table>
  </div>;
}

export type ViewMode = 'model' | 'photo' | 'compare';

export function Versions({active, select, mode, switchView, area, photoPage}: {
  area: number | null; photoPage: string;
  active: string | null; select: (id: string) => void; mode: ViewMode; switchView: (mode: ViewMode) => void;
}) {
  const {data} = useDesk();
  const {project} = data;
  const region = project.regions.find(r => r.number === area);
  const versions = [...data.versions].sort((a,b) => b.number - a.number);
  const version = versions.find(v => v.id === active) ?? versions[0];
  const start = Math.max(0, Math.floor(versions.findIndex(v => v.id === version?.id) / 2) * 2);
  const [review, showReview] = useState<{version: Version; revision: number} | null>(null);
  return <section aria-label="模型审阅" className="ac-gallery">
    <div className="ac-display">
      <div className="ac-display-head">
        <div className="ac-modes" role="group" aria-label="工作区视图">
          <button aria-pressed={mode === 'model'} onClick={() => switchView('model')}><Box/>三维模型</button>
          <button aria-pressed={mode === 'photo'} onClick={() => switchView('photo')}><Image/>现场照片</button>
          <button aria-pressed={mode === 'compare'} onClick={() => switchView('compare')}><Columns2/>版本对比</button>
        </div>
        {mode === 'model' && <small><Rotate3D/>拖动旋转 · 推测模型，须现场复核</small>}
      </div>
      {mode === 'photo' && <figure className="ac-photo">
        <div className="ac-original">
          <img src={project.photo} alt={project.name + ' 现场证据原图'}/>
          {region?.box && <span style={boxStyle(region.box)} aria-hidden="true"/>}
        </div>
        <figcaption>
          {region && <b>{regionLabel(region.number)}　{region.name}</b>}
          <a className="ac-link" href={photoPage}><Scan/>在照片会勘中框选</a>
        </figcaption>
      </figure>}
      {mode === 'compare' && <Compare current={version} versions={versions}/>}
      <div className="ac-viewport" hidden={mode !== 'model'} inert={mode !== 'model'}>
        <Scene url={version?.files.glb} preview={version?.files.preview} name={version?.title}
          hallRatio={version?.params.component === 'hall' ? version.quality.dimensions[0] / version.quality.dimensions[2] : 0}>
          <strong>{version ? 'V' + version.number + '　' + version.title : '听雨轩'}</strong>
          <span data-decision={version?.decision}>{version ? labels[version.decision] : '公开范例，非本项目产物'}</span>
        </Scene>
      </div>
      {version ? <div className="ac-specs">
        <Facts version={version}/>
        <button className="primary" onClick={() => showReview({version, revision: data.revision})}><FileCheck2/>审阅与下载</button>
      </div> : <p className="ac-note">项目尚无模型。新建三维建模任务，完成后可预览和审阅。</p>}
    </div>
    {!!versions.length && <div className="ac-roll">
      <div className="ac-version-index">
        <h2>模型版本 <small>{versions.length}</small></h2>
        {versions.length > 2 && <select aria-label="全部模型版本" value={version.id} onChange={e => select(e.target.value)}>
          {versions.map(v => <option key={v.id} value={v.id}>V{v.number} · {v.title} · {labels[v.decision]}</option>)}
        </select>}
      </div>
      <div className="ac-film" aria-label="选择版本">
        {versions.slice(start, start + 2).map(v => <button key={v.id} aria-pressed={v.id === version.id}
          onClick={() => {select(v.id); if (mode === 'photo') switchView('model');}}>
          <img src={v.files.preview} alt="" loading="lazy"/>
          <span><b>V{v.number}　{labels[v.decision]}</b><small>{v.title}</small></span><ChevronRight/>
        </button>)}
      </div>
    </div>}
    {review && <VersionReview {...review} close={() => showReview(null)}/>}
  </section>;
}
