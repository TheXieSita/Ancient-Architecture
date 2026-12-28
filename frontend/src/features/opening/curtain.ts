function write(panel: HTMLElement, value: number) {
  panel.style.setProperty('--fill', value + '%');
  panel.querySelector('.oc-rule')!.setAttribute('aria-valuenow', String(value));
  panel.querySelector('.oc-percent')!.textContent = String(value);
}

function hide(panel: HTMLElement) {
  panel.hidden = true;
  panel.removeAttribute('data-lift');
  if (panel.parentElement !== document.body) document.body.append(panel);
}

// 原生窗口恢复档案、快速版或关闭序章时，也让同一个启动画面自然收尾。
// 完整序章在子组件的布局阶段已接走进度条，父组件无需重复处理。
export function finishStartup() {
  const panel = document.querySelector<HTMLElement>('body > #op-curtain:not([hidden])');
  if (!panel) return;
  write(panel, 100);
  panel.querySelector('.oc-stage')!.textContent = '工作台已就绪';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'off' || document.documentElement.dataset.power === 'low') {
    hide(panel);
    return;
  }
  panel.dataset.lift = 'short';
  const timer = setTimeout(() => {
    if (panel.parentElement === document.body) hide(panel);
  }, 300);
  return () => clearTimeout(timer);
}

// 只在已完成的两个里程碑之间插值。即使网速很慢也不会提前抵达 100%。
export function prepareCurtain(root: HTMLElement, signal: AbortSignal) {
  const panel = document.getElementById('op-curtain')!;
  const stage = panel.querySelector<HTMLElement>('.oc-stage')!;
  const start = panel.hidden || panel.dataset.lift ? 0 :
    Number(panel.querySelector('.oc-rule')!.getAttribute('aria-valuenow'));
  root.querySelector('.op-loading-slot')!.append(panel);
  panel.removeAttribute('data-lift');
  panel.hidden = false;
  stage.textContent = '正在准备序章';
  write(panel, start);
  let shown = start, target = start, frame = 0;
  const base = start === 30 ? 34 : 6;
  function step(goal: number, done?: (now: number) => void) {
    if (goal <= target || signal.aborted) return;
    target = goal;
    const from = shown;
    const at = performance.now();
    cancelAnimationFrame(frame);
    function advance(now: number) {
      if (signal.aborted) return;
      const k = Math.max(0, Math.min(1, (now - at) / 150));
      const value = from + Math.floor((goal - from) * k * (2 - k));
      if (value !== shown) {
        shown = value;
        write(panel, value);
      }
      if (k < 1) frame = requestAnimationFrame(advance);
      else done?.(now);
    }
    frame = requestAnimationFrame(advance);
  }
  step(base);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    hide(panel);
  }, {once: true});
  return {
    progress(fraction: number) {
      if (signal.aborted || fraction >= 1) return;
      const note = fraction < .24 ? '正在准备序章' : fraction < .53 ? '正在铺陈江景' :
        fraction < .84 ? '正在搭建古建场景' : '正在绘制首帧';
      if (stage.textContent !== note) stage.textContent = note;
      step(Math.round(base + (99 - base) * fraction));
    },
    reveal(ready: () => void) {
      // 首帧已经完成 GPU 同步。等进度抵达终点、浏览器合成画面后，再让出整个镜头。
      let settled = 0, lift = -1;
      function handoff(now: number) {
        if (signal.aborted) return;
        if (now - settled >= 110 && lift < 0) {
          panel.dataset.lift = 'full';
          lift = now;
        }
        if (lift >= 0 && now - lift >= 470 && !document.hidden) {
          hide(panel);
          ready();
          return;
        }
        frame = requestAnimationFrame(handoff);
      }
      step(100, (now) => {
        stage.textContent = '序章已就绪';
        settled = now;
        frame = requestAnimationFrame(handoff);
      });
    },
  };
}
