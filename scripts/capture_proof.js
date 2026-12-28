// Every displayed decision derives from the same frozen features as the Python evaluation.
(() => {
  const label = name => name === 'uncertain' ? '拒判' : names[model.labels.indexOf(name)];
  const examples = data.review;
  const preview = index => 'data:image/jpeg;base64,' + examples.images[index];
  const controls = [$('proof-level'), $('proof-target')];
  const board = $('proof-board'), picks = [];
  let group, active = 0;
  const rule = m => m.brightness < 52 ? 'dark' : m.brightness > 203 ? 'bright' : m.edge < 1.8 ? 'blur' : 'reference';
  for (const list of examples.levels) {
    for (const row of list) {
      const prediction = infer(row.metrics);
      if (prediction.label !== row.output || Math.abs(prediction.score - row.score) > .000001 ||
          rule(row.metrics) !== row.baseline) {
        throw new Error('留出图上逐格复算失败，请对照版本。');
      }
      row.prediction = prediction;
    }
  }
  function selectTile(index) {
    active = index;
    const row = group[index];
    for (const [n,b] of picks.entries()) b.setAttribute('aria-pressed',String(n === index));
    $('proof-ref').src = preview(examples.levels[0][index*4].image);
    $('proof-input').src = preview(row.image);
    $('proof-id').textContent = '区域 ' + String(index).padStart(2,'0') + '　' +
       (row.target==='reference' ? '原样，未二次加工' : row.target==='blur' ? '模糊半径 ' + row.factor.toFixed(2) + '（归一尺度）'
       : '亮度乘 ' + row.factor.toFixed(2));
    $('proof-trial').textContent = label(row.target);
    $('proof-calc').textContent = label(row.output) + (row.output === 'uncertain' ? '' : ' · ' + row.prediction.score.toFixed(3));
    $('proof-rule').textContent = label(row.baseline);
    $('proof-why').textContent = row.prediction.explain || row.prediction.advice;
    $('proof-why').dataset.good = String(row.target === row.output);
    $('proof-facts').textContent = '亮度 ' + row.metrics.brightness.toFixed(1) + ' / 255　细节强度 ' + row.metrics.edge.toFixed(2);
    $('proof-next').disabled = group.every(x => x.output === x.target);
  }
  function redraw() {
    const rows = examples.levels[Number(controls[0].value)];
    group = rows.filter(r=>r.target === controls[1].value);
    const hits = key => group.filter(r=>r[key] === r.target).length;
    $('proof-total').textContent = '本类 24 格　学习模型命中 ' + hits('output') + '，固定阈值命中 ' + hits('baseline') +
      '，模型拒判 ' + group.filter(x=>x.output === 'uncertain').length + '。';
    for (const [n,row] of group.entries()) {
      const button = picks[n];
      const status = row.target === row.output ? '中' : row.output === 'uncertain' ? '待' : '误';
      button.dataset.state = status;
      button.setAttribute('aria-label','区域 '+n+'　'+({中:'命中',待:'拒判',误:'误判'})[status]);
      button.firstChild.textContent = String(n).padStart(2,'0') + ' ' + status;
    }
    selectTile(active);
  }
  board.style.backgroundImage='url("'+preview(examples.index)+'")';
  board.style.aspectRatio=examples.aspect;
  for (let k=0;k<24;k++) {
    const button = document.createElement('button');
    button.append(document.createElement('span'));
    button.addEventListener('click',()=>selectTile(k));
    board.append(button);
    picks.push(button);
  }
  for (const el of controls) el.addEventListener('change',redraw);
  $('proof-next').addEventListener('click',()=>{
    for(let step=1; step<=24; step++){
      const n=(active+step)%24;
      if(group[n].output!==group[n].target){selectTile(n);break;}
    }
  });
  redraw();
})();
