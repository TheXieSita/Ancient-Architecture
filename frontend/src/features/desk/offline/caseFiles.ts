import {createElement} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {photoDigest} from '../../../lib/crypto';
import {readPhoto} from '../../../lib/photo';
import {FieldSheet, fieldDocument} from '../FieldSheet';
import type {Report} from '../SurveyReport';
import {assessCanvas} from './captureScore';

export const MAX_REGIONS = 12;
export type Pixels = [number,number,number,number];
type Dimensions = {width:number; height:number; photo_id:string};
export type WorkingPhoto = Dimensions & {bitmap:ImageBitmap; preview:string};
export type Area = {region:number; pixels:Pixels; name:string; question:string; crop:string};
export type ManualCase = Dimensions & {generated:number; version:number; parts:Area[]};

export function validBox(px: number[], size:Dimensions): px is Pixels {
  const [x,y,r,b] = px;
  return px.length===4 && px.every(Number.isSafeInteger) && x>=0 && y>=0 && r<=size.width &&
    b<=size.height && r-x>=2 && b-y>=2;
}

function sample(bitmap:ImageBitmap|HTMLCanvasElement, limit:number) {
  const ratio=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
  canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const ctx=canvas.getContext('2d');
  if (!ctx) throw Error('浏览器无法生成图片预览。');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  return ctx;
}

function jpeg(ctx:CanvasRenderingContext2D) {
  ctx.globalCompositeOperation='destination-over';
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
  const url=ctx.canvas.toDataURL('image/jpeg',.88);
  ctx.canvas.width=ctx.canvas.height=1;
  if (!url.startsWith('data:image/jpeg;base64,')) throw Error('图片编码失败，请缩小照片后重试。');
  return url;
}

export async function openPhoto(file:File, match?:ManualCase): Promise<WorkingPhoto> {
  // Same size, type, oriented dimensions and raw-file SHA-256 checks as the workbench.
  const source=await readPhoto(file);
  let bitmap: ImageBitmap | undefined;
  try {
    const {width,height,id:photo_id}=source;
    if (Math.min(width,height)<2) throw Error('照片过小，请选择宽高均不少于 2 像素的图片。');
    if (match && (match.photo_id!==photo_id || match.width!==width || match.height!==height))
      throw Error('原片与此任务不匹配。请使用当时选择的同一文件，重新压缩或旋转也会改变摘要。');
    bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
    if (bitmap.width!==width || bitmap.height!==height) throw Error('照片显示方向不一致，请先按正确方向另存为 JPG。');
    const preview=jpeg(sample(bitmap,1600));
    return {photo_id,width,height,bitmap,preview};
  } catch (error) {
    bitmap?.close();
    throw error instanceof DOMException ? Error('图片解码失败，请先另存为 JPG。') : error;
  } finally {
    URL.revokeObjectURL(source.url);
  }
}

export async function cropPhoto(photo:WorkingPhoto,pixels:Pixels) {
  if (!validBox(pixels,photo)) throw Error('请在照片内选择至少 2 × 2 像素。');
  const [x,y,r,b]=pixels;
  // Some browsers apply createImageBitmap's crop before EXIF rotation. Draw at native
  // resolution in display space first, then scale only the pixels inside the clip.
  const clipped=document.createElement('canvas');
  clipped.width=r-x;
  clipped.height=b-y;
  try {
    const native=clipped.getContext('2d');
    if (!native) throw Error('无法创建选区画布。');
    native.drawImage(photo.bitmap,-x,-y);
    const ctx=sample(clipped,1024);
    const quality=assessCanvas(ctx.canvas);
    return {quality,crop:jpeg(ctx)};
  } finally { clipped.width=clipped.height=1; }
}

// The manual assignment's edition is an opaque positive number, not a survey or a model run.
export function issue(photo:WorkingPhoto, parts:Area[], prior?:number): ManualCase {
  const {width,height,photo_id}=photo;
  let version=0;
  while (!version || version===prior) version=crypto.getRandomValues(new Uint32Array(1))[0];
  return {photo_id,width,height,version,generated:Date.now()/1000,parts};
}

export function asReport(task:ManualCase):Report {
  const {photo_id,generated,version,width,height}=task;
  return {photo_id,generated,unknowns:[],parts:task.parts.map(({region,pixels,name,question})=>{
    const [x,y,r,b]=pixels;
    return {region,version,name,open:[question],supported:[],requests:[],evidence_history:[],
      images:[{photo_id,pixels,original:'',crop:'area-'+region,
        box:{left:x/width,top:y/height,right:r/width,bottom:b/height}}]};
  })};
}

export function makeSheet(task:ManualCase) {
  const host=document.createElement('div');
  const root=createRoot(host);
  try {
    const images=new Map(task.parts.map(area=>['area-'+area.region,area.crop]));
    flushSync(()=>root.render(createElement(FieldSheet,{report:asReport(task),images})));
    // Keep the production checklist, digest, form and download program. Replace survey-specific
    // labels in the detached DOM so a manual task cannot be mistaken for a reviewed report.
    host.querySelector('.mast span')!.textContent='人工任务 · 版号 '+task.version;
    host.querySelector('header .hint')!.textContent='人工布置的复拍任务，未作会勘或鉴定。请把无图 JSON 交给发起人，在同一版号的接收页核对。';
    host.querySelectorAll('h2 small').forEach(node=>{node.textContent='待复拍';});
    host.querySelectorAll('li').forEach(node=>{node.style.whiteSpace='pre-wrap';});
    host.querySelector('footer')!.replaceChildren(
      '主照片 SHA-256　'+task.photo_id,document.createElement('br'),
      '像素框按照片显示方向依次为左、上、右、下。裁剪仅作定位，不能据此判断病因或结构安全。',document.createElement('br'),
      '此处的对应报告指版号 '+task.version+' 的接收页。JSON 含编号和备注，HTML 还含选区裁剪。请核实内容与授权后再转交。');
    return fieldDocument(host);
  } finally {root.unmount();}
}

function payloadHash(text:string) {
  return photoDigest(new TextEncoder().encode(text).buffer);
}

export function makeReceiver(task:ManualCase) {
  // Never clone the live body, input controls, previous receipts, full preview or file names.
  // Include only the immutable assets and a text-escaped, explicitly constructed task object.
  const doc=document.implementation.createHTMLDocument('我的复拍任务 · 接收页');
  const head = ['meta[charset]','meta[name=viewport]','meta[http-equiv]','#case-styles'];
  doc.head.replaceChildren(...head.map(selector=>document.querySelector(selector)!.cloneNode(true)));
  doc.title='我的复拍任务 · 接收页';
  const data=doc.createElement('div');
  const encoded=JSON.stringify(task);
  data.hidden=true;
  data.id='case-data';
  data.dataset.check=payloadHash(encoded);
  data.textContent=encoded;
  const main=doc.createElement('main');
  main.id='app';
  const script=document.getElementById('case-program')!;
  doc.body.append(main,data,document.querySelector('noscript')!.cloneNode(true),script.cloneNode(true));
  doc.documentElement.lang='zh-CN';
  return new Blob(['<!doctype html>',doc.documentElement.outerHTML],{type:'text/html;charset=utf-8'});
}

export function restoreCase():ManualCase | undefined {
  const node=document.getElementById('case-data');
  if (!node) return;
  const raw=node.textContent || '';
  node.remove();
  // A consistency check for a damaged copy. This is not proof of authorship.
  if (raw.length>32*1024*1024 || node.dataset.check!==payloadHash(raw)) throw Error();
  const {photo_id,width,height,version,generated,parts}=JSON.parse(raw) as ManualCase;
  if (!/^[0-9a-f]{64}$/.test(photo_id) || typeof photo_id!=='string' ||
      ![width,height,version].every(n=>Number.isSafeInteger(n) && n>0) || width*height>24_000_000 ||
      !Number.isFinite(generated) || generated<=0 || generated>8640000000000 ||
      !Array.isArray(parts) || !parts.length || parts.length>MAX_REGIONS) throw Error();
  const ids=new Set<number>();
  const clean=parts.map(({region,pixels,name,question,crop})=>{
    if (!Number.isSafeInteger(region) || region<1 || ids.has(region) ||
        !Array.isArray(pixels) || !validBox(pixels,{width,height,photo_id}) ||
        typeof name!=='string' || !name.trim() || name.length>60 ||
        typeof question!=='string' || !question.trim() || question.length>600 ||
        typeof crop!=='string' || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(crop)) throw Error();
    ids.add(region);
    return {region,pixels,name,question,crop};
  });
  return {width,height,photo_id,generated,version,parts:clean};
}

export function download(task:ManualCase, kind:'receiver'|'sheet') {
  const receiver=kind==='receiver';
  const blob=receiver ? makeReceiver(task) : makeSheet(task);
  const url=URL.createObjectURL(blob);
  try {
    const a=document.createElement('a');
    a.href=url;
    a.download=(receiver?'复拍接收页':'现场复拍单')+'-'+task.photo_id.slice(0,12)+'-'+task.version+'.html';
    a.click();
  } finally {setTimeout(()=>URL.revokeObjectURL(url),30000);}
}
