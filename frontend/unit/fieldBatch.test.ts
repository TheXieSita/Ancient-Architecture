import {expect, test, vi} from 'vitest';
import {checkBatch, MAX_BATCH_BYTES, MAX_BATCH_FILES, readReceiptFile} from '../src/features/desk/fieldBatch';
import {evidenceStamp, MAX_HANDOFF_BYTES} from '../src/features/desk/fieldReceipt';
import type {Report} from '../src/features/desk/SurveyReport';

const report:Report = {photo_id:'a'.repeat(64), generated:1000, unknowns:[], parts:[1,2].map(region=>({
  region, name:'柱身'+region, version:1, images:[], evidence_history:[], supported:[], open:[], requests:[],
}))};
function draft() {
  return {schema:'gujian.field.v1', photo_id:report.photo_id, report_generated:998,
    records:report.parts.map(p=>({
      region:p.region, version:p.version, evidence:evidenceStamp(p), notes:'',
      shots:[{view:'context', taken:true, file:'A'+p.region+'.jpg'}, {view:'detail',taken:false,file:''}],
    }))};
}
function file(input:unknown,name='test.json') {
  const json = typeof input === 'string' ? input : JSON.stringify(input);
  return {name, size:new TextEncoder().encode(json).length, text:vi.fn(async()=>json)};
}

test('同名文件按内容区分，选区顺序和报告再生成不影响判断',async()=>{
  const copy = draft();
  copy.report_generated++;
  copy.records.reverse();
  const different = draft();
  different.records[0].notes = '另一个机位';
  const result = await checkBatch([file(draft()),file(JSON.stringify(copy,null,2),'copy.json'),file(different)],report);
  expect(result).toMatchObject({accepted:2,duplicates:1,failed:0,shared:2,counts:{registered:4,unshot:4}});
  expect(result.entries[1]).toMatchObject({kind:'duplicate',original:1});
  expect(result.entries[2].kind).toBe('accepted');
});

test('已登记、缺编号、未勾选、待补拍各计一次',async()=>{
  const sample = draft();
  sample.records[0].shots[0].file='  ';
  sample.records[0].shots[1].file='B';
  const {counts} = await checkBatch([file(sample)],report);
  expect(counts).toEqual({registered:1,missing:1,unchecked:1,unshot:1,same:0});
});

test('选区内同号与跨记录同号单独提示，重复内容不再造成同号',async()=>{
  const a = draft(), b = draft();
  a.records[0].shots[1] = {view:'detail',taken:true,file:' a1.JPG '};
  b.records[1].shots[0].file='B2.jpg';
  const result = await checkBatch([file(a),file(a),file(b)],report);
  expect(result).toMatchObject({shared:1,duplicates:1,counts:{same:1,registered:5}});
  const [first,,last] = result.entries;
  expect(first.kind==='accepted' && first.overlaps.get('a1.jpg')).toEqual([3]);
  expect(last.kind==='accepted' && last.overlaps.get('a1.jpg')).toEqual([1]);
  expect((await checkBatch([file(a),file(a)],report)).shared).toBe(0);
});

test('主图、版本和待核摘要变动各自拒收，不影响后续有效文件',async()=>{
  const a=draft(), b=draft(), c=draft();
  a.photo_id='0'.repeat(64);
  b.records[0].version++;
  c.records[1].evidence='';
  const result=await checkBatch([file(a),file(b),file(c),file(draft())], report);
  expect(result).toMatchObject({accepted:1,failed:3,duplicates:0,counts:{registered:2}});
  expect(result.entries.map(item=>item.kind)).toEqual(['error','error','error','accepted']);
});

test('损坏、读取失败或单文件过大时继续检查其余文件',async()=>{
  const unreadable=file(draft());
  unreadable.text.mockRejectedValue(Error('private path'));
  const oversized={...file('no'),size:MAX_HANDOFF_BYTES+1};
  const result=await checkBatch([file('{bad'),unreadable,oversized,file(draft())],report);
  expect(result).toMatchObject({accepted:1,failed:3});
  expect(JSON.stringify(result)).not.toContain('private path');
  expect(oversized.text).not.toHaveBeenCalled();
  await expect(readReceiptFile(oversized,report)).rejects.toThrow(/2 MiB/);
});

test('超出数量或总大小时不读文件，边界值可通过',async()=>{
  const entry=file(draft());
  await expect(checkBatch(Array(MAX_BATCH_FILES+1).fill(entry),report)).rejects.toThrow(/最多/);
  const large={...entry,size:MAX_HANDOFF_BYTES};
  const atLimit=Array(MAX_BATCH_BYTES/MAX_HANDOFF_BYTES).fill(large);
  await expect(checkBatch([...atLimit,entry],report)).rejects.toThrow(/合计/);
  expect(entry.text).not.toHaveBeenCalled();
  expect((await checkBatch(atLimit,report)).failed).toBe(0);
  expect((await checkBatch(Array(MAX_BATCH_FILES).fill(entry),report)).entries).toHaveLength(MAX_BATCH_FILES);
});

test('取消后丢弃正在读取的结果，不再读取下一份',async()=>{
  const first=file(draft()), next=file(draft());
  const ctrl=new AbortController();
  const pending=checkBatch([first,next],report,ctrl.signal);
  ctrl.abort();
  await expect(pending).rejects.toMatchObject({name:'AbortError'});
  expect(next.text).not.toHaveBeenCalled();
});
