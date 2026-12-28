type Observation={box:number[];options:{score:number;box:number[]}[]};
type Estimate={box:number[];support:number;projection:number[]};
export function guidedChoice(group:Observation[],current:number,width:number,height:number):Estimate|null;
