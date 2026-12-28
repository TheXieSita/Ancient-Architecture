import {revealRecord} from './reveal';
import type {RegionNavigation} from './DetailRegions';
import type {ProjectNavigation} from '../project/PhotoProject';
import {useAssistantScene} from '../lingling/scene';

import {lazy, Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {Camera, Check, ChevronDown, CircleHelp, Ellipsis, Eye, ImagePlus, Info, ScanLine, ScanSearch, Square} from 'lucide-react';
import {Welcome} from './Welcome';
import {EffectSwitch, usePhotoEffect} from './PhotoEffect';
import {PairWorkbench, useWorkbenchLock} from '../agents/bridge';
import {Workflow, initial, type Update} from './Workflow';
import {ImageLens} from '../../ui/ImageLens';
const loadDetails=()=>import('./DetailRegions').then(m=>({default:m.DetailRegions}));
const DetailRegions = lazy(loadDetails);
const PhotoProject = lazy(()=>import('../project/PhotoProject').then(m=>({default:m.PhotoProject})));
import {readPhoto, type Photo} from '../../lib/photo';
import {jsonRequest} from '../../lib/api';
import {httpDemo, isLocalHost, replaceDeskLocation} from '../../lib/nav';
import {Modal, Notice} from '../../ui/kit';
import './desk.css';
import './folio.css';
import './plate.css';
import './survey.css';
import './desk-compact.css';
import './survey-focus.css';

type Observation = {visible: string; details: string; uncertain: string};
const SECTIONS = [
  {
    key: 'visible',
    icon: Eye,
    title: '可见构件与现象',
    short: '可见现象',
    hint: '构件与痕迹',
  },
  {
    key: 'details',
    icon: ScanSearch,
    title: '待复核的细节',
    short: '待复核',
    hint: '放大或补拍',
  },
  {
    key: 'uncertain',
    icon: CircleHelp,
    title: '尚不能确定的情况',
    short: '尚不确定',
    hint: '遮挡与视角',
  },
] as const;

function Elapsed(){
  const [start]=useState(()=>performance.now());
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{const timer=setInterval(()=>setSeconds(Math.floor((performance.now()-start)/1000)),1000);return ()=>clearInterval(timer);},[start]);
  return <span className="elapsed" role="timer">已等待 {seconds} 秒</span>;
}

// The server returns one final response. Only the local preview has completed
// while fetch is pending. An indeterminate indicator must not suggest a remote milestone.
function ObservationWait() {
  return <div className="observation-wait">
    <ol aria-label="观察请求状态">
      <li><Check size={14} aria-hidden/>本地预览</li>
      <li aria-current="step">等待模型返回</li>
      <li>整理观察</li>
    </ol>
    <progress aria-label="等待观察结果"/>
    <Elapsed/>
  </div>;
}

function ObservationCost({missing}:{missing:boolean}) {
  return <div id="observation-cost" className="observation-cost">
    <Info size={16} aria-hidden/>
    <div>将向已配置的视觉模型发送原图，可能产生费用。
      {missing && (httpDemo
        ? <span>本站暂未开放视觉复核。<a href="/?story=qinian">体验祈年殿案例</a></span>
        : <span>尚未配置视觉模型。<a href="/?settings=vision">去设置</a></span>)}
    </div>
  </div>;
}

function useMissingVision(active:boolean) {
  const [missing,setMissing]=useState(false);
  useEffect(()=>{
    if(!active) return;
    let controller:AbortController | undefined;
    function check() {
      controller?.abort();
      if(new URLSearchParams(location.search).has('settings')) return;
      controller=new AbortController();
      const {signal}=controller;
      type Config=Record<string,{configured:boolean;model:string;base_url?:string}>;
      jsonRequest<Config>('/api/provider-settings',{signal}).then(config=>{
        const vision=config['视觉复核'], general=config['文字会商'];
        if (signal.aborted || !vision || !general) return;
        if (httpDemo) {setMissing(!vision.configured); return;}
        // The server may reuse the text credential only at the same endpoint.
        const endpoint=(url?:string)=>url?.replace(/\/+$/,'');
        const separate=vision.base_url && general.base_url && endpoint(vision.base_url)!==endpoint(general.base_url);
        setMissing((vision.configured===false && (general.configured===false || !!separate)) ||
          (vision.model==='' && general.model===''));
      }).catch(()=>{if(!signal.aborted) setMissing(false);});
    }
    check();
    window.addEventListener('desksettings',check);
    return ()=>{controller?.abort();window.removeEventListener('desksettings',check);};
  },[active]);
  return missing;
}

// Only hold the most recent File in this tab. Object URLs belong to each mounted desk.
let recent:{id:string; file:File}|null=null;
const archived = new WeakSet<File>();
export function PhotoDesk() {
  const locked=useWorkbenchLock();
  const display = usePhotoEffect();
  const publicWeb = !isLocalHost() && !window.desktopFiles;
  const [replacing, setReplacing] = useState<Photo | null>(null);
  const [ending,setEnding]=useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [result, setResult] = useState<Observation | null>(null);
  const [restored, setRestored] = useState(false);
  const [stage, setStage] = useState<'idle' | 'reading' | 'observing'>('idle');
  const [fileError, setFileError] = useState('');
  const [error, setError] = useState('');
  const [stopped, setStopped] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [wide,setWide] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [showObservation, expandObservation] = useState(false);
  const [records, setRecords] = useState<HTMLDivElement | null>(null);
  const [tools,setTools] = useState<HTMLDivElement | null>(null);
  const [guide,setGuide] = useState<HTMLDivElement | null>(null);
  const [more,setMore] = useState(false);
  const moreButton=useRef<HTMLButtonElement>(null);
  const photoPane=useRef<HTMLElement>(null);
  const findings=useRef<HTMLElement>(null);
  const inspector=useRef<HTMLElement>(null);
  const detail=useRef<RegionNavigation>(null);
  const decision=useRef<ProjectNavigation>(null);
  const [phase, setPhase] = useState(0);
  // A direct report/region link should read only the archived evidence.
  const missing=useMissingVision(!!photo && phase<=1 && !result && locked===false);
  const [milestones,setMilestones]=useState(initial);
  const update=useCallback<Update>(patch=>setMilestones(old=>({...old,...patch})),[]);
  const [zooming,setZooming]=useState(false);
  useAssistantScene({section: 'desk', commands: [], draft: !!photo || stage !== 'idle', status: '照片会勘 · ' +
    (stage === 'observing' ? '观察中' : stage === 'reading' ? '读取中' : result ? '已有观察记录' : photo ? '已选照片，待观察' : '尚未选择照片')});
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => {if (photo) URL.revokeObjectURL(photo.url);}, [photo]);
  useEffect(() => () => {generation.current++; request.current?.abort();}, []);

  // Restore only on entry. Later changes to the selection belong to the user.
  const restoreSelection = useRef(select);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('photo');
    if (recent && (!id || recent.id===id)) {void restoreSelection.current(recent.file,true);return;}
    if (!id || !/^[0-9a-f]{64}$/.test(id)) return;
    const controller = new AbortController();
    setStage('reading');
    fetch('/api/detail-photos/' + id + '/original', {signal: controller.signal})
      .then(async reply => {
        if (!reply.ok) throw new Error('已保存的原图无法读取，请重新选择照片。');
        const blob = await reply.blob();
        if (!generation.current && !controller.signal.aborted) {
          const original = new File([blob], '已保存的现场照片', {type: blob.type});
          archived.add(original);
          await restoreSelection.current(original, true);
        }
      })
      .catch(e => {
        if (!controller.signal.aborted && !generation.current) {setFileError(e.message); setStage('idle');}
      });
    return () => controller.abort();
  }, []);

  async function select(file?: File, restoring = false) {
    if (!file) return;
    if(stage==='observing'&&!restoring)return;
    const current = ++generation.current;
    void loadDetails().catch(()=>{});
    setFileError(''); setStage('reading');
    try {
      const next = await readPhoto(file);
      if(current!==generation.current){URL.revokeObjectURL(next.url);return;}
      if(photo&&!restoring){
        if(photo.id===next.id){URL.revokeObjectURL(next.url);return;}
        setReplacing(next);
      } else activate(next,restoring);
    } catch (e) {
      if (current === generation.current) setFileError(e instanceof Error ? e.message : '图片读取失败。');
    } finally {
      if (current === generation.current) setStage('idle');
    }
  }
  const replacementRef=useRef<Photo|null>(null);
  replacementRef.current=replacing;
  useEffect(()=>()=>{if(replacementRef.current)URL.revokeObjectURL(replacementRef.current.url);},[]);
  function activate(next: Photo, restoring=false){
      if(!restoring){window.scrollTo({top:0,behavior:'instant'});replaceDeskLocation('/');}
      setMilestones(initial); setWide(false); setShowHints(false); setStopped(false); setResult(null);setRestored(false);setZooming(false);setError('');
      recent={id:next.id,file:next.file};
      setPhoto(next);
      const q = new URLSearchParams(location.search);
      if (restoring && (!q.has('photo') || next.id === q.get('photo'))) {
        try {
          const saved = JSON.parse(sessionStorage.getItem('desk-last-analysis') || 'null');
          if (saved?.id === next.id && SECTIONS.every(s => typeof saved.observation?.[s.key] === 'string')) {
            setResult(saved.observation); setRestored(true);
          }
        } catch { /* 隐私模式下跳过会话恢复 */ }
      }
      setPhase(restoring && q.get('report') === '1' ? 3 : restoring && q.has('repair') ? 5 : restoring && q.has('region') ? 2 : 1);
  }

  async function observe() {
    if (!photo || stage !== 'idle' || request.current) return;
    const current = generation.current;
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 75000);
    setStage('observing'); setStopped(false); setPhase(1); setError(''); setResult(null);
    try {
      const response = await fetch('/api/observations', {method: 'POST', headers: {'Content-Type': photo.mime}, body: photo.file, signal: controller.signal});
      const body = await response.json();
      controller.signal.throwIfAborted();
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : '观察失败，请检查服务后重试。');
      if (SECTIONS.some(s => typeof body[s.key] !== 'string' || !body[s.key].trim())) throw new Error('服务返回的观察不完整，请重试。');
      if (current === generation.current) {
        setResult(body); setRestored(false);
        try {sessionStorage.setItem('desk-last-analysis', JSON.stringify({id: photo.id, observation: body}));} catch { /* 跳过 */ }
      }
    } catch (e) {
      if (current === generation.current) {
        if (controller.signal.reason === 'cancel') setStopped(true);
        else setError(controller.signal.aborted ? '请求已超时，可再次开始观察。'
          : e instanceof TypeError ? '无法连接本机服务，请检查服务是否正在运行。'
            : e instanceof Error ? e.message : '观察失败，请稍后重试。');
      }
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) request.current = null;
      if (current === generation.current) setStage('idle');
    }
  }

  const choose = (e: React.ChangeEvent<HTMLInputElement>) => {void select(e.target.files?.[0]); e.target.value = '';};

  const fileInput=<input ref={picker} className="visually-hidden" tabIndex={-1} type="file" aria-label="选择现场照片" accept="image/jpeg,image/png,image/webp" onChange={choose}/>;
  if(!photo)return <>{fileInput}<Welcome {...display} onChoose={()=>{picker.current?.click();void loadDetails().catch(()=>{});}} onFile={select} reading={stage==='reading'} publicWeb={publicWeb} error={fileError}/></>;

  if (locked===null) return <div className="route-loading" role="status">正在核对本机连接…</div>;
  if (locked) return <PairWorkbench photo={photo} cancel={()=>{
    recent=null;
    setPhoto(null);
    setPhase(0);
  }}/>;
  const observing = stage === 'observing';
  const size = (photo.file.size / 1024 / 1024).toFixed(2)+' MiB';
  function visitStage(step:number):string|undefined {
    const loading='面板正在加载，请稍后再试。';
    if(step===4) {
      if(!decision.current)return loading;
      decision.current.open();
      return;
    }
    if(step===3||step===5||step===6) {
      if(!detail.current)return loading;
      return detail.current.visit(step);
    }
    const target=step===0?photoPane.current:step===1?findings.current:tools;
    if(!target)return loading;
    setPhase(step);
    requestAnimationFrame(()=>{
      if(!target.isConnected)return;
      if(step===1)revealRecord(target);
      else if(!matchMedia('(min-width:961px)').matches)target.scrollIntoView({block:'center'});
      else if(step===2&&inspector.current)inspector.current.scrollTop=0;
    });
  }

  const stop = <button className="bare stop-observation" onClick={()=>request.current?.abort('cancel')}>
    <Square size={14} aria-hidden/>停止等待
  </button>;

  return <main className="page desk survey-desk" data-effect={display.effect} data-phase={phase} data-reviewed={milestones.reviewed}>
    {fileInput}
    <header className="survey-rail">
    <div className="photo-identity"><h1>古建现场会勘</h1>
      <div className="photo-meta">
        <strong title={photo.file.name}>{photo.file.name}</strong>
        <span>{photo.width} × {photo.height}<span className="file-weight">· {size}</span></span>
      </div>
    </div>
    <Workflow key={photo?.id} state={milestones} phase={phase} go={visitStage} photo={!!photo}
      observation={observing?'waiting':result?'ready':stopped?'stopped':error?'error':missing?'offline':'idle'}/>
    {observing && phase > 1 && stop}</header>

    {publicWeb && <div className="desk-gap"><Notice tone="plain" action={<a href="/?story=qinian">三分钟找错体验</a>}>
      {httpDemo ? 'HTTP 传输未加密。请只提交可公开的照片和文字。' : '公开演示站：祈年殿导览、演示案例与书院均无需密钥；实时 AI 请在设置中配置。'}
    </Notice></div>}

    <div className="desk-grid has-photo" data-wide={wide && milestones.saved}>
      <section ref={photoPane} className="sheet photo-sheet" aria-labelledby="photo-title">
        <div className="sheet-head photo-heading">
          <h2 id="photo-title"><Camera size={19} aria-hidden/>现场原图</h2>
          <div ref={setTools} className="photo-tools"/>
          <div className="photo-options" onBlur={e=>{
            if (!e.currentTarget.contains(e.relatedTarget)) setMore(false);
          }} onKeyDown={e=>{if(more && e.key==='Escape'){setMore(false);moreButton.current?.focus();}}}>
            <button type="button" className="small photo-more" aria-label="更多照片操作" ref={moreButton}
              aria-expanded={more} aria-controls="photo-actions" onClick={()=>setMore(!more)}><Ellipsis size={18}/></button>
            <div id="photo-actions" className="row" data-expanded={more} onClick={()=>setMore(false)}>
              <small className="file-details">{photo.file.name}<br/>{photo.width} × {photo.height} · {size}</small>
              {milestones.saved&&<button className="small" aria-pressed={wide} onClick={()=>setWide(!wide)}>{wide?'放大原图':'展开记录'}</button>}
              <button className="small" disabled={stage!=='idle'} onClick={() => picker.current?.click()}><ImagePlus size={15}/>{stage==='reading'?'读取中…':'更换照片'}</button>
              <button className="small" disabled={stage!=='idle'} onClick={()=>setEnding(true)}>结束预览</button>
            </div>
          </div>
        </div>

        {fileError && <Notice tone="danger" role="alert" action={<button className="small" onClick={()=>setFileError('')}>知道了</button>}>{fileError}</Notice>}
        <div data-busy={observing} className={'photo-stage' + (dragging ? ' dragging' : '')}
          onDragOver={e => {e.preventDefault(); if(stage==='idle'&&e.dataTransfer.types.includes('Files'))setDragging(true);}}
          onDragLeave={e => {if(!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))setDragging(false);}}
          onDrop={e => {e.preventDefault(); setDragging(false); if(stage==='idle')void select(e.dataTransfer.files[0]);}}>
          <Suspense fallback={<p>正在展开原图…</p>}><DetailRegions ref={detail} update={update} key={photo.id} photo={photo} archived={archived.has(photo.file)} records={records} tools={tools} guide={guide} observing={observing} phase={phase} onPhase={setPhase} zoom={() => setZooming(true)}/></Suspense>
        </div>

        <div className="photo-foot">
          {observing && phase<=1 && <span className="sweep-note"><ScanLine size={15} aria-hidden/>正在等待观察结果</span>}
          <span className="effect-caption">观察动效</span>
          <EffectSwitch {...display}/>
        </div>
      </section>
      <aside ref={inspector} className="survey-inspector">
        <div id="selection-tools"/>
        {milestones.saved && <button className="small record-jump" onClick={()=>{
          setPhase(2);
          requestAnimationFrame(() => {
            revealRecord(records);
            records?.querySelector<HTMLButtonElement>('.region-cards-head button')?.focus({preventScroll:true});
          });
        }}>查看选区与会勘报告</button>}
      <section ref={findings} className="sheet findings" data-waiting={observing} aria-labelledby="result-title">
        <div className="observation-head" data-avoid={observing || undefined}>
          <div className="sheet-head">
            <h2 id="result-title"><ScanLine size={19} aria-hidden/>全图观察</h2>
            {result && phase>1 && <button className="small findings-open" aria-haspopup="dialog" onClick={()=>expandObservation(true)}>查看完整观察</button>}
            {!result && !observing && <button className="bare findings-toggle" aria-expanded={showHints} aria-controls="observation-items" onClick={()=>setShowHints(!showHints)}>
              观察项<ChevronDown size={15} aria-hidden/>
            </button>}
            {observing ? stop : <small role="status">{result ? (restored ? '已恢复上次观察' : '已收到模型回复')
              : stopped ? '已停止等待' : error ? '观察未完成' : '原图已就绪'}</small>}
          </div>
          {observing && <ObservationWait/>}
        </div>
        <div className="findings-list" id="observation-items" data-expanded={!!result || showHints || observing} aria-busy={observing}>
          {SECTIONS.map(({key, icon: Icon, title, short, hint}) => <article key={key} className={result ? 'filled' : ''}>
            <Icon className="finding-symbol" size={20} strokeWidth={1.65} aria-hidden/>
            <div className="finding-copy">
              <h3>{result || observing ? title : short}</h3>
              {result ? <p>{result[key]}</p> : observing ? <div className="finding-skeleton" aria-hidden><i/><i/></div>
                : <p className="waiting">{hint}</p>}
            </div>
          </article>)}
        </div>
        {!observing && <div className="analysis-actions">
          {error && (/MODEL_API_KEY|VISION_MODEL_NAME|尚未配置模型|尚未指定读图/.test(error)
            ? <Notice tone="warn" role="alert">{httpDemo ? '本站的视觉复核暂不可用。可以保留照片，稍后重试。' : '尚未设置视觉模型或模型密钥。已选照片会保留，配置后可重试。'}
              <div className="row">{!httpDemo && <a className="btn small" href="/?settings=vision">设置视觉模型</a>}
                <a className="btn small" href="/?story=qinian">免密钥体验</a></div>
            </Notice>
            : <Notice tone="danger" role="alert">{error}</Notice>)}
          {stopped && <small>服务端可能仍在处理上次请求。</small>}
          <div className="observation-submit" data-avoid>
            <ObservationCost missing={missing && !result && !error}/>
            <button className={result ? '' : 'primary'} data-state={result?'success':error?'error':undefined}
              aria-describedby="observation-cost" disabled={stage !== 'idle'} onClick={observe}>
              <ScanLine size={17} aria-hidden/>{result ? '重新观察' : error ? '重试观察' : '开始观察'}
            </button>
          </div>
        </div>}
        {!result && !observing && <div className="crop-guide" ref={setGuide}/>}
      </section>
        <div ref={setRecords} className="desk-records"/>
      </aside>
    </div>

    {showObservation && result && <Modal title="全图观察" onClose={()=>expandObservation(false)}>
      <div className="findings-list observation-detail">{SECTIONS.map(({key,title,icon:Icon}) =>
        <article className="filled" key={key}>
          <Icon className="finding-symbol" size={20} aria-hidden/>
          <div className="finding-copy"><h3>{title}</h3><p>{result[key]}</p></div>
        </article>)}</div>
    </Modal>}

    <div className="decision-sheet">
      <Suspense fallback={null}>
        <PhotoProject ref={decision} update={update} key={photo.id} photo={photo.id}
          onEnter={()=>setPhase(4)} onExit={()=>setPhase(2)}/>
      </Suspense>
    </div>

    {(ending||replacing)&&<Modal title={replacing?'更换现场照片？':'结束当前预览？'} onClose={()=>{
      if(replacing)URL.revokeObjectURL(replacing.url);
      setReplacing(null);setEnding(false);
    }}>
      <div className="stack">
        {replacing&&<p>已读取新照片「{replacing.file.name}」。</p>}
        <p>未保存的选区会丢失，已归档的照片与记录仍保留。</p>
        <div className="row"><button onClick={()=>{
          if(replacing)URL.revokeObjectURL(replacing.url);setReplacing(null);setEnding(false);
        }}>保留当前预览</button>
        <button className="primary" onClick={()=>{
          generation.current++;request.current?.abort();request.current=null;
          if(replacing){activate(replacing);setReplacing(null);} else {
            recent=null;setFileError('');setPhoto(null);setStage('idle');setResult(null);setError('');setPhase(0);setMilestones(initial);replaceDeskLocation('/');window.scrollTo(0,0);
          }
          setEnding(false);
        }}>{replacing?'确认更换':'确认结束'}</button></div>
      </div>
    </Modal>}

    {photo && zooming && <Modal wide className="photo-zoom" title="现场原图" label="现场照片大图" closeLabel="关闭大图" onClose={()=>setZooming(false)}>
      <ImageLens original={photo.url}/>
    </Modal>}
  </main>;
}
