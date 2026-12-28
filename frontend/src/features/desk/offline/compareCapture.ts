import model from './pairModel.json';
import {describeFrame, compareFrames, pairMessage} from './pairQuality.js';

export function measureFrame(image:HTMLCanvasElement|HTMLImageElement) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('无法读取照片。');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,96,96);
  const rgba=ctx.getImageData(0,0,96,96).data;
  const gray=new Uint8Array(96*96);
  let transparent=false;
  for(let i=0;i<gray.length;i++) {
    gray[i]=Math.round(.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2]);
    if(rgba[4*i+3]!==255)transparent=true;
  }
  return describeFrame(gray,image.width,image.height,transparent);
}
export function comparison(prior:ReturnType<typeof measureFrame>,current:ReturnType<typeof measureFrame>) {
  const output=compareFrames(prior,current,model);
  return {...pairMessage(output),label:output.label,reason:output.reason??null,version:model.version};
}
export async function comparePreviews(first:string,last:string) {
  const values=await Promise.all([first,last].map(async url=>{
    if(!url.startsWith('data:image/jpeg;base64,'))throw Error('请选择当前任务裁剪。');
    const img=new Image();
    img.src=url;
    await img.decode();
    return measureFrame(img);
  }));
  return comparison(values[0],values[1]);
}
