import { useEffect, useLayoutEffect, useRef } from 'react';
import { prepareHallFrame } from './hallFrame';
import { loadViewer } from './loadViewer';
import { fitHallOrbit, type ModelElement, reducedMotion, type ViewerState } from './viewerState';
import { type CameraControls } from './useCameraControls';

export function useModelLifecycle(state: ViewerState, controls: CameraControls) {
  const {
    active, url, syncGroup, preserveCamera, homeOrbit, shell, host, element, saved, started,
    setStarted, setReady, setError, setFull, attempt, setRotating, setProgress,
    setMaterial, setActivePreset, setLayer, setPins, select, pause, tourOwnedLayer, song, exposure,
    light
  } = state;
  const {
    stopTour, stopRotation, resetView
  } = controls;
  // Read the latest committed scene once when the element is attached.
  // Live lighting changes belong to useHallEffects and must not reload the GLB.
  const initialLighting = useRef({ light, exposure });
  useLayoutEffect(() => {
    initialLighting.current = { light, exposure };
  }, [light, exposure]);

  useEffect(() => {
    const changed = () => {
      const full = !!shell.current && document.fullscreenElement === shell.current;
      element.current?.setAttribute('touch-action', full ? 'none' : 'pan-y');
      setFull(full);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [element, setFull, shell]);

  // Keep the GLB attached. model-viewer observes display:none via IntersectionObserver
  // and skips GPU draws. Disconnecting the element would dispose its decoded geometry.
  useLayoutEffect(() => {
    if (active) {
      setStarted(true);
      return;
    }
    stopRotation();
    if (tourOwnedLayer.current && element.current?.loaded) {
      resetView();
      element.current.currentTime = 0;
    } else stopTour();
    element.current?.pause();
    if (document.fullscreenElement === shell.current && shell.current) void document.exitFullscreen().catch(() => {});
  }, [active, element, resetView, setStarted, shell, stopRotation, stopTour, tourOwnedLayer]);

  useEffect(() => {
    if (!started) return;
    const controller = new AbortController();
    const opts = { signal: controller.signal };
    stopTour();
    setLayer(0);
    setPins(false);
    select(-1);
    setMaterial('');
    setReady(false);
    setError('');
    setProgress(0);
    setRotating(false);
    setActivePreset('');

    let startupFrame = 0;
    loadViewer()
      .then(async () => {
        if (controller.signal.aborted) return;
        // Keep the WebGL context startup out of the script evaluation task.
        if (song) await new Promise<void>(resolve => {
          startupFrame = requestAnimationFrame(() => resolve());
        });
        if (controller.signal.aborted || !host.current) return;
        const el = document.createElement('model-viewer') as ModelElement;
        const initial = initialLighting.current;
        const attrs: Record<string, string> = {
          'camera-controls': '',
          alt: '可旋转的建筑外观模型',
          'touch-action': shell.current && document.fullscreenElement===shell.current ? 'none' : 'pan-y',
          'interaction-prompt': 'none',
          'interpolation-decay': reducedMotion() ? '0' : '100',
          'rotation-per-second': '8deg',
          'auto-rotate-delay': '0',
          'camera-orbit': song ? fitHallOrbit(host.current, homeOrbit) : homeOrbit,
          'camera-target': song ? '0m 1.86m 0m' : 'auto auto auto',
          'min-camera-orbit': song ? 'auto 4deg .4m' : 'auto 6deg 42%',
          'max-camera-orbit': song ? 'auto 116deg 240%' : 'auto 88deg 230%',
          'shadow-intensity': '0.85',
          'shadow-softness': '0.85',
          'environment-image': initial.light,
          'tone-mapping': 'neutral',
          exposure: String(song ? initial.exposure : 0.95),
        };
        for (const [k, value] of Object.entries(attrs)) el.setAttribute(k, value);

        let firstFrame: Promise<void> | undefined;
        if (song) {
          el.setAttribute('animation-name', 'Study');
          el.addEventListener(
            'before-render',
            () => { firstFrame = prepareHallFrame(el, controller.signal); },
            { ...opts, once: true },
          );
        }
        el.addEventListener(
          'load',
          async () => {
            if (preserveCamera && saved.current) {
              const s = saved.current;
              el.cameraOrbit = s.orbit;
              el.cameraTarget = s.target;
              el.fieldOfView = s.fov;
              el.resetTurntableRotation(s.rotation);
              el.jumpCameraToGoal();
            }
            if (firstFrame) await firstFrame;
            if (!controller.signal.aborted && element.current === el) setReady(true);
          },
          opts,
        );
        el.addEventListener(
          'progress',
          (e) => {
            if (e instanceof CustomEvent && typeof e.detail?.totalProgress === 'number') {
              setProgress(Math.round(e.detail.totalProgress * 100));
            }
          },
          opts,
        );
        for (const ev of ['pointerdown', 'wheel', 'keydown'])
          el.addEventListener(
            ev,
            () => {
              stopTour();
              stopRotation();
              setActivePreset('');
            },
            opts,
          );
        el.addEventListener(
          'error',
          () => {
            setReady(false);
            setError('模型加载失败，请重试或检查 WebGL 支持。');
          },
          opts,
        );

        el.addEventListener('model-visibility', (event) => {
          if (!(event as CustomEvent).detail.visible) {
            stopRotation();
            pause(true);
          }
        }, opts);
        if (syncGroup) {
          el.addEventListener(
            'camera-change',
            (event) => {
              if ((event as CustomEvent).detail?.source !== 'user-interaction') return;
              setActivePreset('');
              const { theta, phi } = el.getCameraOrbit();
              window.dispatchEvent(
                new CustomEvent('house-orbit', {
                  detail: { syncGroup, source: el, theta, phi, fov: el.getFieldOfView() },
                }),
              );
            },
            opts,
          );
          window.addEventListener(
            'house-orbit',
            (event) => {
              const d = (event as CustomEvent).detail;
              if (d.syncGroup !== syncGroup || d.source === el || !el.loaded) return;
              el.cameraOrbit = `${d.theta}rad ${d.phi}rad auto`;
              el.fieldOfView = `${d.fov}deg`;
              el.jumpCameraToGoal();
            },
            opts,
          );
        }

        const source = new URL(url, location.href);
        if (attempt) source.searchParams.set('viewer_retry', String(attempt));
        el.setAttribute('src', attempt ? source.href : url);
        host.current.replaceChildren(el);
        element.current = el;
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });

    return () => {
      cancelAnimationFrame(startupFrame);
      if (preserveCamera && element.current?.loaded) {
        const e = element.current;
        const o = e.getCameraOrbit();
        saved.current = {
          orbit: `${o.theta}rad ${o.phi}rad ${o.radius}m`,
          target: e.cameraTarget,
          fov: e.getFieldOfView() + 'deg',
          rotation: e.turntableRotation,
        };
      }
      controller.abort();
      element.current?.removeAttribute('src');
      element.current?.remove();
      element.current = null;
    };
  }, [
    started, url, syncGroup, attempt, preserveCamera, homeOrbit, song, element, host, saved, shell,
    stopTour, stopRotation, pause, select, setLayer, setPins, setMaterial, setActivePreset,
    setReady, setError, setProgress, setRotating,
  ]);

}
