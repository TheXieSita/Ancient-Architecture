(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const {rows, cards, sampleHash, reportHash} = JSON.parse($('#material').textContent);
  const methods = {v1: '原来', veto_only: '仅核查', api: '现行'};
  const labels = {hit: '选对卡片', wrong: '选错卡片', missed: '有依据却弃答', withheld: '正确弃答', extra: '资料不足仍答'};
  const scopes = {all: '全部', single: '单问', follow: '追问'};
  const filters = {
    all: '全部结果', errors: '有引文却答偏', wrong: labels.wrong, extra: labels.extra,
    missed: labels.missed, withheld: labels.withheld, hit: labels.hit, empty: '全部弃答',
    gains: '改进', drops: '回退', failures: '全部失误',
  };
  const numbers = rows.map((_, i) => i + 1);
  const votes = new Map();
  const catalog = $('#catalog');
  const report = $('#report');
  const compact = matchMedia('(max-width: 900px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  // Open on the two different buildings in question 10. Keep the original order.
  let current = 10;
  let scope = 'all', filter = 'all', reportScope = 'all';
  let visible = numbers;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, onClick) {
    const btn = el('button', text);
    btn.addEventListener('click', onClick);
    return btn;
  }
  function get(n) { return rows[n - 1]; }
  function result(row, method = 'api') {
    const returned = row[method];
    if (!row.ids.length) return returned === null ? 'withheld' : 'extra';
    if (returned === null) return 'missed';
    return row.ids.includes(returned) ? 'hit' : 'wrong';
  }
  function correct(row, method) {
    return ['hit', 'withheld'].includes(result(row, method));
  }
  function matches(row, key) {
    switch (key) {
      case 'all': return true;
      case 'errors': return row.api !== null && !correct(row);
      case 'empty': return row.api === null;
      case 'failures': return !correct(row);
      case 'gains': return !correct(row, 'v1') && correct(row);
      case 'drops': return correct(row, 'v1') && !correct(row);
      default: return result(row) === key;
    }
  }
  function byScope(key) {
    return numbers.filter(n => key === 'all' || Boolean(get(n).previous) === (key === 'follow'));
  }
  function byFilter(group, key) {
    return group.filter(n => matches(get(n), key));
  }
  function citation(id, showID = true) {
    const card = cards[id];
    const block = el('div', undefined, 'citation');
    block.dataset.card = id;
    const source = el('footer');
    source.append(el('b', card.title), el('span', card.source));
    if (showID) source.append(el('small', id));
    block.append(el('blockquote', card.text), source);
    return block;
  }
  function announce(text) { $('#announcement').textContent = text; }
  function focusAt(target) {
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'start', behavior: reduced.matches ? 'instant' : 'smooth'});
  }
  function syncChoices() {
    const choice = votes.get(current);
    for (const btn of $('#choices').children) {
      btn.setAttribute('aria-pressed', String(btn.dataset.vote === choice));
    }
    $('#progress').textContent = `已判断 ${votes.size} / ${rows.length}`;
    const item = $('#questions [aria-current]');
    if (item) markVote(item, current);
  }
  function markVote(btn, n) {
    if (votes.has(n) && !btn.querySelector('svg')) {
      const check = $('[data-vote=yes] svg').cloneNode(true);
      check.setAttribute('aria-hidden', 'true');
      btn.append(check);
    }
    btn.setAttribute('aria-label', `第 ${n} 题，${get(n).query}${votes.has(n) ? '，已判断' : ''}`);
  }
  function updateNavigation() {
    const index = visible.indexOf(current);
    $('#previous').disabled = index < 1;
    $('#forward').disabled = index < 0 || index >= visible.length - 1;
    const filtered = scope !== 'all' || filter !== 'all' || Boolean($('#find-question').value.trim());
    $('#active-filter').hidden = $('#reset').hidden = !filtered;
    $('#shortcuts').hidden = filtered || compact.matches;
    const selected = [scope === 'all' ? '' : scopes[scope], filter === 'all' ? '' : filters[filter],
      $('#find-question').value.trim() ? '搜索结果' : ''].filter(Boolean);
    $('#active-filter span').textContent = index < 0 ? '没有匹配项，保留刚才的问题' :
      `${selected.join(' / ')}　${index + 1} / ${visible.length}`;
    $('#continue span').textContent = visible.length <= 1 ? '查看全部题目' :
      $('#forward').disabled ? '回到第一题' : '下一题';
  }
  function highlightCurrent() {
    $('#questions [aria-current]')?.removeAttribute('aria-current');
    const selected = $(`#questions [data-number="${current}"]`);
    if (!selected) return;
    selected.setAttribute('aria-current', 'true');
    const list = $('#questions');
    const rect = selected.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      list.scrollTop += rect.top - bounds.top - (list.clientHeight - rect.height) / 2;
    }
  }
  function hideStandard() {
    $('#reveal').hidden = false;
    $('#reveal').setAttribute('aria-expanded', 'false');
    $('#standard').hidden = true;
  }
  function read(n, jump = false) {
    current = n;
    const row = get(n);
    const answered = row.api !== null;
    hideStandard();
    $('#number').textContent = `第 ${n} 题`;
    $('#category').textContent = row.category;
    $('#prior').hidden = !row.previous;
    $('#context').textContent = row.previous;
    $('#query').textContent = row.query;
    $('.source').classList.toggle('empty', !answered);
    $('#verified').hidden = !answered;
    $('#response').lastChild.textContent = answered ? '灵灵引用的原文' : '灵灵这次没有作答';
    $('#passage').replaceChildren(answered ? citation(row.api, false) :
      el('p', '当时没有返回答案和来源。可以直接核对标准，看看手册里有没有依据。'));
    $('#prompt').textContent = answered ? '我来判断，这段原文答到要点了吗？' : '我来判断，这次应该弃答吗？';
    $('[data-vote=yes] span').textContent = answered ? '答到要点' : '应该弃答';
    $('[data-vote=no] span').textContent = answered ? '没答到' : '应该回答';
    updateNavigation();
    highlightCurrent();
    syncChoices();
    announce(`第 ${n} 题。${row.previous ? '上一问，' + row.previous : ''}${row.query}`);
    if (jump) {
      $('#query').focus({preventScroll: true});
      window.scrollTo({top: 0, behavior: 'instant'});
    }
  }

  function compare(row, method) {
    for (const btn of $('#methods').children) {
      btn.setAttribute('aria-pressed', String(btn.dataset.method === method));
    }
    const id = row[method];
    const box = $('#compare-source');
    const action = {
      v1: '原来直接取第一张卡。',
      veto_only: '仅核查原卡，不另选卡。',
      api: '现行先重选卡片，再查正文。',
    };
    box.replaceChildren(el('p', action[method] + (id ? '当时引用了这段原文。' : '这次没有返回答案和来源。')));
    if (id) box.append(citation(id));
  }
  function renderMethods(row) {
    const old = row.v1;
    const now = row.api;
    const improved = matches(row, 'gains');
    const declined = matches(row, 'drops');
    $('#change').textContent = improved ? '从错到对' : declined ? '从对到错' :
      old === now ? '前后相同' : '前后都未答对';
    $('#change').classList.toggle('miss', declined);
    const name = key => key ? `引用《${cards[key].title}》` : '弃答';
    const text = old === now ? `原来和现行都${name(now)}。` : `原来${name(old)}，现行${name(now)}。`;
    $('#difference').textContent = text + '点选任一方法可核对当时的返回内容。';
    $('#methods').replaceChildren();
    for (const [method, label] of Object.entries(methods)) {
      const btn = button('', () => compare(row, method));
      btn.dataset.method = method;
      btn.setAttribute('aria-controls', 'compare-source');
      btn.append(el('b', label), el('span', row[method] ? cards[row[method]].title : '没有作答'),
        el('em', labels[result(row, method)], correct(row, method) ? '' : 'miss'));
      $('#methods').append(btn);
    }
    compare(row, old === now ? 'api' : 'v1');
  }
  function feedback() {
    const vote = votes.get(current);
    const agrees = (vote === 'yes') === correct(get(current));
    $('#feedback').textContent = !vote ? '你直接查看了标准，这题还没作判断。' :
      vote === 'maybe' ? '你选了「拿不准」。可以把问题里的条件与下方判据逐一对照。' :
      `你选了「${$(`[data-vote=${vote}] span`).textContent}」，与出题标准${agrees ? '一致' : '不同'}。`;
  }
  function reveal() {
    const row = get(current);
    $('#verdict').textContent = `现行结果 · ${labels[result(row)]}`;
    $('#verdict').classList.toggle('miss', !correct(row));
    feedback();
    $('#target').textContent = !row.ids.length ? '出题标准要求弃答' :
      row.ids.length === 1 ? '出题标准与手册原文' : `出题标准接受以下 ${row.ids.length} 张卡中的任一张`;
    $('#criteria').textContent = row.criteria;
    $('#references').replaceChildren(...row.ids.map(id => citation(id)));
    renderMethods(row);
    $('#standard').hidden = false;
    $('#reveal').setAttribute('aria-expanded', 'true');
    $('#reveal').hidden = true;
    focusAt($('#verdict'));
  }

  function makeScope(parent, callback) {
    for (const [key, title] of Object.entries(scopes)) {
      const btn = button(`${title} ${byScope(key).length}`, () => callback(key));
      btn.dataset.scope = key;
      parent.append(btn);
    }
  }
  function selectScope(parent, selected) {
    for (const btn of parent.children) btn.setAttribute('aria-pressed', String(btn.dataset.scope === selected));
  }
  function fillList() {
    const q = $('#find-question').value.trim().normalize('NFKC').toLowerCase();
    const number = q.match(/^(?:第\s*)?(\d+)\s*题?$/);
    visible = byFilter(byScope(scope), filter).filter(n => {
      const row = get(n);
      return number ? n === Number(number[1]) :
        [row.query, row.previous, row.category].some(text => text.normalize('NFKC').toLowerCase().includes(q));
    });
    $('#questions').replaceChildren(...visible.map(n => {
      const btn = button('', () => {
        if (catalog.matches(':modal')) catalog.close();
        read(n, true);
      });
      btn.dataset.number = String(n);
      btn.title = get(n).query;
      btn.append(el('b', String(n).padStart(2, '0')), el('span', get(n).query));
      markVote(btn, n);
      return btn;
    }));
    $('#count').textContent = `共 ${visible.length} 题`;
    $('#no-matches').hidden = Boolean(visible.length);
    updateNavigation();
    highlightCurrent();
    if (visible.length && !visible.includes(current)) read(visible[0]);
  }
  function selectGroup(newScope, newFilter) {
    scope = newScope;
    filter = newFilter;
    selectScope($('#scope'), scope);
    const group = byScope(scope);
    $('#filter').replaceChildren(...Object.entries(filters).map(([key, label]) => {
      const count = byFilter(group, key).length;
      const option = new Option(`${label}（${count}）`, key);
      option.disabled = !count;
      return option;
    }));
    if (!byFilter(group, filter).length) filter = 'all';
    $('#filter').value = filter;
    fillList();
  }
  function reset() {
    $('#find-question').value = '';
    selectGroup('all', 'all');
  }
  function responsiveCatalog() {
    if (catalog.open) catalog.close();
    updateNavigation();
    if (!compact.matches) {
      catalog.setAttribute('open', '');
      highlightCurrent();
    }
  }

  function inspect(key) {
    report.close();
    $('#find-question').value = '';
    selectGroup(reportScope, key);
    read(visible[0], true);
  }
  function overview(key) {
    reportScope = key;
    selectScope($('#report-scope'), key);
    const group = byScope(key);
    const count = filterKey => byFilter(group, filterKey).length;
    const answered = group.length - count('empty');
    const positive = group.filter(n => get(n).ids.length).length;
    const negative = group.length - positive;
    $('#lead').replaceChildren(`灵灵的 ${answered} 次回答都与手册逐字相符，仍有 `,
      el('b', `${count('errors')} 题`), ' 答偏。');
    $('#inspect-errors span').textContent = `查看这 ${count('errors')} 道误答`;
    const table = $('#totals');
    table.replaceChildren();
    for (const [category, title] of Object.entries(labels)) {
      const tr = el('tr');
      tr.dataset.result = category;
      const th = el('th', title);
      th.scope = 'row';
      tr.append(th);
      const total = category === 'hit' ? positive : category === 'withheld' ? negative : 0;
      for (const method of Object.keys(methods)) {
        const hits = group.filter(n => result(get(n), method) === category).length;
        tr.append(el('td', total ? `${hits}/${total}` : hits));
      }
      table.append(tr);
    }
    $('#quick-filters').replaceChildren(...['gains', 'drops', 'empty', 'wrong', 'extra', 'missed'].map(key => {
      const btn = button(`${filters[key]} ${count(key)}`, () => inspect(key));
      btn.dataset.filter = key;
      btn.disabled = count(key) === 0;
      return btn;
    }));
  }
  makeScope($('#scope'), key => selectGroup(key, filter));
  makeScope($('#report-scope'), overview);
  $('#sample-hash').textContent = sampleHash;
  $('#report-hash').textContent = reportHash;
  $('#filter').addEventListener('change', event => { filter = event.target.value; fillList(); });
  $('#find-question').addEventListener('input', fillList);
  $('#find-question').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) $('#questions button')?.click();
  });
  $('#reset').addEventListener('click', () => { reset(); $('#find-question').focus(); });
  $('#clear-filter').addEventListener('click', () => { reset(); read(current, true); });
  $('#open-index').addEventListener('click', () => { catalog.showModal(); highlightCurrent(); });
  $('#open-report').addEventListener('click', () => {
    overview(scope);
    report.showModal();
    report.scrollTop = 0;
  });
  for (const dialog of [catalog, report]) {
    dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  }
  $('#inspect-errors').addEventListener('click', () => inspect('errors'));
  $('#previous').addEventListener('click', () => read(visible[visible.indexOf(current) - 1]));
  $('#forward').addEventListener('click', () => read(visible[visible.indexOf(current) + 1]));
  $('#continue').addEventListener('click', () => {
    if (visible.length <= 1) {
      reset();
      read(current, true);
      return;
    }
    read(visible[(visible.indexOf(current) + 1) % visible.length], true);
  });
  for (const btn of $('#choices').children) {
    btn.addEventListener('click', () => {
      votes.set(current, btn.dataset.vote);
      syncChoices();
      if (!$('#standard').hidden) feedback();
      announce(`第 ${current} 题已选「${btn.textContent}」。已判断 ${votes.size} 题。`);
    });
  }
  $('#reveal').addEventListener('click', reveal);
  $('#hide-standard').addEventListener('click', () => {
    hideStandard();
    $('#reveal').focus();
  });
  $('#return').addEventListener('click', () => read(current, true));
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
        $('dialog:modal') || event.target.closest('input,select')) return;
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    const n = visible[visible.indexOf(current) + step];
    if (n) read(n, true);
  });
  document.addEventListener('pointerdown', event => {
    const btn = event.target.closest('button:enabled');
    if (!btn || reduced.matches || event.button !== 0) return;
    const rect = btn.getBoundingClientRect();
    const loc = `translate(${event.clientX - rect.left}px,${event.clientY - rect.top}px)`;
    const pulse = el('i', undefined, 'pulse');
    pulse.setAttribute('aria-hidden', 'true');
    btn.append(pulse);
    const animation = pulse.animate([
      {transform: loc + ' scale(.5)', opacity: .15},
      {transform: loc + ` scale(${Math.max(rect.width, rect.height) / 12})`, opacity: 0}
    ], {duration: 360, easing: 'ease-out'});
    animation.onfinish = animation.oncancel = () => pulse.remove();
  });
  compact.addEventListener('change', responsiveCatalog);
  responsiveCatalog();
  reset();
  read(current);
})();
