import {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowUpRight,Download,ImagePlus,LockKeyhole,Plus,Trash2} from 'lucide-react';
import {Seal} from '../../../ui/Scroll';
import {pressFeedback} from '../../../ui/pressFeedback';
import {regionLabel} from '../../../lib/photo';
import {FieldReturn} from '../FieldReturn';
import {asReport, download, issue, MAX_REGIONS, openPhoto, restoreCase,
  type Area, type ManualCase, type WorkingPhoto} from './caseFiles';
import {PhotoPosition, RegionPicker} from './RegionPicker';
import {RetakeMatch} from './RetakeMatch';
import {hasExample, sampleTask} from './exampleCase';
import './fieldCase.css';
import './retakeStudio.css';

function Elevation() {
  return <svg className="elevation" viewBox="0 0 450 186" fill="none" stroke="currentColor"
    strokeLinejoin="round" strokeLinecap="round" role="img" aria-label="示意图，在檐下选取复拍部位">
    <g strokeDasharray="4 5" opacity=".35"><path d="M16 102H434M16 151H434M225 6V179M82 76V173M368 76V173"/></g>
    <g strokeWidth="2">
      <path d="M96 21q8 10 26 9h206q18 1 26-9l-5 15H101Z" fill="#dcebe3"/>
      <path d="M111 36Q73 80 30 72q12 23 71 22h248q59 1 71-22-43 8-81-36Z" fill="#e0ece4"/>
      <path d="M35 77q17 10 77 10h226q60 0 77-10M70 96h310v6H70z"/>
      <path d="M77 113h10v39H77zM167 113h10v39h-10zM273 113h10v39h-10zM363 113h10v39h-10z"/>
      <path d="M67 152h316v7H67zM57 159h336v6H57zM20 165h410"/>
    </g>
    {Array.from({length:21},(_,i)=><path key={i} d={`M${116+i*10.9} 38q${(i-10)*.8} 30 ${(i-10)*3.8} ${46-(i-10)**2*.08}`}/>)}
    {[82,172,278,368].map(x=><path key={x} strokeWidth="1.6" transform={`translate(${x},102)`}
      d="M-18 0v4h7v5h5v4H6V9h5V4h7V0M-8 0v4H8V0M-5 6H5M-14 3h-7v-5M14 3h7v-5"/>)}
    <path d="M102 152v-36h46v36M193 152v-36h64v36M302 152v-36h46v36M105 119h40M305 119h40M193 124h64M225 116v36"/>
    {Array.from({length:6},(_,i)=><path key={i} d={`M${108+7*i} 120v31M${308+7*i} 120v31M${200+10*i} 125v26`}/>)}
    <g stroke="#a54121">
      <rect x="243" y="72" width="70" height="60" fill="#d06325" fillOpacity=".1" strokeDasharray="3 4"/>
      <path strokeWidth="3" d="M243 87V72h15m40 0h15v15m0 30v15h-15m-40 0h-15v-15"/>
      <path d="M313 72l32-25h58"/>
      <text fill="currentColor" stroke="none" x="362" y="40" fontSize="14">R-01</text>
    </g>
  </svg>;
}

type SelectProps = {pick:(file?:File)=>void; busy:boolean; compare?:boolean};
function SelectPhoto({pick,busy,compare}:SelectProps) {
  const input=useRef<HTMLInputElement>(null);
  const label=compare?'选择同一原片对照':'选择主照片';
  return <>
    <input hidden type="file" ref={input} aria-label={label} accept="image/jpeg,image/png,image/webp"
      disabled={busy} onChange={e=>{pick(e.currentTarget.files?.[0]);e.currentTarget.value='';}}/>
    <button type="button" className={compare?'':'primary'} disabled={busy} onClick={()=>input.current?.click()}>
      <ImagePlus size={19} aria-hidden="true"/>{busy?'正在核对照片…':label}
    </button>
  </>;
}

function Start({pick,busy,error,demo}:SelectProps & {error:string; demo:()=>void}) {
  const [dragging,over]=useState(false);
  const [dropError,warn]=useState('');
  return <>
    <h1>我的复拍任务</h1>
    <p className="lead">用一张照片标明要补拍的位置和问题，再回到这里核对现场记录。</p>
    <div className="start-grid">
      <div className={dragging?'drop-area over':'drop-area'}
        onDragOver={e=>{e.preventDefault();over(true);}}
        onDragLeave={e=>{if (!e.currentTarget.contains(e.relatedTarget as Node|null)) over(false);}}
        onDrop={e=>{
          e.preventDefault();over(false);warn('');
          if (e.dataTransfer.files.length!==1) warn('请一次拖入一张照片。');
          else pick(e.dataTransfer.files[0]);
        }}>
        <Elevation/>
        {dragging&&<span className="upload-target"><ImagePlus size={22} aria-hidden="true"/>松开以读取一张主照片</span>}
        <div className="upload-actions">
          <SelectPhoto pick={f=>{warn('');pick(f);}} busy={busy}/>
          {hasExample()&&<button type="button" disabled={busy} className="try-public" onClick={demo}>
            用祈年殿照片试试找位<ArrowUpRight size={17} aria-hidden="true"/>
          </button>}
        </div>
        <small>或拖入一张 JPG、PNG、WebP 照片。最多 10 MiB、2400 万像素。</small>
        {(dropError || error) && <p role="alert">{dropError || error}</p>}
      </div>
      <aside className="steps">
        <h2>从标记到交接</h2>
        <ol>
          <li><b>标记部位</b><p>拖框或输入坐标，为每处填写名称和待核问题，一张主图最多 {MAX_REGIONS} 处。</p></li>
          <li><b>保存两份文件</b><p>自己保留接收页。把含选区裁剪的现场复拍单交给有权限的拍摄人。</p></li>
          <li><b>收回无图 JSON</b><p>拍摄人填写编号和备注，导出记录文件。你可以在本页或保存的接收页单份、批量核对。</p></li>
        </ol>
      </aside>
    </div>
    <p className="notice">请仅使用自有或已获授权的照片。画面和文字只在本机处理，不上传、不自动保存。关闭前请手动下载接收页。</p>
  </>;
}

function Receiver({task,photo,pick,busy,error,forget,edit,remove,kept,keep,sample}:SelectProps & {
  sample:boolean;
  task:ManualCase; photo?:WorkingPhoto; error:string; forget:()=>void; edit:(area?:Area)=>void;
  remove:(area:Area)=>void; kept:boolean; keep:()=>void;
}) {
  const [message,tell]=useState('');
  const receipt=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const single=receipt.current?.querySelector<HTMLDetailsElement>('.field-return');
    if (single) single.open=true;
  },[]);

  function save(kind:'receiver'|'sheet') {
    try {
      download(task,kind);
      if (kind==='receiver') keep();
      tell(kind==='receiver' ? '请确认接收页已下载，打开核对版号后再关闭本页。' :
        '请确认现场复拍单已下载。发出前请核实裁剪和文字的分享权限。');
    } catch {
      tell('未能生成文件，请保留本页并检查浏览器下载设置。');
    }
  }

  return <div id="case-report">
    <div className="subheading">
      <h1>复拍任务接收页</h1>
      <b className="edition">版号 {task.version}</b>
    </div>
    <p className="lead task-meta"><span>主图 {task.photo_id.slice(0,12)}</span><span>{task.width} × {task.height} 像素</span><span>共 {task.parts.length} 个选区</span></p>
    <RetakeMatch task={task} sample={sample} original={photo}/>
    <div className="deliver">
      <div>
        <button className="primary" type="button" onClick={()=>save('receiver')}><Download size={19} aria-hidden="true"/>下载接收页</button>
        <p>自己保留。离线重开后可继续核对，也能再次导出同版复拍单。</p>
      </div>
      <div>
        <button type="button" onClick={()=>save('sheet')}><Download size={19} aria-hidden="true"/>下载现场复拍单</button>
        <p>交给拍摄人。填好后请对方点“导出无图 JSON”，再把文件交回给你。</p>
      </div>
    </div>
    <p className="meta">两份 HTML 只带裁剪预览、任务文字与定位信息，不带原片文件。请先确认画面与备注的分享范围。</p>
    {!kept && <p className="reminder">本版接收页还未下载，关闭前请先保存。下载现场复拍单不会保存接收页。</p>}
    {message && <p role="status" className="reminder">{message}</p>}
    <div className="return-zone" ref={receipt} id="review">
      <FieldReturn report={asReport(task)}/>
      <p className="meta">此处的报告指本版人工任务。读取的记录仅留在当前页面，不写入下载文件，请另存好 JSON。</p>
    </div>
    <div className="subheading">
      <h2>复拍位置与问题</h2>
      {photo && task.parts.length<MAX_REGIONS && <button type="button" onClick={()=>edit()}>
        <Plus size={17} aria-hidden="true"/>添加选区
      </button>}
    </div>
    {photo ? <details className="source-details">
      <summary>查看原片上的全部位置</summary>
      <PhotoPosition photo={photo} saved={task.parts}/>
      <button type="button" className="plain" onClick={forget}>从本页移除原片</button>
    </details> : <div className="compare">
      <SelectPhoto pick={pick} busy={busy} compare/>
      <p className="meta">如需查看全图位置、添加或调整选区，请重新选择主照片。核对文件摘要一致后才显示原片。</p>
    </div>}
    {error && <p role="alert">{error}</p>}
    {task.parts.map(area=><details key={area.region} data-part={area.region} open={task.parts.length===1}>
      <summary>{regionLabel(area.region)}　{area.name}</summary>
      <div className="area-info">
        <img src={area.crop} alt={area.name+' 选区预览'}/>
        <div>
          <b>要核对的问题</b>
          <p className="question">{area.question}</p>
          <p className="meta">原片像素框 [{area.pixels.join(', ')}]　左、上、右、下</p>
          <div className="row">
            {photo && <button type="button" onClick={()=>edit(area)}>调整选区</button>}
            {photo && task.parts.length>1 && <button className="plain" type="button" onClick={()=>remove(area)}>移除选区</button>}
            <a href="#review">返回核对</a>
          </div>
        </div>
      </div>
    </details>)}
    <p className="meta digest">主图 SHA-256　{task.photo_id}<br/>任务版号用于对应文件。核对通过不代表已验证填写人身份、照片真实性或工程结论。</p>
  </div>;
}

function App({initial,damaged}:{initial?:ManualCase;damaged:boolean}) {
  const [task,setTask]=useState(initial);
  const [sample,example]=useState(false);
  const [photo,setPhoto]=useState<WorkingPhoto>();
  const [editing,change]=useState<{original?:Area}>();
  const [changed,mark]=useState(false);
  const [kept,save]=useState(!!initial);
  const [busy,pending]=useState(false);
  const [error,fail]=useState(damaged?'接收页内容不完整或校验失败。请重新打开原接收页，或请发起人重新导出。':'');
  const dirty=changed || (!!task && !kept);
  useEffect(()=>()=>photo?.bitmap.close(),[photo]);
  useEffect(()=>{
    if (!dirty) return;
    function protect(event:BeforeUnloadEvent) {event.preventDefault();event.returnValue=true;}
    window.addEventListener('beforeunload',protect);
    return ()=>window.removeEventListener('beforeunload',protect);
  },[dirty]);

  function edit(original?:Area) {
    change({original});mark(false);fail('');window.scrollTo(0,0);
  }

  async function pick(file?:File) {
    if (!file || busy) return;
    pending(true);fail('');
    try {
      const loaded=await openPhoto(file,task);
      setPhoto(loaded);
      if (!task) edit();
    } catch (e) {
      fail(e instanceof Error ? e.message : '照片读取失败，请另存为 JPG 后重试。');
    } finally {pending(false);}
  }

  async function demo() {
    if(busy)return;
    pending(true);fail('');
    try{
      const result=await sampleTask();
      setTask(result.task);setPhoto(result.photo);example(true);
      save(false);change(undefined);mark(false);window.scrollTo(0,0);
    }catch(e){
      fail(e instanceof Error?e.message:'示例未能打开，请改用自己的授权照片。');
    }finally{pending(false);}
  }

  function clear() {
    if (!window.confirm('仅清除本页的照片、选区和已读记录。未下载的内容会丢失，已下载文件不受影响。继续吗？')) return;
    example(false);setTask(undefined);setPhoto(undefined);change(undefined);mark(false);save(false);fail('');window.scrollTo(0,0);
  }

  function cancel() {
    if (changed && !window.confirm('放弃本次未确认的框选和文字吗？')) return;
    change(undefined);mark(false);fail('');
    if (!task) setPhoto(undefined);
  }

  function update(parts:Area[]) {
    if (!photo) return;
    setTask(issue(photo,parts,task?.version));
    save(false);change(undefined);mark(false);fail('');window.scrollTo(0,0);
  }

  function commit(area:Area) {
    const earlier=editing?.original;
    if (earlier && earlier.name===area.name && earlier.question===area.question &&
      earlier.pixels.every((p,i)=>p===area.pixels[i])) {
      mark(false);change(undefined);return;
    }
    const parts=task?.parts ?? [];
    update(earlier ? parts.map(p=>p.region===area.region?area:p) : [...parts,area]);
  }

  function remove(area:Area) {
    if (task && window.confirm('移除 '+regionLabel(area.region)+' 将生成新版并清除本页回执。请先保留旧版接收页。继续吗？'))
      update(task.parts.filter(p=>p.region!==area.region));
  }

  return <div className="case-page" onPointerDownCapture={pressFeedback} onDragOver={e=>e.preventDefault()} onDrop={e=>e.preventDefault()}>
    <header>
      <b><Seal/>古建修缮局</b>
      <span className="local-mode"><LockKeyhole aria-hidden="true" size={15}/>本机离线</span>
      {task || editing ? <button type="button" className="plain" disabled={busy} onClick={clear}>
        <Trash2 size={16} aria-hidden="true"/> 清空本页
      </button> : null}
    </header>
    {!task && !editing && <Start pick={pick} busy={busy} error={error} demo={demo}/>}
    {photo && editing && <RegionPicker photo={photo} original={editing.original} parts={task?.parts ?? []}
      mark={()=>mark(true)} commit={commit} cancel={cancel}/>}
    {task && <div hidden={!!editing}><Receiver key={task.version} task={task} photo={photo} sample={sample}
      busy={busy} error={error} pick={pick} kept={kept} keep={()=>save(true)}
      forget={()=>setPhoto(undefined)} edit={edit} remove={remove}/></div>}
    <footer>本机模型只提示取景和画质。任务中保留人工问题与原选区，不可据此判断病因、材质或结构安全。</footer>
  </div>;
}

let initial:ManualCase|undefined;
let damaged=false;
try {initial=restoreCase();} catch {damaged=true;}
createRoot(document.getElementById('app')!).render(<App initial={initial} damaged={damaged}/>);
