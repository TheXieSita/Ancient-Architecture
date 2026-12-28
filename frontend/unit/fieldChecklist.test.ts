import {expect, test} from 'vitest';
import {fieldChecklist} from '../src/features/desk/fieldChecklist';
import type {Report} from '../src/features/desk/SurveyReport';

const image = {
  photo_id:'a'.repeat(64), crop:'/a', original:'/first', pixels:[1,1,5,5],
  box:{left:.1, top:.1, right:.5, bottom:.5},
};
const extra = {...image,photo_id:'b'.repeat(64),crop:'/b'};
const carried = {
  id:'F1', status:'支持', kind:'事实', evidence:'旧图', judgment:'旧观察',
  carried_forward:true, source_version:1,
};
const initial = {version:1, mode:'初勘', images:[image], questions:['旧问题'], retake:'初勘建议'};
const current = {version:2, mode:'补图', images:[image,extra], questions:['本轮疑问'], items:[carried]};
const part: Report['parts'][number] = {
  region:2, name:'斗拱', version:2, images:current.images, open:['F1 · 需核对','本轮疑问'],
  supported:[], requests:[], evidence_history:[initial, current],
};

test('待核意见按原版找图，当前问题去重，优先最近建议', () => {
  const result = fieldChecklist(part);
  expect(result.issues).toEqual([{text:'F1 · 需核对',ref:'V1 图2'}, {text:'本轮疑问',ref:''}]);
  expect(result.plates.map(p=>p.ref)).toEqual(['V2 图2','V2 图4','V1 图2']);
  expect(result.suggested?.version).toBe(1);
  expect(fieldChecklist({...part,evidence_history:[{...current,retake:'补图建议'}, initial]}).suggested?.version).toBe(2);
});

test('来源不匹配不借用补图，矛盾提示不重复', () => {
  const suspect = {...current,items:[{...carried,evidence_sources:[extra]}],review_notes:{F1:'依据有矛盾'}};
  const result = fieldChecklist({...part,evidence_history:[initial,suspect]});
  expect(result.issues[0]).toEqual({text:'F1 · 需核对　依据有矛盾', ref:'图证未定位，请查原档'});
  expect(result.issues).toHaveLength(2);
  expect(result.plates).toHaveLength(2);
});

test('未初勘仅标选区，未完成申请不当成已复核', () => {
  const result = fieldChecklist({...part,version:0, open:[], images:[image],evidence_history:[],
    requests:[{state:'待核',reason:'希望看清柱脚',images:[]}]});
  expect(result.plates.map(p=>p.ref)).toEqual(['初始选区']);
  expect(result.suggested).toBeUndefined();
  expect(result.issues).toEqual([{text:'未纳入判断 · 待核　希望看清柱脚',ref:''}]);
});

test('最新问题不丢弃，保留未得到支持的原话并附送审图号', () => {
  const item = {...carried,carried_forward:false,status:'证据不足',judgment:'梁头疑似有缺口'};
  const result = fieldChecklist({...part,open:[],evidence_history:[initial,{...current,items:[item]}]});
  expect(result.issues).toEqual([
    {text:'F1 · 梁头疑似有缺口',ref:'V2 图2、V2 图4'},
    {text:'本轮疑问',ref:''},
  ]);
});

