'use strict';

// The two file formats have one object at the root and arrays of scalars below it.
// Track structural colons so repeated keys cannot shadow earlier values.
function readFlatObject(raw, keys) {
  let data;
  try { data = JSON.parse(raw); }
  catch { throw Error('JSON 格式错误'); }
  let quoted = false, fields = 0;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === '\\') i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ':') fields++;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      fields !== keys.length || Object.keys(data).length !== keys.length ||
      !keys.every(key => Object.hasOwn(data,key))) throw Error('文件字段多余、缺失或重复');
  return data;
}

function classroom(sheet) {
  const maxFiles = 100;
  const maxSummary = 128 * 1024;
  const maxNote = 160;
  const format = 'gujian-class-review-v1';
  const choices = ['Y','N','U'];
  const size = sheet.groups.reduce((n,g) => n + g.texts.length, 0);
  const numbers = (list,n) => Array.isArray(list) && list.length === n &&
    list.every(x => Number.isInteger(x) && x >= 0 && x <= maxFiles);
  const sum = list => list.reduce((n,value) => n + value,0);
  const pairs = n => n * (n-1) / 2;

  async function read(file,limit) {
    if (file.size > limit) throw Error('超过 '+(limit / 1024)+' KiB');
    try { return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }
    catch { throw Error('请用 UTF-8 编码的原始导出文件'); }
  }

  function parse(raw) {
    const input = readFlatObject(raw,['format','edition','answers']);
    if (input.format !== sheet.format || input.edition !== sheet.edition) {
      throw Error('题单版本不符');
    }
    const arr = input.answers;
    if (!Array.isArray(arr) || arr.length !== size ||
        !arr.every(key => key === null || choices.includes(key))) throw Error('题数或选项不符');
    if (!arr.some(Boolean)) throw Error('整份未答');
    return arr;
  }

  // Different learners can submit identical choices. Leave these files out by
  // default and let the teacher explicitly include them after checking context.
  async function append(previous, files) {
    if (!files.length || files.length + previous.length > maxFiles) {
      throw Error('一批最多读取 '+maxFiles+' 份文件，含暂不计入和无效文件。请分批复核。');
    }
    const rows = previous.slice();
    for (const file of files) {
      try {
        const answers = parse(await read(file,sheet.limit));
        const key = answers.map(x => x || '-').join('');
        const duplicate = rows.findIndex(row => row.key === key);
        rows.push({answers,key,duplicate,included:duplicate < 0,answered:answers.filter(Boolean).length});
      } catch (error) { rows.push({error:error.message}); }
    }
    return rows;
  }

  function tally(rows) {
    const accepted = rows.filter(r => r.included);
    const valid = rows.filter(r => !r.error).length;
    const complete = accepted.filter(r => r.answered === size).length;
    const repeated = accepted.length - new Set(accepted.map(r => r.key)).size;
    const counts = Array.from({length:size},() => [0,0,0]);
    for (const row of accepted) {
      row.answers.forEach((choice,i) => {
        if (choice !== null) counts[i][choices.indexOf(choice)]++;
      });
    }
    return {
      intake:[complete, accepted.length - complete, valid - accepted.length, rows.length - valid, repeated],
      counts
    };
  }

  // One unit of comparison is an unordered pair of files on one question.
  // A missing answer never creates agreement with another missing answer.
  function analyze({intake,counts}) {
    const [complete,partial,excluded,invalid,repeated] = intake;
    const total = complete + partial;
    const items = counts.map(votes => {
      const answered = sum(votes);
      return {votes, answered, missing:total-answered, possible:pairs(answered),
        matched:sum(votes.map(pairs)), split:votes.filter(Boolean).length > 1};
    });
    const add = fn => sum(items.map(fn));
    return {items, complete,partial,excluded,invalid,repeated,total,
      answered:add(r => r.answered), missing:add(r => r.missing),
      matched:add(r => r.matched), possible:add(r => r.possible),
      split:add(r => Number(r.split)), shared:add(r => Number(r.possible > 0))};
  }

  function validateNotes(notes) {
    const validPin = point => point === null || (Array.isArray(point) && point.length === 2 &&
      point.every(value => Number.isInteger(value) && value >= 0 && value <= 1000));
    if (!Array.isArray(notes) || notes.length !== size || !notes.every(row =>
      Array.isArray(row) && row.length === 3 && ['','pending','reviewed'].includes(row[0]) &&
      validPin(row[2]) &&
      typeof row[1] === 'string' && row[1].length <= maxNote &&
      !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(row[1]))) {
      throw Error('复核标记或说明格式不符，请用原始复核单');
    }
  }

  function serialize(snapshot, notes) {
    validateNotes(notes);
    return JSON.stringify({format,edition:sheet.edition,intake:snapshot.intake,
      counts:snapshot.counts,annotations:notes},null,2);
  }

  async function restore(file) {
    const raw = await read(file,maxSummary);
    const record = readFlatObject(raw,['format','edition','intake','counts','annotations']);
    if (record.format !== format || record.edition !== sheet.edition) throw Error('复核单版本不符');
    const {intake,counts,annotations} = record;
    if (!numbers(intake,5)) throw Error('答卷统计格式不符');
    const [complete,partial,excluded,invalid,repeated] = intake;
    const total = complete + partial;
    if (total < 1 || total + excluded + invalid > maxFiles || repeated >= total ||
        !Array.isArray(counts) || counts.length !== size ||
        !counts.every(list => numbers(list,3) && sum(list) >= complete && sum(list) <= total)) {
      throw Error('题数或计数不符');
    }
    const missing = size*total - sum(counts.map(sum));
    if (missing < partial || missing > partial*(size-1)) throw Error('未答数与部分答卷不符');
    validateNotes(annotations);
    return {snapshot:{intake,counts},annotations};
  }
  return {maxFiles, maxNote, size, append, tally, analyze, serialize, restore};
}
