import {AgentEntry, PairWorkbench, useWorkbenchLock} from '../agents/bridge';
import {ImageComparison,ImageComparisonImage,ImageComparisonSlider} from '../../ui/primitives/image-comparison';
import {useEffect, useId, useRef, useState} from 'react';
import {ArrowUpRight, ArrowDownWideNarrow, BookOpen, ChevronLeft, ChevronRight, Download, Ellipsis, FileText, ListFilter, Search, X, Maximize2, ChevronsLeftRight, FolderPlus} from 'lucide-react';
import {jsonRequest, errorText} from '../../lib/api';
import {saveJson} from '../../lib/native';
import {isLocalHost} from '../../lib/nav';
import {Modal, PageHead, Notice, Loading, Tag, verdictTone} from '../../ui/kit';
import {ArchiveTimes} from '../../ui/ArchiveTimes';
import './archive.css';

type Region = {seq: number; name: string; state: string; followups: number; effects: string[]; models: string[]; region_saved_at?: number | null};
type RecordRow = {id: string; regions: Region[]; latest: number | null; photo_registered_at?: number | null};

// 这两幅是同一张 3888 × 2592 近景的原件和受控失焦版。两份局部裁剪相差一列像素，不能叠放。
const publicCases = [
  {name:'祈年殿调查',href:'/?story=qinian',note:'先独立判断，再看模型原话',image:'/examples/qinian/wide.jpg'},
  {name:'清晰补拍档案',href:'/?case=retake-clear',note:'匾额已可见，模型仍沿用旧判断',image:'/examples/retake/faa2209cac88e45d20c9.png'},
  {name:'模糊补拍档案',href:'/?case=retake-blur',note:'对照失焦图，找出证据不足之处',image:'/examples/retake/591a7ff0ecce938502e3.png'},
];
function Compare(){
  return <ImageComparison className="plate-comparison">
    <ImageComparisonImage src="/examples/retake/cb0560d46e5200cf4547.jpg" position="left" alt="祈年殿清晰近景"/>
    <ImageComparisonImage src="/examples/retake/4062aa0ea120b88430c3.jpg" position="right" alt="同一近景的模拟模糊版"/>
    <span className="plate-label plate-clear">清晰原图</span>
    <span className="plate-label plate-blur">模拟模糊</span>
    <ImageComparisonSlider className="plate-divider"><ChevronsLeftRight size={20}/></ImageComparisonSlider>
  </ImageComparison>;
}
function PublicCases(){
  const [large,setLarge]=useState(false);
  return <aside className="library-public">
    <div className="spread"><h2>祈年殿公开案卷</h2><small>无需密钥</small></div>
    <Compare/>
    <div className="compare-note">
      <span>拖动分界线或用方向键对比</span><button className="small quiet" onClick={()=>setLarge(true)}><Maximize2 size={14}/>放大对照</button>
    </div>
    <nav aria-label="公开案卷">{publicCases.map(({href,name,note,image})=>
      <a className="archive-plate" key={href} href={href} aria-label={name}>
        <img alt="" src={image}/><span><b>{name}</b><small>{note}</small></span><ArrowUpRight size={17} aria-hidden="true"/>
      </a>
    )}</nav>
    {large&&<Modal wide className="compare-modal" title="祈年殿近景清晰度对照" onClose={()=>setLarge(false)}>
      <Compare/><p>拖动分界线或用方向键对照。左侧是清晰原图，右侧是受控模糊版，模糊处仍需核实。近景由 Gary Todd 于 2008 年拍摄，CC0。两图均为 3888 × 2592 像素。</p>
    </Modal>}
  </aside>
}

type Volume = RecordRow & {target:Region};
const perPage = 2;
function Thumbnail({id, region}: {id:string; region:Region}) {
  const src = `/api/detail-photos/${id}/regions/${region.seq}/thumbnail`;
  const [unavailable, setUnavailable] = useState('');
  return <>
    <img src={src} alt={region.name + '选区缩略图'} hidden={unavailable === src}
      onError={()=>setUnavailable(src)} onLoad={()=>setUnavailable('')}/>
    {unavailable === src && <span className="archive-no-image">暂无缩略图</span>}
  </>;
}
const regionCode = (seq:number) => 'R-' + String(seq).padStart(2, '0');

function Reader({row, onClose}: {row:Volume; onClose:()=>void}) {
  const {id, regions, target} = row;
  const [index, setIndex] = useState(() => regions.indexOf(target));
  const {seq, name, state, followups, effects, models} = regions[index];
  const reviewed = regions.filter(r => r.state === '已完成').length;
  return <Modal className="archive-reader" title="卷内记录" onClose={onClose}>
    <div className="reader-nav">
      <strong>{regions.length} 处选区 · 已复核 {reviewed} 处</strong>
      {regions.length > 1 && <div className="reader-switch">
        <button aria-label="上一处选区" disabled={!index} onClick={()=>setIndex(index - 1)}><ChevronLeft size={16}/></button>
        <select aria-label="切换选区" value={index} onChange={e=>setIndex(Number(e.target.value))}>
          {regions.map((r,i)=><option key={r.seq} value={i}>{regionCode(r.seq)}　{r.name} · {r.state}</option>)}
        </select>
        <button aria-label="下一处选区" disabled={index === regions.length - 1} onClick={()=>setIndex(index + 1)}><ChevronRight size={16}/></button>
      </div>}
    </div>
    <div className="reader-detail" key={seq}>
      <Thumbnail id={id} region={regions[index]}/>
      <div>
        <div className="row"><span className="mono">{regionCode(seq)}</span><Tag tone={verdictTone(state)}>{state}</Tag></div>
        <h3>{name}</h3>
        <p><ArchiveTimes photo_registered_at={row.photo_registered_at} region_saved_at={regions[index].region_saved_at}/></p>
        <p>{followups} 次补拍或纠正请求</p>
        <div className="row">
          <a className="btn small primary" href={`/?case=${id}&region=${seq}`}>证据详情与历史版本<ArrowUpRight size={15}/></a>
          <AgentEntry className="small" label="Agent 复核此处" target={{page:'archive', project:id, region:seq, kind:'review'}}/>
        </div>
      </div>
    </div>
    <div className="reader-versions">
      <strong>修复预览 · {effects.length}</strong>
      {effects.map((vid,i) => <a key={vid} href={`/?photo=${id}&region=${seq}&repair=${seq}&effect=${vid}`}>修复 V{i + 1}</a>)}
    </div>
    <div className="reader-versions">
      <strong>修复模型 · {models.length}</strong>
      {models.map((jid,i) => <a key={jid} href={'/?modelProject=' + jid}>3D 修缮工作台 {i + 1}</a>)}
    </div>
    <div className="reader-meta">
      <p>照片编号 <code>{id.slice(0,10)}</code></p>
      {row.latest != null && <p>最近活动 <time dateTime={new Date(row.latest * 1000).toISOString()}>{new Date(row.latest * 1000).toLocaleString('zh-CN')}</time></p>}
      <p className="reader-sha">原图 SHA-256 <code>{id}</code></p>
    </div>
  </Modal>;
}

function MoreActions({row, busy, download}:{row:Volume; busy:boolean; download:(id:string)=>void}) {
  const {id,target} = row;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const groupId = useId();
  // Keep the control mounted through the child's click handler. Opening an
  // Agent dialog moves focus outside this group and also dismisses it.
  useEffect(()=>{
    if (!open) return;
    const dismiss = (event:Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    function escape(event:KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus({preventScroll:true});
    }
    document.addEventListener('pointerdown',dismiss,true);
    document.addEventListener('focusin',dismiss);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss,true);
      document.removeEventListener('focusin',dismiss);
      document.removeEventListener('keydown',escape);
    };
  },[open]);

  return <div className="archive-more" ref={root}>
    <button className="quiet small" type="button" ref={trigger}
      aria-label={'更多操作 · '+target.name} title="查看报告、调用 Agent 或导出"
      aria-expanded={open} aria-controls={groupId} onClick={()=>setOpen(!open)}><Ellipsis size={20}/></button>
    {open && <div className="archive-options" role="group" aria-label="卷宗操作" id={groupId}
      onClickCapture={()=>trigger.current?.focus({preventScroll:true})}
      onClick={()=>setOpen(false)}>
      <a className="btn quiet" href={`/?photo=${id}&report=1`}><FileText size={16}/>查看报告</a>
      <AgentEntry className="quiet" target={{page:'archive',project:id,region:target.seq,kind:'review'}}/>
      <button className="quiet" type="button" disabled={busy} onClick={()=>download(id)}><Download size={16}/>导出报告 JSON</button>
    </div>}
  </div>;
}

export default function Archive() {
  const locked=useWorkbenchLock();
  return <main className="page library">
    <PageHead title="古建数字档案馆" aside={<AgentEntry register target={{page:'archive', kind:'report'}}/>}/>
    <div className="library-layout"><section className="archive-book" aria-label="本地会勘卷宗">
      {locked===null ? <Loading>正在核对本机连接…</Loading> : locked ? <PairWorkbench inline/> : <Volumes/>}
    </section><PublicCases/></div>
  </main>;
}

function Volumes() {
  const [page,setPage] = useState(0);
  const [reading,setReading] = useState<Volume>();
  const [rows, setRows] = useState<RecordRow[]>();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('全部');
  const [sort, setSort] = useState('最近活动');
  const [saving,setSaving]=useState('');
  const [exportState,setExportState]=useState('');
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!isLocalHost()) {setRows([]); return;}
    const ctrl = new AbortController();
    jsonRequest<RecordRow[]>('/api/archives', {signal: ctrl.signal})
      .then(setRows)
      .catch(e => {if (!ctrl.signal.aborted) setError(errorText(e));});
    return () => ctrl.abort();
  }, [attempt]);

  async function download(id: string) {
    if(saving)return;setSaving(id);setExportState('正在生成报告…');
    try {saveJson(await jsonRequest('/api/detail-photos/' + id + '/report'), '会勘报告-' + id.slice(0, 8) + '.json');setExportState('已请求下载会勘报告。');}
    catch (e) {setError(errorText(e));setExportState('');}
    finally{setSaving('');}
  }

  const filters: Record<string, (r: Region) => boolean> = {
    '全部': () => true,
    '待复核': r => r.state !== '已完成',
    '已复核': r => r.state === '已完成',
    '有补拍或纠正': r => !!r.followups,
    '有修复版本': r => !!r.effects.length,
    '有 3D 模型': r => !!r.models.length,
  };

  const term = query.trim().toLowerCase();
  const filtered = !!term || filter !== '全部';
  const results = rows
    ?.flatMap(row => {
      // 同一选区需同时符合名称和状态。封面与续办指向它，卷内历史和统计仍保留完整上下文。
      const byPhoto = row.id.toLowerCase().includes(term);
      const target = row.regions.find(r => filters[filter](r) && (byPhoto || r.name.toLowerCase().includes(term)));
      return target ? [{...row, target}] : [];
    })
    .sort((a, b) => sort === '名称' ? a.target.name.localeCompare(b.target.name, 'zh') : sort === '选区数量' ? b.regions.length - a.regions.length : (b.latest || 0) - (a.latest || 0));

  const pageCount = Math.ceil((results?.length ?? 0) / perPage);
  const current = Math.max(0, Math.min(page, pageCount - 1));
  const visible = results?.slice(current * perPage, (current + 1) * perPage);

  return <>
      <div className="archive-cabinet-head">
        <h2>本地卷宗</h2>
        {rows && results && <div className="archive-count">
          <span role="status">{filtered ? `匹配 ${results.length} / ${rows.length} 卷` : `共 ${rows.length} 卷`}</span>
          {filtered && <button type="button" className="small quiet" onClick={() => {
            setQuery('');
            setFilter('全部');
            setPage(0);
            search.current?.focus();
          }}><X size={14} aria-hidden="true"/>清空检索</button>}
        </div>}
        {pageCount > 1 && <nav className="archive-pager" aria-label="卷宗翻页">
          <button aria-label="上一页" disabled={!current} onClick={()=>setPage(current - 1)}><ChevronLeft size={16}/></button>
          <select aria-label="卷宗页码" value={current} onChange={e=>setPage(Number(e.target.value))}>
            {Array.from({length:pageCount}, (_,i)=><option key={i} value={i}>{i + 1} / {pageCount}</option>)}
          </select>
          <button aria-label="下一页" disabled={current + 1 === pageCount} onClick={()=>setPage(current + 1)}><ChevronRight size={16}/></button>
        </nav>}
      </div>
      {!!rows?.length && <div className="archive-search">
        <label><Search size={17} aria-hidden="true"/>
          <input aria-label="检索档案" ref={search} type="search" placeholder="搜索名称或编号" value={query} onChange={e => {setPage(0);setQuery(e.target.value);}}/>
        </label>
        <label><ListFilter size={17} aria-hidden="true"/>
          <select aria-label="会勘状态" value={filter} onChange={e => {setPage(0);setFilter(e.target.value);}}>
            {Object.keys(filters).map(f => <option key={f} value={f}>{f === '全部' ? '全部状态' : f}</option>)}
          </select>
        </label>
        <label><ArrowDownWideNarrow size={16} aria-hidden="true"/>
          <select aria-label="排序" value={sort} onChange={e => {setPage(0);setSort(e.target.value);}}>
            <option>最近活动</option><option>名称</option><option>选区数量</option>
          </select>
        </label>
      </div>}

      {error
        ? <Notice role="alert" tone="danger" action={<button onClick={() => {setError(''); retry(n => n + 1);}}>重试</button>}>{error}</Notice>
        : !rows
          ? <Loading>正在展开馆藏目录…</Loading>
          : null}

      {exportState&&<p className="archive-export-state" role="status">{exportState}</p>}
      {results?.length === 0 && (
        <div className="empty">
          {filtered ? <Search size={40} strokeWidth={1.3} aria-hidden="true"/> :
            <div className="archive-cover" aria-hidden="true"><img src={publicCases[0].image} alt=""/><FolderPlus size={40}/></div>}
          <h2>{rows?.length||filtered?'未找到匹配的卷宗':isLocalHost()?'还没有保存的选区':'访客档案'}</h2><p>
          {!isLocalHost()
            ? '公开演示不列出访客档案。请用保存时的会勘地址打开记录。'
            : rows?.length
              ? '请尝试其他名称或状态。'
              : filtered?'请调整检索条件，或先保存照片选区。':'选择一张照片，框选细节并保存。每张原图会生成一卷，可在这里继续会勘。'}
          </p>
          {!filtered && <div className="archive-start">
            <a className="btn primary" href="/">开始照片会勘</a>
            <a className="btn" href={publicCases[0].href}>先看看示例档案</a>
          </div>}
        </div>
      )}

      {!!visible?.length && <div className="archive-list">
        {visible.map(row => {
          const {id, regions, target} = row;
          const fullFrame = /^全幅参考\s*·\s*(.+)$/.exec(target.name);
          return <article className="archive-item" key={id}>
            <button className="archive-mount" aria-label={'查看选区缩略图与卷内记录 · ' + target.name} onClick={()=>setReading(row)}>
              <Thumbnail id={id} region={target}/>
            </button>
            <div className="archive-dossier">
              <div className="archive-title">
                <h3 title={target.name}>{fullFrame?.[1] ?? target.name}</h3>
                <MoreActions row={row} busy={!!saving} download={download} key={target.seq}/>
              </div>
              <div className="archive-stats">
                <Tag tone={verdictTone(target.state)}>{target.state}</Tag>
                <span>{regions.length} 处选区</span>
              </div>
              <div className="archive-actions">
                <a className="btn small primary" href={`/?photo=${id}&region=${target.seq}`}>继续会勘</a>
                <button className="small quiet" onClick={()=>setReading(row)}><BookOpen size={15}/>卷内记录</button>
              </div>
            </div>
          </article>;
        })}
      </div>}
      {reading && <Reader row={reading} onClose={()=>setReading(undefined)}/>}
  </>;
}
