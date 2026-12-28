import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Download, FileSearch, Printer} from 'lucide-react';
import '../../styles/tokens.css';
import '../../styles/base.css';
import '../../styles/components.css';
import '../../styles/studio.css';
import '../../styles/pageMotion.css';
import '../../styles/museum.css';
import '../../styles/agent-entry.css';
import {photoDigest} from '../../lib/crypto';
import {Seal} from '../../ui/Scroll';
import {Modal, Notice} from '../../ui/kit';
import {QinianStory} from './QinianStory';
import {resolveGuidedCase, type GuidedCaseData, type Checkpoint} from './qinian/model';
import './offline-lesson.css';

declare const __LESSON_DIGEST__:string;
type Call = {
  id:string; role:string; model:string; error:string|null; response:unknown;
  start?:number; end?:number; started?:number; ended?:number; status?:string; state?:string;
};
type Extended = {
  survey:{calls:Call[]};
  retake_calls:Call[][];
  follow:{versions:{version:number;call_id?:string;images:{original:string;crop:string;pixels:number[]}[];
    items:{id:string;judgment:string;reason:string;status:string;clarity?:string}[]}[]};
};

function readMaterial() {
  const hidden=document.getElementById('lesson-files')!;
  const raw=hidden.textContent ?? '';
  if(photoDigest(new TextEncoder().encode(raw).buffer)!==__LESSON_DIGEST__) throw Error('教材校验失败');
  const encoded:Record<string,string>=JSON.parse(raw);
  hidden.remove();
  const bytes=(key:string)=>Uint8Array.from(atob(encoded[key]),char=>char.charCodeAt(0));
  const images=new Map<string,string>();
  function image(key:string) {
    if(!images.has(key)){
      if(!/\.(jpg|png)$/.test(key)||!Object.hasOwn(encoded,key))throw Error('教材缺图');
      const type=key.endsWith('.jpg')?'image/jpeg':'image/png';
      images.set(key,URL.createObjectURL(new Blob([bytes(key)],{type})));
    }
    return images.get(key)!;
  }
  function original(key:string) {
    const file=bytes('/examples/retake/'+key);
    return {digest:photoDigest(file.buffer),key,url:URL.createObjectURL(new Blob([file],{type:'application/json'})),
      text:new TextDecoder('utf-8',{fatal:true}).decode(file)};
  }
  const clear=original('retake-clear.json');
  const blur=original('retake-blur.json');
  const data:GuidedCaseData=JSON.parse(clear.text);
  const historical:Extended=JSON.parse(blur.text);
  // Change display URLs in the chapter copy only. The downloads use the untouched source files.
  const {before,after}=data.guided!.photo_pair;
  for(const photo of [data.overview!,before,after]){
    photo.original=image(photo.original);
    photo.crop=image(photo.crop);
  }
  const third=historical.follow.versions.find(v=>v.version===3)!;
  const blurred=third.images[1];
  const calls=[...historical.survey.calls,...historical.retake_calls.flat()];
  const delivered=calls.find(c=>c.id===third.call_id)!;
  const rejected=calls.slice(calls.indexOf(delivered)+1).find(c=>c.state==='失败')!;
  const item=third.items.find(i=>i.id==='F1')!;
  const lesson=resolveGuidedCase(data);
  if(!lesson.quotes.v2CallId||!delivered||!rejected||!item?.judgment)throw Error('缺少证据');
  return {data,lesson,clear,blur,calls,item,delivered,rejected,
    blurred:{...blurred,crop:image(blurred.crop),original:image(blurred.original)}};
}
type Material=ReturnType<typeof readMaterial>;
type Point='observe'|'compare'|'retake';
type RecordSheet=Partial<Record<Point,string>>;
const exercise:Checkpoint={
  prompt:'同一张近景经模糊处理后，能凭这幅裁剪确认匾面被灰块遮住吗？',
  options:[
    {id:'supports',label:'看不清字，说明灰色遮挡依然存在。'},
    {id:'unknown',label:'字迹模糊，不能据此确认遮挡或可靠释读。'},
    {id:'removed',label:'能看到蓝色，就能确认遮挡物已被移走。'},
  ],
  expected_option_id:'unknown',
};
function answers(book:Material,sheet:RecordSheet){
  const items:[Point,string,Checkpoint][]=[
    ['observe','初图独立判断',book.lesson.observeCheckpoint],
    ['compare','对照模型原话',book.lesson.errorCheckpoint],
    ['retake','模糊补图追问',exercise],
  ];
  return items.map(([stage,title,prompt])=>{
    const choice=prompt.options.find(option=>option.id===sheet[stage]);
    const expected=prompt.options.find(option=>option.id===prompt.expected_option_id)!;
    return {stage,title,question:prompt.prompt,first:choice?.id??null,answer:choice?.label??null,
      reference:choice?expected.label:null,match:choice?choice.id===expected.id:null};
  });
}
function save(book:Material,sheet:RecordSheet){
  const receipt={type:'gujian-local-lesson-v1',source:[book.clear.digest,book.blur.digest],
    note:'公开教材的本页首次提交。未核实参与者，不能作为试点成绩或执业鉴定。',answers:answers(book,sheet)};
  const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='祈年殿-个人练习单.json';
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function Archive({book,onClose}:{book:Material;onClose:()=>void}) {
  const [expanded,open]=useState('');
  return <Modal wide title="祈年殿 · 本机视觉档案" onClose={onClose} className="lesson-archive">
    <p>这是一次受控测试。清晰案卷的前四次调用也收录在模糊案卷里。下方按调用编号只列一次，时间取自原记录。</p>
    <div className="lesson-files">
      {[book.clear,book.blur].map((file,i)=><section key={file.key}>
        <h3>{i?'模糊补图 · V1 至 V3':'清晰补图 · V1 至 V2'}</h3>
        <a className="btn small" href={file.url} download={file.key}><Download size={16} aria-hidden="true"/>下载 {file.key}</a>
        <small>SHA-256 文件摘要</small><code>{file.digest}</code>
      </section>)}
    </div>
    <h3>模型请求与原始回复</h3>
    <p>“成功”只表示这次调用有结果。请逐句核对画面，也请保留超时和复核失败记录。</p>
    {book.calls.map((call,i)=>{
      const elapsed=((call.ended??call.end!)-(call.started??call.start!)).toFixed(2);
      const phase=['初审','初图复核','清晰补图','清晰补图重试','模糊补图','模糊补图再核'][i];
      const active=expanded===call.id;
      return <section key={call.id} className="lesson-call">
        <button type="button" aria-expanded={active} aria-controls={'call-'+i} onClick={()=>open(active?'':call.id)}>
          <span>{i+1}　{phase} · {call.role}</span>
          <span className={call.error?'lesson-failed':''}>{call.state??call.status}　{elapsed} 秒　{active?'收起':'展开'}</span>
        </button>
        <div id={'call-'+i} hidden={!active}>{active&&<>
          <p>{call.model}　调用编号 <code>{call.id}</code></p>
          {call.error&&<p className="lesson-failed">{call.error}</p>}
          <pre tabIndex={0}>{JSON.stringify(call,null,2)}</pre>
        </>}</div>
      </section>;
    })}
    <details><summary>照片来源与处理方式</summary>
      <p>{book.data.overview!.derived_note}</p>
      <p>模糊补图由近景经高斯模糊产生。不同年份的照片无法证明现状或变化原因。</p>
      {book.data.credits!.map(c=><p key={c.credit}>{c.credit}<br/><code>{c.source}</code></p>)}
    </details>
  </Modal>;
}

function RecordPage({book,sheet}:{book:Material;sheet:RecordSheet}) {
  const [sent,setSent]=useState(false);
  const first=answers(book,sheet);
  const record=first.filter(a=>a.answer);
  const images=[book.lesson.before.crop,book.lesson.after.crop,book.blurred.crop];
  return <article className="lesson-record" aria-label="个人练习单">
    <h2>祈年殿 · 个人练习单</h2>
    <p>按本页每题首次提交记录。<span className="lesson-screen-note">返回重选不覆盖初答，刷新或重新练习后清空。</span></p>
    {record.map((row,i)=><section key={row.stage}>
      <img src={images[i]} alt={['初图选区','清晰补图选区','模糊补图选区'][i]}/>
      <div><h3>{i+1}　{row.title}　<span>{row.match?'与校注一致':'建议再核'}</span></h3>
        <p>初答　{row.answer}</p>
        {!row.match&&<p>对照　{row.reference}</p>}
      </div>
    </section>)}
    {!sheet.retake&&<p>选做追问尚未提交。</p>}
    <div className="lesson-paper-questions">
      <h3>请在图中圈出依据，再写下你的复核意见</h3>
      <p>补图后，模型仍然给出了这句判断。</p>
      <blockquote>{book.lesson.quotes.v2Judgment}</blockquote>
      <p>在清晰补图里，哪个细节与这句话矛盾？</p>
      <div/><div/>
      <p>换成模糊补图后，仍有哪些疑问需要带到现场？</p>
      <div/><div/>
    </div>
    <p className="lesson-paper-note">图源　Fong Chen（2010，公有领域，使用灰块模拟遮挡）与 Gary Todd（2008，CC0，含模糊对照）。教学观察仅供复核，不涉及施工鉴定。</p>
    <div className="lesson-record-actions">
      <button type="button" onClick={()=>window.print()}><Printer size={17} aria-hidden="true"/>打印练习单</button>
      <button type="button" onClick={()=>{save(book,sheet);setSent(true);}}><Download size={17} aria-hidden="true"/>保存个人练习单 JSON</button>
    </div>
    {sent&&<small role="status">请核对浏览器下载记录。如已补答追问，请重新保存。</small>}
    <small>不含姓名或图片。仅供个人复盘，不能导入 54 题的课堂复核页或当作真人试验结果。</small>
  </article>;
}

function Extra({book,sheet,record,openArchive}:{book:Material;sheet:RecordSheet;record:(p:Point,c:string)=>void;
  openArchive:()=>void}){
  const [choice,pick]=useState('');
  const result=sheet.retake;
  const [x,y,r,b]=book.blurred.pixels;
  return <>
    <section className="story-stage lesson-extra" aria-labelledby="lesson-more">
      <div>
        <h2 id="lesson-more">再试一次 · 换成模糊的补图</h2>
        <p>选做题。取自同一张近景，做了模糊处理。未新增现场拍摄。</p>
        <figure>
          <img src={book.blurred.crop} alt="匾额近景的模糊裁剪"/>
          <figcaption>{r-x} × {b-y} 像素
            <a href={book.blurred.original} target="_blank" rel="noreferrer">看模糊整图</a></figcaption>
        </figure>
      </div>
      {!result?<div className="lesson-answer">
        <h3>{exercise.prompt}</h3>
        <div role="radiogroup" aria-label="模糊补图追问" className="story-options">
          {exercise.options.map(opt=><label key={opt.id} className={'story-option'+(opt.id===choice?' picked':'')}>
            <input name="blur" type="radio" checked={choice===opt.id} onChange={()=>pick(opt.id)}/>{opt.label}
          </label>)}
        </div>
        <button disabled={!choice} type="button" className="primary" onClick={()=>record('retake',choice)}>提交追问</button>
      </div>:<div className="lesson-answer">
        <Notice role="status" tone={result===exercise.expected_option_id?'ok':'info'}>
          <b>{result===exercise.expected_option_id?'判断准确。':'请再看模糊裁剪。'}</b>
          无法从模糊推断存在灰块。请保留疑问，补拍对焦清楚且包含边框的照片。
        </Notice>
        <h3>原始复核 · V3 留档</h3>
        <blockquote>{book.item.judgment}</blockquote>
        <p>模型记为“{book.item.clarity}”“{book.item.status}”。实际裁剪难以核实这项说法。</p>
        <p>后来一次复核没有形成新版本，档案中保留了原因。</p>
        <blockquote>{book.rejected.error}</blockquote>
        <button type="button" onClick={openArchive}><FileSearch size={17} aria-hidden="true"/>查两次调用的原文</button>
      </div>}
    </section>
    <details className="story-stage lesson-receipt" open>
      <summary>回看首次提交 · 保存或打印</summary>
      <RecordPage book={book} sheet={sheet}/>
    </details>
    <small>本课使用公开教学照片与历史模型回复。完整工作台还可上传授权照片、查看独立三维示例和进入听雨书院推演。</small>
  </>;
}

function Classroom({book}:{book:Material}) {
  const [sheet,setSheet]=useState<RecordSheet>({});
  const [archive,show]=useState(false);
  const [revision,reset]=useState(0);
  const openArchive=()=>show(true);
  function record(point:Point,choice:string) {
    setSheet(old=>old[point]?old:{...old,[point]:choice});
  }
  function restart() {
    if(!window.confirm('重新练习会清除本页的答题记录。已保存的练习单会保留。继续吗？'))return;
    reset(n=>n+1);setSheet({});window.scrollTo({top:0,behavior:'instant'});
    requestAnimationFrame(()=>document.querySelector<HTMLElement>('.story-stage')?.focus({preventScroll:true}));
  }
  return <div className="app-layout lesson-app" data-section="case">
    <header className="mast lesson-mast">
      <span className="sidebar-brand"><Seal/><span className="brand-name">古建修缮局</span></span>
      <span className="offline-tag">祈年殿找错课</span>
    </header>
    <div className="app-main">
      <QinianStory key={revision} lesson={{data:book.data,restart,record,openArchive,
        exercise:<Extra book={book} sheet={sheet} record={record} openArchive={openArchive}/>}}/>
      {archive&&<Archive book={book} onClose={()=>show(false)}/>}
    </div>
    {sheet.compare&&<div className="lesson-print"><RecordPage book={book} sheet={sheet}/></div>}
  </div>;
}

const root=document.getElementById('root')!;
try {
  const book=readMaterial();
  createRoot(root).render(<Classroom book={book}/>);
} catch {
  root.setAttribute('role','alert');
  root.textContent='课堂资料不完整或校验失败。请从可信的离线包重新打开完整 HTML。';
}

