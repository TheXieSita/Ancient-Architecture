import {useAgentWorkspace} from '../agents/bridge';
import {httpDemo} from '../../lib/nav';
import {useState, type CSSProperties} from 'react';
import {ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, CloudUpload, Focus, ImagePlus, Info, Landmark, LoaderCircle, LockKeyhole, PanelsTopLeft, Play, ScanLine} from 'lucide-react';
import {SCENES, sceneImage, useAtmosphere, type SceneId} from '../../lib/atmosphere';
import {Modal, Notice} from '../../ui/kit';
import {ElevationPlate} from './ElevationPlate';
import {TransitionPanel} from '../../ui/primitives/transition-panel';
import hall from '../viewer/hall-poster.webp';
import './welcome.css';
import {ReadingPlate} from './ReadingPlate';
import type {EffectControl} from './PhotoEffect';

const scenes=Object.keys(SCENES) as SceneId[];
const routes=[
  {href:'/?story=qinian', title:'祈年殿',label:'看两张照片，找出 AI 看错的地方',summary:'对照两张匾额照片，找出 AI 误判。',kind:'照片复核',icon:ScanLine,art:'/desktop/wide-660.webp',extra:'完整档案',more:'/?case=retake-clear'},
  {href:'/?scene=tingyu',title:'听雨书院',label:'听雨书院 教学推演',summary:'查看立面病害，权衡预算和工期。',kind:'决策推演',icon:Landmark,art:'/backgrounds/bg-tingyu.jpg',extra:'进入书院推演',more:'/?scene=tingyu'},
  {href:'/?viewer=sample',title:'听雨轩',label:'查看 3D 模型',summary:'转动听雨轩，揭开屋顶看梁架。',kind:'三维展厅',icon:PanelsTopLeft,art:hall,extra:'灰瓦屋 3D',more:'/?viewer=sample&revision=refined'},
];

export function Welcome({onChoose,onFile,reading,error,publicWeb,...display}:EffectControl & {onChoose:()=>void;onFile:(file?:File)=>void;reading:boolean;error:string;publicWeb:boolean}){
  useAgentWorkspace(reading ? null : {page:'desk'});
  const [dragging,drag]=useState(false);
  const [diagram,show]=useState(false);
  const atmo=useAtmosphere('desk');
  const index=scenes.indexOf(atmo.scene.id);
  const step=(d:number)=>atmo.setScene(scenes[(index+d+scenes.length)%scenes.length]);
  return <main className="welcome" data-drag={dragging}
    onDragOver={e=>{e.preventDefault();if(e.dataTransfer.types.includes('Files')) drag(true);}}
    onDragLeave={e=>{if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))drag(false);}}
    onDrop={e=>{e.preventDefault();drag(false);if(!reading)onFile(e.dataTransfer.files[0]);}}>
    <header className="welcome-scene" style={{'--camera-scene':'url("'+sceneImage(atmo.scene.id,atmo.time,'sm')+'")'} as CSSProperties}>
      <div className="welcome-intro" data-avoid>
        <h2 className="visually-hidden">现场原图</h2>
        <h1>从一张照片，<br/>读懂一座老屋<span>。</span></h1>
        <p>圈出细节，逐条复核，留下一份图文会勘报告。</p>
        <div className="welcome-cta">
          <button type="button" className="primary" disabled={reading} aria-busy={reading} onClick={onChoose}>
            {reading?<LoaderCircle size={20} className="spin"/>:<ImagePlus size={20}/>}
            {reading?'正在读取照片…':'开始照片会勘'}
          </button>
          <button type="button" className="bare draw-link" onClick={()=>show(true)}><Focus size={18}/>构件图解<ArrowRight size={16}/></button>
        </div>
        <div className="welcome-file" title="单张照片不超过 10 MiB、2400 万像素"><CloudUpload size={16}/>可拖入 JPG、PNG 或静态 WebP · 10 MiB 以内</div>
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
        {publicWeb && <Notice tone="plain">{httpDemo
          ? '免登录体验。HTTP 传输未加密，请只使用可公开的照片。'
          : '公开站请使用可公开的照片。实时 AI 需先在设置中配置。'}</Notice>}
      </div>
      <ReadingPlate {...display} onChoose={onChoose} reading={reading} suspended={diagram||dragging||reading}>
        <div className="scape-control" aria-label="切换山水画卷" role="group">
          <button aria-label="上一幅画卷" onClick={()=>step(-1)}><ChevronLeft size={18}/></button>
          <div aria-live="polite"><TransitionPanel activeIndex={index} variants={{enter:{opacity:0,y:4},center:{opacity:1,y:0},exit:{opacity:0,y:-4}}} transition={{duration:.16}}>
            {scenes.map(k=><span key={k}>{SCENES[k].title}</span>)}</TransitionPanel></div>
          <button aria-label="下一幅画卷" onClick={()=>step(1)}><ChevronRight size={18}/></button>
        </div>
      </ReadingPlate>
    </header>
    <section className="collection" aria-labelledby="collection-title">
      <div className="collection-head">
        <h2 id="collection-title">无需配置，马上体验</h2>
        <a href="/?replay=qinian" aria-label="打开示例回放" title="无需密钥，打开示例回放"><Play size={14}/>示例回放</a>
      </div>
      <div className="collection-trio">{routes.map(({title,href,label,summary,kind,icon:Icon,art,extra,more},i)=>
        <article key={href} className={'exhibit exhibit-'+i}>
          <div className="exhibit-figure"><img src={art} alt="" draggable={false}/></div>
          <div className="exhibit-title">
            <span><Icon size={15}/>{kind}<small>约 3 分钟</small></span>
            <h3><a aria-label={label} title={summary} href={href}>{title}<ArrowUpRight aria-hidden size={21}/></a></h3>
            <p>{summary.split(/(?<=，)/).map(part=><span key={part}>{part}</span>)}</p>
            <a className="exhibit-more" href={more} aria-label={extra} title={extra}>直接进入<ArrowRight size={14} aria-hidden/></a>
          </div>
        </article>)}</div>
      <footer><span><LockKeyhole size={14}/>本地预览，分析或保存时才上传</span><span><Info size={14}/>照片观察不能替代现场勘察</span></footer>
    </section>
    {dragging&&<div className="file-drag" role="status"><CloudUpload size={42}/>松开鼠标，预览现场照片</div>}
    {diagram&&<Modal wide className="plate-modal" title="听雨轩构件图解" onClose={()=>show(false)}>
      <ElevationPlate/><a className="btn primary" href="/?viewer=sample">进入三维展厅<ArrowUpRight size={16}/></a>
    </Modal>}
  </main>;
}
