import {useEffect, useState} from 'react';
import {Box as BoxIcon} from 'lucide-react';
import {errorText, jsonRequest, putFile} from '../../lib/api';
import {readPhoto, type Box, type Photo} from '../../lib/photo';
import {httpDemo} from '../../lib/nav';
import {BoxPicker} from '../../ui/BoxPicker';
import {ControlledFold, Fold, Loading, Notice} from '../../ui/kit';
import {CompareModels, JobView} from './RepairJobs';
import {postRepair, REPAIR_ROOT, type Preview, type Quality, type Scope, type Version} from './types';

export function ModelGenerator({v, photo: original, refresh}: {v: Version; photo: Photo; refresh: () => Promise<void>}) {
  const last = v.jobs.at(-1);
  const [scope, setScope] = useState<Scope>(last?.scope || '整栋外观');
  const [selected, setSelected] = useState<string[]>(last?.views || []);
  const [adding, setAdding] = useState(false);
  const [inputsOpen, setInputsOpen] = useState(true);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [label, setLabel] = useState('');
  const [same, setSame] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [service, setService] = useState('');
  const [directions, setDirections] = useState<Record<string, string>>(last?.directions || {});
  const [quality, setQuality] = useState<Quality>(last?.quality === '高质量生成' ? '高质量生成' : '快速预览');
  const [framing, setFraming] = useState<Box | null>(last?.framing || null);
  const [trim, setTrim] = useState(!!last?.framing);
  const [preview, setPreview] = useState<{key: string; data: Preview} | null>(null);
  const [preError, setPreError] = useState('');
  const [check, recheck] = useState(0);

  useEffect(() => () => {if (photo) URL.revokeObjectURL(photo.url);}, [photo]);
  useEffect(() => {jsonRequest<{service: string}>(REPAIR_ROOT + '/model-service').then(c => setService(c.service)).catch(e => setError(errorText(e)));}, []);

  const tripo = service === 'Tripo';
  const frame = scope === '整栋外观' && trim ? framing : null;
  const spec = JSON.stringify({
    scope, quality, views: selected, framing: frame, service: service || undefined,
    ...(tripo ? {directions: Object.fromEntries(selected.filter(id => directions[id]).map(id => [id, directions[id]]))} : {}),
  });

  useEffect(() => {
    if (!service) return;
    const c = new AbortController();
    setPreError('');
    const timer = setTimeout(() => jsonRequest<Preview>(REPAIR_ROOT + '/versions/' + v.id + '/input-preview', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: spec, signal: c.signal,
    }).then(data => {if (!c.signal.aborted) setPreview({key: spec, data});})
      .catch(e => {if (!c.signal.aborted) setPreError(errorText(e));}), 250);
    return () => {clearTimeout(timer); c.abort();};
  }, [v.id, spec, check, service]);

  useEffect(() => {
    const reload = () => {setPreview(null); recheck(n => n + 1);};
    window.addEventListener('focus', reload);
    window.addEventListener('desksettings', reload);
    window.addEventListener('popstate', reload);
    return () => {
      window.removeEventListener('focus', reload);
      window.removeEventListener('desksettings', reload);
      window.removeEventListener('popstate', reload);
    };
  }, []);

  const checked = preview?.key === spec ? preview.data : null;
  const matching = v.jobs.find(j =>
    (j.service || 'Meshy') === service &&
    (!tripo || selected.every(id => j.directions?.[id] === directions[id])) &&
    j.scope === scope && j.quality === quality &&
    (['left', 'right', 'top', 'bottom'] as const).every(edge => j.framing?.[edge] === frame?.[edge]) &&
    [...j.views].sort().join() === [...selected].sort().join()
  );
  const matchingState = matching?.state;
  useEffect(() => {setInputsOpen(!matchingState || matchingState === '失败');}, [matching?.id, matchingState]);

  const needsFrame = scope === '整栋外观' && trim && !frame;
  const blockers = [
    ...(busy ? ['正在处理当前操作，请稍候。'] : []),
    ...(needsFrame ? ['已勾选手动取景，但还没有画取景框。请在上方大图拖出完整建筑范围，或取消手动取景使用完整效果图。'] : []),
    ...(photo ? ['还有一张补充照片未保存。请填写视角说明、确认同一建筑并保存；不需要时可放弃这张补图。'] : []),
    ...(preError ? ['输入预检失败，请重试预检。'] : !checked ? ['输入预检尚未完成，请稍候。'] : !checked.configured ? [httpDemo ? '本站暂未开放三维生成。' : '尚未配置 ' + service + ' 密钥，请在设置的“三维生成”中填写并保存。'] : []),
    ...(matching && matching.state !== '失败' ? [`相同输入已有任务（${matching.state}），无需重复提交。请查看下方已有任务。`] : []),
  ];

  async function act(fn: () => Promise<void>) {
    setBusy(true); setError('');
    try {await fn();}
    catch (e) {setError(errorText(e));}
    finally {setBusy(false);}
  }

  async function add() {
    if (!photo || !same) return;
    await putFile('/api/detail-photos/' + photo.id, photo.file, photo.mime);
    const result = await postRepair<{id: string}>('/versions/' + v.id + '/views', {scope, photo: photo.id, label, same_subject: true, box: scope === '局部构件' ? box : null});
    setSelected(s => [...new Set([...s, result.id])].slice(0, 3));
    setPhoto(null); setSame(false); setLabel('');
    await refresh();
  }

  return <div className="stack">
    <ControlledFold className="repair-step" open={inputsOpen} setOpen={setInputsOpen}
      summary="03 · 3D 生成" meta={matching ? `任务${matching.state} · ${scope}` : '待确认输入 · 点击展开或收起'}>
      <div className="repair-step-body">
        <h4>确认建模输入</h4>
        <div className="fields">
          <label className="field">3D 服务商
            <select aria-label="3D 服务商" value={service} disabled={busy || !service} onChange={e => setService(e.target.value)}>
              {!service && <option value="">正在读取…</option>}
              <option>Meshy</option>
              <option>Tripo</option>
            </select>
          </label>
          <label className="field">建模范围
            <select value={scope} disabled={busy} onChange={e => {setScope(e.target.value as Scope); setSelected([]); setBox(null); setSame(false);}}>
              <option>整栋外观</option>
              <option>局部构件</option>
            </select>
          </label>
          <label className="field">生成质量
            <select value={quality} disabled={busy} onChange={e => setQuality(e.target.value as Quality)}>
              <option>快速预览</option>
              <option>高质量生成</option>
            </select>
          </label>
        </div>

        {tripo && <Notice tone="plain">Tripo 国内站 · v3.1-20260211。多图时，确认主图为正面，并为参考图分别指定方向；不要把同一侧当作不同方向。</Notice>}
        <p className="muted">整栋外观采用完整效果图。若只拍到屋檐特写，请选局部构件，或重新上传能看清整栋轮廓的主照片。</p>

        <Fold open={adding} onToggle={setAdding} summary={`添加建筑细节照片 · 已选 ${selected.length}/3`}>
          <div className="stack">
            <p className="muted">补充正侧面、背面等不同视角。局部模式会为每张照片单独裁剪。请避开与已确认修复方案冲突的旧状。</p>
            {v.views.filter(r => r.scope === scope).map(r => <label className="ref-option" key={r.id}>
              <input type="checkbox" checked={selected.includes(r.id)} disabled={busy || (!selected.includes(r.id) && selected.length === 3)}
                onChange={e => setSelected(e.target.checked ? [...selected, r.id] : selected.filter(id => id !== r.id))}/>
              <img className="repair-ref" src={'/api/detail-photos/' + r.photo + '/original'} alt={r.label}/>
              <span>{r.label}</span>
            </label>)}
            <label className="field">上传另一个视角
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => {
                const f = e.target.files?.[0]; e.target.value = '';
                if (f) void act(async () => {setPhoto(null); setBox(null); setSame(false); setPhoto(await readPhoto(f));});
              }}/>
            </label>
            {photo && <div className="inset stack">
              <label className="field">视角说明
                <input value={label} maxLength={60} onChange={e => setLabel(e.target.value)} placeholder="例如右侧檐口近景"/>
              </label>
              {scope === '局部构件'
                ? <BoxPicker photo={photo} label="补充构件独立框选" value={box} change={b => {setBox(b); setSame(false);}}/>
                : <img className="repair-supp-preview" src={photo.url} alt="补充视角预览"/>}
              <label className="check"><input type="checkbox" checked={same} onChange={e => setSame(e.target.checked)}/>确认是同一建筑或构件，适合作为此版本的参考</label>
              <div className="row">
                <button className="primary small" disabled={busy || !label.trim() || !same || (scope === '局部构件' && !box) || selected.length >= 3} onClick={() => act(add)}>保存并选用视角</button>
                <button className="small" disabled={busy} onClick={() => {setPhoto(null); setBox(null); setSame(false); setLabel('');}}>放弃这张补图</button>
              </div>
            </div>}
          </div>
        </Fold>

        {tripo && selected.length > 0 && <fieldset className="stack">
          <legend>Tripo 参考图方向（主图作为正面）</legend>
          <div className="fields">
            {selected.map(id => <label className="field" key={id}>
              {v.views.find(r => r.id === id)?.label || '参考照片'}
              <select value={directions[id] || ''} disabled={busy} onChange={e => setDirections(d => ({...d, [id]: e.target.value}))}>
                <option value="">请选择实际方向</option>
                <option value="left">左侧</option>
                <option value="back">背面</option>
                <option value="right">右侧</option>
              </select>
            </label>)}
          </div>
        </fieldset>}

        <p className="muted">{tripo
          ? (quality === '高质量生成' ? '精细几何与纹理、PBR 材质，面数上限 10 万；费用以 Tripo 当前计费为准。' : '标准几何与纹理，面数上限 1.8 万；适合先核对轮廓。')
          : quality === '高质量生成' ? '保留原始高细节网格，4K 纹理和 PBR 材质；单图 4K、多图 2K 几何。' : '标准几何，目标 1.8 万三角面与 2K 纹理，适合先检查比例。'}</p>

        {scope === '整栋外观' && <div className="stack">
          <label className="check"><input type="checkbox" checked={trim} onChange={e => setTrim(e.target.checked)}/>手动收紧主图取景，减少天空与邻屋</label>
          {trim && <BoxPicker photo={{...original, url: REPAIR_ROOT + '/versions/' + v.id + '/effect.png'}} label="建模主图取景" value={framing} change={setFraming}/>}
        </div>}

        <div className="stack">
          <h5>实际输入预检</h5>
          {needsFrame && <Notice tone="warn" role="status">尚未画取景框，下方预览暂为完整效果图。完成取景后会更新为实际裁剪。</Notice>}
          <p className="muted">检查屋脊和两侧檐口是否完整，放大确认瓦缝与窗框能否辨认。树枝遮住主体时可换角度补图。系统保留选框内所有内容。</p>
          {preError
            ? <Notice tone="danger" role="alert" action={<button className="small" onClick={() => recheck(n => n + 1)}>重试预检</button>}>{preError}</Notice>
            : !checked ? <Loading>正在本机准备预览…</Loading>
              : <div className="model-inputs">{checked.images.map((i, k) => <figure key={i.sha256}>
                <img src={i.thumb} alt={k ? '补充视角的实际输入' : '主图的实际输入'}/>
                <figcaption>{k ? '参考视角 ' + k : '确认版本主图'} · {i.width} × {i.height}</figcaption>
                {i.warning && <small>{i.warning}</small>}
              </figure>)}</div>}
        </div>

        <p className="muted">
          {tripo
            ? 'Tripo v3.1 · 点击生成将提交付费任务。具体积分以 Tripo 账户与所选档位为准；此处尚未核实你的实际费率。'
            : `Meshy 7.1 · 本档预计 ${quality === '高质量生成' ? 35 : 30} 积分／次。以账户实际计费为准。`}{' '}
          <a href={tripo ? 'https://developers.tripo3d.com/zh/pricing' : 'https://docs.meshy.ai/en/api/pricing'} target="_blank" rel="noreferrer">官方计费说明</a>
        </p>

        {checked && !checked.configured && <Notice tone="warn">{httpDemo ? '本站暂未开放三维生成。' : <>尚未配置 {service} 密钥。</>}可以检查输入或<a href="/?viewer=sample" target="_blank" rel="noreferrer">查看示例</a>。{!httpDemo && <a href="/?settings=1">模型设置</a>}</Notice>}

        {blockers.length > 0 && <div className="generation-blockers" role="status">
          <b>暂时不能生成 3D</b>
          <ul>{blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
          {needsFrame && <div><button className="small" disabled={busy} onClick={() => setTrim(false)}>使用完整效果图，不手动取景</button></div>}
        </div>}

        <div>
          <button className="primary" disabled={blockers.length > 0} onClick={() => act(async () => {
            await postRepair('/versions/' + v.id + '/confirm', {...JSON.parse(spec), retry: matching?.state === '失败'});
            await refresh();
          })}>{busy ? '正在处理…' : matching?.state === '失败' ? '重试生成 3D' : '确认效果并生成 3D'}</button>
        </div>
      </div>
    </ControlledFold>

    {error && <Notice tone="danger" role="alert">{error} <a href="/?settings=1" target="_blank" rel="noreferrer">模型设置</a></Notice>}

    {v.jobs.some(j => j.state === '已完成') && <div className="model-work-entry">
      <h3>模型已就绪，进入修缮决策</h3>
      <p>以这栋房子的模型和已保存照片证据，展开调查、专家会商与教学方案比较。</p>
      <div className="row">{v.jobs.filter(j => j.state === '已完成').map(j =>
        <a className="btn primary" key={j.id} href={'/?modelProject=' + j.id}><BoxIcon size={15} aria-hidden="true"/>进入 3D 修缮工作台 · {j.scope}</a>)}</div>
    </div>}

    <CompareModels v={v} refresh={refresh}/>

    {v.jobs.map(j => <div className="stack" key={j.id}>
      {j.views.length > 0 && <p className="muted">采用的参考视角：{j.views.map(id => v.views.find(r => r.id === id)?.label).join('、')}</p>}
      <div><button className="small" disabled={busy} onClick={() => {
        setService(j.service || 'Meshy'); setDirections(j.directions || {}); setScope(j.scope); setSelected(j.views);
        setQuality(j.quality === '高质量生成' ? '高质量生成' : '快速预览');
        setFraming(j.framing || null); setTrim(!!j.framing); setInputsOpen(true); setAdding(true);
        setPhoto(null); setBox(null); setSame(false);
      }}>沿用这组视角继续补图</button></div>
      <JobView job={j} refresh={refresh}/>
    </div>)}
  </div>;
}
