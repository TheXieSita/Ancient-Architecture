import {calibrate,correspondence} from './featureAlignment.js';
import model from './locatorModel.json';

type Input={before:ImageData; after:ImageData; relative:number[]; local:ImageData; search:ImageData};

self.addEventListener('message',({data}:MessageEvent<Input>)=>{
  const {before,after,relative,local,search}=data;
  self.postMessage(calibrate(correspondence(before,after),relative,local,search,model));
});
