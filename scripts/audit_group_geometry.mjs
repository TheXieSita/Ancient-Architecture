// Exploratory secondary analysis using frozen, pre-computed proposals only.
// Predictions never see the target annotation, the displayed part name or a trial answer.
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {strict as assert} from 'node:assert';
import {overlap} from '../frontend/src/features/desk/offline/locator.js';
import {guidedChoice} from '../frontend/src/features/desk/offline/groupGeometry.js';

const url=name=>new URL(name,import.meta.url);
const read=name=>JSON.parse(readFileSync(url(name),'utf8'));
const records=[];
function audit(dataset,start,target,rows,labels,perPage,dims) {
  for(let offset=0;offset<rows.length;offset+=perPage) {
    const samples=rows.slice(offset,offset+perPage);
    assert.equal(samples.length,perPage);
    samples.forEach((row,i)=>assert.equal(Number(row.id.split('-').at(-1)),offset+i+1));
    const group=samples.map((r,i)=>({box:labels[offset+i][start],
      options:r.ungated.map(x=>({box:x.box,score:x.rank}))}));
    samples.forEach((r,i)=>{
      const choice=guidedChoice(group,i,...dims);
      const correct=box=>r.expected&&box?Number(overlap(box,r.expected).toFixed(6)):null;
      const singles=r.reason==='ambiguous'&&r.options.length<2?[]:r.options;
      const options=choice?[choice,...singles]:singles;
      const primary=options[0];
      records.push({dataset,start,target,id:r.id,group:Math.floor(offset/perPage)+1,
        original:correct(singles[0]?.box),oldShown:!!singles.length,
        estimated:choice?.projection,chosen:choice?.box,support:choice?.support||0,
        guided:correct(choice?.box),first:correct(primary?.box),shown:!!primary});
    });
  }
}
const originals=read('../docs/locator-eval.json').trials,cases=read('locator_pairs.json').pairs;
const alternate=read('../docs/locator-transfer.json').trials,castle=read('locator_castle.json').pairs;
for(const start of ['wide','near']){
  audit('qinian',start,'cross',originals.filter(r=>r.id.startsWith(start+'-')),cases,7,[512,341]);
  audit('qinian',start,'old',originals.filter(r=>r.id.startsWith('other-'+start+'-')),cases,7,[512,288]);
}
for(const start of ['A','B']){
  for(const name of ['castle','courtyard','wide','flower']){
    audit('castle',start,name==='castle'?'cross':name,alternate.filter(r=>r.id.startsWith(name+'-'+start+'-')),
      castle,8,[512,name==='castle'?385:name==='wide'?341:342]);
  }
}
const stats={};
for(const group of ['qinian','castle','negative']){
  const batch=records.filter(r=>group==='negative'?r.target!=='cross':r.dataset===group&&r.target==='cross');
  const n=fn=>batch.filter(fn).length;
  stats[group]={total:batch.length,original:n(r=>r.original>=.5),originalShown:n(r=>r.oldShown),
    guided:n(r=>r.guided>=.5),suggestions:n(r=>r.support),shown:n(r=>r.shown),hits:n(r=>r.first>=.5),
    fixed:n(r=>r.first>=.5&&r.original<.5),lost:n(r=>r.first<.5&&r.original>=.5)};
}
const out='../docs/group-geometry.json';
if(process.argv[2]==='--init'){
  writeFileSync(fileURLToPath(url(out)),JSON.stringify({stats,records},null,2)+'\n',{flag:'wx'});
}else if(process.argv[2]!=='--inspect')assert.deepEqual(read(out),{stats,records});
console.log(JSON.stringify(stats,null,2));
