import {checkReceipt, MAX_HANDOFF_BYTES, type Receipt} from './fieldReceipt';
import type {Report} from './SurveyReport';

export const MAX_BATCH_FILES = 50;
export const MAX_BATCH_BYTES = 16 * 1024 * 1024;
type LocalFile = Pick<File, 'name' | 'size' | 'text'>;
export const shotId = (file: string) => file.trim().toLowerCase();

export function sameNumber(row: Receipt) {
  const a = shotId(row.shots[0].file);
  return !!a && a === shotId(row.shots[1].file);
}

function emptyCounts() {
  return {registered:0, missing:0, unchecked:0, unshot:0, same:0};
}

export function shotCounts(rows: Receipt[]) {
  const counts = emptyCounts();
  for (const row of rows) {
    if (sameNumber(row)) counts.same++;
    for (const shot of row.shots) {
      if (shot.taken) {
        if (shot.file.trim()) counts.registered++;
        else counts.missing++;
      } else if (shot.file.trim()) counts.unchecked++;
      else counts.unshot++;
    }
  }
  return counts;
}

export async function readReceiptFile(file: LocalFile, report: Report) {
  if (file.size > MAX_HANDOFF_BYTES) throw Error('记录超过 2 MiB，请确认选择的是无图 JSON。');
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw Error('无法读取记录。请选择从复拍单导出的无图 JSON。');
  }
  return checkReceipt(value, report);
}

type Entry = {name:string; index:number} & (
  | {kind:'accepted'; rows:Receipt[]; counts:ReturnType<typeof shotCounts>; overlaps:Map<string, number[]>}
  | {kind:'duplicate'; original:number}
  | {kind:'error'; message:string}
);

export type Batch = {
  entries:Entry[]; accepted:number; duplicates:number; failed:number;
  counts:ReturnType<typeof shotCounts>; shared:number;
};

export async function checkBatch(files: LocalFile[], report: Report, signal?: AbortSignal): Promise<Batch> {
  if (files.length > MAX_BATCH_FILES) throw Error('一次最多核对 ' + MAX_BATCH_FILES + ' 份，请分批选择。');
  if (files.reduce((size,f)=>size+f.size,0) > MAX_BATCH_BYTES) throw Error('文件合计超过 16 MiB，请分批选择。');
  const entries: Entry[] = [];
  const seen = new Map<string, number>();
  const ids = new Map<string, Set<number>>();
  const totals = emptyCounts();
  let failed = 0, duplicates = 0;
  // Read sequentially. Cancelling while File.text() is pending discards it and skips the rest.
  for (const file of files) {
    signal?.throwIfAborted();
    const index = entries.length + 1;
    const name = file.name;
    let rows: Receipt[];
    try {
      rows = await readReceiptFile(file, report);
    } catch (e) {
      signal?.throwIfAborted();
      entries.push({index, name, kind:'error', message:e instanceof Error ? e.message : '文件不可读。'});
      failed++;
      continue;
    }
    signal?.throwIfAborted();
    // Equality covers all validated fields. File names, JSON formatting, region order and
    // report regeneration time provide no evidence about the person who filled the form.
    const key = JSON.stringify([...rows].sort((a,b)=>a.region-b.region));
    const original = seen.get(key);
    if (original) {
      entries.push({index, name, kind:'duplicate', original});
      duplicates++;
      continue;
    }
    seen.set(key,index);
    const counts = shotCounts(rows);
    for (const field of Object.keys(totals) as (keyof typeof totals)[]) totals[field] += counts[field];
    entries.push({index, name, kind:'accepted', rows, counts, overlaps:new Map()});
    for (const row of rows) for (const shot of row.shots) {
      const id = shotId(shot.file);
      if (!id) continue;
      const owners = ids.get(id) ?? new Set<number>();
      owners.add(index);
      ids.set(id,owners);
    }
  }
  let shared = 0;
  for (const [id, owners] of ids) {
    if (owners.size < 2) continue;
    shared++;
    for (const index of owners) {
      const entry = entries[index-1];
      if (entry.kind === 'accepted') entry.overlaps.set(id,[...owners].filter(n=>n!==index));
    }
  }
  return {entries, accepted:seen.size, failed, duplicates, counts:totals, shared};
}
