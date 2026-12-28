import {correspondence} from './featureAlignment.js';
import {crossView} from './crossView.js';
import model from './locatorModel.json';
import type {pairInputs} from './alignment';

self.addEventListener('message',({data}:MessageEvent<ReturnType<typeof pairInputs>>)=>{
  const {before,after,relative,local,search}=data;
  self.postMessage(crossView(correspondence(before,after),relative,local,search,model));
});
