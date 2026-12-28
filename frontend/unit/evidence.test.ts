import {describe, expect, test, vi} from 'vitest';
import {boxStyle, pixelPoint, regionLabel, tooSmall} from '../src/lib/photo';
import {resolvePath} from '../src/features/cases/qinian/model';
import {itemEvidence} from '../src/features/desk/evidenceSources';
import {markdownReport, versionNotes} from '../src/features/desk/reportExport';

const rect = {left:10, top:20, width:80, height:40} as DOMRect;
const box = {left:0, top:0, right:.5, bottom:.25};

describe('原图坐标', () => {
  test('越界钳制，按像素网格取整', () => {
    expect(pixelPoint(-10, 80, rect, 4, 4)).toEqual({x:0, y:1});
    expect(pixelPoint(51, 31, rect, 4, 4)).toEqual({x:.5, y:.25});
    expect(boxStyle(box).height).toBe('25%');
    expect(regionLabel(2)).toBe('R-02');
  });
  test('两个像素可用，单像素拒绝', () => {
    expect(tooSmall(box, {width:4,height:8})).toBe(false);
    expect(tooSmall(box, {width:4,height:4})).toBe(true);
  });
});

test('原话路径只接受自有的字符串属性', () => {
  expect(resolvePath({calls:[{word:'原文'}]},'calls[0].word')).toBe('原文');
  expect(resolvePath({calls:[]},'calls[0].word')).toBe('');
  expect(resolvePath(Object.create({word:'继承'}),'word')).toBe('');
});

test('勘察导出保留来源、待核状态，避免模型文本变成外链', () => {
  const image = {photo_id:'a'.repeat(64), pixels:[10,20,30,40], box, crop:'/crop', original:'/original'};
  const v = {version:2, mode:'补图', images:[image], items:[{
    id:'F1', kind:'事实', status:'支持', carried_forward:true, source_version:1, judgment:'旧观察', evidence:'旧依据',
  }], claims:[{id:'H1', kind:'推测', text:'<img src="x">'}]};
  expect(versionNotes(v).join('')).toContain('沿用 V1');
  const md = markdownReport({photo_id:image.photo_id, generated:1, unknowns:['内部'], parts:[{
    region:1, name:'门', version:2, evidence_history:[v], requests:[], supported:[], open:['缺口'], images:[image],
  }]});
  for (const value of [image.photo_id, '10, 20, 30, 40', '复核人', '推测', '内部', '缺口','本轮未复核']) expect(md).toContain(value);
  expect(md).not.toContain('<img');
});

describe('单条意见的证据归属', () => {
  const original = {photo_id:'a'.repeat(64), pixels:[10,20,30,40], box, crop:'/crop', original:'/original'};
  const retake = {...original, photo_id:'b'.repeat(64), crop:'/other'};
  const v1 = {version:1, mode:'初勘', images:[original]};
  const v2 = {version:2, mode:'补图', images:[original,retake]};
  const item = {id:'F1', kind:'事实', status:'支持', judgment:'旧观察', evidence:'旧依据'};

  test('沿用项回到原版，旧照片编号与同轮补图不得互换', () => {
    const carried = {...item, carried_forward:true, source_version:1};
    expect(itemEvidence(carried,v2,[v1,v2])).toEqual([original]);
    const lines = versionNotes({...v2,items:[carried]}, [v1,v2]);
    expect(lines).toContain('F1 图证 · V1 · 照片 aaaaaaaaaaaa · 像素框 [10, 20, 30, 40]');
    expect(itemEvidence({...carried, evidence_sources:[retake]},v2,[v1,v2])).toEqual([]);
    expect(itemEvidence({...carried, source_version:2},v2,[v1,v2])).toEqual([]);
    expect(versionNotes({...v2,items:[carried]}, [v2]).join('')).toContain('来源未能定位');
  });

  test('同一轮任一引用不匹配就标记待核，不展示半组照片', () => {
    const latest = {...item,evidence_sources:[original,retake]};
    expect(itemEvidence(latest,v2,[v1,v2])).toEqual(v2.images);
    for (const mismatch of [{pixels:[11,20,30,40]}, {crop:'/different'}, {photo_id:'c'.repeat(64)}]) {
      const broken = {...item, evidence_sources:[original,{...retake, ...mismatch}]};
      expect(itemEvidence(broken,v2,[v1,v2])).toEqual([]);
      const text = versionNotes({...v2,items:[broken]}, [v1,v2]).join('');
      expect(text).toContain('来源未能定位');
      expect(text).not.toContain('照片 aaaaaaaaaaaa');
    }
  });
});

vi.stubGlobal('window', {});
vi.stubGlobal('location', {search:''});
vi.stubGlobal('history', {state:null});
test('会勘设置共享草稿，案例和协作中心分开', async () => {
  const {routeGroup,routeSection} = await import('../src/lib/router');
  expect(routeGroup('?settings=vision')).toBe(routeGroup('?photo=123'));
  expect(routeSection('?agents=1&photo=123')).toBe('agents');
  expect(routeGroup('?case=p&region=3')).toBe('case:p:3');
});
test('手册提问和否定句不触发操作，指代可定位', async () => {
  const {resolve} = await import('../src/features/lingling/guide');
  const cmd = {label:'定位斗拱', match:/斗拱/, run:vi.fn(), result:''};
  expect(resolve('别打开斗拱', [cmd], [])).toBeUndefined();
  expect(resolve('怎么定位斗拱？', [cmd], [])).toBeUndefined();
  expect(resolve('那你帮我找到它吧', [cmd], ['斗拱是什么'])).toBe(cmd);
  expect(cmd.run).not.toHaveBeenCalled();
});
