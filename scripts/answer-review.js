// Personal review stays in the experiment booklet. The student sheet sends no data.
(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const ui = id => get('answer-' + id);
  const dialog = ui('dialog');
  const sheet = JSON.parse(ui('data').textContent);
  const validator = classroom(sheet);
  const scenes = new Map(Array.from(document.querySelectorAll('nav [data-key]'), b => [b.dataset.key,b]));
  const crops = new Map(Array.from(document.querySelectorAll('[data-crop]'), img => [img.dataset.crop,img]));
  const filters = [...ui('filters').querySelectorAll('[data-match]')];
  const names = {Y:'可见', N:'不符', U:'存疑'};
  const two = n => String(n).padStart(2,'0');
  const kinds = {agree:'三方同选', different:'仅我不同', split:'两位 AI 有分歧'};
  const items = sheet.groups.flatMap((group,g) => group.texts.map((text,i) => ({
    text, g, image:group.image, ...group.reviews[i]
  })));
  let answers = null, list = [], index = 0, request = 0;
  let marked = null;

  // Source positions are the audited (scene, experiment, sentence) tuples.
  // Identical sentences can occur on different crops or in multiple runs.
  function source([name,arm,position]) {
    const tab = scenes.get(name);
    const scene = get(tab.getAttribute('aria-controls'));
    const card = [...scene.querySelectorAll('[data-arm]')].find(el => el.dataset.arm === arm);
    const line = card.querySelector('ul').children[position];
    const raw = card.querySelector('[data-raw]');
    const fact = raw.querySelectorAll('[data-fact]')[position];
    return {tab,line,raw,fact,caption:card.querySelector('h3').firstChild.textContent};
  }

  function photo(digest) {
    const copy = crops.get(digest).cloneNode();
    copy.hidden = false;
    copy.removeAttribute('data-crop');
    copy.removeAttribute('width');
    copy.removeAttribute('height');
    return copy;
  }

  function showCrop(item) {
    const label = '图 '+two(item.g+1)+'　/　'+scenes.get(item.refs[0][0]).textContent;
    const img = photo(item.image);
    img.alt = label+'，核图选区';
    img.onload = () => {
      if (img.isConnected) ui('caption').textContent = label+'　·　'+img.naturalWidth+' × '+img.naturalHeight;
    };
    ui('caption').textContent = label;
    ui('photo').querySelector('img')?.remove();
    ui('photo').prepend(img);
  }

  function evidenceNote(item) {
    const modes = new Set(item.refs.map(ref => ref[1]));
    const moved = item.refs.some(ref => source(ref).line.querySelector('[data-moved]'));
    const caution = moved ? '程序后来将这句转入了推测。' : '';
    if (modes.size > 1) {
      const labels = {frame:'全图复测',patch:'裁剪复测',reader:'工作台盲读'};
      return [...modes].map(mode => labels[mode]).join('和')+'都写了这句，同图同句只答一次。'+caution;
    }
    if (modes.has('frame')) return '模型看全图，核图只看裁剪。留意框外细节。';
    if (modes.has('patch')) return '这次模型和两位评阅者看到的都是这张裁剪。';
    return '工作台只看这张裁剪。'+caution;
  }

  const inspection = get('inspection');
  const detail = inspection.querySelector('.scene-images');
  function enlarge(img,title) {
    get('inspection-title').textContent = title;
    detail.classList.add('answer-detail');
    detail.setAttribute('tabindex','0');
    detail.setAttribute('aria-label','原尺寸图片，可滚动查看');
    detail.replaceChildren(img);
    inspection.showModal();
    inspection.scrollTop = detail.scrollLeft = detail.scrollTop = 0;
  }
  inspection.addEventListener('close',() => {
    if (!inspection.open) {
      detail.classList.remove('answer-detail');
      detail.removeAttribute('tabindex');
      detail.removeAttribute('aria-label');
    }
  });
  ui('photo').onclick = () => {
    const img = ui('photo').querySelector('img');
    enlarge(img.cloneNode(), img.alt);
  };
  for (const button of document.querySelectorAll('[data-preview]')) {
    button.onclick = () => {
      const img = photo(button.dataset.preview);
      img.alt = '工作台实发缩图';
      enlarge(img,img.alt);
    };
  }

  function open() {
    if (dialog.open || inspection.open) return;
    if (document.activeElement === document.body) ui('open').focus({preventScroll:true});
    dialog.showModal();
    (answers ? ui('jump') : ui('start')).focus({preventScroll:true});
    dialog.scrollTop = 0;
  }
  ui('open').onclick = open;
  ui('close').onclick = () => dialog.close();
  dialog.addEventListener('close',() => {
    request++;
    if (!dialog.open && document.activeElement === document.body) ui('open').focus();
  });

  function unmark() {
    if (!marked) return;
    const {line,raw,fact,banner,rawWasOpen,noteWasOpen} = marked;
    line.classList.remove('answer-selected');
    fact.classList.remove('answer-fact');
    fact.removeAttribute('tabindex');
    banner.remove();
    if (!rawWasOpen) raw.open = false;
    if (!noteWasOpen) line.querySelector('details').open = false;
    marked = null;
  }
  for (const button of [...scenes.values(),...document.querySelectorAll('[data-pick]')]) {
    button.addEventListener('click',unmark);
  }

  function trace(ref, number) {
    const {tab,line,raw,fact,caption} = source(ref);
    dialog.close();
    document.querySelector('[data-pick="second"]').click();
    tab.click();
    const banner = document.createElement('div');
    const title = document.createElement('small');
    banner.className = 'answer-trace';
    title.textContent = tab.textContent+' · '+caption;
    marked = {line,raw,fact,banner,number,rawWasOpen:raw.open,noteWasOpen:line.querySelector('details').open};
    line.querySelector('details').open = true;
    raw.open = true;
    line.classList.add('answer-selected');
    fact.classList.add('answer-fact');
    fact.tabIndex = -1;
    const back = document.createElement('button');
    back.className = 'answer-return raised';
    back.textContent = '返回第 '+two(number)+' 题';
    back.setAttribute('aria-haspopup','dialog');
    back.onclick = open;
    banner.append(title,back);
    raw.before(banner);
    fact.focus({preventScroll:true});
    fact.scrollIntoView({block:'center'});
  }

  function kindAt(i) {
    const [a,b] = items[i].votes;
    return a !== b ? 'split' : answers[i] === a ? 'agree' : 'different';
  }

  function show(n) {
    if (n < 0 || n >= list.length) return;
    index = n;
    const i = list[index], item = items[i];
    if (marked && marked.number !== i+1) unmark();
    ui('jump').value = String(i);
    ui('previous').disabled = !index;
    ui('next').disabled = index === list.length - 1;
    ui('claim').textContent = item.text;
    ui('context').textContent = evidenceNote(item);
    ui('mine').textContent = '我选「'+names[answers[i]]+'」';
    ui('kind').textContent = kinds[kindAt(i)];
    ui('notes').replaceChildren(...item.notes.map((note,j) => {
      const row = document.createElement('p');
      const label = document.createElement('b');
      label.textContent = 'AI '+('甲乙'[j])+' · '+names[item.votes[j]];
      row.append(label,document.createTextNode(note));
      return row;
    }));
    ui('sources').replaceChildren(...item.refs.map(ref => {
      const b = document.createElement('button');
      b.textContent = '查原答　'+source(ref).caption+' · 第 '+(ref[2]+1)+' 句';
      b.onclick = () => trace(ref,i+1);
      return b;
    }));
    showCrop(item);
    if (!dialog.contains(document.activeElement) || document.activeElement.disabled) {
      ui('jump').focus({preventScroll:true});
    }
  }

  function select(kind) {
    const counts = {all:0,agree:0,different:0,split:0};
    list = [];
    answers.forEach((answer,i) => {
      if (!answer) return;
      const match = kindAt(i);
      counts.all++;
      counts[match]++;
      if (kind === 'all' || kind === match) list.push(i);
    });
    for (const b of filters) {
      const key = b.dataset.match;
      b.setAttribute('aria-pressed',String(key === kind));
      b.disabled = !counts[key];
      b.querySelector('b').textContent = counts[key] + (key === 'all' ? '/'+items.length : '');
    }
    ui('jump').replaceChildren(...list.map(i =>
      new Option('第 '+two(i+1)+' 题 · 图 '+two(items[i].g+1),String(i))));
    show(0);
  }
  for (const b of filters) b.onclick = () => select(b.dataset.match);
  ui('previous').onclick = () => show(index-1);
  ui('next').onclick = () => show(index+1);
  ui('jump').onchange = e => show(e.target.selectedIndex);
  dialog.addEventListener('keydown',event => {
    if (!answers || event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
        event.target.closest('input,select')) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(index + (event.key === 'ArrowLeft' ? -1 : 1));
  });

  function status(message = '',error = false) {
    ui('status').textContent = message;
    ui('status').toggleAttribute('data-error',error);
    dialog.scrollTop = 0;
  }
  function ready(loaded) {
    unmark();
    ui('welcome').hidden = loaded;
    for (const name of ['filters','current','caution','change','forget']) ui(name).hidden = !loaded;
  }
  function clear() {
    request++;
    answers = null;
    list = [];
    ui('file').value = '';
    for (const id of ['jump','claim','context','mine','kind','notes','sources']) ui(id).replaceChildren();
    for (const b of filters) {
      b.removeAttribute('aria-pressed');
      b.disabled = false;
      b.querySelector('b').textContent = '';
    }
    ready(false);
    showCrop(items[0]);
    status();
  }
  ui('forget').onclick = () => {
    clear();
    status('本页答卷已清除，原文件不受影响。');
    ui('start').focus({preventScroll:true});
  };
  ui('start').onclick = ui('change').onclick = () => ui('file').click();
  ui('file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const current = ++request;
    const [row] = await validator.append([], [file]);
    if (current !== request || !dialog.open) return;
    if (row.error) {
      status(row.error+'。'+(answers ? '仍显示上一份答卷。' : '请选择《我来核图》导出的匿名记录。'),true);
      return;
    }
    answers = row.answers;
    ready(true);
    status();
    select('all');
    ui('jump').focus({preventScroll:true});
  };
  window.addEventListener('pagehide', clear);
  clear();
  if (location.hash === '#answers') open();
})();
