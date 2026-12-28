type Frame = {cells:Float64Array; width:number; height:number; transparent:boolean; mean:number;
  contrast:number; black:number; white:number; grain:number; edge:number; ratio:number; texture:number};
type PairModel = {weights:number[][]; scale:number[]; labels:string[]};
export type PairOutput = {label:string; reason?:string; score?:number; observations:{
  light:number; detail:number; layout:number; lines:number;
}};
export function describeFrame(gray:Uint8Array,width:number,height:number,transparent?:boolean): Frame;
export function pairVector(a:Frame,b:Frame):number[];
export function compareFrames(a:Frame,b:Frame,model:PairModel):PairOutput;
export function pairMessage(output:PairOutput):{title:string;note:string};
