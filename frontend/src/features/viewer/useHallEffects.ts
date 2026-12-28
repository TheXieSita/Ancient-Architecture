import { useEffect, useLayoutEffect, useRef } from 'react';
import { parts, hotspotPosition, route } from './hall';
import { TOUR_STOP_MS, reducedMotion, type ViewerState } from './viewerState';
import { type CameraControls } from './useCameraControls';

export function useHallEffects(state: ViewerState, controls: CameraControls) {
  const {
    active, shell, element, quiet, setQuiet, ready, material, scene, layer, setLayer, pins, selected, tour,
    step, paused, pause, tourOwnedLayer, tourClock, tourFill, song, exposure, light
  } = state;
  const {
    aim, inspect, stopRotation
  } = controls;
  useEffect(() => {
    const m = element.current;
    if (!ready || !m) return;
    m.setAttribute('exposure', String(song ? exposure : 0.95));
    m.setAttribute('environment-image', light);
    if (!song) return;
    for (const mat of m.model?.materials || []) {
      const lamp = mat.name.endsWith('朱砂灯绢');
      if (lamp || mat.name.endsWith('素窗纸')) {
        const power = (lamp ? 1 : 0.27) * (scene === 'night' ? 1.48 : scene === 'dusk' ? 1 : 0.06);
        mat.setEmissiveFactor([power, power * (lamp ? 0.22 : 0.53), power * 0.15]);
      }
    }
  }, [ready, scene, song, element, exposure, light]);
  useEffect(() => {
    const m = element.current;
    if (!active || !ready || !m || !song) return;
    m.pause();
    const from = m.currentTime;
    if (from === layer) return;
    if (from <= 1 && layer <= 1 && !quiet) {
      let id = 0;
      const t = performance.now();
      const tick = (now: number) => {
        if (element.current !== m) return;
        const u = Math.min(1, Math.max(0, (now - t) / 700));
        m.currentTime = from + (layer - from) * u * u * (3 - 2 * u);
        if (u < 1) id = requestAnimationFrame(tick);
      };
      id = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(id);
    }
    m.currentTime = layer === 4 ? 3.99999 : layer;
  }, [active, ready, layer, song, quiet, element]);
  // 只响应画布上的热点。再次选择同一编号时，讲解不变，但热点仍会收起。
  const pinActivation = useRef<'keyboard' | 'pointer' | null>(null);
  useLayoutEffect(() => {
    const source = pinActivation.current;
    pinActivation.current = null;
    if (!source || !active || !ready || pins || selected < 0) return;
    const reading = shell.current?.querySelector('.viewer-reading');
    const summary = reading?.querySelector('.hall-summary');
    if (!reading?.clientHeight || !summary) return;
    const box = summary.getBoundingClientRect();
    const top = box.top - reading.getBoundingClientRect().top;
    if (top < 0 || top + box.height > reading.clientHeight) {
      reading.scrollBy({ top, behavior: 'instant' });
    }
    if (source === 'keyboard') {
      summary.querySelector<HTMLButtonElement>('.hall-note button')?.focus({ preventScroll: true });
    }
  }, [active, ready, pins, selected, shell]);
  useEffect(() => {
    const m = element.current;
    if (!active || !ready || !m || !pins) return;
    const buttons = parts.flatMap((part, i) => {
      const position = hotspotPosition(part, layer);
      if (!position) return [];
      const [title] = part;
      const button = document.createElement('button');
      button.className = 'bare hall-pin';
      button.slot = 'hotspot-' + i;
      button.dataset.position = position;
      // 正脊标记落在脊身前缘，屋面标记落在前坡。低机位仍能看到脊身。
      button.dataset.normal = i < 2 ? '0 0.8 0.6' : '0 0 1';
      button.dataset.visibilityAttribute = 'facing';
      button.title = title;
      button.setAttribute('aria-label', '观察' + title);
      button.textContent = String(i + 1).padStart(2, '0');
      button.onclick = event => {
        pinActivation.current = event.detail === 0 ? 'keyboard' : 'pointer';
        inspect(i);
      };
      m.append(button);
      return button;
    });
    // 模型旋转后只保留面向镜头且不压住其它标记的按钮。下拉菜单始终可选全部构件。
    const arrange = () => {
      const shown: DOMRect[] = [];
      const positions = buttons.map((b) => b.getBoundingClientRect());
      for (const [idx, b] of buttons.entries()) {
        const rect = positions[idx];
        const visible =
          rect.width > 0 &&
          b.hasAttribute('data-facing') &&
          !shown.some(
            (other) =>
              Math.abs(other.left - rect.left) < rect.width + 3 &&
              Math.abs(other.top - rect.top) < rect.height + 3,
          );
        if (visible) shown.push(rect);
        b.style.visibility = visible ? 'visible' : 'hidden';
      }
    };
    let frame = requestAnimationFrame(arrange);
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(arrange);
    };
    const observer = new MutationObserver(schedule);
    buttons.forEach((b) => observer.observe(b, { attributes: true, attributeFilter: ['data-facing'] }));
    m.addEventListener('camera-change', schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(m);
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      m.removeEventListener('camera-change', schedule);
      buttons.forEach((b) => b.remove());
    };
  }, [active, ready, pins, layer, element, inspect]);
  useEffect(() => {
    const m = element.current;
    if (!active || !m || !ready || tour < 0 || paused) return;
    const [, target, orbit] = route[tour];
    const o = m.getCameraOrbit(),
      c = m.getCameraTarget();
    const from = [c.x, c.y, c.z, (o.theta * 180) / Math.PI, (o.phi * 180) / Math.PI, o.radius];
    const to = (target + ' ' + orbit).split(' ').map(parseFloat);
    to[3] = from[3] + (((to[3] - from[3] + 540) % 360) - 180);
    const clock = tourClock.current;
    const start = performance.now(), duration = clock.remaining;
    function advance() {
      if (clock !== tourClock.current || element.current !== m) return;
      tourClock.current = { remaining: TOUR_STOP_MS };
      if (tour === route.length - 1) {
        tourOwnedLayer.current = false;
        step(-1);
        setLayer(0);
      } else step(tour + 1);
    }
    if (quiet) {
      // One discrete view per stop, with no continuous camera writes.
      aim(target, orbit);
      const timer = window.setTimeout(advance, duration);
      return () => {
        clearTimeout(timer);
        clock.remaining = Math.max(1, duration - (performance.now() - start));
      };
    }
    let frame = 0;
    let lastMark = -1;
    function tick(now: number) {
      if (clock !== tourClock.current || element.current !== m) return;
      const u = Math.min(1, Math.max(0, (now - start) / duration));
      clock.remaining = Math.max(1, duration * (1 - u));
      // 与镜头共用时钟。只在进度移动约一个像素时写入，不逐帧触发 React 更新。
      const mark = Math.floor((1 - clock.remaining / TOUR_STOP_MS) * 48);
      if (mark !== lastMark && tourFill.current) {
        tourFill.current.style.transform = 'scaleX(' + mark / 48 + ')';
        lastMark = mark;
      }
      const v = (1 - Math.cos(u * Math.PI)) / 2;
      const [x, y, z, a, b, r] = from.map((n, i) => n + (to[i] - n) * v);
      aim([x, y, z].join(' '), a + 'deg ' + b + 'deg ' + r + 'm');
      if (u < 1) frame = requestAnimationFrame(tick);
      else advance();
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, tour, paused, ready, quiet, aim, element, tourClock, tourFill, tourOwnedLayer, step, setLayer]);

  useEffect(() => {
    if (!ready || !song || !material) return;
    const group = [
      '正脊',
      '屋面',
      '滴水',
      '翼角',
      '铺作',
      '额枋',
      '柱网',
      '柱础',
      '窗棂',
      '匾额',
      '台基',
      '漏石',
    ][selected];
    const matches =
      element.current?.model?.materials.filter((m) =>
        group
          ? (m.name.startsWith(group + '·') && !m.name.endsWith('素窗纸')) ||
            (selected === 10 && m.name.startsWith('台阶·'))
          : m.name.split('·').at(-1) === material,
      ) || [];
    const original = matches.map((m) => [...m.emissiveFactor] as [number, number, number]);
    matches.forEach((m) =>
      m.setEmissiveFactor(
        m.name === '听雨轩匾额' ? [0.03, 0.016, 0.002] : group ? [0.155, 0.067, 0.012] : [0.42, 0.18, 0.024],
      ),
    );
    return () => matches.forEach((m, i) => m.setEmissiveFactor(original[i]));
  }, [material, song, ready, selected, scene, element]);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => {
      setQuiet(reducedMotion());
      if (reducedMotion()) stopRotation();
    };
    const preferences = new MutationObserver(motion);
    preferences.observe(document.documentElement, { attributes: true, attributeFilter: ['data-power', 'data-motion'] });
    media.addEventListener('change', motion);
    motion();
    const onVisibility = () => {
      if (document.hidden) {
        stopRotation();
        pause(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      media.removeEventListener('change', motion);
      preferences.disconnect();
    };
  }, [pause, setQuiet, stopRotation]);

  useEffect(() => {
    if (ready) element.current?.setAttribute('interpolation-decay', quiet ? '0' : '100');
  }, [quiet, ready, element]);

}
