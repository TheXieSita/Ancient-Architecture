import {useEffect, useRef, useState} from 'react';
import {checkBatch, MAX_BATCH_FILES, readReceiptFile, sameNumber, shotCounts, shotId, type Batch} from './fieldBatch';
import type {Receipt} from './fieldReceipt';
import type {Report} from './SurveyReport';
import {revealRecord} from './reveal';
import './fieldReturn.css';

function reveal(region: number) {
  const part = document.querySelector<HTMLDetailsElement>('#case-report [data-part="' + region + '"]');
  if (part) {
    part.open = true;
    part.querySelector('summary')?.focus({preventScroll:true});
    revealRecord(part);
  }
}

function Records({report, rows, overlaps}: {report:Report; rows:Receipt[]; overlaps?:Map<string,number[]>}) {
  const names = new Map(report.parts.map(p=>[p.region,p.name]));
  return <>{rows.map(r => <section key={r.region}>
    <button type="button" className="small" onClick={()=>reveal(r.region)}>
      对照 R-{String(r.region).padStart(2,'0')} · {names.get(r.region)}
    </button>
    {r.shots.map(s=>{
      const others = overlaps?.get(shotId(s.file));
      return <p key={s.view}>
        <b>{s.view === 'context' ? '环境定位' : '局部细节'}</b>
        {s.taken ? s.file.trim() ? '　已登记　' : '　已勾选，缺编号' : s.file.trim() ? '　有编号，未勾选　' : '　待补拍'}
        <bdi>{s.file}</bdi>
        {others && <span className="field-caution">与第 {others.join('、')} 份同号，请核对原片。</span>}
      </p>;
    })}
    {sameNumber(r) && <p className="field-caution">同一选区的环境照与局部照同号，请核对原片。</p>}
    {r.notes && <p className="field-memo"><b>现场记录　</b>{r.notes}</p>}
  </section>)}</>;
}

function Totals({counts}: {counts:Batch['counts']}) {
  const {registered, missing, unchecked, unshot, same} = counts;
  return <span className="field-totals">
    <span>已登记 {registered} / {registered+missing+unchecked+unshot}</span>
    <span>缺编号 {missing}</span><span>未勾选 {unchecked}</span><span>待补拍 {unshot}</span>
    {same > 0 && <span className="field-caution">选区内同号 {same} 处</span>}
  </span>;
}

function FileResult({entry, report}: {entry:Batch['entries'][number]; report:Report}) {
  const [expanded, expand] = useState(false);
  const title = <bdi>第 {entry.index} 份　{entry.name}</bdi>;
  if (entry.kind === 'error') return <div className="field-file">
    {title}<span className="field-caution">未通过核对　{entry.message}</span>
  </div>;
  if (entry.kind === 'duplicate') return <div className="field-file">
    {title}<span className="field-caution">内容与第 {entry.original} 份相同，未重复累计。</span>
  </div>;
  return <details className="field-file" onToggle={e=>expand(e.currentTarget.open)}>
    <summary>{title}<Totals counts={entry.counts}/>
      {entry.overlaps.size > 0 && <span className="field-caution">与其他记录同号 {entry.overlaps.size} 个，展开核对。</span>}
    </summary>
    {expanded && <Records report={report} rows={entry.rows} overlaps={entry.overlaps}/>}
  </details>;
}

export function FieldReturn({report}: {report: Report}) {
  const [rows, show] = useState<Receipt[]>([]);
  const [error, fail] = useState('');
  const [batch, setBatch] = useState<Batch>();
  const [batchError, setBatchError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {generation.current++; request.current?.abort();}, []);

  async function load(file?: File) {
    if (!file) return;
    const current = ++generation.current;
    show([]); fail('');
    try {
      const data = await readReceiptFile(file, report);
      if (generation.current === current) show(data);
    } catch (e) {
      if (generation.current === current) fail(e instanceof Error ? e.message : '文件不可读。');
    }
  }

  function clearBatch() {
    request.current?.abort();
    request.current = null;
    setBatch(undefined);
    setBatchError('');
    setBusy(false);
  }

  async function loadBatch(files: File[]) {
    if (!files.length) return;
    clearBatch();
    const ctrl = request.current = new AbortController();
    setBusy(true);
    try {
      const result = await checkBatch(files,report,ctrl.signal);
      if (!ctrl.signal.aborted) setBatch(result);
    } catch (e) {
      if (!ctrl.signal.aborted) setBatchError(e instanceof Error ? e.message : '无法读取本批记录。');
    } finally {
      if (request.current === ctrl) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  const complete = shotCounts(rows).registered;
  return <>
    <details className="field-return">
      <summary>核对现场复拍记录{rows.length ? ' · 已登记 ' + complete + ' / ' + rows.length*2 : ''}</summary>
      <p>选择复拍单导出的无图 JSON，对照此报告的主照片、选区版本与待核事项。只在本页读取，不上传、不改档。</p>
      <div className="row">
        <label>读取复拍记录
          <input type="file" accept="application/json,.json" onChange={e=>{
            void load(e.currentTarget.files?.[0]); e.currentTarget.value='';
          }}/>
        </label>
        {rows.length > 0 && <button type="button" className="small" onClick={()=>show([])}>
          {batch || busy ? '清除单份记录' : '清除本页记录'}
        </button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {rows.length > 0 && <p role="status">记录与本报告对应。编号仅作索引，仍需拿到原片核对。待补登记 {rows.length*2-complete} 项。</p>}
      <Records report={report} rows={rows}/>
    </details>
    <details className="field-batch">
      <summary>批量核对{batch && ' · 计入 '+batch.accepted+' / '+batch.entries.length+' 份'}</summary>
      <p>选择同一报告的多份无图 JSON。最多 {MAX_BATCH_FILES} 份，每份不超过 2 MiB，合计不超过 16 MiB。</p>
      <p>仅在本页核对，不上传、不存档。重新选择会替换本批，单份记录另计。</p>
      <div className="row">
        <label>批量读取无图 JSON
          <input type="file" multiple accept="application/json,.json" onChange={e=>{
            void loadBatch(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value='';
          }}/>
        </label>
        {(busy || batch || batchError) && <button type="button" className="small" onClick={clearBatch}>
          {busy ? '取消读取' : '清除本批记录'}
        </button>}
      </div>
      {busy && <p role="status">正在逐份核对…</p>}
      {batchError && <p role="alert">{batchError}</p>}
      {batch && <>
        <div className="field-statistics" role="status">
          <b>计入 {batch.accepted} 份　内容相同 {batch.duplicates} 份　未通过 {batch.failed} 份</b>
          <Totals counts={batch.counts}/>
          {batch.shared > 0 && <span className="field-caution">跨记录同号 {batch.shared} 个，请核对原片。</span>}
        </div>
        <p>相同登记内容只计一次，不能据此判断填写人。已登记按勾选且有编号的项目统计，同号仍计入，不代表原片数量。</p>
        {batch.entries.map(entry=><FileResult key={entry.index} entry={entry} report={report}/>)}
      </>}
    </details>
  </>;
}
