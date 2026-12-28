import {useEffect,useMemo,useRef,useState} from 'react';
import {Check,ChevronDown,ChevronsUpDown,Crop,Download,FolderOpen,ImagePlus,Images,Info,
  LoaderCircle,RotateCcw,Scan,ScanLine,ShieldCheck,SlidersHorizontal,Trash2} from 'lucide-react';
import {PositionDecision,type Verdict} from '../../../ui/PositionDecision';
import {regionLabel} from '../../../lib/photo';
import {cropPhoto,openPhoto,validBox,type ManualCase,type Pixels,type WorkingPhoto} from './caseFiles';
import {PhotoPosition} from './RegionPicker';
import {PositionLightbox} from './PositionLightbox';
import {FindArea} from './FindArea';
import {AlignPanel,type AlignmentSource} from './AlignPanel';
import {comparePreviews} from './compareCapture';
import {samplePhoto} from './exampleCase';
import model from './locatorModel.json';

type Observation=Awaited<ReturnType<typeof comparePreviews>>;
type Note={verdict:Verdict;quality?:Observation;warning?:string};
const blank=['','','',''];

function writeRecord(task:ManualCase,index:number,photo:WorkingPhoto,pixels:Pixels,trial:number,note:Note,recovered:boolean,support:number,align?:AlignmentSource) {
  const area=task.parts[index];
  const key={primary:task.photo_id,edition:task.version,region:area.region,reference:area.pixels};
  const evidence={format:'retake-position/1',...key,second:photo.photo_id,size:[photo.width,photo.height],pixels,
    method:recovered?'重读位置':align?'用户试填整图参考位':support?'用户选择多区候选':trial?'用户选择候选':'人工框选',candidate:trial || null,locator:trial?model.version:null,
    ...(support?{geometry:'similarity-v1',support}:{}),
    ...(align?{geometry:'alignment-v1',support:align.count,check:align.kind,rankingModel:model.version}:{}),
    match:note.verdict,quality:note.quality || null,
    scope:'人工位置核对记录，未验证填写人身份。画质仅为提醒，不是工程判断。'};
  const file=new Blob([JSON.stringify(evidence,null,2)],{type:'application/json;charset=utf-8'});
  const a=document.createElement('a');
  a.download='位置核对-'+regionLabel(area.region)+'-'+photo.photo_id.slice(0,10)+'.json';
  a.href=URL.createObjectURL(file);
  try {a.click();} finally {setTimeout(()=>URL.revokeObjectURL(a.href),30000);}
}

function recoveredRecord(raw:string,task:ManualCase,index:number,photo:WorkingPhoto) {
  const data=JSON.parse(raw);
  const same=(left:unknown,right:number[])=>Array.isArray(left)&&left.length===right.length&&left.every((p,i)=>p===right[i]);
  const area=task.parts[index];
  if(data?.format!=='retake-position/1')throw Error('请选择“保存位置核对记录”导出的无图 JSON。');
  if(data.primary!==task.photo_id||data.edition!==task.version||data.region!==area.region||!same(data.reference,area.pixels))
    throw Error('记录与前图、任务版号或所选部位不符。请核对原接收页。');
  if(data.second!==photo.photo_id||!same(data.size,[photo.width,photo.height]))
    throw Error('补拍照片与记录不符。请使用当时选取的补图。');
  if(!Array.isArray(data.pixels)||!validBox(data.pixels,photo)||!['同一处','不同处','无法确认'].includes(data.match))
    throw Error('补图位置或记录格式有误，请核对原件。');
  // Import only the numeric crop and a verbatim enum for context. Never trust a saved inference.
  return {pixels:data.pixels as Pixels, prior:data.match as Verdict};
}

export function RetakeMatch({task,sample,original}:{task:ManualCase; sample:boolean; original?:WorkingPhoto}) {
  const [index,changeIndex]=useState(0);
  const [photo,show]=useState<WorkingPhoto>();
  const [busy,working]=useState(false);
  const [error,fail]=useState('');
  const [values,write]=useState(blank);
  const [candidate,rank]=useState(0);
  const [support,anchors]=useState(0);
  const [alignment,calibrate]=useState<AlignmentSource>();
  const [image,preview]=useState('');
  const [note,update]=useState<Note>();
  const [prior,recalled]=useState<Verdict>();
  const [expanded,expand]=useState(sample);
  const [drag,over]=useState(false);
  const [adjust,toggleAdjust]=useState(()=>matchMedia('(min-width:921px)').matches);
  const [saved,markSaved]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const inputAnchor=useRef<HTMLElement>(null);
  const [isExample,example]=useState(false);
  const question=useRef<HTMLLegendElement>(null);
  const advance=useRef(false);
  const life=useRef(0);
  const token=useRef(0);
  const pendingMemo=useRef(0);
  const part=task.parts[index];
  const pixels=useMemo(()=>{
    const numbers=values.map(s=>s.trim()?Number(s):NaN);
    return photo && validBox(numbers,photo)?numbers:undefined;
  },[values,photo]);
  useEffect(()=>()=>{life.current++;token.current++;},[]);
  useEffect(()=>()=>photo?.bitmap.close(),[photo]);

  function pick(next=blank,trial=0,count=0,method?:AlignmentSource) {
    advance.current=!!trial||!!method;
    markSaved(false);
    calibrate(method);anchors(count);
    token.current++;
    rank(trial);preview('');fail('');update(undefined);recalled(undefined);write(next);
  }
  useEffect(()=>{
    if(!pixels||!photo)return;
    const tag=token.current;
    let cancelled=false;
    const timer=setTimeout(()=>{
      cropPhoto(photo,pixels).then(({crop})=>{
        if(!cancelled&&token.current===tag)preview(crop);
      }).catch(()=>{if(!cancelled&&token.current===tag)fail('请缩小补图框后重试。');});
    },90);
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[photo,pixels]);
  // A trial replaces its trigger. Keep keyboard navigation by the new comparison,
  // without moving focus while someone is still typing a coordinate.
  useEffect(()=>{
    if(!image||!advance.current)return;
    advance.current=false;
    if(document.activeElement===document.body){
      question.current?.focus({preventScroll:true});
      question.current?.parentElement?.scrollIntoView({block:'nearest'});
    }
  },[image]);

  async function choose(file:File|'sample') {
    if(busy)return;
    const tag=++life.current;
    // A rejected replacement must never leave the previous crop available for confirmation.
    working(true);pick();show(undefined);
    try {
      const next=file==='sample'?await samplePhoto('wide'):await openPhoto(file);
      if(tag!==life.current){next.bitmap.close();return;}
      if(next.photo_id===task.photo_id){
        next.bitmap.close();
        throw Error('这是任务原片，请选择另一张补拍照片。');
      }
      example(file==='sample');show(next);
    } catch(e) {
      if(tag===life.current)fail(e instanceof Error?e.message:'照片无法读取。');
    } finally {if(tag===life.current)working(false);}
  }

  async function restore(file:File) {
    if(!photo || busy)return;
    const tag=token.current,read=++pendingMemo.current;
    try {
      if(!file.size||file.size>8192)throw Error('位置记录应是非空且不大于 8 KiB 的无图 JSON。');
      const memo=recoveredRecord(await file.text(),task,index,photo);
      if(tag!==token.current||read!==pendingMemo.current)return;
      pick(memo.pixels.map(String));
      recalled(memo.prior);
    } catch(e) {
      if(tag===token.current&&read===pendingMemo.current)fail(e instanceof Error && !(e instanceof SyntaxError)?e.message:'无法读取位置记录，请检查 JSON 文件。');
    }
  }

  async function confirm(verdict:Verdict) {
    if(!pixels||!photo||!image)return;
    const tag=++token.current;
    update({verdict});markSaved(false);
    if(verdict!=='同一处')return;
    try {
      const quality=await comparePreviews(part.crop,image);
      if(tag===token.current)update({verdict,quality});
    }catch{
      if(tag===token.current)update({verdict,warning:'预览无法比较，请人工核对原片。'});
    }
  }
  const stage=!photo?0:!image?1:!note?2:3;
  const sourcePicker=<label className="match-source">
    <span>前图部位</span>
    <span className="match-select">
      <select value={index} disabled={busy} onChange={e=>{pick();changeIndex(Number(e.target.value));}}>
        {task.parts.map(({name,region},i)=><option key={region} value={i}>{regionLabel(region)}　{name}</option>)}
      </select>
      <ChevronsUpDown size={16} aria-hidden="true"/>
    </span>
  </label>;
  const pickPhoto=<div className="match-actions">
    {sample&&(!photo || !isExample)&&<button type="button" className={photo?'':'primary'} disabled={busy}
      onClick={()=>choose('sample')}><Images size={18} aria-hidden="true"/>使用示例远景</button>}
    <button className={!sample&&!photo?'primary':''} type="button" disabled={busy} onClick={()=>input.current?.click()}>
      {busy?<LoaderCircle className="turning" size={17} aria-hidden="true"/>:<ImagePlus size={17} aria-hidden="true"/>}
      {busy?'正在读取…':photo?'更换补图':'选择补拍照片'}
    </button>
    {photo&&<button className="plain remove-photo" type="button" disabled={busy} title="移除补图" aria-label="移除补图"
      onClick={()=>{pick();show(undefined);inputAnchor.current?.focus();}}><Trash2 size={17} aria-hidden="true"/></button>}
  </div>;

  return <details className="new-match" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
    <summary ref={inputAnchor}>
      <ScanLine size={22} aria-hidden="true"/><span>在补图上找回同一部位</span>
      <ChevronDown className="fold-icon" aria-hidden="true" size={18}/>
    </summary>
    {expanded&&<>
      <span className="match-progress" role="group" aria-label="位置核对进度">
        {['选补图','找位置','作判断','存记录'].map((title,i)=><span key={title} data-done={i<stage}
          aria-current={i===stage?'step':undefined}>
          <i>{i<stage?<Check size={13} aria-hidden="true"/>:i+1}</i>{title}
        </span>)}
      </span>
      <input ref={input} type="file" aria-label="选取本机补拍照片" hidden accept="image/jpeg,image/png,image/webp"
        disabled={busy} onChange={e=>{const file=e.currentTarget.files?.[0];if(file)void choose(file);e.currentTarget.value='';}}/>
      <div className="match-toolbar" data-drag={drag}
        onDragOver={e=>{e.preventDefault();if(!busy&&e.dataTransfer.types.includes('Files'))over(true);}}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))over(false);}}
        onDrop={e=>{
          e.preventDefault();over(false);
          if(busy)return;
          if(e.dataTransfer.files.length!==1){fail('请一次拖入一张补图。');return;}
          void choose(e.dataTransfer.files[0]);
        }}>
        {drag&&<span className="upload-target"><ImagePlus size={19} aria-hidden="true"/>松开以读取一张补图</span>}
        {sourcePicker}
        {photo?pickPhoto:<small>先选部位，再选补图。也可以把照片拖到这里。</small>}
      </div>
      {error&&<p role="alert">{error}</p>}
      {photo?<div className="match-work" data-ready={!!pixels} inert={busy}>
        <div className="match-stage">
          <div className="stage-caption">
            <strong>{isExample?'补图 · 示例远景':'补拍照片'}</strong>
            <span><Crop size={15} aria-hidden="true"/>在照片上拖框，或到比对区找位</span>
          </div>
          <PhotoPosition photo={photo} saved={[]} current={pixels} label="在补图上拖动框选" choose={box=>pick(box.map(String))}/>
          <div className="photo-info">
            <span>{photo.width} × {photo.height}
              <span className="frame-source">{prior?'重读位置':alignment?'试填整图参考位':support?'试填多区候选':candidate?'试填候选 '+candidate:pixels?'人工框选':'未框选'}</span>
            </span>
            <button type="button" className="plain" disabled={!values.some(Boolean)} onClick={()=>pick()}>
              <RotateCcw size={15} aria-hidden="true"/>清除补图框</button>
          </div>
        </div>
        <div className="match-inspector">
          <div className="match-instruction">
            <div className="inspect-trigger">
              <h3>局部比对</h3>
              {image&&<PositionLightbox first={part.crop} second={image} name={part.name} question={part.question}/>}
            </div>
            <p>{part.question}</p>
          </div>
          <FindArea key={index+'-'+photo.photo_id} source={{image:part.crop}} target={photo.bitmap}
            group={{parts:task.parts,index}} pick={(box,i,other)=>pick([
            Math.floor(box.left*photo.width),Math.floor(box.top*photo.height),
            Math.ceil(box.right*photo.width),Math.ceil(box.bottom*photo.height),
          ].map(String),i,other)}/>
          <AlignPanel key={'align-'+index+'-'+photo.photo_id+'-'+(original?.photo_id||'none')}
            before={original} after={photo} source={part.pixels}
            pick={(box,basis)=>pick(box.map(String),0,0,basis)}/>
          <div className="match-pair">
            <figure><img src={part.crop} alt="原选区"/><figcaption>前图选区</figcaption></figure>
            <figure>{image?<img src={image} alt="补拍待核处"/>:
              <span><Scan size={26} aria-hidden="true"/>{pixels?'正在裁剪…':'等待框选'}</span>}<figcaption>补图选区</figcaption></figure>
          </div>
          <PositionDecision ready={!!image} questionRef={question} value={note?.verdict}
            onSelect={confirm} clear={()=>{token.current++;markSaved(false);update(undefined);}}/>
          {note&&<div className="match-result" role="status">
            <b>你的判断　{note.verdict}</b>
            {note.quality?<><p>局部画质对照 · {note.quality.title}</p><small>{note.quality.note}</small></>:
              <p>{note.verdict==='同一处'?note.warning||'正在核对画质…':'跳过画质比较，请检查机位与参照物。'}</p>}
            <button type="button" className="primary" disabled={note.verdict==='同一处'&&!note.quality&&!note.warning || !pixels}
              onClick={()=>{
                if(!pixels)return;
                writeRecord(task,index,photo,pixels,candidate,note,!!prior,support,alignment);
                markSaved(true);
              }}>
              {saved?<Check size={18} aria-hidden="true"/>:<Download size={17} aria-hidden="true"/>}保存位置核对记录
            </button>
            {saved&&<p className="receipt-hint">已请求下载，请在浏览器中确认文件。</p>}
            <small>无图 JSON 记录两图摘要、像素框、找位方式、判断和画质提示。请与复拍回执分开保存。更换照片或选区会清除本次判断。</small>
          </div>}
        </div>
        <div className="match-precision">
          <div className="adjust-top">
            <button type="button" className="plain adjust-toggle" aria-expanded={adjust}
              aria-controls="position-inputs" onClick={()=>toggleAdjust(v=>!v)}>
              <SlidersHorizontal aria-hidden="true" size={17}/>微调位置
              <ChevronDown size={15} aria-hidden="true"/>
            </button>
            <label className="match-file">
              <FolderOpen aria-hidden="true" size={16}/>读取位置记录
              <input type="file" accept=".json,application/json" onChange={e=>{
                const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void restore(file);
              }}/>
            </label>
          </div>
          <fieldset id="position-inputs" hidden={!adjust} className="bounds" aria-label="补图像素位置">
            {['左','上','右','下'].map((edge,i)=><label key={i}>{edge}
              <input type="number" aria-label={'补图'+edge} value={values[i]} min={0} step={1} placeholder="—"
                inputMode="numeric" max={i%2?photo.height:photo.width}
                onChange={e=>pick(values.map((v,j)=>i===j?e.target.value:v))}/>
            </label>)}
          </fieldset>
          {prior&&<p className="meta">原记录选了“{prior}”。已核对两图、版号和位置，请重新判断。文件中的旧画质提示没有导入。</p>}
          {!pixels&&values.some(Boolean)&&<p role="status" className="warning">请输入图内整数，右边大于左边，下边大于上边，宽高至少 2 像素。</p>}
        </div>
      </div>:<div className="await-photo">
        <figure>
          <img src={part.crop} alt={part.name+' 前图选区'}/>
          <figcaption>{regionLabel(part.region)}　{part.name}</figcaption>
        </figure>
        <div>
          <h3>找一张能看见这个部位的补图</h3>
          <p>{part.question}</p>
          {pickPhoto}
          <small>仅使用获授权的 JPG、PNG 或 WebP。单张不超过 10 MiB 和 2400 万像素。</small>
        </div>
      </div>}
      <div className="match-foot">
        <small><ShieldCheck size={15} aria-hidden="true"/>新照片留在本机，不写入接收页或复拍单。找位结果由你确认。</small>
        {sample&&<details className="source-note">
          <summary><Info size={15} aria-hidden="true"/>教学照片来源</summary>
          <p>近景由 Gary Todd 拍于 2008 年（CC0），远景由 Fong Chen 拍于 2010 年（公有领域）。选区为课堂参考，不代表现场变迁。</p>
        </details>}
      </div>
    </>}
  </details>;
}
