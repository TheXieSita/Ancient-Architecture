import {expect, test} from 'vitest';
import {itemEvidence} from '../src/features/desk/evidenceSources';
import {fieldChecklist} from '../src/features/desk/fieldChecklist';
import type {Item, Source} from '../src/features/desk/FollowupPanel';
import {versionGroups} from '../src/features/desk/reportExport';

const original: Source = {
  photo_id:'a'.repeat(64), crop:'/old', original:'/first', pixels:[10,20,30,40],
  box:{left:.1, top:.2, right:.3, bottom:.4},
};
const second = {...original, photo_id:'b'.repeat(64), crop:'/new', original:'/second'};
const v1 = {version:1, mode:'初勘', images:[original]};
const v2 = {version:2, mode:'补图', images:[original, second]};
const v3 = {version:3, mode:'补图', images:[original, {...second, crop:'/later'}]};
const item: Item = {id:'H1', kind:'推测', status:'证据不足', judgment:'仍待核实', evidence:'尚不清楚'};
const carried = {...item, carried_forward:true, source_version:2};
const pointers = (images:Source[]) => images.map(({photo_id, crop, pixels}) => ({photo_id, crop, pixels}));

test('沿用项按来源版送审顺序定位原片和补拍，复拍单与图文报告采用同一顺序', () => {
  const opinion = {...carried, evidence_sources:pointers([second, original])};
  const latest = {...v3, items:[opinion]};
  const history = [v1, v2, latest];
  expect(itemEvidence(opinion, latest, history)).toEqual(v2.images);
  expect(versionGroups(latest, history)[0].references).toEqual([
    expect.stringContaining('V2 · 照片 aaaaaaaaaaaa'), expect.stringContaining('V2 · 照片 bbbbbbbbbbbb'),
  ]);
  const sheet = fieldChecklist({...latest, region:1, name:'匾额', evidence_history:history, open:[], supported:[], requests:[]});
  expect(sheet.issues[0].ref).toBe('V2 图2、V2 图4');
});

test.each([
  {name:'缺少补图', sources:[original]},
  {name:'只有补图', sources:[second]},
  {name:'重复原图', sources:[original, original]},
  {name:'多出引用', sources:[original, second, second]},
  {name:'显式空列表', sources:[]},
])('显式引用$name，整条意见转人工核档，不引用新一轮照片', ({sources}) => {
  const opinion = {...carried, evidence_sources:pointers(sources)};
  const latest = {...v3, items:[opinion]};
  const history = [v1, v2, latest];
  expect(itemEvidence(opinion, latest, history)).toEqual([]);
  expect(versionGroups(latest, history)[0].references).toEqual(['H1 图证 · 来源未能定位，请核对原始档案。']);
  const sheet = fieldChecklist({...latest, region:1, name:'匾额', evidence_history:history, open:[], supported:[], requests:[]});
  expect(sheet.issues[0].ref).toBe('图证未定位，请查原档');
  expect(sheet.plates.map(p=>p.ref)).toEqual(['V3 图2', 'V3 图4']);
});

test('引用内存在损坏条目时提示核档，旧档缺省引用时仍定位完整来源版', () => {
  const broken: Item = JSON.parse(JSON.stringify({...item, evidence_sources:[original, null]}));
  expect(itemEvidence(broken, v2, [v1, v2])).toEqual([]);
  expect(itemEvidence(carried, v3, [v1, v2, v3])).toEqual(v2.images);
  expect(itemEvidence({...carried, source_version:1}, v3, [v1, v2, v3])).toEqual(v1.images);
});

test('纠正选区时可对照同一张照片的两次裁剪', () => {
  const corrected = {...original, crop:'/corrected'};
  const version = {...v2, mode:'观察纠正', images:[original, corrected]};
  const opinion = {...item, evidence_sources:pointers(version.images)};
  expect(itemEvidence(opinion, version, [v1, version])).toEqual(version.images);
});

test('来源版本的图组本身不完整或重复，即使引用与图组一致也不能定位', () => {
  for (const images of [[original], [original, {...original}], [original, {...second, crop:''}], [original, {...second, photo_id:''}]]) {
    const broken = {...v2, images};
    expect(itemEvidence({...item, evidence_sources:pointers(images)}, broken, [v1, broken])).toEqual([]);
    expect(itemEvidence(carried, v3, [v1, broken, v3])).toEqual([]);
  }
});
