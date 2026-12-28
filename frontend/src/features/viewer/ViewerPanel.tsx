import { IconButton } from '../../ui/Button';
import { HallDiagram } from './HallDiagram';
import { parts, route } from './hall';
import { X, Camera, Download, ScanEye, MapPin } from 'lucide-react';
import { saveJson } from '../../lib/native';
import { Fold, Notice } from '../../ui/kit';
import { LAYER_NOTES, MATERIAL_NOTES, TOUR_NOTES, type ViewerState } from './viewerState';
import { type CameraControls } from './useCameraControls';

export function ViewerPanel({state, controls}: {state: ViewerState; controls: CameraControls}) {
  const {
    url, onReview, element, ready, error, setError, busy, retry, material, setMaterial, opaque,
    setOpaque, scene, layer, pins, setPins, selected, select, tour, paused, placardDismissed,
    setPlacardDismissed, placardFocus, setPlacardFocus, tourFill, song, layers, exposure, light,
    accents
  } = state;
  const {
    stopTour, inspect, study, resetView, review, capture
  } = controls;
  return (
      <div className="viewer-bar">
        <div className="hall-panel" inert={!ready}>
          {song && (
            <div className="hall-summary" aria-live="polite" aria-atomic="true">
              {selected >= 0 && (
                <aside className="hall-note" key={selected}>
                  <div className="hall-note-meta">
                    <span className="hall-note-no">构件 {String(selected + 1).padStart(2, '0')}</span>
                    <span className="hall-note-mat">{parts[selected][3]}</span>
                  </div>
                  <div className="hall-note-body">
                    <strong>{parts[selected][0]}</strong>
                    <p>{parts[selected][4]}</p>
                  </div>
                  <IconButton
                    icon={X}
                    className="bare"
                    label="关闭讲解"
                    onClick={() => {
                      select(-1);
                      setMaterial('');
                    }}
                  />
                </aside>
              )}
              {selected < 0 && (placardDismissed || (tour < 0 && layer === 0 && !material) ? (
                <div className="hall-intro">
                  <span className="hall-placard-tag">原创教学模型</span>
                  <strong>{pins ? '选择一个构件' : '从屋脊看起'}</strong>
                  <p>{pins
                    ? '点击建筑上的编号查看构件。背面的标记会自动收起，也可以从下方列表定位。'
                    : '沿着正脊看向两端，屋面在檐角处轻轻翘起。试试揭顶，看看瓦面下的梁架。'}</p>
                </div>
              ) : (
                <aside key={tour + ':' + layer + ':' + material} className={'hall-placard' + (tour < 0 ? ' dismissible' : '')} aria-live="polite">
                  {tour >= 0 ? (
                    <>
                      <div className="hall-tour-head">
                        <span className="hall-placard-tag">沉浸导览 · {String(tour + 1).padStart(2, '0')} / {String(route.length).padStart(2, '0')}</span>
                        <span className="hall-tour-status">{paused ? '已暂停' : route[tour + 1] ? '下站 · ' + route[tour + 1][0] : '终站'}</span>
                      </div>
                      <div className="hall-tour-track" aria-hidden="true">
                        {route.map(([name], index) => (
                          <span key={name} className={index < tour ? 'passed' : index === tour ? 'current' : ''}>
                            {index === tour && <span ref={tourFill}/>}
                          </span>
                        ))}
                      </div>
                      <strong>{route[tour][0]}</strong>
                      <p>{TOUR_NOTES[tour]}</p>
                    </>
                  ) : material && (placardFocus === 'material' || layer === 0) ? (
                    <>
                      <span className="hall-placard-tag">材质高亮</span>
                      <strong>{material}</strong>
                      <p>{MATERIAL_NOTES[material] || '金色微光标示当前教学构件材质分布，原 GLB 资产保持不变。'}</p>
                    </>
                  ) : layer > 0 && LAYER_NOTES[layer] ? (
                    <>
                      <span className="hall-placard-tag">{LAYER_NOTES[layer].tag}</span>
                      <strong>{LAYER_NOTES[layer].title}</strong>
                      <p>{LAYER_NOTES[layer].desc}</p>
                    </>
                  ) : (
                    <>
                      <span className="hall-placard-tag">材质高亮勘验</span>
                      <strong>{material}</strong>
                      <p>{MATERIAL_NOTES[material] || '金色微光标示当前教学构件材质分布，原 GLB 资产保持不变。'}</p>
                    </>
                  )}
                  {tour < 0 && (
                    <IconButton
                      icon={X}
                      className="bare"
                      label="收起展签"
                      onClick={() => setPlacardDismissed(true)}
                    />
                  )}
                </aside>
              ))}
            </div>
          )}
          {song && (
            <div className="hall-controls">
              <section className="hall-layers">
                <h2>分层研习</h2>
                <div className="hall-seg" role="group" aria-label="分层研习">
                  {layers.map((name, i) => (
                    <button className="bare" key={i} data-layer={i} aria-pressed={layer === i} onClick={() => study(i)}>
                      <HallDiagram layer={i} />
                      {name}
                    </button>
                  ))}
                </div>
              </section>
              <div className="hall-parts" role="group" aria-label="构件观察">
                <button
                  className="small"
                  aria-pressed={pins}
                  aria-label="构件热点"
                  onClick={() => setPins((shown) => !shown)}
                >
                  <MapPin size={16} aria-hidden /> {pins ? '隐藏热点' : '显示热点'}
                </button>
                <select
                  aria-label="构件讲解"
                  value={selected}
                  onChange={(e) => (+e.target.value < 0 ? resetView() : inspect(+e.target.value))}
                >
                  <option value={-1}>定位构件</option>
                  {parts.map(([name], i) => (
                    <option key={name} value={i}>
                      {String(i + 1).padStart(2, '0')}　{name}
                    </option>
                  ))}
                </select>
              </div>
              <section className="viewer-presets">
                <h2>材质高亮</h2>
                <div className="hall-seg" role="group" aria-label="材质高亮">
                  {accents.filter((name) =>
                    !ready || element.current?.model?.materials.some((m) => m.name.split('·').at(-1) === name),
                  ).map((name) => (
                    <button
                      key={name}
                      className="bare"
                      aria-label={name}
                      aria-pressed={selected < 0 && material === name}
                      onClick={() => {
                        stopTour();
                        const next = selected < 0 && material === name ? '' : name;
                        select(-1);
                        setMaterial(next);
                        if (next) {
                          setPlacardDismissed(false);
                          setPlacardFocus('material');
                        } else if (layer > 0) setPlacardFocus('layer');
                      }}
                    >
                      <span className="hall-swatch" aria-hidden />
                      {name === '听雨轩匾额' ? '匾额' : name}
                    </button>
                  ))}
                </div>
                <small>{material
                  ? '金色标记会保留在截图里，GLB 文件不变。'
                  : '点击色块高亮对应部位，再点一次取消。'}</small>
              </section>
            </div>
          )}
          {!song && <small>未拍摄的背面由算法或模板设定。</small>}
          <div className="viewer-tools">
            <a
              className="btn small hall-download"
              href={url}
              download="古建外观.glb"
              onClick={(e) => {
                if (window.desktopFiles) {
                  e.preventDefault();
                  window.desktopFiles
                    .save({ url, name: '古建外观.glb' })
                    .catch((err) => setError(err.message));
                }
              }}
            >
              <Download size={14} aria-hidden="true" />
              下载 GLB
            </a>
            {onReview && (
              <button className="small primary" disabled={busy} onClick={review}>
                <ScanEye size={14} aria-hidden="true" />
                {busy ? '复核中…' : '复核当前视角'}
              </button>
            )}
            <Fold summary="截图与导出设置" className="hall-export">
              <div className="viewer-export-fields">
                <label className="check">
                  <input type="checkbox" checked={opaque} onChange={(e) => setOpaque(e.target.checked)} />
                  截图使用中性底色（取消勾选即为透明背景）
                </label>
                <div className="row">
                  <button className="small" disabled={busy} onClick={capture}>
                    <Camera size={14} aria-hidden="true" />
                    保存当前视角截图
                  </button>
                  <button
                    className="small"
                    onClick={() => {
                      const el = element.current!;
                      saveJson(
                        {
                          model: url,
                          highlightedMaterial: material || null,
                          orbit: el.getCameraOrbit(),
                          target: el.cameraTarget,
                          fov: el.getFieldOfView(),
                          environment: light,
                          scene,
                          layer,
                          exposure: song ? exposure : 0.95,
                          shadowIntensity: 0.85,
                          shadowSoftness: 0.85,
                          screenshotBackground: opaque ? '#eeede8' : 'transparent',
                        },
                        '建筑视角参数.json',
                      );
                    }}
                  >
                    保存视角参数
                  </button>
                </div>
                <small>
                  预设按模型坐标定位，机位不合适时可拖动调整。截图底色只用于导出，模型材质和照明保持不变。
                </small>
              </div>
            </Fold>
          </div>
        </div>

        {error && (
          <Notice
            tone="danger"
            role="alert"
            action={
              !ready && (
                <button className="small" onClick={() => retry((n) => n + 1)}>
                  重新加载模型
                </button>
              )
            }
          >
            {error}
          </Notice>
        )}
      </div>
  );
}
