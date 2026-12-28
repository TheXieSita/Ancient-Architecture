import {useEffect, useId, useState} from 'react';
import type {Box,Photo} from '../lib/photo';

const edges = ['左','上','右','下'];
/** 使用与裁剪服务相同的开区间，编辑中间值不会覆盖有效选区。 */
export function PixelBox({photo,value,change,disabled}:{
  photo:Photo;value:Box|null;change:(box:Box)=>void;disabled?:boolean
}){
  const id=useId();
  const {width:w,height:h}=photo;
  const current=value?[value.left*w,value.top*h,value.right*w,value.bottom*h].map(n=>String(Math.round(n))):['','','',''];
  const key=current.join('/');
  const [fields,setFields]=useState(current);
  const [error,setError]=useState('');
  useEffect(()=>{setFields(key.split('/'));setError('');},[key,w,h]);
  function apply(){
    const [x,y,r,b]=fields.map(Number);
    if(fields.some(s=>!s.trim()||!Number.isInteger(Number(s)))||x<0||y<0||r>w||b>h||r-x<2||b-y<2){
      setError('请在原图范围内填写整数，选区宽高至少各 2 像素。');return;
    }
    change({left:x/w,top:y/h,right:r/w,bottom:b/h});setError('');
  }
  return <details className="pixel-box">
    <summary>输入像素坐标 {value&&<small>{current.join(' / ')}</small>}</summary>
    <p id={id}>左上角为原点，右、下边界不计入裁剪。原图 {w} × {h} 像素。</p>
    <div>{edges.map((edge,i)=><label key={edge}>{edge}
      <input aria-describedby={id} type="number" disabled={disabled} min="0" max={i%2?h:w} step={1} value={fields[i]}
        onChange={e=>{const n=e.target.value;setFields(f=>f.map((v,k)=>k===i?n:v));setError('');}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply();}}}/>
    </label>)}</div>
    {error&&<p role="alert">{error}</p>}
    <button type="button" className="small" disabled={disabled} onClick={apply}>应用坐标</button>
    {fields.join('/')!==key&&<small>尚未应用，仍以图中选框为准</small>}
  </details>;
}
