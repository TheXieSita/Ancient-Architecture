import { IconButton } from '../../ui/Button';
import { route } from './hall';
import { ViewChoices } from './ViewChoices';
import { Plus, Minus, Palette, Camera, Maximize2, Minimize2, RotateCcw, RotateCw, Play, Pause, Mouse } from 'lucide-react';
import { HALL_POSTER, useViewerState } from './viewerState';
import { useCameraControls } from './useCameraControls';

import { useHallEffects } from './useHallEffects';
import { useModelLifecycle } from './useModelLifecycle';
import { ViewerPanel } from './ViewerPanel';
import './viewer.css';

export type { ViewName, DetailViews } from './viewerState';

export function Viewer(props: Parameters<typeof useViewerState>[0]) {
  const state = useViewerState(props);
  const controls = useCameraControls(state);
  useHallEffects(state, controls);
  useModelLifecycle(state, controls);
  const {
    active, url, shell, host, element, started, ready, error, setError, busy, full, attempt, rotating,
    setRotating, progress, activePreset, scene, setScene, setLayer, selected, tour, step,
    paused, pause, tourOwnedLayer, setPlacardDismissed, song, preview
  } = state;
  const {
    stopTour, inspect, stopRotation, resetView, preset, capture
  } = controls;
  return (
    <section ref={shell} className={song ? 'repair-view hall-song' : 'repair-view'} data-stand={scene}>
      {started && song && !attempt && <link rel="preload" as="fetch" href={url} crossOrigin="anonymous" />}
      <div className="viewer-stage">
        <div ref={host} className="viewer-host" inert={!ready || !active} data-preview={preview || undefined} />
        {preview ? (
          <div className="hall-preview" role="status">
            <img className="viewer-poster" src={HALL_POSTER} alt="" fetchPriority="high" />
            <span>{progress >= 95 ? '准备三维视角…' : `载入三维模型中… ${progress}%`}</span>
            <progress value={progress} max={100} aria-label="三维模型加载进度" />
          </div>
        ) : !ready && !error && (
          <div className="viewer-overlay" role="status">
            <div className="viewer-progress-card">
              <strong>载入三维模型中… {progress}%</strong>
              <progress value={progress} max={100} />
            </div>
          </div>
        )}
        {(ready || preview) && (
          <>
            <div className="hall-tools" role="group" aria-label="展厅工具" inert={preview}>
              {(
                [
                  ['放大', Plus, () => element.current!.zoom(1), true],
                  ['缩小', Minus, () => element.current!.zoom(-1), true],
                  ['恢复默认视角', RotateCcw, resetView, true],
                  [
                    rotating ? '暂停旋转' : '缓慢自动旋转',
                    RotateCw,
                    () => {
                      if (rotating) stopRotation();
                      else {
                        stopTour();
                        element.current!.setAttribute('auto-rotate', '');
                        setRotating(true);
                      }
                    },
                    true,
                  ],
                  [
                    scene === 'ink' ? '宣纸背景' : '博物馆背景',
                    Palette,
                    () => setScene(scene === 'ink' ? 'paper' : 'ink'),
                    false,
                  ],
                  [
                    full ? '退出全屏' : '全屏查看',
                    full ? Minimize2 : Maximize2,
                    async () => {
                      try {
                        if (full) await document.exitFullscreen();
                        else await shell.current!.requestFullscreen();
                      } catch {
                        setError('当前浏览器无法切换全屏。');
                      }
                    },
                    false,
                  ],
                  ['快速截图', Camera, capture, false],
                ] as const
              ).map(([name, Icon, action, interruptsTour], index) => (
                <IconButton
                  key={index}
                  className="bare"
                  data-tool={Icon===Palette?'appearance':Icon===Camera?'capture':Icon===Maximize2||Icon===Minimize2?'screen':'camera'}
                  aria-pressed={Icon===RotateCw ? rotating : undefined}
                  icon={Icon}
                  label={name}
                  disabled={busy && Icon === Camera}
                  onClick={() => {
                    if (interruptsTour) stopTour();
                    action();
                  }}
                />
              ))}
            </div>
            <span className="hall-gesture" inert={preview}>
              <Mouse size={16} aria-hidden /> 拖动旋转，滚轮或双指缩放
            </span>
          </>
        )}
      </div>

      <div className="viewer-reading" role="region" aria-label={song ? '视角、分层、构件与导出' : '视角与导出'}>
        {(ready || preview) && (
          <div className="hall-scene" inert={preview}>
            <label className="hall-setting">
              <span>展陈</span>
              <select aria-label="展陈环境" value={scene} onChange={(e) => setScene(e.target.value)}>
                <option value="ink">博物馆</option>
                <option value="paper">宣纸画卷</option>
                <option value="mist">晨雾</option>
                <option value="dusk">黄昏</option>
                <option value="night">夜景</option>
              </select>
            </label>
            {song &&
              (tour < 0 ? (
                <button
                  className="small primary"
                  onClick={() => {
                    resetView();
                    pause(false);
                    tourOwnedLayer.current = true;
                    setLayer(1);
                    setPlacardDismissed(false);
                    step(0);
                  }}
                >
                  <Play size={15} aria-hidden /> 沉浸式导览
                </button>
              ) : (
                <>
                  <button className="small primary" onClick={() => pause(!paused)}>
                    {paused ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
                    {paused ? '继续' : '暂停'} · {route[tour][0]}
                  </button>
                  <button className="small" onClick={() => resetView(false)}>
                    退出导览
                  </button>
                </>
              ))}
          </div>
        )}
        <ViewChoices ready={ready} song={song} activePreset={activePreset} selected={selected} preset={preset} inspect={inspect}/>
        <ViewerPanel state={state} controls={controls}/>
      </div>
    </section>
  );
}
