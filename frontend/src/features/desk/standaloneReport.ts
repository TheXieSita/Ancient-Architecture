import {photoDigest} from '../../lib/crypto';
import type {Report} from './SurveyReport';
import printStyles from './reportPrint.css?inline';

const endpoint = /^\/api\/detail-photos\/([a-f0-9]{64})\/regions\/\d+\/(?:crop|followups\/[a-f0-9]{32}\/crop\/[01])$/;
const teachingCrop = /^\/examples\/retake\/[a-f0-9]{20}\.png$/;
const hash = /^[a-f0-9]{64}$/;

async function preview(path: string, signal: AbortSignal, expected?: string) {
  const reply = await fetch(path, {signal, mode:'same-origin', redirect:'error', cache:'no-store'});
  if (!reply.ok) throw Error();
  const blob = await reply.blob();
  if (!/^image\/(?:jpeg|png|webp)$/.test(blob.type) || blob.size > 80*1024*1024) throw Error();
  if (expected && photoDigest(await blob.arrayBuffer()) !== expected) throw Error();
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, (expected ? 1440 : 800) / Math.max(bitmap.width, bitmap.height));
    const paper = document.createElement('canvas');
    paper.width = Math.max(1, Math.round(bitmap.width*scale));
    paper.height = Math.max(1, Math.round(bitmap.height*scale));
    const ctx = paper.getContext('2d');
    if (!ctx) throw Error();
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,paper.width,paper.height);
    ctx.drawImage(bitmap,0,0,paper.width,paper.height);
    // Rasterize to strip metadata and never copy arbitrary bytes into the document.
    const data = paper.toDataURL('image/jpeg', .9);
    if (!data.startsWith('data:image/jpeg;base64,')) throw Error();
    return data;
  } finally { bitmap.close(); }
}

export async function embedPhotos(report: Report, stop: AbortSignal) {
  if (!hash.test(report.photo_id)) throw Error();
  const paths = new Set<string>();
  for (const part of report.parts) {
    const groups: {images: typeof part.images}[] = [...part.evidence_history, ...part.requests];
    if (!part.version) groups.push(part);
    for (const group of groups) for (const image of group.images) {
      const path = image.crop;
      const match = endpoint.exec(path);
      if (!hash.test(image.photo_id) || !(teachingCrop.test(path) ||
          (match?.[1] === report.photo_id && path.split('/')[5] === String(part.region)))) throw Error();
      paths.add(path);
    }
  }
  // Decode sequentially so several full-resolution crops do not coexist in memory.
  const signal = AbortSignal.any([stop, AbortSignal.timeout(60000)]);
  const original = await preview('/api/detail-photos/' + report.photo_id + '/original',signal,report.photo_id);
  const images = new Map([['original',original]]);
  let size = original.length;
  for (const path of paths) {
    const data = await preview(path, signal);
    size += data.length;
    if (size > 48*1024*1024) throw Error();
    images.set(path,data);
  }
  return images;
}

const screenStyles = `
*{box-sizing:border-box}
@media screen {
body{margin:0;background:#e4ece7;color:#203938;font:16px/1.75 "Microsoft YaHei",sans-serif}
.survey-paper{display:block;max-width:890px;padding:clamp(16px,5vw,60px);margin:auto;background:#fff;overflow-wrap:anywhere}
header{display:flex;justify-content:space-between;flex-wrap:wrap;border-bottom:3px double #91382c;padding-bottom:10px;font-size:14px}
header,h3{color:#803c2c}
h1,h2{font-family:SimSun,serif}
h1{font-size:clamp(22px,5vw,34px);text-align:center}
h2,footer{border-top:1px solid #7f968e;padding-top:1em;margin-top:1.8em}
h3{margin:1.6em 0 .5em;font-size:18px}
p{margin:.4em 0}
img{display:block;width:100%;object-fit:contain;max-height:380px}
.survey-original{margin:1.5em 0}
.survey-plates{display:flex;gap:16px;flex-wrap:wrap;margin:1em 0}
figure{margin:0;flex:1 1 260px;min-width:0}
figure img{height:195px;background:#f5f7f7}
figcaption,.survey-note,.survey-reference{font-size:13px;color:#435e58;margin-top:.5em}
.survey-opinion{margin:1.2em 0;padding-left:1em;border-left:3px solid #7f968e}
.survey-sign{margin-top:2em}
}
`;

export function standalone(host: HTMLElement) {
  const article = host.querySelector('article');
  if (!article || !article.querySelector('img') || article.querySelector('img:not([src^="data:image/jpeg;base64,"])')) throw Error();
  return new Blob(['<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    '<title>古建筑照片会勘记录</title><style>', printStyles, screenStyles, '</style><body>',
    article.outerHTML, '</body></html>'], {type:'text/html;charset=utf-8'});
}
