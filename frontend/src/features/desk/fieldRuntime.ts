// Constant source only. The CSP authorizes exactly this program. Never append user data.
export const fieldRuntime = String.raw`
(() => {
  const all = selector => Array.from(document.querySelectorAll(selector));
  const boxes = all('input[type=checkbox]');
  const notes = all('textarea, input[type=text]');
  const regions = all('section');
  const messages = all('.save-message');
  const message = text => messages.forEach(node => {node.textContent = text;});
  const snapshot = () => JSON.stringify([boxes.map(box => box.checked), notes.map(note => note.value)]);
  let baseline = snapshot();
  const protect = event => {
    event.preventDefault();
    event.returnValue = true;
  };
  const update = () => {
    const n = boxes.filter(box => box.checked).length;
    document.getElementById('progress').textContent = '已拍 ' + n + ' / ' + boxes.length;
    notes.forEach(note => { note.nextElementSibling.textContent = note.value; });
    regions.forEach(region => {
      const shots = Array.from(region.querySelectorAll('[data-shot]'));
      const files = shots.map(shot => shot.querySelector('input[type=text]').value.trim().toLowerCase());
      const missing = shots.some((shot, i) => shot.querySelector('input[type=checkbox]').checked !== Boolean(files[i]));
      const repeated = files[0] && files[0] === files[1];
      region.querySelector('.warning').textContent =
        (missing ? '拍摄勾选和照片编号不齐，请核对后交接。' : '') +
        (repeated ? '环境照与局部照编号相同，请核对原片。' : '');
    });
  };
  update();
  document.addEventListener('input', () => {
    update();
    const dirty = snapshot() !== baseline;
    if (dirty) window.addEventListener('beforeunload', protect);
    else window.removeEventListener('beforeunload', protect);
    message(dirty ? '有未另存的记录，离开前请保存副本。' : '');
  });
  document.getElementById('print').addEventListener('click', () => window.print());
  function download(content, ext, type) {
    const url = URL.createObjectURL(new Blob([content], {type}));
    const link = document.createElement('a');
    const photo = document.querySelector('article').dataset.photo.slice(0,12);
    const stamp = new Date().toISOString().slice(0,19).replace(/[-:]/g,'') + 'Z';
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), n => n.toString(16).padStart(2,'0')).join('');
    link.download = ['现场复拍记录', photo, stamp, code].join('-') + ext;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  document.getElementById('json').addEventListener('click', () => {
    const source = document.querySelector('article').dataset;
    const records = regions.map(region => ({
      region:Number(region.dataset.region), version:Number(region.dataset.version), evidence:region.dataset.evidence,
      shots:Array.from(region.querySelectorAll('[data-shot]'), shot => ({
        view:shot.dataset.shot, taken:shot.querySelector('input[type=checkbox]').checked,
        file:shot.querySelector('input[type=text]').value,
      })),
      notes:region.querySelector('textarea').value,
    }));
    const record = {schema:'gujian.field.v1', photo_id:source.photo, report_generated:Number(source.generated), records};
    try {
      download(JSON.stringify(record,null,2), '.json', 'application/json;charset=utf-8');
      message('请在对应报告内读取 JSON。要继续填写，请另存交接副本。');
    } catch {
      message('未能导出 JSON，请先保存交接副本。');
    }
  });
  function save() {
    try {
      update();
      const copy = document.documentElement.cloneNode(true);
      copy.querySelectorAll('.save-message').forEach(node => {node.textContent = '';});
      copy.querySelectorAll('input[type=checkbox]').forEach((box, i) => {box.defaultChecked = boxes[i].checked;});
      copy.querySelectorAll('textarea, input[type=text]').forEach((note, i) => {
        // HTML discards one initial LF when parsing textarea contents.
        const value = notes[i].value;
        note.defaultValue = note.tagName === 'TEXTAREA' && value.startsWith('\n') ? '\n' + value : value;
      });
      const html = '<!doctype html>' + copy.outerHTML;
      download(html, '.html', 'text/html;charset=utf-8');
      baseline = snapshot();
      window.removeEventListener('beforeunload', protect);
      message('请确认已下载副本。后续记录请从新副本继续。');
    } catch {
      message('未能保存，请打印或另存 PDF。');
    }
  }
  document.getElementById('save').addEventListener('click', save);
  document.getElementById('save-bottom').addEventListener('click', save);
})();
`.replace(/\r\n?/g, '\n');

