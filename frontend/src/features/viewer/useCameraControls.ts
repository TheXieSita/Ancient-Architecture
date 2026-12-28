import { useCallback, useEffect } from 'react';
import { parts, meters } from './hall';
import { useAssistantScene, type Command } from '../lingling/scene';
import { saveBlob } from '../../lib/native';
import { fitHallOrbit, type ViewName, TOUR_STOP_MS, type ViewerState } from './viewerState';

export function useCameraControls(state: ViewerState) {
  const {
    active, url, onReview, detailViews, homeOrbit, shell, host, element, quiet, ready, error,
    setError, setBusy, setRotating, setMaterial, opaque, setActivePreset, layer, setLayer, pins,
    setPins, selected, select, step, pause, tourOwnedLayer, setPlacardDismissed, setPlacardFocus,
    tourClock, song, layers
  } = state;
  // The model owns native listeners for its whole lifetime. Keep their
  // cancellation callbacks stable across progress, scene and camera updates.
  const stopRotation = useCallback(() => {
    element.current?.removeAttribute('auto-rotate');
    setRotating(false);
  }, [element, setRotating]);

  const stopTour = useCallback(() => {
    tourClock.current = { remaining: TOUR_STOP_MS };
    step(-1);
    pause(false);
    if (tourOwnedLayer.current) {
      tourOwnedLayer.current = false;
      setLayer(0);
    }
  }, [tourClock, step, pause, tourOwnedLayer, setLayer]);

  const aim = useCallback((target: string, orbit: string) => {
    const m = element.current;
    if (!m) return;
    if (m.turntableRotation) m.resetTurntableRotation();
    m.cameraTarget = meters(target);
    m.cameraOrbit = orbit;
    m.fieldOfView = '30deg';
    if (quiet) m.jumpCameraToGoal();
  }, [element, quiet]);

  const inspect = useCallback((i: number) => {
    stopTour();
    stopRotation();
    setActivePreset('');
    select(i);
    tourOwnedLayer.current = false;
    setLayer(0);
    setPins(false);
    setMaterial(parts[i][3]);
    aim(parts[i][1], parts[i][2]);
  }, [stopTour, stopRotation, setActivePreset, select, tourOwnedLayer, setLayer, setPins, setMaterial, aim]);

  const resetView = useCallback((jump = true) => {
    stopTour();
    setLayer(0);
    setPins(false);
    select(-1);
    setMaterial('');
    stopRotation();
    setActivePreset('');
    const el = element.current;
    if (!el) return;
    el.resetTurntableRotation();
    el.cameraOrbit = song ? fitHallOrbit(el, homeOrbit) : homeOrbit;
    el.fieldOfView = 'auto';
    el.cameraTarget = song ? '0m 1.86m 0m' : 'auto auto auto';
    if (jump || quiet) el.jumpCameraToGoal();
  }, [stopTour, setLayer, setPins, select, setMaterial, stopRotation, setActivePreset, element, homeOrbit, song, quiet]);

  function camera(label: string, match: RegExp, apply: () => void): Command {
    return {label, match, result: '已调用展厅的「' + label + '」。', run() {
      if (!active || !element.current?.loaded || !shell.current?.getClientRects().length) throw Error('模型还没准备好。');
      apply();
      host.current?.scrollIntoView({block: 'nearest'});
    }};
  }
  useAssistantScene(active && url.startsWith('/examples/') ? {
    section: 'gallery',
    status: (song ? '听雨轩' : '灰瓦屋') + ' · ' + (error ? '模型加载失败' : !ready ? '模型加载中' :
      selected >= 0 ? parts[selected][0] + '。' + parts[selected][4] : layers[layer] + (pins ? ' · 热点已开启' : '')),
    commands: !ready || error ? [] : [
      ...(song ? [
        camera('揭顶', /揭顶|揭开.*屋[顶盖]|掀开.*屋顶|拆开.*屋顶/, () => study(2)),
        camera('结构分解', /结构分解|分解结构|拆解|分层展示/, () => study(3)),
        camera('室内书斋', /室内|书斋内部/, () => study(1)),
        camera('独看斗拱', /独看斗拱|单独.*斗拱|只看斗拱/, () => study(4)),
        camera('构件热点', /构件热点|显示热点/, () => setPins(true)),
        ...parts.map(([name], i) => camera('定位' + name,
          new RegExp(['正脊|屋脊','歇山|屋顶','瓦当|滴水','飞檐|翼角','斗拱|斗栱','梁架|额枋','立柱|柱子','柱础|柱脚','门窗|窗棂','匾额','台基','庭院|太湖石'][i]), () => inspect(i))),
      ] : []),
      camera('恢复视角', /复位|重置视角|恢复.*视角|完整建筑|回到全景/, () => resetView()),
      camera('正面视角', /正视图|正面/, () => preset('front')),
      camera('俯视图', /俯视|顶视/, () => preset('top')),
      camera('放大', /放大|拉近/, () => element.current?.zoom(1)),
      camera('缩小', /缩小|拉远/, () => element.current?.zoom(-1)),
    ],
  } : undefined);
  function study(i: number) {
    resetView(false);
    tourOwnedLayer.current = false;
    setLayer(i);
    setPlacardDismissed(false);
    setPlacardFocus('layer');
    if (i === 1) aim('0 1.48 0', '0deg 89deg 2.25m');
    // The oblique top view also needs vertical room for the front steps.
    if (i === 2) aim('0 1.4 0', fitHallOrbit(element.current, '28deg 39deg 16m', 21.5));
    if (i === 3) aim('0 3 .1', fitHallOrbit(element.current, '32deg 74deg 20m'));
    if (i === 4) aim('0 2.96 .18', fitHallOrbit(element.current, '26deg 68deg 10m'));
  }

  function preset(view: ViewName) {
    stopTour();
    setLayer(0);
    setPins(false);
    select(-1);
    setMaterial('');
    stopRotation();
    setActivePreset(view);
    const el = element.current!;
    el.resetTurntableRotation();
    const c = el.getBoundingBoxCenter();
    const d = el.getDimensions();
    el.cameraTarget =
      view === 'eave'
        ? `${c.x}m ${c.y + d.y * 0.25}m ${c.z}m`
        : view === 'door'
          ? `${c.x}m ${c.y - d.y * 0.19}m ${c.z + d.z * 0.35}m`
          : 'auto auto auto';
    el.cameraOrbit =
      view === 'top'
        ? '0deg 6deg 108%'
        : view === 'iso'
          ? '45deg 54.736deg 105%'
          : view === 'front'
            ? '0deg 75deg 105%'
            : view === 'side'
              ? '90deg 75deg 105%'
              : view === 'back'
                ? '180deg 75deg 105%'
                : view === 'angle'
                  ? '45deg 72deg 105%'
                  : view === 'door'
                    ? '0deg 82deg 52%'
                    : '35deg 65deg 45%';
    const detail = detailViews?.[view];
    if (detail) {
      el.cameraTarget = detail.target;
      el.cameraOrbit = song && view !== 'door' && view !== 'eave'
        ? fitHallOrbit(el, detail.orbit) : detail.orbit;
    }
    if (song && view === 'top') el.cameraOrbit = fitHallOrbit(el, '0deg 5deg 15.5m', 18);
    if (song && view === 'iso') el.cameraOrbit = fitHallOrbit(el, '45deg 55deg 19m', 21);
    el.fieldOfView = '30deg';
    if (quiet) el.jumpCameraToGoal();
  }

  async function review() {
    if (!onReview || !element.current) return;
    setBusy(true);
    setError('');
    try {
      await onReview(await element.current.toBlob({ mimeType: 'image/png' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : '截图复核失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  // Keep the export controls in view through both the animated and instant
  // native details expansion, without scrolling the surrounding document.
  useEffect(() => {
    const panel = shell.current?.querySelector('.viewer-bar');
    const reading = panel?.closest('.viewer-reading');
    const fold = panel?.querySelector<HTMLDetailsElement>('.hall-export');
    if (!active || !ready || !panel || !fold) return;
    const observer = new ResizeObserver(() => {
      if (!fold.open) return;
      // Narrow classrooms put both native viewpoint menus and the reading
      // panel in one scrollport. A wide canvas retains its own bottom bar.
      const scroller = reading?.clientHeight ? reading : panel;
      scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(fold);
    return () => observer.disconnect();
  }, [active, ready, shell]);

  async function capture() {
    if (!element.current) return;
    setBusy(true);
    setError('');
    try {
      let blob = await element.current.toBlob({ mimeType: 'image/png' });
      if (opaque) {
        const bitmap = await createImageBitmap(blob);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw Error('截图画布不可用');
          ctx.fillStyle = '#eeede8';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(bitmap, 0, 0);
          blob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(Error('无法导出截图'))), 'image/png'),
          );
        } finally {
          bitmap.close();
        }
      }
      saveBlob(blob, '建筑视角.png', setError);
    } catch {
      setError('截图导出失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return { stopTour, aim, inspect, study, stopRotation, resetView, preset, review, capture };
}

export type CameraControls = ReturnType<typeof useCameraControls>;
