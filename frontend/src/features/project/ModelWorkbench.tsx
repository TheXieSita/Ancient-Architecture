import {AgentEntry} from '../agents/bridge';
import {useEffect, useState} from 'react';
import {FileText} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {boxStyle, regionLabel, type Box} from '../../lib/photo';
import {Shell} from '../../ui/Shell';
import {Fold, Loading, Modal, Notice, PageHead, Tag, verdictTone} from '../../ui/kit';
import {Viewer} from '../viewer/Viewer';
import {PhotoProject} from './PhotoProject';
import './project.css';

type Evidence = {
  id: string; region: number; version: number; name: string; judgment: string;
  kind: string; status: string; basis: string; link: string;
  images: {original: string; crop: string; box: Box}[];
};
type Archive = {
  job: {id: string; version: string; scope: string; remote: string; size: number};
  version: {id: string; photo: string; region: number; prompt: string};
  model: string; effect: string;
  inputs: {slot: number; sha256: string; url: string}[];
  evidence: Evidence[];
};

export function ModelWorkbench() {
  const id = new URLSearchParams(location.search).get('modelProject') || '';
  const [data, setData] = useState<Archive | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<Evidence | null>(null);

  useEffect(() => {
    const c = new AbortController();
    setError('');
    jsonRequest<Archive>('/api/repair/jobs/' + encodeURIComponent(id) + '/workbench', {signal: c.signal})
      .then(setData)
      .catch(e => {if (!c.signal.aborted) setError(errorText(e));});
    return () => c.abort();
  }, [id, retry]);

  const back = data ? '/?photo=' + data.version.photo + '&region=' + data.version.region + '&repair=' + data.version.region + '&effect=' + data.version.id : '/';

  return <Shell section="workbench">
    <main className="page stack-lg">
      <PageHead
        crumb={{href: back, label: '返回照片会勘'}}
        title="3D 修缮工作台"
        aside={data && <AgentEntry register target={{page:'model', project:data.version.photo, region:data.version.region, kind:'model'}}/>}
        lead="中央加载本任务保存的本地三维模型，下方对照这张照片的初审、复核与补拍证据，再与专家比较下一步。"
      />

      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => setRetry(n => n + 1)}>重试读取</button>}>{error}</Notice>}
      {!data && !error && <Loading>正在读取模型与会勘档案…</Loading>}

      {data && <>
        <Notice tone="plain">真实生成模型用于外观预览。未拍摄部分由 AI 推测；结构安全、内部腐朽和实际费用不能由模型外观确定。教学行动不会自动改变这份模型。</Notice>

        <PhotoProject photo={data.version.photo} onEnter={() => {}} expanded scene={<section className="model-scene">
          <div className="spread">
            <h2>现场勘看</h2>
            <Tag tone="info">{data.job.scope} · 已存档模型</Tag>
          </div>
          <Viewer url={data.model}/>

          <Fold className="model-source" summary={`核对模型实际输入与效果版本 · ${data.version.id.slice(0, 12)}`}>
            <div className="stack">
              <p>{data.version.prompt}</p>
              <small className="mono">任务 {data.job.remote} · {(data.job.size / 1024 / 1024).toFixed(1)} MB</small>
              <div className="model-source-grid">
                {data.inputs.map(i => <figure key={i.slot}>
                  <a href={i.url} target="_blank" rel="noreferrer"><img src={i.url} alt={i.slot ? '参考输入 ' + i.slot : '模型实际主输入'}/></a>
                  <figcaption>{i.slot ? '参考输入 ' + i.slot : '实际主输入'}</figcaption>
                </figure>)}
                <figure>
                  <img src={data.effect} alt="模型对应的修复效果图"/>
                  <figcaption>本模型所属效果图</figcaption>
                </figure>
              </div>
            </div>
          </Fold>

          <div className="stack">
            <h3>已分析部位与待核实事项</h3>
            <p className="muted">以下是照片档案的最新意见；模型仍绑定当时确认的效果图，不会随新意见改变。点击意见查看原图定位。</p>
            {!data.evidence.length
              ? <p className="empty">尚无完成的局部复核，请返回照片会勘补充调查。</p>
              : <div className="model-findings">
                {data.evidence.map(e => <button key={e.id} onClick={() => setSelected(e)}>
                  <span className="row"><small>{e.name} · {regionLabel(e.region)} · 证据 V{e.version}</small><Tag tone={verdictTone(e.status)}>{e.kind} · {e.status}</Tag></span>
                  <p>{e.judgment}</p>
                  <small>{e.basis}</small>
                </button>)}
              </div>}
            <div><a className="btn small" href={'/?case=' + data.version.photo + '&region=' + data.version.region}><FileText size={14} aria-hidden="true"/>查看完整修缮记录</a></div>
          </div>
        </section>}/>
      </>}

      {selected && <Modal wide title={`${selected.name} · ${selected.id}`} label="照片证据定位" closeLabel="关闭证据" onClose={() => setSelected(null)}>
        <div className="stack-lg">
          <div className="stack">
            <p><b>判断：</b>{selected.judgment}</p>
            <p className="muted">{selected.basis}</p>
          </div>
          {selected.images.map((im, i) => <div key={i} className="model-evidence-image">
            <div>
              <img src={im.original} alt={'对应原图 ' + (i + 1)}/>
              <span style={boxStyle(im.box)}/>
            </div>
            <img className="crop" src={im.crop} alt={'当时的真实裁剪 ' + (i + 1)}/>
          </div>)}
          <div><a className="btn small" href={selected.link}>查看初审、复核和补拍版本</a></div>
        </div>
      </Modal>}
    </main>
  </Shell>;
}
