import {cropPhoto,openPhoto,issue,type Area,type Pixels} from './caseFiles';
const ids={
  near:'cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe',
  wide:'4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38',
};
export const hasExample=()=>!!document.getElementById('public-near');

export async function samplePhoto(key:keyof typeof ids) {
  const source=document.querySelector<HTMLTemplateElement>('#public-'+key)?.content.textContent;
  if(!source)throw Error('示例仅在空白任务首页提供。');
  const bytes=Uint8Array.from(atob(source),ch=>ch.charCodeAt(0));
  const photo=await openPhoto(new File([bytes],key+'.jpg',{type:'image/jpeg'}));
  if(photo.photo_id!==ids[key]){
    photo.bitmap.close();
    throw Error('示例照片校验失败。请使用原始副本。');
  }
  return photo;
}

// Published reference crops. Neither target coordinates nor matches enter the browser.
export async function sampleTask() {
  const photo=await samplePhoto('near');
  async function part(region:number,name:string,pixels:Pixels,question:string):Promise<Area> {
    const {crop}=await cropPhoto(photo,pixels);
    return {region,name,pixels,question,crop};
  }
  try {
    const areas=[
      await part(1,'祈年殿 · 上层竖匾',[1748,344,2247,775],'请在远景中找出竖匾，核对匾额与周围檐口的位置。'),
      await part(2,'祈年殿 · 正门上部',[1593,2018,2510,2456],'相邻门洞形状相近，请结合中轴线与两侧门洞判断。'),
      await part(3,'祈年殿 · 右门上方彩画',[2508,1735,3259,2117],'先单独找位，再试试参照其他选区，留意右门与中门的差别。'),
      await part(4,'祈年殿 · 左门上方彩画',[754,1729,1586,2109],'对照左侧柱头与正门位置，确认左右方向。'),
      await part(5,'祈年殿 · 正门上方彩画',[1489,1714,2612,2036],'比较中轴线和画幅边界，确认对应关系。'),
      await part(6,'祈年殿 · 左门上部',[816,2039,1458,2491],'请把左门和左侧廊柱一起核对。'),
      await part(7,'祈年殿 · 右门上部',[2617,2038,3212,2488],'请把右门和右侧廊柱一起核对。'),
      await part(8,'祈年殿 · 三扇门洞上缘',[739,2011,3261,2420],'数清三个门洞，核对是否遮挡。'),
    ];
    return {task:issue(photo,areas),photo};
  } catch(error) {photo.bitmap.close();throw error;}
}
