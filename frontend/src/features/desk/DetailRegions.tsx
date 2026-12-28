import {useAgentWorkspace} from '../agents/bridge';
import type {ReportHandle} from './SurveyReport';
import {revealRecord} from './reveal';
import {PixelBox} from '../../ui/PixelBox';
import {CaptureCheck} from './CaptureCheck';
import type {Update} from '../desk/Workflow';
import {useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref, type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight, Crop, Maximize2, ScanEye} from 'lucide-react';
import {errorText, jsonRequest, postJson, putFile, putJson} from '../../lib/api';
import {requestId} from '../../lib/crypto';
import {replaceDeskLocation} from '../../lib/nav';
import {boxStyle, pixelPoint, regionLabel, tooSmall, type Box, type Photo, type Point} from '../../lib/photo';
import {Fold, Notice, Tag, verdictTone} from '../../ui/kit';
import {SurveyPanel, type Survey} from './SurveyPanel';
import {FollowupPanel, SurveyReport} from './FollowupPanel';
import {RepairEntry, type RepairNavigation} from '../repair/RepairEntry';

type Card = {
  hidden?: boolean; photo_id: string; number: number; name: string; box: Box; thumbnail: string;
  status: 'saved' | 'running' | 'failed' | 'complete' | 'example';
  survey?: Survey; notes: {visible: string; uncertain: string} | null; error: string | null;
};

const drafts = new WeakMap<File,{box:Box; name:string; key:string}>();

export type RegionNavigation = {visit:(step:3|5|6)=>string|undefined};

export function DetailRegions({ref,update,photo, archived, zoom, records, tools, guide, observing, phase, onPhase}: {
  ref?:Ref<RegionNavigation>;
  tools: HTMLDivElement | null; guide: HTMLDivElement | null;
  update: Update; photo: Photo; archived: boolean; zoom: () => void; records: HTMLDivElement | null; observing: boolean; phase: number; onPhase: (n: number) => void;
}) {
  const [cards, setCards] = useState<Card[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState('');
  const visibilityEpoch = useRef(0);
  const [active, setActive] = useState<number | null>(null);
  const [repair, focusRepair] = useState<number | null>(null);
  const report = useRef<ReportHandle>(null);
  const entries = useRef(new Map<number, RepairNavigation>());
  const [prior]=useState(()=>drafts.get(photo.file));
  const [drawing, setDrawing] = useState(!!prior);
  const [draft, setDraft] = useState<Box | null>(prior?.box??null);
  const [name, setName] = useState(prior?.name??'');
  const editor = document.getElementById('selection-tools');
  const unsaved = drawing && Boolean(draft || name);
  useEffect(()=>{
    if(!unsaved)return;
    const protect=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',protect);
    return ()=>window.removeEventListener('beforeunload',protect);
  },[unsaved]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const drawButton=useRef<HTMLButtonElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const anchor = useRef<{id: number; start: Point} | null>(null);
  const token = useRef(prior?.key??'');
  useEffect(()=>{
    if(draft && !anchor.current && drawing)drafts.set(photo.file,{box:draft,name,key:token.current});
    else drafts.delete(photo.file);
  },[photo.file,draft,drawing,name]);
  useEffect(()=>{if(prior)onPhase(2);},[prior,onPhase]);
  const pending = useRef<AbortController | null>(null);
  const [highlight, setHighlight] = useState<Box | null>(null);
  const [reportRevision, bumpReport] = useState(0);
  const [latestBox, setLatestBox] = useState<Record<number, {box: Box; frozen: boolean}>>({});
  const registered = useRef(false);
  const base = '/api/detail-photos/' + photo.id;

  const repairChanged = useCallback(() => bumpReport(v => v + 1), []);
  const onLatest = useCallback((seq: number, box: Box, frozen: boolean) => {
    setLatestBox(prev => ({...prev, [seq]: {box, frozen}}));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const epoch = visibilityEpoch.current;
    jsonRequest<Card[]>(base + '/regions', {signal: controller.signal})
      .then(rows => {
        if (controller.signal.aborted || epoch !== visibilityEpoch.current) return;
        const owned = rows.filter(c => c.photo_id === photo.id);
        setCards(current => current.length ? current : owned);
        const params = new URLSearchParams(location.search);
        const requested = Number(params.get('region'));
        if (archived && !prior && owned.length && !params.has('report') && !params.has('repair')) onPhase(2);
        if (!prior && requested && owned.some(c => c.number === requested && !c.hidden)) {
          setActive(requested);
          if (new URLSearchParams(location.search).get('repair') === String(requested)) focusRepair(requested);
        }
      })
      .catch(() => {if (!controller.signal.aborted) setMessage('暂时无法读取已保存的观察卡。');});
    return () => {controller.abort(); pending.current?.abort();};
  }, [base, photo.id, archived, onPhase, prior]);

  useEffect(()=>update({
    saved:cards.some(c=>!c.hidden), reviewed:cards.some(c=>!c.hidden&&c.survey?.state==='已完成'),
    editing:drawing, regionBusy:busy,
  }),[cards,drawing,busy,update]);

  useEffect(()=>{if(!active&&cards.length!==1)update({eligible:false});},[active,cards.length,update]);

  const running = cards.some(card => card.survey && ['初审中', '复核中'].includes(card.survey.state));
  useEffect(() => {
    if (!busy && !running) return;
    const controller = new AbortController();
    let timer: number;
    async function tick() {
      if(document.hidden){timer=window.setTimeout(tick,1800);return;}
      try {
        const epoch = visibilityEpoch.current;
        const rows = await jsonRequest<Card[]>(base + '/regions', {signal: controller.signal});
        if (!controller.signal.aborted && epoch === visibilityEpoch.current) setCards(rows.filter(c => c.photo_id === photo.id));
      } catch { /* 主请求负责返回错误；短轮询可继续。 */ }
      if (!controller.signal.aborted) timer = window.setTimeout(tick, 1100);
    }
    timer = window.setTimeout(tick, 800);
    return () => {controller.abort(); clearTimeout(timer);};
  }, [base, busy, running, photo.id]);

  function point(event: PointerEvent): Point {
    return pixelPoint(event.clientX, event.clientY, plane.current!.getBoundingClientRect(), photo.width, photo.height);
  }

  function drag(event: PointerEvent, finish = false) {
    const handle = anchor.current;
    if (!handle || handle.id !== event.pointerId) return;
    const end = point(event);
    const box = {
      left: Math.min(handle.start.x, end.x), right: Math.max(handle.start.x, end.x),
      top: Math.min(handle.start.y, end.y), bottom: Math.max(handle.start.y, end.y),
    };
    setDraft(box);
    if (finish) {
      anchor.current = null;
      if (tooSmall(box, photo)) {
        setDraft(null); setMessage('选区太小，请拖出一个矩形。');
      } else {
        setMessage('选区已就绪，请命名后选择保存或观察。');
      }
    }
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!drawing || busy || event.button !== 0 || anchor.current) return;
    event.preventDefault();
    onPhase(2);
    const start = point(event);
    anchor.current = {id: event.pointerId, start};
    token.current = requestId();
    event.currentTarget.setPointerCapture(event.pointerId);
    setActive(null); setMessage('');
    setDraft({left: start.x, right: start.x, top: start.y, bottom: start.y});
  }

  function select(card: Card, box = latestBox[card.number]?.box || card.box) {
    focusRepair(null);
    onPhase(2); setHighlight(box); setActive(card.number); setDrawing(false); setDraft(null); setMessage('');
    replaceDeskLocation('/?photo=' + photo.id + '&region=' + card.number);
    plane.current?.scrollIntoView({block: 'nearest', behavior: 'instant'});
  }

  function merge(card: Card) {
    if (card.photo_id !== photo.id) return;
    setCards(current => [...current.filter(c => c.number !== card.number), {...card, hidden: current.find(c => c.number === card.number)?.hidden}].sort((a, b) => a.number - b.number));
  }

  async function observe(existing?: Card, fresh = false, onlySave = false) {
    if (pending.current || (!existing && (!draft || tooSmall(draft,photo) || !name.trim()))) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    setBusy(true); setMessage('');
    try {
      let card = existing;
      if (!card && draft) {
        if (!registered.current) {
          const stored = await putFile<{width: number; height: number}>(base, photo.file, photo.mime, signal);
          if (stored.width !== photo.width || stored.height !== photo.height) {
            throw new Error('浏览器与服务端的照片方向不一致，请重新导出照片后再试。');
          }
          registered.current = true;
        }
        card = await postJson<Card>(base + '/regions', {key: token.current, name: name.trim(), box: draft}, {signal});
        merge(card);
        replaceDeskLocation('/?photo=' + photo.id + '&region=' + card.number);
      }
      if (!card) return;
      focusRepair(null);
      onPhase(2);
      setHighlight(null); setActive(card.number); setDraft(null); setDrawing(false); setName('');
      if(onlySave){
        setMessage(regionLabel(card.number)+' 已保存到数字档案，尚未请求模型观察。');
        bumpReport(v=>v+1);
        return;
      }
      setMessage(regionLabel(card.number) + ' 的裁剪图已保存，正在请求局部观察。');
      const observed = await jsonRequest<Survey>(base + '/regions/' + card.number + '/survey' + (fresh ? '?fresh=true' : ''), {method: 'POST', signal});
      if (signal.aborted) return;
      merge({...card, survey: observed});
      bumpReport(v => v + 1);
      setMessage(observed.state === '已完成' ? '初审与复核已保存，两侧均可定位原图。' : '裁剪图已保存。观察状态见卡片。');
    } catch (e) {
      if (!signal.aborted) setMessage(errorText(e, '保存失败，请重试。'));
    } finally {
      if (!signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  async function changeVisibility(numbers: number[], hidden: boolean) {
    if (clearing) return;
    setClearing(true); setClearError(''); visibilityEpoch.current++;
    try {
      await putJson(base + '/region-visibility', {numbers, hidden});
      setCards(current => current.map(c => numbers.includes(c.number) ? {...c, hidden} : c));
      if (hidden && active != null && numbers.includes(active)) {setActive(null); setHighlight(null);}
      if (hidden) {
        const url = new URL(location.href);
        if (numbers.includes(Number(url.searchParams.get('region')))) {
          for (const k of ['region', 'repair', 'effect']) url.searchParams.delete(k);
          replaceDeskLocation(url);
        }
      }
    } catch (e) {
      setClearError(e instanceof Error && e.message === 'Method Not Allowed'
        ? '清除接口尚未加载：当前后端可能仍是旧版本，请重启后端服务后重试。卡片尚未清除。'
        : errorText(e, '清除失败，请重试。'));
    } finally {
      visibilityEpoch.current++; setClearing(false);
    }
  }

  useEffect(()=>{
    if(!records||!cards.length||drawing||!active)return;
    if (new URLSearchParams(location.search).has('report')) return;
    const row=records.querySelector<HTMLElement>(`article[data-number="${active}"]`);
    if (row) revealRecord(row);
  },[active,drawing,records,cards.length,showHidden]);
  const visibleCards = cards.filter(c => showHidden ? c.hidden : !c.hidden);
  const hiddenCount = cards.filter(c => c.hidden).length;
  const selected = cards.find(card => card.number === active && !card.hidden);
  const box = drawing ? draft : (highlight || (selected && latestBox[selected.number]?.box) || selected?.box);

  // A pending crop or an unresolved local reference must not silently become a whole-photo job.
  const saved = !drawing && !showHidden && !clearing && (archived || cards.length > 0)
    && (!!selected || (!active && !new URLSearchParams(location.search).has('region')));
  const repairing = !!selected && repair === selected.number && (phase === 5 || phase === 6);
  // Navigation never guesses between two cards. Model visibility is local to
  // the selected repair, independently of other expanded panels in the inspector.
  useImperativeHandle(ref,()=>({
    visit(step) {
      if(busy||clearing)return '正在处理选区，请稍候。';
      if(drawing)return '请先保存或取消正在框选的选区。';
      if(step===3) {
        if(!report.current)return '保存选区后可打开报告。';
        report.current.open();
        return;
      }
      if(showHidden)return '请先返回当前观察卡。';
      const card=selected||(visibleCards.length===1?visibleCards[0]:undefined);
      const entry=card&&entries.current.get(card.number);
      if(!entry)return '请先在观察卡中选择要修复的部位。';
      if(!entry.visit(step))return step===6
        ? '请先在这处选区打开已采用或已有建模任务的修复版本。'
        : '正在处理修复预览，请稍候。';
      onPhase(step);
    },
  }));
  const handlers = {
    focus_region(n: number) {
      if (!saved || busy || pending.current || !plane.current || plane.current.closest('[hidden]')) return false;
      if (!Number.isSafeInteger(n) || n < 1) return false;
      const card = cards.find(c => c.number === n && c.photo_id === photo.id && !c.hidden);
      const row = records?.querySelector<HTMLElement>(`article[data-number="${n}"]`);
      if (!card || !row) return false;
      select(card);
      requestAnimationFrame(() => { if (row.isConnected) revealRecord(row); });
      return true;
    },
    show_report() {
      if (!saved || busy || !report.current || !plane.current || plane.current.closest('[hidden]')) return false;
      return report.current.show();
    },
  };

  useAgentWorkspace(saved ? {
    page: repairing ? 'repair' : 'desk', project: photo.id, region: selected?.number ?? null,
    kind: repairing ? 'advice' : !selected || phase === 3 ? 'report' : selected.survey?.state === '已完成' ? 'review' : 'survey',
  } : {page:'desk'}, saved ? handlers : undefined);

  function toggleDrawing() {
    if(!drawing)requestAnimationFrame(()=>{if(editor?.parentElement)editor.parentElement.scrollTop=0;});
    focusRepair(null);
    setHighlight(null); onPhase(2); setDrawing(!drawing); setDraft(null); setActive(null); setName(''); setMessage('');
  }

  return <div className="region-studio" data-portrait={photo.height>photo.width}>
    <div className="detail-viewport">
      <div className={'detail-plane' + (drawing ? ' selecting' : '')} ref={plane}
        style={{width: `min(100%, calc(var(--photo-height) * ${photo.width / photo.height}))`, aspectRatio: `${photo.width}/${photo.height}`}}
        onDoubleClick={()=>{if(!drawing)zoom();}} onPointerDown={begin} onPointerMove={e => drag(e)} onPointerUp={e => drag(e, true)}
        onPointerCancel={() => {anchor.current = null; setDraft(null);}}>
        <img className="original-photo" src={photo.url} alt={'上传的原图：' + photo.file.name} draggable={false}/>
        {observing && !drawing && phase <= 1 && <><span className="observation-sweep" aria-hidden/><span className="observation-corners" aria-hidden/></>}
        {box && <div className="detail-highlight" data-region={drawing ? 'draft' : active} style={boxStyle(box)}>
          <span>{drawing ? '选区' : regionLabel(active!)}</span>
        </div>}
      </div>
    </div>

    {tools && createPortal(<div className="region-toolbar">
      <button ref={drawButton} className="small" disabled={busy} aria-pressed={drawing} onClick={toggleDrawing}>
        <Crop size={16} aria-hidden="true"/>{drawing ? '取消框选' : '框选细节'}
      </button>
      <button className="small" onClick={zoom}><Maximize2 size={15} aria-hidden="true"/>查看大图</button>
    </div>, tools)}

    {guide && createPortal(<button className="bare" type="button" disabled={busy} onClick={()=>{
      // A visit to the observation step can temporarily hide an existing draft.
      // Going back via this shortcut must not discard it.
      if(drawing) onPhase(2); else toggleDrawing();
      requestAnimationFrame(()=>{
        drawButton.current?.focus({preventScroll:true});
        plane.current?.scrollIntoView({block:'nearest'});
      });
    }}>
      <span className="crop-preview" aria-hidden><img src={photo.url} alt="" draggable={false}/></span>
      <span>{drawing?'继续编辑已框选的部位':'或者先框选你关心的部位'}<small>拖出矩形，命名后可单独保存。</small></span>
      <ArrowRight size={16} aria-hidden/>
    </button>,guide)}

    {drawing && editor && createPortal(<div className="region-editor">
      <h2>框选细节</h2>
      <p>在原图上拖出矩形，或直接填写像素坐标。</p>
      <PixelBox photo={photo} value={draft} disabled={busy} change={b=>{
        token.current=requestId();setDraft(b);setMessage('坐标已应用。');
      }}/>
      <div className="region-editor-row">
        <label className="field">区域名称
          <input aria-label="区域名称" maxLength={64} placeholder="例如：右侧屋檐、正面匾额" value={name} onChange={e => setName(e.target.value)}/>
        </label>
        <div className="row"><button disabled={busy||!draft||!name.trim()||!!anchor.current} onClick={()=>observe(undefined,false,true)}>仅保存选区</button>
        <button className="primary" disabled={busy || !draft || !name.trim() || !!anchor.current} onClick={() => observe()}><ScanEye size={16} aria-hidden="true"/>观察这里</button></div>
      </div>
      <small>两种操作均保存原图和裁剪。「观察这里」还会将两张图发送给看图员与复核员，可能产生费用。</small>
      {draft && !anchor.current && <CaptureCheck photo={photo} box={draft}/>}
    </div>,editor)}

    {message && editor && (drawing||!selected) && createPortal(<p className="region-message" role="status">{message}</p>,editor)}

    {cards.length > 0 && records && createPortal(<div className="desk-records-inner" onDrop={e => e.stopPropagation()} onFocusCapture={e => {
      const el = e.target as HTMLElement;
      if (el.closest('.report-panel')) return;
      else if (el.closest('.model-generation')) onPhase(6);
      else if (el.closest('.repair-panel')) onPhase(5);
      else onPhase(2);
    }}>
      <SurveyReport ref={report} update={update} photo={photo.id} revision={reportRevision}
        opened={phase === 3} onOpen={open => onPhase(open ? 3 : 2)}/>

      <section className="region-cards" aria-label="局部观察卡">
        <div className="region-cards-head">
          <h3>{showHidden ? '已清除的观察卡' : '局部观察卡'}<small>{visibleCards.length} 处</small></h3>
          <div className="row card-tools">
            <button className="small quiet" disabled={clearing} onClick={() => setShowHidden(!showHidden)}>
              {showHidden ? '返回当前观察卡' : `查看已清除（${hiddenCount}）`}
            </button>
            {!showHidden && visibleCards.length > 0 &&
              <button className="small quiet" aria-label="清除当前照片全部卡片" title="从工作台收起全部观察卡，保留原始档案，可随时恢复"
                disabled={clearing} onClick={() => changeVisibility(visibleCards.map(c => c.number), true)}>清除全部</button>}
          </div>
        </div>
        {(showHidden || hiddenCount > 0) && <p className="muted">清除只会收起观察卡，原图和档案仍保留，可随时恢复。</p>}
        {clearError && <Notice tone="danger" role="alert">{clearError}</Notice>}
        {visibleCards.length === 0 && <p className="empty" role="status">{showHidden ? '没有已清除的观察卡。' : '当前照片暂无显示中的观察卡，可以重新框选或恢复已清除卡片。'}</p>}

        {visibleCards.map(card => {
          const stateLabel = card.survey?.state || (card.status === 'complete' ? '看图员观察' : card.status === 'example' ? '会话读图示范' : '已保存选区');
          return <article key={card.number} data-number={card.number} className={'region-card-shell' + (active === card.number ? ' chosen' : '')}>
            {message && selected===card && !drawing && <p className="region-message" role="status">{message}</p>}
            <div className="region-card-top">
              <button className="bare region-card" onClick={() => select(card)} disabled={busy} aria-pressed={active === card.number} aria-label={'定位 ' + regionLabel(card.number) + ' ' + card.name}>
                <img src={card.thumbnail} alt={card.name + '局部缩略图'}/>
                <span className="region-card-info">
                  <span className="row"><Tag tone={verdictTone(stateLabel)}>{stateLabel}</Tag><small className="mono">{regionLabel(card.number)}</small></span>
                  <strong>{card.name}</strong>
                  {!card.survey && !card.notes && <span className="region-card-note">尚无观察与复核记录</span>}
                  {card.notes && <>
                    <span className="region-card-note"><b>可见现象</b>{card.notes?.visible || '等待看图员观察'}</span>
                    <span className="region-card-note"><b>不确定之处</b>{card.notes?.uncertain || '尚未生成'}</span>
                  </>}
                </span>
              </button>
              <div className="region-card-actions">
                <button className="small quiet" disabled={clearing} aria-label={card.hidden ? '恢复观察卡' : '清除这张观察卡'}
                  title={card.hidden ? '恢复观察卡' : '从工作台收起此卡，保留原始档案，可随时恢复'}
                  onClick={() => changeVisibility([card.number], !card.hidden)}>{card.hidden ? '恢复观察卡' : '清除此卡'}</button>
              </div>
            </div>

            <div className="region-card-body">
              <Fold open={active === card.number || (!active && cards.length === 1)} summary="初步观察、复核意见与补图记录">
                <div className="stack-lg">
                  {card.survey && <SurveyPanel survey={card.survey} locate={() => select(card, card.box)}/>}
                  {!drawing&&!card.hidden&&!busy&&selected===card&&phase===2&&
                    <CaptureCheck photo={photo} box={card.box} saved/>}
                  {!card.survey && card.error && <p className="region-failure">{card.error}</p>}
                  {card.survey?.state === '已完成' && <FollowupPanel key={card.survey.reviewer?.call_id} photo={photo} seq={card.number} name={card.name} locate={b => select(card, b)} onLatest={onLatest} notify={() => bumpReport(v => v + 1)}/>}
                  {!card.survey&&selected===card&&<small>双角色会勘会向已配置的视觉模型发送照片与裁剪，可能产生费用。<a href="/?settings=vision">查看视觉设置</a></small>}
                  <div className="row">
                    {card.survey?.state === '已完成' && !latestBox[card.number]?.frozen &&
                      <button className="small" disabled={busy} onClick={() => observe(card, true)}>重新会勘</button>}
                    {card.survey?.state !== '已完成' &&
                      <button className="small primary" disabled={busy} onClick={() => observe(card)}>
                        {card.survey?.observer ? '继续复核' : card.survey ? '重试会勘' : '开始双角色会勘'}
                      </button>}
                  </div>
                </div>
              </Fold>
              <RepairEntry ref={entry=>{
                if(entry)entries.current.set(card.number,entry);
                else entries.current.delete(card.number);
              }} selected={active===card.number||(!active&&visibleCards.length===1&&!showHidden)}
                update={update} notify={repairChanged} photo={photo} seq={card.number}
                initial={latestBox[card.number]?.box || card.box}
                onRepairFocus={open => {
                  if (!open) {focusRepair(n => n === card.number ? null : n); onPhase(2); return;}
                  if (drawing || card.hidden || busy || clearing) return;
                  setActive(card.number); setHighlight(null); focusRepair(card.number); onPhase(5);
                }}/>
            </div>
          </article>;
        })}
      </section>
    </div>, records)}
  </div>;
}
