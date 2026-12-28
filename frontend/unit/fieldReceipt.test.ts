import {describe, expect, it} from 'vitest';
import {checkReceipt, evidenceStamp} from '../src/features/desk/fieldReceipt';
import type {Report} from '../src/features/desk/SurveyReport';

const id='a'.repeat(64);
function fixture(){
  const report:Report={photo_id:id,generated:1000,unknowns:[],parts:[{
    region:1,name:'门框',version:2,supported:[],open:['核对左侧裂纹'],requests:[],evidence_history:[],
    images:[{photo_id:id,box:{left:0,top:0,right:.25,bottom:.5},pixels:[0,0,120,240],original:'',crop:''}],
  }]};
  const record={region:1,version:2,evidence:evidenceStamp(report.parts[0]),notes:'<img>仅作文本',
    shots:[{view:'context',taken:true,file:'01.jpg'},{view:'detail',taken:false,file:''}]};
  return {report,receipt:{schema:'gujian.field.v1',photo_id:id,report_generated:980,records:[record]}};
}

describe('只读核对现场回执',()=>{
  it('允许报告重新生成，保留编号及仍未拍摄的部位',()=>{
    const {report,receipt}=fixture();
    const got=checkReceipt(receipt,report);
    expect(got[0].notes).toBe('<img>仅作文本');
    expect(got[0].shots).toEqual(receipt.records[0].shots);
    expect(got[0].shots).not.toBe(receipt.records[0].shots);
  });
  it('不接收其他照片和重复选区',()=>{
    const {report,receipt}=fixture();
    expect(()=>checkReceipt({...receipt,photo_id:'different'},report)).toThrow(/另一张/);
    report.parts.push({...report.parts[0],region:2});
    receipt.records.push(receipt.records[0]);
    expect(()=>checkReceipt(receipt,report)).toThrow(/重复/);
  });
  it('编号相同而版本、像素框或待核事项已变时不接收',()=>{
    const {report,receipt}=fixture();
    const part=report.parts[0];
    part.version=3;
    expect(()=>checkReceipt(receipt,report)).toThrow(/版本/);
    part.version=2;
    part.images[0].pixels[2]=121;
    expect(()=>checkReceipt(receipt,report)).toThrow(/图证/);
    part.images[0].pixels[2]=120;
    part.open.push('换角度核实');
    expect(()=>checkReceipt(receipt,report)).toThrow(/待核/);
  });
  it('同版变更现场问题、复核说明、拍摄建议或取景范围都会拒绝旧回执',()=>{
    const {report,receipt}=fixture();
    const part=report.parts[0];
    const version={version:2,mode:'初勘',images:part.images,retake:'拍正面',questions:['右侧可见吗？'],
      items:[{id:'F1',kind:'事实',status:'证据不足',judgment:'表面开裂',evidence:'左侧'}],
      review_notes:{F1:'仍待查'}};
    part.evidence_history=[version];
    receipt.records[0].evidence=evidenceStamp(part);
    part.images[0].crop='changed-temporary-url';
    expect(checkReceipt(receipt,report)).toHaveLength(1);
    for(const change of [{retake:'拍侧面'},{questions:['左侧可见吗？']},{review_notes:{F1:'已遮挡'}}]){
      part.evidence_history=[{...version,...change}];
      expect(()=>checkReceipt(receipt,report)).toThrow(/待核/);
    }
    part.evidence_history=[version];
    part.images[0].box.left=.01;
    expect(()=>checkReceipt(receipt,report)).toThrow(/图证/);
  });
  it('不读取未知协议或畸形数据',()=>{
    const {report,receipt}=fixture();
    for(const value of [null,[],{...receipt,schema:'v2'},{...receipt,records:['text']}])
      expect(()=>checkReceipt(value,report)).toThrow();
    const row=receipt.records[0];
    row.shots.reverse();
    expect(()=>checkReceipt(receipt,report)).toThrow(/拍摄类型/);
    row.shots.reverse();
    row.notes='长'.repeat(1201);
    expect(()=>checkReceipt(receipt,report)).toThrow(/长度/);
  });
});
