import type {Report, ReportVersion} from './SurveyReport';
import type {Source} from './FollowupPanel';
import {itemEvidence} from './evidenceSources';

export const disclaimer = '本记录用于照片初勘与教学。文本核查不能代替对图。模型判断须由人工核实，不能据此认定病因、结构安全或制定施工方案。';
export const stamp = (seconds: number) => new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
export const photoTime = (report: Report) =>
  '原图首次登记　' + (report.photo_registered_at == null ? '未存档' : stamp(report.photo_registered_at)) + '。归档时间不代表拍摄时间。';
export const regionTime = (part: Report['parts'][number]) =>
  '选区首次保存　' + (part.region_saved_at == null ? '未存档' : stamp(part.region_saved_at));

export function coordinates(source: Source, compact = false) {
  const {box, pixels} = source;
  if (!pixels || !box) return '坐标未归档';
  return '像素框 [' + pixels.join(', ') + '] · 归一化框 [' +
    [box.left, box.top, box.right, box.bottom].map(n => compact ? n.toFixed(6) : String(n)).join(', ') + ']';
}

type Note = {text: string[]; references?: string[]; review?: string};

export function versionGroups(v: ReportVersion, history: ReportVersion[]): Note[] {
  const notes: Note[] = [];
  const line = (value: string) => notes.push({text:[value]});
  if (v.reason) line('复核缘由　' + v.reason);
  if (v.match) line('部位核对　' + v.match);
  for (const c of v.claims ?? []) line('看图员 · ' + c.id + ' · ' + c.kind + '　' + c.text);
  for (const c of v.items ?? []) {
    const source = c.carried_forward ? c.source_version : v.version;
    const origin = source ? 'V' + source : '历史判断';
    const text = c.carried_forward
      ? [c.id + ' · 沿用 ' + origin + '，本轮未复核。原判断为「' + c.judgment + '」']
      : ['复核员 · ' + c.id + ' · ' + c.kind + ' · ' + c.status + '　' + c.judgment,
        '依据　' + c.evidence + (c.reason ? '　理由　' + c.reason : '')];
    const images = itemEvidence(c, v, history);
    const references = images.length ? images.map(image =>
      c.id + ' 图证 · ' + origin + ' · 照片 ' + image.photo_id.slice(0, 12) +
      ' · 像素框 [' + image.pixels.join(', ') + ']'
    ) : [c.id + ' 图证 · 来源未能定位，请核对原始档案。'];
    const issue = v.review_notes?.[c.id] || c.review_note;
    const review = issue ? c.id + ' · 转人工复核　' + issue : undefined;
    notes.push({text, references, review});
  }
  if (v.retake) line('补拍建议　' + v.retake);
  for (const q of v.questions ?? []) line('仍待核实　' + q);
  return notes;
}

export function versionNotes(v: ReportVersion, history: ReportVersion[] = [v]) {
  return versionGroups(v, history).flatMap(group => [...(group.review ? [group.review] : []), ...group.text, ...group.references ?? []]);
}

function safe(value: string) {
  // Preserve third-party text literally. Never embed a model-provided image, HTML or link.
  return value.replace(/[\r\n\t]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/[\\`*_\[\]#!|]/g, '\\$&');
}

export function markdownReport(report: Report) {
  const lines = ['# 古建筑照片会勘记录', '', '生成于 ' + stamp(report.generated), '',
    photoTime(report), '', '原图 SHA-256 · ' + report.photo_id, '', '坐标依次为左、上、右、下，按照片显示方向计算。'];
  const describe = (s: Source) => lines.push('- 照片 SHA-256 · ' + safe(s.photo_id) + '　' + coordinates(s));
  const list = (title: string, items: string[]) => {
    lines.push('', '### ' + title, '', ...(items.length ? items.map(x => '- ' + safe(x)) : ['暂无记录。']));
  };
  for (const p of report.parts) {
    lines.push('', '## R-' + String(p.region).padStart(2,'0') + '　' + safe(p.name), '', regionTime(p), '');
    if (!p.version) {
      lines.push('待观察，尚无已完成的复核。', '');
      p.images.forEach(describe);
    }
    for (const v of p.evidence_history) {
      lines.push('', '### V' + v.version + '　' + safe(v.mode) + (v.created ? ' · ' + stamp(v.created) : ''), '');
      v.images.forEach(describe);
      lines.push(...versionNotes(v, p.evidence_history).map(x => '- ' + safe(x)));
    }
    for (const r of p.requests) {
      lines.push('', '未纳入判断 · ' + safe([r.state, r.match, r.reason].filter(Boolean).join('　')), '');
      r.images.forEach(describe);
    }
    list('有图像支持的发现', p.supported);
    list('待核实清单', p.open);
  }
  list('持续未知', report.unknowns);
  return lines.concat('', disclaimer, '', '记录人 __________　复核人 __________　日期 __________', '').join('\n');
}

