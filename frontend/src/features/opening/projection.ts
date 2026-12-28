import { playOpening } from './timeline';
import { prepareStage } from './film/stage';
import { prepareCurtain } from './curtain';
import { isLocalHost } from '../../lib/nav';
import type { Landing } from './film/lens';

import { chapters, filmDuration } from './chapters';
export { filmDuration } from './chapters';
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function ease(t: number, lo: number, hi: number) {
  const v = clamp((t - lo) / (hi - lo));
  return v * v * (3 - 2 * v);
}

// 用真实徽标的投影坐标收束，折叠边栏、窄屏和安全区均由页面布局决定。
export function destination(seal: HTMLElement, root: HTMLElement): Landing {
  const r = seal.getBoundingClientRect();
  const w = root.clientWidth,
    h = root.clientHeight;
  return { cx: (r.x + 0.5 * r.width) / w, cy: (r.y + 0.5 * r.height) / h, width: r.width / w };
}

async function loadHall(url: string, signal: AbortSignal) {
  // HTTPS 和本机沿用服务端的 Brotli 协商。普通 HTTP 另取预压缩副本，旧站仍可读原件。
  if (!window.isSecureContext && typeof DecompressionStream === 'function') {
    try {
      const response = await fetch(url + '.gz', { signal, priority: 'high' });
      if (response.ok && response.body) {
        const decoded = response.body.pipeThrough(new DecompressionStream('gzip'));
        return await new Response(decoded).arrayBuffer();
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  const response = await fetch(url, { signal, priority: 'high' });
  return response.ok ? response.arrayBuffer() : null;
}

export function playFilm(root: HTMLElement, close: () => void, onPlaying?: () => void) {
  const abort = new AbortController(),
    signal = abort.signal;
  const canvas = root.querySelector('canvas')!;
  const label = root.querySelector<HTMLElement>('.op-caption')!;
  let active = -1;
  function annotate(t: number) {
    const index = chapters.findIndex(([start, end]) => t >= start && t < end);
    const era = chapters[index]?.[6] ?? (t < 15.97 ? 'panorama' : 'seal');
    if (canvas.dataset.era !== era) canvas.dataset.era = era;
    if (active !== index) {
      active = index;
      if (index < 0) {
        label.style.opacity = '0';
        return;
      }
      const [, , place, name, features, side] = chapters[index];
      label.dataset.side = side;
      label.dataset.era = chapters[index][6];
      label.children[0].textContent = place;
      label.children[1].textContent = name;
      label.children[2].textContent = features;
    }
    if (index < 0) return;
    const [start, end] = chapters[index];
    label.style.opacity = String(ease(t, start + 0.28, start + 0.66) * (1 - ease(t, end - 0.64, end - 0.31)));
    for (let i = 0; i < 3; i++) {
      const k = ease(t, start + 0.24 + 0.085 * i, start + 0.6 + 0.085 * i);
      const el = label.children[i] as HTMLElement;
      el.style.opacity = String(k);
      el.style.transform = 'translateY(' + (1 - k) * 8 + 'px)';
    }
  }
  const badge = document.querySelector<HTMLElement>('.sidebar-brand .seal');
  const brand = document.querySelector<HTMLElement>('.sidebar-brand .brand-text');
  const brandOpacity = brand?.style.opacity ?? '';
  const badgeOpacity = badge?.style.opacity ?? '';
  const plan = root.querySelector<HTMLElement>('.op-plan')!;
  const title = root.querySelector<HTMLElement>('.op-heading')!;
  const seal = root.querySelector<HTMLElement>('.op-stamp')!;
  const verse = root.querySelector<HTMLElement>('.op-verse')!;
  const world = root.querySelector<HTMLElement>('.op-world')!;
  let disposeFallback: (() => void) | undefined;
  let frame = 0,
    timer = 0,
    clock: Animation | undefined,
    dead = false;
  function release() {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    clock?.cancel();
    abort.abort();
    if (badge) badge.style.opacity = badgeOpacity;
    if (brand) brand.style.opacity = brandOpacity;
  }
  function finish() {
    if (dead) return;
    dead = true;
    close();
  }
  function fallback() {
    if (dead || signal.aborted) return;
    release();
    root.removeAttribute('data-film');
    root.querySelector('.op-orb')?.removeAttribute('style');
    canvas.parentElement?.removeAttribute('style');
    root.querySelector<HTMLElement>('.op-skip')!.style.removeProperty('opacity');
    root.dataset.fallback = 'true';
    for (const element of [plan, title, seal, verse, world, canvas]) element.removeAttribute('style');
    root.querySelector('.op-motto')!.textContent = '一砖一木，皆有来处';
    disposeFallback = playOpening(root, 'full', false, finish);
  }
  const onKey = (e: KeyboardEvent) => {
    if (['Tab', 'Escape', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      finish();
    }
  };
  document.addEventListener('keydown', onKey, { signal });
  root.addEventListener('click', finish, { signal });
  root.addEventListener('wheel', (e) => e.preventDefault(), { signal, passive: false });
  canvas.addEventListener('webglcontextlost', fallback, { signal });
  root.dataset.film = 'loading';
  async function begin() {
    // 序章里的听雨轩只占部分画幅。展厅的超清模型留到用户放大观察时再加载。
    const small = innerWidth < 760 || matchMedia('(pointer:coarse)').matches;
    const network = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const glb =
      small || navigator.hardwareConcurrency <= 4 || network?.saveData
        ? '/examples/song-hall-mobile.glb'
        : '/examples/song-hall.glb';
    canvas.dataset.asset = glb;
    const download = loadHall(glb, signal).catch(() => null);
    if (!badge) return fallback();
    const icon = badge;
    let home = destination(icon, root);
    window.addEventListener(
      'resize',
      () => {
        home = destination(icon, root);
      },
      { signal },
    );
    // 启动前等 GPU 完成所有景段的预绘，查询栅栏时主线程保留跳过操作。
    // 公网还要传输模型和渲染线程。等待期间仍可跳过，正片从就绪后计时。
    const preparationLimit = isLocalHost() ? 7000 : 30000;
    function watchPreparation() {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(fallback, preparationLimit);
    }
    document.addEventListener('visibilitychange', watchPreparation, { signal });
    watchPreparation();
    root.dataset.film = 'priming';
    const curtain = prepareCurtain(root, signal);
    annotate(0);

    const film = await prepareStage(canvas, signal, root.dataset.phase!, small, download, fallback, curtain.progress);
    if (signal.aborted || dead) return;
    document.removeEventListener('visibilitychange', watchPreparation);
    window.clearTimeout(timer);
    canvas.dataset.prepared = 'true';
    root.dataset.film = 'revealing';
    // 先合成 GPU 已绘制的第零帧，再淡出启动画面。此时还没有影片计时器。
    await new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve(), {once:true});
      curtain.reveal(resolve);
    });
    if (signal.aborted || dead) return;
    root.dataset.film = 'running';
    onPlaying?.();

    clock = canvas.animate([{}, {}], {
      duration: filmDuration,
      fill: 'both',
      id: 'tracing-light',
    });
    clock.onfinish = finish;
    // 切到后台的时间和主动回拨补帧的时间都不计入片长。
    function armEndGuard() {
      window.clearTimeout(timer);
      if (document.hidden || !clock || dead || signal.aborted) return;
      const left = filmDuration - Number(clock.currentTime);
      timer = window.setTimeout(() => {
        if (document.hidden) return;
        if (clock?.playState === 'running' && Number(clock.currentTime) < filmDuration) armEndGuard();
        else finish();
      }, Math.max(0, left) + 1500);
    }
    armEndGuard();
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          window.clearTimeout(timer);
          clock?.pause();
        } else {
          clock?.play();
          armEndGuard();
        }
      },
      { signal },
    );
    const skip = root.querySelector<HTMLElement>('.op-skip')!;
    // prime 已经画过这一帧，避免在第一拍重复提交全场景。
    canvas.dataset.time = '0';
    let last = 0,
      stalls = 0;
    function tick() {
      if (signal.aborted || dead) return;
      frame = requestAnimationFrame(tick);
      let t = Number(clock!.currentTime) / 1000;
      // 上一帧还在绘制时不排队，也不把同一次等待重复记作多次卡顿。
      if (t === last || document.hidden || film.busy) return;
      if (clock!.playState === 'running' && last >= 0) {
        stalls = t - last > 0.112 ? stalls + 1 : Math.max(0, stalls - 1);
        if (stalls >= 6) return fallback();
        // 偶发长帧保留中间镜头，避免一次跨过整段转场。
        if (t - last > 0.064 && t < 19.36) {
          t = last + 0.05;
          clock!.currentTime = t * 1000;
        }
      }
      try {
        // 同一台时钟驱动片尾投影及页面徽标。末段按实时位置测量，覆盖侧栏收起和屏幕旋转。
        if (t >= 17.5) home = destination(icon, root);
        film.paint(t, home, clock!.playState === 'running');
        last = t;
        if (signal.aborted) return;
        annotate(t);
        canvas.dataset.time = String(Math.round(t * 1000));

        icon.style.opacity = String(ease(t, 19.02, 19.28));
        if (brand) brand.style.opacity = String(ease(t, 19.05, 19.47));
        title.style.opacity = String(ease(t, 16.63, 17.22) * (1 - ease(t, 17.66, 18.03)));
        verse.style.opacity = String(ease(t, 16.87, 17.38) * (1 - ease(t, 17.53, 17.91)));
        skip.style.opacity = String(1 - ease(t, 16.64, 17.14));
        const press = ease(t, 17.1, 17.39);
        seal.style.opacity = String(press);
        seal.style.transform = 'scale(' + (1.13 - press * 0.13) + ')';
      } catch {
        fallback();
      }
    }
    tick();
  }
  begin().catch(fallback);
  return () => {
    dead = true;
    release();
    disposeFallback?.();
  };
}
