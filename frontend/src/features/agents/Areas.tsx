import {useRef, useState, type PointerEvent} from 'react';
import {ArrowUpRight, Crop} from 'lucide-react';
import {Modal} from '../../ui/kit';
import {boxStyle, pixelPoint, regionLabel, tooSmall, type Box, type Point} from '../../lib/photo';
import {useDesk, useAction} from './api';

const fields = {left: '左', right: '右', top: '上', bottom: '下'};
const initial = {left: .2, right: .8, top: .2, bottom: .8};

export function Areas({active, select, close}: {active: number | null; select: (n: number | null) => void; close: () => void}) {
  const {data: {project}, post, notify, disabled} = useDesk();
  const [editing, draw] = useState(false);
  const [choice, choose] = useState(active);
  const [name, rename] = useState('');
  const [box, setBox] = useState<Box>(initial);
  const [size, resize] = useState({width: 0, height: 0});
  const drag = useRef<{start: Point; id: number; previous: Box} | null>(null);
  const request = useRef({fingerprint: '', key: ''});
  const {act, error, pending} = useAction();
  const area = editing ? box : project.regions.find(r => r.number === choice)?.box;
  const point = (e: PointerEvent) => pixelPoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), size.width, size.height);
  function update(e: PointerEvent, done = false) {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    const {start} = drag.current;
    const end = point(e);
    setBox({left: Math.min(start.x, end.x), right: Math.max(start.x, end.x),
      top: Math.min(start.y, end.y), bottom: Math.max(start.y, end.y)});
    if (done) drag.current = null;
  }
  function save() {
    if (!editing) return select(choice);
    act(async () => {
      if (!name.trim()) throw Error('请为选区命名。');
      if (tooSmall(box, size)) throw Error('请检查边界，选区至少需要 2 × 2 个原图像素。');
      const fingerprint = JSON.stringify({name, box});
      if (request.current.fingerprint !== fingerprint) request.current = {fingerprint, key: crypto.randomUUID()};
      const record = await post<{number: number}>('/regions', {name: name.trim(), box, key: request.current.key});
      notify(regionLabel(record.number) + ' 已保存，未发起会勘。');
      select(record.number);
    });
  }
  return <Modal title="选择照片证据" onClose={close} className="ac-modal ac-area">
    <div className="ac-stack">
      <div className="spread">
        <b>{project.name}</b>
        {!editing && <a className="ac-link" href={project.page + (choice ? '&region=' + choice : '')}>打开照片会勘<ArrowUpRight/></a>}
      </div>
      <div className="ac-crop" data-draw={editing || undefined}
        onPointerDown={e => {
          if (!editing || !size.width || pending || drag.current || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {id: e.pointerId, start: point(e), previous: box};
        }} onPointerMove={e => update(e)} onPointerUp={e => update(e, true)}
        onPointerCancel={e => {
          if (drag.current?.id !== e.pointerId) return;
          setBox(drag.current.previous); drag.current = null;
        }}>
        <img src={project.photo} alt={project.name + ' 原图'} draggable={false}
          onLoad={e => resize({width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight})}/>
        {area && <span style={boxStyle(area)}/>}
      </div>
      {editing ? <>
        <p>在照片上拖动框选，或填写边界相对整图的百分比。仅保存选区，不发起会勘。</p>
        <div className="ac-fields">
          {(Object.keys(fields) as (keyof Box)[]).map(k => <label key={k} className="field">{fields[k]}（%）
            <input type="number" min="0" max="100" step="any" value={+(box[k] * 100).toFixed(3)}
              onChange={e => setBox({...box, [k]: Math.max(0, Math.min(1, Number(e.target.value) / 100))})}/>
          </label>)}
        </div>
        <label className="field">选区名称<input maxLength={64} value={name} onChange={e => rename(e.target.value)}/></label>
      </> : <label className="field">照片范围
        <select value={choice ?? ''} onChange={e => choose(+e.target.value || null)}>
          <option value="">整张照片</option>
          {project.regions.map(r => <option value={r.number} key={r.number}>{regionLabel(r.number)}　{r.name}</option>)}
        </select>
      </label>}
      {error && <p role="alert">{error}</p>}
      <div className="ac-actions">
        <button disabled={pending} onClick={() => draw(!editing)}><Crop/>{editing ? '返回选择' : '新增选区'}</button>
        <button className="primary" disabled={disabled || pending || !size.width} onClick={save}>
          {pending ? '保存中…' : editing ? '保存并选用' : '选用证据'}
        </button>
      </div>
    </div>
  </Modal>;
}
