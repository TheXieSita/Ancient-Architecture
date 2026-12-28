type PairSet={a:unknown;b:unknown;pairs:unknown[]};
export type Alignment={reason:string;box?:number[];support?:number;anchors?:number[][]};
export const ALIGN_SIDE:number;
export function correspondence(before:ImageData,after:ImageData):PairSet;
export function calibrate(pair:PairSet,relative:number[],local:ImageData,search:ImageData,model:object):Alignment;
