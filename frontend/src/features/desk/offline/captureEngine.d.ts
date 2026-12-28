type Metrics = {width:number; height:number; transparent:boolean; brightness:number; contrast:number;
  edge:number; dark_ratio:number; bright_ratio:number; detail_ratio:number};
type Model = {version:string; features:string[]; labels:string[]; mean:number[]; std:number[]; weights:number[][]};
type Parameters = { model:Model; minScore:number; minMargin:number; fields:Record<string,string>;
  hints:Record<string,[string,string]> };
export function captureFeatures(image:HTMLCanvasElement, side?:number): Metrics;
export function captureSample(image:HTMLCanvasElement, side?:number): {metrics:Metrics;gray:Float64Array;nx:number;ny:number};
export function captureInference(metrics:Metrics, data:Parameters): {
  label:string; title:string; advice:string; score:number; values:number[]|null; explain?:string;
};
