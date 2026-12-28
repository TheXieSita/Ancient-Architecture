import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import {Crop, RotateCcw} from 'lucide-react';
import {regionLabel} from '../../../lib/photo';
import {cropPhoto, validBox, type Area, type Pixels, type WorkingPhoto} from './caseFiles';

type PlaneProps = {photo:WorkingPhoto; saved:Area[]; current?:Pixels; label?:string; choose?:(px:Pixels)=>void};
export function PhotoPosition({photo,saved,current,choose,label}:PlaneProps) {
  const {width,height,preview}=photo;
  const anchor=useRef<{id:number;x:number;y:number} | null>(null);
  const [moving,draw]=useState<Pixels>();
  const plane=useRef<SVGImageElement>(null);

  function location(event:PointerEvent<SVGSVGElement>) {
    const rect=plane.current!.getBoundingClientRect();
    const x=(event.clientX-rect.left)/rect.width, y=(event.clientY-rect.top)/rect.height;
    return {inside:x>=0 && y>=0 && x<=1 && y<=1,
      x:Math.round(Math.min(1,Math.max(0,x))*width), y:Math.round(Math.min(1,Math.max(0,y))*height)};
  }

  function start(e:PointerEvent<SVGSVGElement>) {
    if (!choose || !e.isPrimary || e.button!==0 || anchor.current) return;
    const p=location(e);
    if (!p.inside) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    anchor.current={id:e.pointerId,x:p.x,y:p.y};
  }

  function reset() {anchor.current=null;draw(undefined);}
  function move(e:PointerEvent<SVGSVGElement>,finish=false) {
    const a=anchor.current;
    if (!a || a.id!==e.pointerId) return;
    const p=location(e);
    const box:Pixels=[Math.min(p.x,a.x),Math.min(p.y,a.y),Math.max(p.x,a.x),Math.max(p.y,a.y)];
    if (!finish) draw(box);
    else {
      reset();
      if (validBox(box,photo)) choose?.(box);
    }
  }

  function outline(px:Pixels,number?:number) {
    const [x,y,r,b]=px;
    const size=Math.min(width,height)/23;
    return <g key={number ?? 'new'} className={number ? 'marked' : 'fresh'}>
      <rect x={x} y={y} width={r-x} height={b-y} vectorEffect="non-scaling-stroke"/>
      <rect x={x} y={y} width={r-x} height={b-y} vectorEffect="non-scaling-stroke"/>
      {number && <text x={Math.min(width-3*size,x+size*.25)} y={Math.max(size,y-size*.35)}
        fontSize={size} strokeWidth={size*.18}>{regionLabel(number)}</text>}
    </g>;
  }

  return <div className="photo-board">
    <svg className={choose?'draw-plane':'inspect-plane'} viewBox={`0 0 ${width} ${height}`}
      role="img" aria-label={label??(choose?'在原片上拖动框选':'原片选区位置')}
      onPointerDown={start} onPointerMove={e=>move(e)} onPointerUp={e=>move(e,true)}
      onPointerCancel={reset} onLostPointerCapture={reset}>
      <image ref={plane} href={preview} width={width} height={height} preserveAspectRatio="none"/>
      {saved.map(area=>outline(area.pixels,area.region))}
      {(moving || current) && outline((moving ?? current)!)}
    </svg>
  </div>;
}

type Props = {photo:WorkingPhoto; parts:Area[]; original?:Area; commit:(area:Area)=>void;
  cancel:()=>void; mark:()=>void};

export function RegionPicker({photo,parts,original,commit,cancel,mark}:Props) {
  const [values,setValues]=useState(original?.pixels.map(String) ?? ['','','','']);
  const [name,rename]=useState(original?.name ?? '');
  const [question,ask]=useState(original?.question ?? '');
  const [preview,show]=useState<Awaited<ReturnType<typeof cropPhoto>>>();
  const [error,fail]=useState('');
  const area=original?.region ?? Math.max(0,...parts.map(p=>p.region))+1;
  const pixels=useMemo(()=>{
    const px=values.map(v=>v==='' ? NaN : Number(v));
    return validBox(px,photo) ? px : undefined;
  },[values,photo]);

  useEffect(()=>{
    if (!pixels) return;
    let cancelled=false;
    const timer=setTimeout(()=>{
      cropPhoto(photo,pixels).then(result=>{if (!cancelled) show(result);})
        .catch(()=>{if (!cancelled) fail('选区预览失败，请重画选区或重新选择原片。');});
    },100);
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[photo,pixels]);

  function update(next:string[]) {
    show(undefined);fail('');mark();setValues(next);
  }

  const repeat=parts.some(p=>p.region!==area && pixels && p.pixels.every((v,i)=>v===pixels[i]));
  const full=pixels && (pixels[2]-pixels[0]===photo.width && pixels[3]-pixels[1]===photo.height);
  const ready=!!(preview && !repeat && pixels && name.trim() && question.trim());
  return <>
    <div className="subheading">
      <h2>{original?'调整':'标记'} {regionLabel(area)}</h2>
      <button type="button" className="plain" onClick={cancel}>{parts.length?'取消编辑':'重选主照片'}</button>
    </div>
    <div className="editor-grid">
      <div>
        <p className="instruction"><Crop aria-hidden="true" size={18}/>在照片上拖出一个框，或填写下方坐标。</p>
        <PhotoPosition photo={photo} saved={parts.filter(a=>a.region!==area)} current={pixels}
          choose={box=>update(box.map(String))}/>
        <div className="photo-info">
          <span>{photo.width} × {photo.height} 像素　按拍摄方向显示</span>
          <button className="plain" type="button" onClick={()=>update(['','','',''])}>
            <RotateCcw aria-hidden="true" size={15}/> 清除框选
          </button>
        </div>
        <fieldset className="bounds">
          <legend>像素位置</legend>
          {['左','上','右','下'].map((edge,i)=><label key={edge}>{edge}
            <input type="number" inputMode="numeric" autoComplete="off" value={values[i]}
              min={0} max={i%2?photo.height:photo.width} step={1} placeholder={i<2?'0':String(i===2?photo.width:photo.height)}
              onChange={e=>update(values.map((v,j)=>i===j?e.target.value:v))}/>
          </label>)}
        </fieldset>
        <p className="meta">左上角为原点，右、下边界不计入裁剪。主图摘要　{photo.photo_id.slice(0,12)}</p>
        {!pixels && values.some(Boolean) && <p className="warning">坐标须为图内整数，选区宽高至少 2 像素。右边应大于左边，下边应大于上边。</p>}
        {full && <p className="warning">已框住整张照片。导出的裁剪预览会显示全部画面，请确认分享范围。</p>}
        {repeat && <p role="alert">该位置已有选区，请调整框选或返回编辑原选区。</p>}
      </div>
      <div className="form-side">
        <div className="tile-preview">
          {preview ? <img src={preview.crop} alt="即将分享的选区裁剪"/> :
            <span>{pixels?'正在生成裁剪预览…':'框选后，在这里确认要分享的画面'}</span>}
        </div>
        {preview && pixels && <>
          <p className="meta">选区 {pixels[2]-pixels[0]} × {pixels[3]-pixels[1]} 像素 · 预览长边最多 1024 像素</p>
          <div className="quality"><b>{preview.quality.title}</b>　{preview.quality.advice}
            <small>本机模型 {preview.quality.version} · 仅提示拍摄质量，不写入任务</small>
          </div>
        </>}
        <label>部位名称
          <input type="text" value={name} autoComplete="off" spellCheck={false} maxLength={60}
            placeholder="如东侧檐下斗拱" onChange={e=>{mark();rename(e.target.value);}}/>
        </label>
        <label>要核对的问题
          <textarea value={question} maxLength={600} autoComplete="off" spellCheck={false} rows={3}
            placeholder="如请拍清梁头接缝，并在环境照中保留相邻柱子。" onChange={e=>{mark();ask(e.target.value);}}/>
        </label>
        {error && <p role="alert">{error}</p>}
        {parts.length>0 && <p className="meta">确认后生成新版，清除本页已读取的记录。旧 JSON 请在保存的旧版接收页核对。</p>}
        <button className="primary commit" type="button" disabled={!ready} onClick={()=>{
          if (ready && preview && pixels) commit({region:area,pixels,name:name.trim(),question:question.trim(),crop:preview.crop});
        }}>{parts.length?'确认并生成新版':'确认选区，生成任务'}</button>
        {!ready && <small>请框出位置，填写名称和问题，再确认裁剪内容。</small>}
      </div>
    </div>
  </>;
}
