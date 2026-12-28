export const duration = { full: 4880, quick: 1720, still: 1600 };
const drift = 'cubic-bezier(.22,1,.36,1)';
const camera = 'cubic-bezier(.65,0,.35,1)';
const absorb = 'cubic-bezier(.16,1,.3,1)';

// 扩散前缘有连续起伏，也有随机的细小毛边。外圈比中心浅，最后越过四角。
function stain(size: number, phase: number) {
  const pts = Array.from({ length: 96 }, (_, i) => {
    const a = (i * Math.PI) / 48;
    const r =
      size *
      (1 +
        0.12 * Math.sin(a * 5 + phase) +
        0.075 * Math.sin(9 * a) +
        0.05 * Math.cos(17 * a + phase) +
        0.035 * Math.sin(47 * a));
    return (20 + r * Math.cos(a)).toFixed(2) + '% ' + (39 + r * 1.26 * Math.sin(a)).toFixed(2) + '%';
  });
  return 'polygon(' + pts.join(',') + ')';
}

export function playOpening(
  root: HTMLElement,
  mode: keyof typeof duration,
  gentle: boolean,
  close: () => void,
) {
  const all: Animation[] = [],
    page: Animation[] = [];
  const end = duration[mode];
  const signal = new AbortController();
  const refit: (() => void)[] = [];
  const start = document.timeline.currentTime;
  let closed = false,
    skipping = false,
    timer = 0;
  const finish = () => {
    if (!closed) {
      closed = true;
      close();
    }
  };
  function animate(el: Element, frames: Keyframe[], delay: number, ms: number, easing = drift) {
    const a = el.animate(frames, { delay, duration: ms, fill: 'both', easing });
    if (start !== null) a.startTime = start;
    all.push(a);
    if (!root.contains(el)) page.push(a);
    return a;
  }
  function on(selector: string, frames: Keyframe[], delay: number, ms: number, easing?: string) {
    root.querySelectorAll(selector).forEach((el) => animate(el, frames, delay, ms, easing));
  }
  const fade = (selector: string, delay: number, ms: number, opacity = 1) =>
    on(selector, [{ opacity: 0 }, { opacity }], delay, ms);
  function arrive(selector: string, delay: number) {
    document
      .querySelectorAll(selector)
      .forEach((el) => animate(el, [{ opacity: 0 }, { opacity: 1 }], delay, end - delay));
  }
  function fly(selector: string, target: string, delay: number) {
    const el = root.querySelector(selector)!,
      dest = document.querySelector(target);
    const a = el.getBoundingClientRect(),
      b = dest?.getBoundingClientRect();
    if (!dest || !b?.width || !b.height || b.top > innerHeight || b.bottom < 0) {
      animate(el, [{ opacity: 1 }, { opacity: 0 }], delay, 460);
      return;
    }
    const flight = (from: DOMRect, to: DOMRect) => {
      const dx = to.left + to.width / 2 - from.left - from.width / 2,
        dy = to.top + to.height / 2 - from.top - from.height / 2;
      const k = Math.min(to.width / from.width, to.height / from.height);
      return [{ transform: 'none' }, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + k + ')' }];
    };
    const motion = animate(el, flight(a, b), delay, 4650 - delay, camera);
    refit.push(() => {
      const targetBox = dest.getBoundingClientRect();
      if (!targetBox.width) return skip();
      if (motion.effect instanceof KeyframeEffect)
        motion.effect.setKeyframes(flight(el.getBoundingClientRect(), targetBox));
    });
    animate(el, [{ opacity: 1 }, { opacity: 0 }], 4500, 320, 'ease-in');
    animate(dest, [{ opacity: 0 }, { opacity: 1 }], 4500, 320, 'ease-out');
  }
  function skip() {
    if (skipping || closed) return;
    skipping = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(finish, 350);
    page.forEach((a) => a.cancel());
    try {
      root.animate([{ opacity: getComputedStyle(root).opacity }, { opacity: 0 }], {
        duration: mode === 'still' ? 1 : 250,
        fill: 'forwards',
        easing: 'ease-out',
      }).onfinish = finish;
    } catch {
      finish();
    }
  }
  function dispose() {
    signal.abort();
    window.clearTimeout(timer);
    all.forEach((a) => a.cancel());
  }
  try {
    if (mode === 'full') {
      const pace = gentle ? 0.35 : 1;
      fade('.op-sky', 0, 750);
      on('.op-drop', [{ opacity: 0.92 }, { opacity: 0 }], 300, 580);
      on(
        '.op-bloom',
        [
          { clipPath: stain(0.08, 0), opacity: 0.1 },
          { clipPath: stain(3, 1), opacity: 1, offset: 0.14 },
          { clipPath: stain(14, 2), opacity: 0.82, offset: 0.35 },
          { clipPath: stain(57, 3), opacity: 0.85, offset: 0.73 },
          { clipPath: stain(141, 3.4), opacity: 1 },
        ],
        65,
        1170,
        'cubic-bezier(.45,0,.23,1)',
      );
      on(
        '.op-range-0',
        [{ transform: 'scale(1)' }, { transform: 'scale(' + (1 + 0.025 * pace) + ')' }],
        0,
        1590,
        'ease-out',
      );
      fade('.op-orb,.op-stars', 420, 1300);
      on(
        '.op-range-1',
        [
          { opacity: 0, transform: 'translateY(' + 30 * pace + 'px)' },
          { opacity: 0.64, transform: 'translateY(0)' },
        ],
        535,
        1560,
      );
      on(
        '.op-range-2',
        [
          { opacity: 0, transform: 'translateY(' + 54 * pace + 'px)' },
          { opacity: 0.79, transform: 'translateY(0)' },
        ],
        790,
        1630,
      );
      on(
        '.op-bamboo',
        [
          { opacity: 0, transform: 'rotate(-5deg)' },
          { opacity: 0.82, transform: 'rotate(0)' },
        ],
        850,
        2290,
      );
      on(
        '.op-fog',
        [
          { opacity: 0, transform: 'translateX(-5%)' },
          { opacity: 0.85, offset: 0.37 },
          { opacity: 0.33, transform: 'translateX(4%)' },
        ],
        400,
        2050,
        'ease-in-out',
      );
      on(
        '.op-flight',
        [
          { opacity: 0, transform: 'translate(-21%,25%)' },
          { opacity: 0.8, offset: 0.28 },
          { opacity: 0, transform: 'translate(60%,-31%)' },
        ],
        670,
        2760,
        'ease-in-out',
      );
      fade('.op-plan .song-elevation', 1060, 280);
      on(
        '.op-guides',
        [{ opacity: 0 }, { opacity: 0.75, offset: 0.25 }, { opacity: 0.75, offset: 0.63 }, { opacity: 0.28 }],
        1080,
        1970,
        'ease-in-out',
      );
      const strokes = Array.from(root.querySelectorAll<SVGPathElement>('[data-stroke]'));
      const widths = strokes.map((el) => parseFloat(getComputedStyle(el).strokeWidth));
      strokes.forEach((el, i) => {
        el.style.strokeDasharray = '1';
        const w = widths[i];
        animate(
          el,
          [
            { strokeDashoffset: 1, strokeWidth: w * 0.38 },
            { strokeWidth: w * 1.22, offset: 0.6 },
            { strokeDashoffset: 0, strokeWidth: w },
          ],
          Number(el.dataset.stroke),
          450 + (i % 4) * 49,
          i % 2 ? 'cubic-bezier(.4,.05,.28,.98)' : 'cubic-bezier(.33,0,.12,1)',
        );
      });
      root
        .querySelectorAll<SVGElement>('[data-wash],[data-lamp]')
        .forEach((el) =>
          animate(
            el,
            [{ opacity: 0 }, { opacity: 1 }],
            Number(el.dataset.lamp || el.dataset.wash),
            el.dataset.lamp ? 340 : 520,
            'ease-in-out',
          ),
        );
      root.querySelectorAll<SVGElement>('[data-sweep]').forEach((el) =>
        animate(
          el,
          [
            { clipPath: 'inset(0 50% 0 50%)', opacity: 0 },
            { clipPath: 'inset(0 0% 0 0%)', opacity: 1 },
          ],
          Number(el.dataset.sweep),
          435,
        ),
      );
      root.querySelectorAll('.op-name span').forEach((el, i) =>
        animate(
          el,
          [
            { maskPosition: '100% 0', opacity: 0, filter: 'blur(3px)' },
            { maskPosition: '0% 0', opacity: 1, filter: 'blur(0)' },
          ],
          [2570, 2670, 2800, 2855, 2970][i],
          710,
          absorb,
        ),
      );
      fade('.op-motto', 3000, 650);
      on(
        '.op-stamp-face',
        [
          { opacity: 0, transform: 'scale(1.12)' },
          { opacity: 1, transform: 'scale(1)', offset: 0.52 },
          { opacity: 1, transform: 'scale(1)', filter: 'drop-shadow(0 0 1px #b4422d59)' },
        ],
        3370,
        340,
        'cubic-bezier(.48,.03,.66,.85)',
      );
      on('.op-verse,.op-skip,.op-frame', [{ opacity: 1 }, { opacity: 0 }], 3860, 320);
      on(
        '.op-name',
        [{ color: getComputedStyle(root).color }, { color: '#fff3d6' }],
        4250,
        320,
        'ease-in-out',
      );
      on('.op-world', [{ opacity: 1 }, { opacity: 0 }], 3960, 870, 'ease-in-out');
      fly('.op-plan', '.sidebar-brand .seal', 3910);
      fly('.op-name', '.sidebar-brand .brand-name', 3920);
      on('.op-stamp', [{opacity:1},{opacity:0}],3850,250);
      arrive('.sidebar-nav,.sidebar-tools,.sidebar-foot,.workflow,.desk-grid', 4330);
      arrive('.folio-mark,.folio-copy h1,.folio-copy p,.folio-art .sun,.folio-art .birds', 4380);
      arrive('.folio-copy .primary', 4480);
      arrive('.folio-copy .btn', 4540);
    } else if (mode === 'quick') {
      on('.op-heading,.op-plan,.op-verse', [{ opacity: 0 }, { opacity: 1 }], 0, 340);
      const art = root.querySelector('.op-plan .song-elevation');
      const target = document.querySelector('.sidebar-brand .seal')?.getBoundingClientRect();
      if (art && target?.width && target.top < innerHeight && !gentle) {
        const a = art.getBoundingClientRect();
        const x = target.x + target.width / 2 - a.x - a.width / 2;
        const y = target.y + target.height / 2 - a.y - a.height / 2;
        const k = 0.84 * Math.min(target.width / a.width, target.height / a.height);
        animate(
          art,
          [{ transform: 'none' }, { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')' }],
          425,
          1050,
          camera,
        );
      }
    }
    const clock = animate(
      root,
      [{ opacity: 1 }, { opacity: mode === 'still' ? 1 : 0 }],
      mode === 'full' ? 4820 : mode === 'still' ? end - 1 : end - 300,
      mode === 'full' ? 60 : mode === 'still' ? 1 : 300,
      'ease-out',
    );
    clock.onfinish = finish;
    const options = { signal: signal.signal };
    document.addEventListener(
      'keydown',
      (e) => {
        if (['Escape', 'Enter', 'Tab', ' '].includes(e.key)) {
          e.preventDefault();
          skip();
        }
      },
      options,
    );
    root.addEventListener('click', skip, options);
    root.addEventListener('wheel', (e) => e.preventDefault(), { ...options, passive: false });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (skipping) return;
        if (document.hidden) all.forEach((a) => a.pause());
        else
          all.forEach((a) => {
            if (a.playState === 'paused') a.play();
          });
      },
      options,
    );
    window.addEventListener(
      'resize',
      () => {
        if (Number(clock.currentTime) > 3800) skip();
        else refit.forEach((update) => update());
      },
      options,
    );
    // 失效的动画、被浏览器挂起的标签页均不能无限占用前台。
    timer = window.setTimeout(finish, end + 850);
  } catch {
    dispose();
    finish();
  }
  return dispose;
}
