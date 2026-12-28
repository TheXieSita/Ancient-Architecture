import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {planStride}=require('../src/features/lingling/CelMotion.tsx');
const atlas=require('../src/features/lingling/cel.json');

test('灵灵在窄屏和跨页落点按固定步幅往返，每次在同一只脚落地时转身',()=>{
  for(const [height,span,home] of [[66,42,0],[85,171,64],[137,460,145],[164,350,241]]){
    for(const runFirst of [false,true]){
      let offset=home;
      let outbound=runFirst;
      for(let trip=0;trip<4;trip++){
        for(const back of [false,true]){
          const run=back ? !outbound : outbound;
          const {end,duration}=planStride(height,span,home,offset,back,run);
          const cycles=duration/(run?atlas.run.ms:atlas.walk.ms);
          expect(Number.isInteger(cycles)).toBe(true);
          expect(cycles).toBeGreaterThan(0);
          expect(cycles).toBeLessThanOrEqual(run?3:6);
          expect(end).toBeGreaterThanOrEqual(home-1e-6);
          expect(end).toBeLessThanOrEqual(span+1e-6);
          expect((end-offset)*(back?-1:1)).toBeCloseTo(height*(run ? .60 : .312)*cycles,6);
          offset=end;
        }
        outbound=!outbound;
      }
    }
  }
});
