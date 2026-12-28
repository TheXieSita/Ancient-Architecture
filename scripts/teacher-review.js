'use strict';

const el = id => document.getElementById(id);
const sheet = JSON.parse(el('sheet').textContent);
const model = classroom(sheet);
const questions = sheet.groups.flatMap((g,image) => g.texts.map((text,i) => ({image,i,text})));
const two = n => String(n).padStart(2,'0');
const blank = () => questions.map(() => ['','',null]);
const names = {'':'未标记', pending:'待核', reviewed:'已阅'};
const create = (tag,text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
let rows = [], notes = blank(), totals = model.tally(rows), stats = model.analyze(totals);
let active = 0, imageShown = -1, group = 'all', visible = [];
let restored = false, dirty = false, loading = false, needsReview = false;

// Matching choices do not identify a learner. Show both the original and
// every matching file, then require a teacher decision before reporting.
function matchingGroups() {
  const groups = new Map();
  rows.forEach((row,i) => {
    if (!(row.duplicate >= 0)) return;
    if (!groups.has(row.duplicate)) groups.set(row.duplicate,[row.duplicate]);
    groups.get(row.duplicate).push(i);
  });
  el('same-warning').hidden = groups.size === 0;
  el('same-count').textContent = '发现 '+groups.size+' 组答案相同';
  el('same-groups').replaceChildren(...Array.from(groups.values(), indices => {
    const labels = indices.map(i => two(i+1)).join('、');
    return create('li','第 '+labels+' 份　·　各答 '+rows[indices[0]].answered+' 题');
  }));
}
el('memo').maxLength = model.maxNote;

function say(text,error = false) {
  if (el('message').textContent !== text) el('message').textContent = text;
  el('message').toggleAttribute('data-error',error);
}

function changed() {
  dirty = true;
  say('本页不自动保存。离开前请保存复核单。');
}

function updateFigures() {
  const hasData = stats.total > 0;
  el('intro').hidden = hasData;
  document.querySelector('main').hidden = needsReview;
  el('review').hidden = !hasData || needsReview;
  document.querySelector('.stats').hidden = needsReview;
  el('intake').hidden = needsReview;
  el('included-count').textContent = hasData ? (needsReview?'准备计入 ':'已计入 ')+stats.total+' 份' : '';
  el('check-done').classList.toggle('primary',needsReview);
  el('check-done').textContent = needsReview ? '确认勾选并汇总' : '返回题目';
  el('results').hidden = !hasData && !rows.length;
  el('resume').hidden = hasData;
  el('add').hidden = !hasData || restored || needsReview;
  el('save').hidden = !hasData || needsReview;
  el('check').hidden = restored;
  el('restart').hidden = !hasData && !rows.length;
  el('print').disabled = !hasData || needsReview;
  el('total').textContent = '计入 '+stats.total+' 份答卷';
  el('progress').textContent = '完整 '+stats.complete+' 份，部分 '+stats.partial+' 份';
  el('split').textContent = stats.split+' 题有分歧';
  el('shared').textContent = stats.shared+' 题至少两份作答';
  el('agreement').textContent = stats.possible ?
    '同选率 '+(100*stats.matched/stats.possible).toFixed(1)+'%' : '同选率待比较';
  el('pairs').textContent = stats.possible ?
    '同选 '+stats.matched+' / 共同作答 '+stats.possible+' 对' : '还没有两份答卷答过同一道题';
  const info = [
    restored ? '已读取复核单，仅含汇总和说明。' : '',
    stats.excluded ? '暂不计入 '+stats.excluded+' 份。' : '',
    stats.invalid ? '无效 '+stats.invalid+' 份。' : '',
    stats.repeated ? '计入的答卷中有 '+stats.repeated+' 份与其他答卷完全相同。' : '',
    !restored && (stats.excluded || stats.invalid) ? '点「核对答卷」查看原因。' : '',
    '共 '+stats.answered+' 项已答，'+stats.missing+' 项未答。按文件计数，无法确认独立人数。'
  ];
  el('intake').classList.toggle('warning',Boolean(stats.excluded || stats.invalid || stats.repeated));
  el('intake').textContent = info.join('');
}

function ledger(open) {
  el('ledger').hidden = !open;
  el('check').setAttribute('aria-expanded',String(open));
  el('check').querySelector('span').textContent = open ? '收起清单' : '核对答卷';
}

function renderFiles() {
  matchingGroups();
  el('files-read').replaceChildren(...rows.map((row,i) => {
    const label = create('label'), box = create('input');
    box.type = 'checkbox';
    box.checked = !!row.included;
    box.disabled = !!row.error;
    label.append(box,create('strong','第 '+two(i+1)+' 份'));
    if (row.error) {
      label.className = 'issue';
      label.append(create('span',row.error));
    } else {
      label.append(create('small','已答 '+row.answered+' / '+model.size));
      if (row.duplicate >= 0) {
        label.className = 'same';
        label.append(create('span','选择同第 '+two(row.duplicate+1)+' 份'));
      }
      box.onchange = () => {
        if (loading || (stats.total === 1 && row.included)) {
          box.checked = row.included;
          if (!loading) say('至少保留一份答卷。如要换班，请点「另开一批」。',true);
          return;
        }
        if (!confirmSetChange()) { box.checked = row.included; return; }
        row.included = box.checked;
        recount(false);
        say(needsReview ? '已调整。请确认勾选后再汇总。' : '已按勾选重算。离开前请保存复核单。');
      };
    }
    return label;
  }));
}

function confirmSetChange() {
  return !notes.some(([state]) => state === 'reviewed') ||
    confirm('改变计入的答卷后，已阅题将改为待核，文字说明会保留。继续吗？');
}

function recount(first) {
  notes.forEach(n => { if (n[0] === 'reviewed') n[0] = 'pending'; });
  totals = model.tally(rows);
  stats = model.analyze(totals);
  updateFigures();
  if (first) {
    group = stats.split ? 'split' : 'all';
    active = stats.items.findIndex(r => stats.split ? r.split : r.answered > 0);
    if (active < 0) active = 0;
  }
  show();
  dirty = stats.total > 0;
}

function options() {
  const filters = [
    ['split','有分歧',r => r.split],
    ['doubt','含存疑',r => r.votes[2] > 0],
    ['missing','含未答',r => r.missing > 0],
    ['pending','待核',(_,i) => notes[i][0] === 'pending'],
    ['all','全部',() => true]
  ];
  const entries = filters.map(([key,label,test]) => {
    const ids = stats.items.flatMap((item,i) => test(item,i) ? [i] : []);
    const option = new Option(label+'　'+ids.length+' 题',key);
    option.disabled = ids.length === 0;
    return {key,ids,option};
  });
  el('filter').replaceChildren(...entries.map(e => e.option));
  let entry = entries.find(e => e.key === group);
  if (!entry.ids.length) {
    group = 'all';
    entry = entries.at(-1);
  }
  visible = entry.ids;
  el('filter').value = group;
  if (!visible.includes(active)) active = visible[0];
  el('jump').replaceChildren(...visible.map(i =>
    new Option('题 '+two(i+1)+'　图 '+two(questions[i].image+1),String(i))));
  el('jump').value = String(active);
}

const pictures = sheet.groups.map((g,i) => {
  const button = create('button'), img = create('img');
  img.src = g.src;
  img.alt = '';
  button.append(img,create('span',two(i+1)));
  button.setAttribute('aria-label','查看图 '+two(i+1));
  button.onclick = () => {
    group = 'all';
    active = questions.findIndex(q => q.image === i);
    show();
  };
  el('strip').append(button);
  return button;
});

function revealPhoto() {
  const strip = el('strip'), button = pictures[imageShown];
  if (!button) return;
  const start = button.offsetLeft, end = start + button.offsetWidth;
  if (start < strip.scrollLeft) strip.scrollLeft = start;
  else if (end > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = end - strip.clientWidth;
}

function show() {
  options();
  const question = questions[active], g = question.image, row = stats.items[active];
  const imageLabel = '图 '+two(g+1);
  if (imageShown !== g) {
    imageShown = g;
    el('picture').src = sheet.groups[g].src;
    el('picture').alt = imageLabel+' 的原始核图局部';
    pictures.forEach((tab,index) => tab.setAttribute('aria-current',String(index === g)));
    revealPhoto();
  }
  el('caption').textContent = stats.total ? '切图查看全部原句，并清除筛选。' :
    imageLabel+' 的第一句　'+question.text;
  el('question').textContent = imageLabel+'　/　第 '+two(active+1)+' 题';
  el('label').textContent = row.split ? '有分歧' : row.possible ? '选择相同' :
    row.answered ? '仅一份作答' : '尚无作答';
  el('claim').textContent = question.text;
  [...row.votes,row.missing].forEach((n,i) => {
    el('votes').children[i].querySelector('b').textContent = String(n);
    el('chart').children[i].style.width = (100*n/(stats.total || 1))+'%';
  });
  el('overlap').textContent = row.answered+' / '+stats.total+' 份已答。'+(row.possible ?
    '两两比较，'+row.possible+' 对中有 '+row.matched+' 对选择相同。' :
    '至少需要两份作答才能比较。');
  el('state').value = notes[active][0];
  el('memo').value = notes[active][1];
  el('length').textContent = notes[active][1].length+' / '+model.maxNote;
  showPin();
  const index = visible.indexOf(active);
  el('position').textContent = '第 '+(index+1)+' / '+visible.length+' 题';
  el('prev').disabled = index === 0;
  el('next').disabled = index === visible.length-1;
}

function navigate(index) {
  if (index === undefined) return;
  const focused = document.activeElement;
  active = index;
  show();
  if (focused.disabled) el('claim').focus({preventScroll:true});
  if (matchMedia('(max-width:730px)').matches) el('enlarge').scrollIntoView({block:'start'});
}

el('filter').onchange = event => {
  group = event.target.value;
  active = -1;
  show();
};
el('jump').onchange = event => navigate(Number(event.target.value));
el('next').onclick = () => navigate(visible[visible.indexOf(active)+1]);
el('prev').onclick = () => navigate(visible[visible.indexOf(active)-1]);
el('memo').oninput = event => {
  notes[active][1] = event.target.value;
  el('length').textContent = notes[active][1].length+' / '+model.maxNote;
  changed();
};
el('state').onchange = event => {
  notes[active][0] = event.target.value;
  const leftQueue = group === 'pending' && event.target.value !== 'pending';
  if (leftQueue) group = 'all';
  show();
  changed();
  if (leftQueue) say('本题已离开待核列表，当前显示全部题目。请保存复核单。');
};
el('check').onclick = () => ledger(el('ledger').hidden);
el('check-done').onclick = () => {
  if (needsReview) {
    needsReview = false;
    updateFigures();
    say('按勾选计入 '+stats.total+' 份。仍可在「核对答卷」中调整。');
  }
  ledger(false);
  el('check').focus();
};

async function load(kind,input) {
  const files = Array.from(input.files);
  input.value = '';
  if (!files.length || loading) return;
  const mainControls = ['start','add','resume','restart','save','print'];
  const trigger = document.activeElement;
  loading = true;
  document.querySelector('main').inert = true;
  el('results').inert = true;
  for (const id of mainControls) el(id).disabled = true;
  say('正在本机读取文件…');
  try {
    if (kind === 'summary') {
      const result = await model.restore(files[0]);
      totals = result.snapshot;
      stats = model.analyze(totals);
      notes = result.annotations;
      rows = [];
      restored = true;
      dirty = false;
      renderFiles();
      ledger(false);
      updateFigures();
      group = notes.some(n => n[0] === 'pending') ? 'pending' : stats.split ? 'split' : 'all';
      active = -1;
      show();
      say('已继续复核。可补充说明，无法从汇总还原逐份答卷。');
    } else {
      const previousCount = stats.total;
      const updated = await model.append(rows,files);
      const intake = updated.slice(rows.length);
      const accepted = intake.filter(r => r.included).length;
      if (accepted && !confirmSetChange()) { say('已取消，原答卷和说明均保留。'); return; }
      rows = updated;
      needsReview = intake.some(row => row.duplicate >= 0);
      renderFiles();
      if (accepted) recount(!previousCount);
      else {
        totals = model.tally(rows);
        stats = model.analyze(totals);
        updateFigures();
        dirty = stats.total > 0;
      }
      const issue = intake.some(r => !!r.error);
      ledger(needsReview || !stats.total);
      if (needsReview) say('同选答卷需要核对。未确认前不显示汇总，也不保存或打印。');
      else say('读取 '+files.length+' 份，新增计入 '+accepted+' 份。'+
        (stats.total ? '请每人只计最终一份。' : '请检查文件后重新选择。'),issue);
    }
  } catch (e) { say('未载入。'+e.message+'。原记录未修改。',true); }
  finally {
    loading = false;
    document.querySelector('main').inert = false;
    el('results').inert = false;
    for (const id of mainControls) el(id).disabled = false;
    el('print').disabled = !stats.total || needsReview;
    if (needsReview) {
      el('ledger-title').focus({preventScroll:true});
      el('ledger-title').scrollIntoView({block:'start'});
    } else if (mainControls.includes(trigger.id)) {
      const target = trigger.hidden || trigger.closest('[hidden]') ? el('message') : trigger;
      target.focus({preventScroll:true});
      if (target === el('message')) target.scrollIntoView({block:'nearest'});
    }
  }
}

el('start').onclick = el('add').onclick = () => el('files').click();
el('resume').onclick = () => el('summary').click();
el('files').onchange = e => load('students',e.target);
el('summary').onchange = e => load('summary',e.target);
el('restart').onclick = () => {
  if (!confirm('另开一批会清空本页内的答卷和说明。请确认已保存所需复核单。继续吗？')) return;
  rows = [];
  notes = blank();
  restored = false;
  needsReview = false;
  renderFiles();
  ledger(false);
  recount(true);
  say('可读取另一批匿名答卷。');
  el('start').focus();
};
el('save').onclick = () => {
  if (needsReview || !stats.total) return;
  try {
    const raw = model.serialize(totals,notes);
    const url = URL.createObjectURL(new Blob([raw],{type:'application/json'}));
    const link = create('a');
    link.download = '课堂复核单.json';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),30000);
    dirty = false;
    say('已请求下载汇总和教师说明。请确认复核单已保存，再关闭本页。');
  } catch (e) { say(e.message,true); }
};

const zoom = el('zoom-view'), largeImage = zoom.querySelector('img');
const modal = document.querySelector('dialog');
let draft = null, editing = false;

// Store thousandths of the actual crop, never the screen position or letterbox.
function imageBox(image) {
  const w = image.naturalWidth, h = image.naturalHeight;
  if (!image.complete || !w || !h || !image.clientWidth || !image.clientHeight) return null;
  const scale = Math.min(image.clientWidth/w,image.clientHeight/h);
  return {x:(image.clientWidth-w*scale)/2,y:(image.clientHeight-h*scale)/2,
    width:w*scale,height:h*scale};
}
function locate(image,marker,point) {
  const box = imageBox(image);
  marker.hidden = !box || !point;
  if (marker.hidden) return;
  marker.style.left = (box.x+point[0]*box.width/1000)+'px';
  marker.style.top = (box.y+point[1]*box.height/1000)+'px';
}
function description(point) {
  return '从左 '+(point[0]/10)+'%，从上 '+(point[1]/10)+'%';
}
function showPin() {
  const point = notes[active][2];
  el('mark').querySelector('span').textContent = point ? '调整位置' : '标出依据';
  el('mark').setAttribute('aria-label',point ? '调整位置，'+description(point) : '标出依据');
  locate(el('picture'),el('point'),point);
}
function showDraft() {
  if (largeImage.complete && largeImage.naturalWidth && modal.open && !zoom.classList.contains('large')) {
    const height = Math.ceil(zoom.clientWidth * largeImage.naturalHeight / largeImage.naturalWidth);
    zoom.style.setProperty('--fit',height+'px');
  }
  locate(largeImage,el('draft'),draft);
  el('where').textContent = draft ? description(draft) : '未标出位置';
  el('keep-pin').disabled = !draft && !notes[active][2];
  el('keep-pin').textContent = draft || !notes[active][2] ? '确认位置' : '确认清除';
  el('remove-pin').disabled = !draft;
}
function centerZoom() {
  const box = imageBox(largeImage);
  if (!box) return;
  const [x,y] = draft || [500,500];
  zoom.scrollLeft = box.x+box.width*x/1000-zoom.clientWidth/2;
  zoom.scrollTop = box.y+box.height*y/1000-zoom.clientHeight/2;
}
function openImage(edit) {
  editing = edit;
  draft = notes[active][2];
  el('zoom-title').textContent = '图 '+two(imageShown+1)+(stats.total ? ' / 题 '+two(active+1) : '');
  el('close').textContent = edit ? '取消' : '关闭';
  document.querySelector('.annotation').hidden = !edit;
  zoom.classList.toggle('editing',edit);
  zoom.setAttribute('aria-label',edit ? el('tip').textContent : '放大后可滚动查看图片');
  largeImage.src = sheet.groups[imageShown].src;
  zoom.classList.remove('large');
  el('magnify').textContent = '放大细看';
  modal.showModal();
  showDraft();
  if (edit) zoom.focus();
}
el('enlarge').onclick = el('zoom').onclick = () => openImage(false);
el('mark').onclick = () => openImage(true);
el('picture').onload = showPin;
largeImage.onload = showDraft;
const pinLayout = new ResizeObserver(() => {
  showPin();
  if (modal.open) showDraft();
});
pinLayout.observe(el('picture'));
pinLayout.observe(largeImage);
const stripLayout = new ResizeObserver(revealPhoto);
stripLayout.observe(el('strip'));
zoom.onclick = event => {
  const box = imageBox(largeImage);
  if (!editing || !box) return;
  const rect = largeImage.getBoundingClientRect();
  const x = (event.clientX-rect.left-box.x)/box.width;
  const y = (event.clientY-rect.top-box.y)/box.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) {
    el('where').textContent = '请点在图片内';
    return;
  }
  draft = [Math.round(1000*x),Math.round(1000*y)];
  showDraft();
  zoom.focus({preventScroll:true});
};
zoom.onkeydown = event => {
  if (!editing || event.ctrlKey || event.altKey || event.metaKey) return;
  const step = event.shiftKey ? 50 : 1;
  const delta = {ArrowRight:[step,0],ArrowLeft:[-step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[event.key];
  if (!delta) return;
  event.preventDefault();
  draft = (draft || [500,500]).map((v,i) => Math.min(1000,Math.max(0,v+delta[i])));
  showDraft();
  el('draft').scrollIntoView({block:'nearest',inline:'nearest'});
};
el('remove-pin').onclick = () => { draft = null; showDraft(); zoom.focus(); };
el('keep-pin').onclick = () => {
  notes[active][2] = draft;
  modal.close();
  showPin();
  changed();
};
el('magnify').onclick = () => {
  const large = zoom.classList.toggle('large');
  el('magnify').textContent = large ? '适应窗口' : '放大细看';
  showDraft();
  centerZoom();
  zoom.focus();
};
el('close').onclick = () => modal.close();
document.addEventListener('keydown',e => {
  if (!stats.total || needsReview || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey ||
      document.querySelector('dialog').open || e.target.closest('textarea,input,select,details')) return;
  const button = e.key === 'ArrowLeft' ? el('prev') : e.key === 'ArrowRight' ? el('next') : null;
  if (button) { e.preventDefault(); button.click(); }
});
window.addEventListener('beforeunload',e => {
  if (dirty || (modal.open && editing && draft !== notes[active][2])) {
    e.preventDefault(); e.returnValue = true;
  }
});

function preparePrint() {
  if (needsReview) {
    el('paper').replaceChildren(create('p','尚有相同答卷待核对。确认勾选后才能打印课堂汇总。'));
    return;
  }
  if (!stats.total) return;
  const title = create('h2','古建修缮局　课堂复核单');
  const info = create('p',['total','progress','split','shared'].map(id => el(id).textContent).join('，')+'。');
  const details = create('p','已答 '+stats.answered+' 项，未答 '+stats.missing+' 项。另有 '+stats.excluded+
    ' 份暂不计入，'+stats.invalid+' 份无效。计入的答卷中有 '+stats.repeated+' 份选择与前卷完全相同。');
  const boundary = create('p',el('agreement').textContent+'，'+el('pairs').textContent+'。按文件计数，无法确认人数。共同作答按同题两两配对，未答不参与。同选率不能代表正确率。教师说明仅供课堂讨论。');
  const table = create('table');
  const head = table.createTHead().insertRow();
  for (const title of ['图/题','原句与教师说明','可见','不符','存疑','未答','复核']) head.append(create('th',title));
  const body = table.createTBody();
  questions.forEach((q,i) => {
    const row = body.insertRow(), note = notes[i], values = stats.items[i];
    row.insertCell().textContent = two(q.image+1)+'/'+two(i+1);
    const cell = row.insertCell();
    cell.textContent = q.text;
    if (note[2]) cell.append(create('small','局部标记　'+description(note[2])));
    if (note[1]) cell.append(create('small','教师说明　'+note[1]));
    for (const n of [...values.votes,values.missing,names[note[0]]]) row.insertCell().textContent = String(n);
  });
  el('paper').replaceChildren(title,info,details,boundary,table);
}
el('print').onclick = () => window.print();
window.addEventListener('beforeprint',preparePrint);
window.addEventListener('afterprint',() => el('paper').replaceChildren());

show();
