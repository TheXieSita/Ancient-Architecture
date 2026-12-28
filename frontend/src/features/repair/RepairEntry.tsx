import type {Update} from '../desk/Workflow';
import {ImageLens} from '../../ui/ImageLens';
import {useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref} from 'react';
import {revealRecord} from '../desk/reveal';
import {Sparkles} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {httpDemo, replaceDeskLocation} from '../../lib/nav';
import type {Box, Photo} from '../../lib/photo';
import {BoxPicker} from '../../ui/BoxPicker';
import {ControlledFold, Fold, Notice} from '../../ui/kit';
import {ModelGenerator} from './ModelGenerator';
import {EditProbe} from './EditProbe';
import {postRepair, REPAIR_ROOT, type Version} from './types';
import './repair.css';

export type RepairNavigation = {visit:(step:5|6)=>boolean};

export function RepairEntry({ref, selected, update, photo, seq, initial, notify, onRepairFocus}: {
  ref?:Ref<RepairNavigation>; selected:boolean;
  update: Update; photo: Photo; seq: number; initial: Box; notify: () => void;
  onRepairFocus: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(new URLSearchParams(location.search).get('repair') === String(seq));
  const panel=useRef<HTMLElement>(null);
  const modelArea=useRef<HTMLDivElement>(null);
  const [loaded,setLoaded]=useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [choice, setChoice] = useState(new URLSearchParams(location.search).get('effect') || '');
  const [box, setBox] = useState<Box | null>(initial);
  const [prompt, setPrompt] = useState(() => new URLSearchParams(location.search).get('repairText')?.slice(0, 1500) || '');
  const [service, setService] = useState<{service: string; model: string; configured: boolean; obsolete: boolean; quote: string} | null>(null);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');


  useEffect(() => {
    if (!open) return;
    const check = () => jsonRequest<NonNullable<typeof service>>(REPAIR_ROOT + '/edit-service').then(setService).catch(e => setError(errorText(e)));
    void check();
    window.addEventListener('focus', check);
    window.addEventListener('desksettings', check);
    window.addEventListener('popstate', check);
    return () => {
      window.removeEventListener('focus', check);
      window.removeEventListener('desksettings', check);
      window.removeEventListener('popstate', check);
    };
  }, [open]);

  useEffect(() => setApproved(false), [box, prompt, service?.quote]);

  const path = '/photos/' + photo.id + '/' + seq + '/versions';
  const refresh = useCallback(async () => {
    setVersions(await jsonRequest<Version[]>(REPAIR_ROOT + path));
    setLoaded(true);
    notify();
  }, [path, notify]);

  useEffect(() => {if (open) refresh().catch(e => setError(errorText(e)));}, [open, refresh]);

  const v = versions.find(r => r.id === choice) || versions[0];
  useEffect(()=>{
    if(selected)update({eligible:!!(open&&v&&(v.audit?.adopted||v.jobs.length))});
    if(open&&v)update({repair:true,model:versions.some(x=>x.jobs.some(j=>j.state==='已完成'))});
  },[v,open,versions,selected,update]);
  const [editorOpen, setEditorOpen] = useState(true);
  const [compareOpen, setCompareOpen] = useState(true);
  useEffect(() => {setEditorOpen(!v?.id);}, [v?.id]);
  useEffect(() => {setCompareOpen(!v?.audit?.adopted);}, [v?.id, v?.audit?.adopted]);

  function chooseVersion(id: string) {
    setChoice(id);
    const url = new URL(location.href);
    url.searchParams.set('photo', photo.id);
    url.searchParams.set('region', String(seq));
    url.searchParams.set('effect', id);
    replaceDeskLocation(url);
  }

  async function edit() {
    setBusy(true); setError('');
    try {
      const r = await postRepair<{id: string}>(path, {box, prompt, confirmed_quote: service?.quote});
      await refresh();
      chooseVersion(r.id);
    } catch (e) {setError(errorText(e));}
    finally {setBusy(false); setApproved(false);}
  }

  function display(next:boolean) {
    const url=new URL(location.href);
    if(!next)url.searchParams.delete('repair');
    else {
      url.searchParams.set('photo',photo.id);
      url.searchParams.set('region',String(seq));
      url.searchParams.set('repair',String(seq));
      if(open&&v)url.searchParams.set('effect',v.id);
      else url.searchParams.delete('effect');
      if(!open)setBox(initial);
    }
    replaceDeskLocation(url);
    onRepairFocus(next);
    setOpen(next);
  }

  useImperativeHandle(ref,()=>({
    visit(step) {
      if(busy||step===6&&!modelArea.current)return false;
      display(true);
      requestAnimationFrame(()=>revealRecord(step===6?modelArea.current:panel.current));
      return true;
    },
  }));

  return <section ref={panel} className="repair-panel">
    <div>
      <button onClick={()=>display(!open)}><Sparkles size={15} aria-hidden="true"/>{open ? '收起修复预览' : '预览这项修复'}</button>
    </div>

    {open && <div className="repair-studio" onFocusCapture={() => onRepairFocus(true)}>
      <div className="repair-studio-head">
        <h3>修缮后 3D 预览</h3>
        <p className="muted">默认使用本卡选区，可在原图重画。先生成局部修复效果，人工核对并采用后再提交建模。</p>
      </div>

      <ControlledFold className="repair-step" open={editorOpen} setOpen={setEditorOpen}
        summary="01 · 修复要求与选区" meta={v ? '已有保存版本 · 可展开重新编辑' : '填写要求并生成效果图'}>
        <div className="repair-step-body">
          <BoxPicker photo={photo} value={box} label="修复选区" change={setBox} reference={initial}/>
          <label className="field">修复要求
            <textarea value={prompt} maxLength={1500} placeholder="补齐圈内缺瓦，保留墙面旧痕、原有门窗和屋顶轮廓" onChange={e => setPrompt(e.target.value)}/>
          </label>
          <p className="muted">图片编辑 · {service?.service} / {service?.model} · 1024 × 1024，单次生成一张。{!httpDemo && <EditProbe/>}</p>
          <small>{service?.service === 'api.openai.com' && service.model === 'gpt-image-2.5-sunburst'
            ? '标准费率（美元／百万 token）：文本输入 5，图片输入 8，图片输出 30。'
            : '具体费率请以所选服务和账户为准。'} 最终费用按实际用量结算。<a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noreferrer">官方价格</a></small>
          {(!service?.configured || service.obsolete) && <Notice tone="warn">{httpDemo
            ? '本站暂未开放图片编辑。'
            : <>请在<a href="/?settings=1">设置</a>填写有效的图片编辑模型和密钥。</>}</Notice>}
          <label className="check">
            <input type="checkbox" checked={approved} disabled={!service?.configured || service.obsolete || busy} onChange={e => setApproved(e.target.checked)}/>
            我已核对服务和费用，确认本次图片编辑
          </label>
          <div>
            <button className="primary" disabled={!approved || !service?.configured || service.obsolete || !box || !prompt.trim() || busy} onClick={edit}>
              {busy ? '正在生成效果图…' : '生成局部修复效果图'}
            </button>
          </div>
        </div>
      </ControlledFold>

      {error && <Notice tone="danger" role="alert">{error} {!httpDemo && <EditProbe/>} <a href="/?settings=1" target="_blank" rel="noreferrer">{httpDemo ? '服务状态' : '模型设置'}</a></Notice>}

      {loaded && !v && !busy && <p className="inset">此选区尚无修复图。可先核对选区和要求，生成成功后在此对照原图与各版预览。</p>}
      {v && <>
        <label className="field">已保存的效果版本
          <select value={v.id} onChange={e => chooseVersion(e.target.value)}>
            {versions.map((r, i) => <option key={r.id} value={r.id}>V{versions.length - i} · {r.prompt}</option>)}
          </select>
        </label>

        <ControlledFold className="repair-step" open={compareOpen} setOpen={setCompareOpen}
          summary="02 · 效果对比与确认" meta={`V${versions.length - versions.indexOf(v)} · ${v.audit?.adopted ? '已采用 · 可展开核对' : '待人工确认'}`}>
          <div className="repair-step-body">
            <div className="spread">
              <p><b>当前版本要求</b>　{v.prompt}</p>
              <button className="small" onClick={() => {setPrompt(v.prompt); setBox(v.box); setEditorOpen(true);}}>用此版本的要求与选区再编辑</button>
            </div>
            {v.audit?.elapsed != null && <small>{v.audit.service} · {v.audit.model} · 耗时 {v.audit.elapsed.toFixed(1)} 秒</small>}
            <ImageLens key={v.id} original={photo.url} effect={REPAIR_ROOT + '/versions/' + v.id + '/effect.png'}/>
            <Fold summary="并排查看原图与效果图">
              <div className="model-compare">
              <section className="compare-pane"><h5>原图</h5><img src={photo.url} alt="并排检查原图"/></section>
              <section className="compare-pane"><h5>效果版本 V{versions.length - versions.indexOf(v)}</h5><img src={REPAIR_ROOT + '/versions/' + v.id + '/effect.png'} alt="并排检查修复效果"/></section>
            </div>
            </Fold>
            <Notice tone="warn">AI 修复预览仅为效果示意，不能替代工程设计与专业保护方案。</Notice>

            <p className="muted">请核对选区内瓦片、门窗数量及屋脊轮廓。框外保留原图像素，采用此版本不会生成 3D。</p>
            {!v.audit?.adopted && <div>
              <button className="primary" disabled={busy} onClick={async () => {
                setBusy(true);
                try {await postRepair('/versions/' + v.id + '/adopt', {}); await refresh();}
                catch (e) {setError(errorText(e));}
                finally {setBusy(false);}
              }}>人工核对并采用 V{versions.length - versions.indexOf(v)}</button>
            </div>}
          </div>
        </ControlledFold>

        {(v.audit?.adopted || v.jobs.length > 0) && <div ref={modelArea} className="model-generation stack">
          <p className="inset"><b>建模输入</b>　效果版本 V{versions.length - versions.indexOf(v)} · <span className="mono">{v.id.slice(0, 12)}</span></p>
          <ModelGenerator key={v.id} v={v} photo={photo} refresh={refresh}/>
        </div>}
      </>}
    </div>}
  </section>;
}
