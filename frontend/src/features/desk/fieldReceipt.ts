import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';
import type {Report} from './SurveyReport';
import {fieldChecklist} from './fieldChecklist';

type Part = Report['parts'][number];
export const MAX_HANDOFF_BYTES = 2 * 1024 * 1024;

// Binds the checklist to the reviewed images, boxes and pending tasks. Not a user signature.
export function evidenceStamp(part: Part) {
  // Hash the same content the operator sees, including inherited references and the latest advice.
  // Deliberately exclude transient document URLs and the report generation time.
  const sourceId = (s: Part['images'][number]) => [s.photo_id, s.pixels,
    s.box && [s.box.left, s.box.top, s.box.right, s.box.bottom]];
  const versions = part.evidence_history.map(v => [v.version, v.images.map(sourceId)]);
  const {issues, plates, suggested} = fieldChecklist(part);
  const data = JSON.stringify([part.region, part.version, part.name, part.images.map(sourceId), versions,
    part.open, part.requests.map(r => [r.state, r.reason]), issues, plates.map(p => [p.ref, sourceId(p.source)]),
    suggested && [suggested.version, suggested.retake]]);
  return bytesToHex(sha256(new TextEncoder().encode(data)));
}

export type Shot = {view: 'context' | 'detail'; taken: boolean; file: string};
export type Receipt = {region: number; notes: string; shots: Shot[]};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, size: number) {
  if (typeof value !== 'string' || value.length > size) throw Error('现场记录格式或长度不符。');
  return value;
}

function readShot(item: unknown, i: number): Shot {
  const view = i === 0 ? 'context' : 'detail';
  if (!isObject(item) || item.view !== view || typeof item.taken !== 'boolean')
    throw Error('缺少环境或局部照片记录，或拍摄类型不匹配。');
  return {view, taken: item.taken, file: text(item.file, 120)};
}

export function checkReceipt(input: unknown, report: Report): Receipt[] {
  if (!isObject(input) || input.schema !== 'gujian.field.v1' || !Array.isArray(input.records) ||
    typeof input.report_generated !== 'number' || !Number.isFinite(input.report_generated))
    throw Error('请选择由现场复拍单导出的无图 JSON。');
  if (input.photo_id !== report.photo_id) throw Error('这份记录属于另一张主照片，请切换到对应照片。');
  const parts = new Map(report.parts.map(p => [p.region, p]));
  if (!parts.size || parts.size !== input.records.length) throw Error('选区列表已有变化，请对照原交接副本。');
  return input.records.map((item: unknown) => {
    if (!isObject(item) || typeof item.region !== 'number' || !Number.isSafeInteger(item.region)) throw Error('选区编号无效。');
    const part = parts.get(item.region);
    if (!part) throw Error('选区已变更或编号重复，请对照原交接副本。');
    parts.delete(part.region);
    if (part.version !== item.version || item.evidence !== evidenceStamp(part))
      throw Error('选区版本、图证或待核事项已变化，请查看原交接副本，重新导出复拍单。');
    if (!Array.isArray(item.shots) || item.shots.length !== 2) throw Error('请保留两种拍摄记录。');
    return {region: part.region, notes: text(item.notes,1200), shots:item.shots.map(readShot)};
  });
}
