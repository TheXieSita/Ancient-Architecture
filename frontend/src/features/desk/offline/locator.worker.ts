import {locate, prepareSearch} from './locator.js';
import {guidedChoice} from './groupGeometry.js';
import model from './locatorModel.json';

type Input={
  original:ImageData; target:ImageData;
  group?:{raster:ImageData;box:number[]}[];current?:number;
};

self.addEventListener('message',(event:MessageEvent<Input>)=>{
  const {original,target,group,current}=event.data;
  const plane=prepareSearch(target);
  if(group && current!==undefined){
    const matches=group.map(({raster,box})=>({
      box,options:locate(prepareSearch(raster),plane,{...model,cutoff:0}).options,
    }));
    const choice=guidedChoice(matches,current,target.width,target.height);
    // The projected box is never returned as a visual hit. The user only sees a
    // measured candidate if both appearance and the other regions support it.
    self.postMessage(choice?{reason:'guided',boxes:[choice.box],support:choice.support}:
      {reason:'unsupported',boxes:[]});
    return;
  }
  const result=locate(prepareSearch(original),plane,model);
  // Ranking scores are internal relative evidence, never a probability of identity.
  self.postMessage({reason:result.reason,boxes:result.options.map(o=>o.box)});
});
