import type {Report} from './SurveyReport';
import {itemEvidence} from './evidenceSources';

type Part = Report['parts'][number];

export function fieldChecklist(part: Part) {
  const history = part.evidence_history;
  const latest = history.find(v => v.version === part.version);
  const suggested = history.filter(v => v.retake?.trim() && v.version <= part.version)
    .sort((a,b) => b.version - a.version)[0];
  const issues = new Map<string,string>();
  const explained = new Set<string>();
  const add = (text: string, ref = '') => {
    const trimmed = text.trim();
    if (trimmed && !issues.has(trimmed)) issues.set(trimmed, ref);
  };
  const reference = (v: number, index: number) => 'V' + v + ' 图' + (index + 1) * 2;
  const plates = (latest?.images ?? part.images).map((source, i) => ({
    source, ref: latest ? reference(latest.version, i) : '初始选区',
  }));

  // The report can downgrade a saved "support" verdict. Never reconstruct that
  // decision solely from the historical item or attach an inherited opinion to a newer crop.
  for (const item of latest?.items ?? []) {
    const open = part.open.find(text => text.startsWith(item.id + ' · '));
    const note = latest?.review_notes?.[item.id] || item.review_note;
    if (!latest || (!open && !note && item.status !== '证据不足')) continue;
    const sources = itemEvidence(item, latest, history);
    const origin = item.carried_forward ? history.find(v => v.version === item.source_version) : latest;
    const refs: string[] = [];
    if (origin) for (const source of sources) {
      const ref = reference(origin.version, origin.images.indexOf(source));
      refs.push(ref);
      if (!plates.some(p => p.ref === ref)) plates.push({source, ref});
    }
    const detail = open ?? item.id + ' · ' + item.judgment;
    if (open) explained.add(open);
    add(note && !detail.includes(note) ? detail + '　' + note : detail,
      refs.length ? refs.join('、') : '图证未定位，请查原档');
  }
  for (const text of part.open) if (!explained.has(text)) add(text);
  for (const text of latest?.questions ?? []) add(text);
  for (const request of part.requests) add('未纳入判断 · ' + request.state + '　' + request.reason);
  return {
    plates, suggested,
    issues: Array.from(issues, ([text, ref]) => ({text, ref})),
  };
}

