import {expect, test} from 'vitest';
import {correspondence, calibrate} from '../src/features/desk/offline/featureAlignment.js';
import {crossView} from '../src/features/desk/offline/crossView.js';
import model from '../src/features/desk/offline/locatorModel.json';

// Generated fixtures with a translated foreground and a stationary background.
// The image matcher receives neither the translation nor the foreground extent.
const width=340,height=240;
const source=[102,75,172,141];
const relative=source.map((v,i)=>v/(i%2?height:width));

function frame(w:number,h:number,sample:(x:number,y:number)=>number):ImageData {
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=4*(x+y*w);
    data[p]=data[p+1]=data[p+2]=sample(x,y);
    data[p+3]=255;
  }
  return {width:w,height:h,data,colorSpace:'srgb'};
}

function pattern(x:number,y:number,seed:number) {
  return Math.round(127+45*Math.sin(.9*x+.72*y*seed)+45*Math.sin(1.2*x+.5*y+.055*y*x*seed)
    +32*Math.cos(.13*(x*x+y*y))*Math.sin(.77*y));
}
const detail=(x:number,y:number)=>pattern(Math.floor(x/4),Math.floor(y/4),5);
function scene(dx:number,dy:number,hide=false) {
  return frame(width,height,(x,y)=>{
    const u=x-dx,v=y-dy;
    if(u>=85&&u<190&&v>=55&&v<160){
      if(hide&&u>=source[0]&&u<source[2]&&v>=source[1]&&v<source[3])return 125;
      return detail(u,v);
    }
    return pattern(Math.floor(x/6),Math.floor(y/6),3);
  });
}

const before=scene(0,0);
const local=frame(source[2]-source[0],source[3]-source[1],(x,y)=>detail(x+source[0],y+source[1]));

test.each([[48,0],[38,-20],[60,30]])('背景不动，匹配平移了 %i、%i 的前景',(dx,dy)=>{
  const after=scene(dx,dy);
  const mapping=correspondence(before,after);
  expect(calibrate(mapping,relative,local,after,model).box).toBeUndefined();
  const result=crossView(mapping,relative,local,after,model);
  expect(result.reason).toBe('mutual');
  expect(result.support).toBeGreaterThanOrEqual(6);
  expect(result.anchors).toHaveLength(4);
  expect(result.box).toHaveLength(4);
  result.box!.forEach((value,i)=>{
    const expected=source[i]+(i%2?dy:dx);
    expect(Math.abs(value*(i%2?height:width)-expected)).toBeLessThan(5);
  });
});

test('保留相互印证的旧建议，遮挡或透明时拒绝',()=>{
  const after=scene(6,3);
  const mapping=correspondence(before,after);
  const agreed=calibrate(mapping,relative,local,after,model);
  expect(agreed.reason).toBe('both');
  expect(crossView(mapping,relative,local,after,model)).toEqual(agreed);
  const masked=scene(48,0,true);
  expect(crossView(correspondence(before,masked),relative,local,masked,model).box).toBeUndefined();
  after.data[3]=0;
  expect(crossView(correspondence(before,after),relative,local,after,model)).toEqual({reason:'alpha'});
});
