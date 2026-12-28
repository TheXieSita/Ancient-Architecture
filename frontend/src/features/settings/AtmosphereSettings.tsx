import {useEffect, useRef, useState, type RefObject} from 'react';
import {Check, Cloud, CloudFog, CloudRain, CloudSun, Flower2, Maximize2, Snowflake, X} from 'lucide-react';
import {automaticVersion, preferences, defaults, saveOpening} from '../opening/preferences';
import {FRAME_RATES, SCENES, TIME_META, WEATHER_META, sceneImage, sceneSources, useAtmosphere,
  type AtmosphereView, type TimePhase, type WeatherKind} from '../../lib/atmosphere';
import {useWeather} from '../../ui/weather';
import {useDialogMotion} from '../../ui/useDialogMotion';

const WEATHER_CHOICES: { id: WeatherKind; icon: typeof CloudSun }[] = [
  { id: 'clear', icon: CloudSun },
  { id: 'cloud', icon: Cloud },
  { id: 'mist', icon: CloudFog },
  { id: 'rain', icon: CloudRain },
  { id: 'petals', icon: Flower2 },
  { id: 'snow', icon: Snowflake },
];
const variants: TimePhase[] = ['dawn','day','dusk','night'];
const rateLabel = (rate:number) => rate ? rate + ' 帧' : '跟随屏幕';

function FrameRate({atmo}: {atmo:AtmosphereView}) {
  const disabled=atmo.low || !atmo.strength;
  return <div className="weather-rate">
    <div className="spread">
      <strong>天气帧率上限</strong>
      <small>{disabled ? '关闭低性能模式并启用动态背景后可调节。' : '默认 60 帧，实际帧率取决于设备和屏幕刷新率。'}</small>
    </div>
    <div role="group" aria-label="天气帧率上限" className="weather-rates">
      {FRAME_RATES.map(fps=><button type="button" className="small" key={fps} disabled={disabled}
        onClick={()=>atmo.adjust({fps})} aria-pressed={atmo.fps===fps}>{rateLabel(fps)}</button>)}
    </div>
  </div>;
}

function WeatherButtons({atmo}: {atmo: AtmosphereView}) {
  return <div className="atmo-settings-grid" role="group" aria-label="天气效果">
    {WEATHER_CHOICES.map(({ id, icon: Icon }) => (
      <button key={id} type="button" className="small"
        aria-pressed={atmo.weatherFixed && atmo.weather === id}
        onClick={() => atmo.setWeather(id)}>
        <Icon size={16} aria-hidden="true" />{WEATHER_META[id].label}
      </button>
    ))}
  </div>;
}

function ScenePreview({atmo,close,source}: {atmo: AtmosphereView;close:()=>void;source:RefObject<HTMLButtonElement|null>}) {
  const {dialogProps,dismiss}=useDialogMotion(close,source);
  const canvas=useWeather(atmo);
  return <dialog {...dialogProps} className="scenery-preview" aria-label="画卷预览">
    <div className="scenery-stage" data-weather={atmo.weather} data-time={atmo.time}>
      <img {...sceneSources(atmo)} onError={e=>e.currentTarget.removeAttribute('srcset')} alt={atmo.scene.title}/>
      <div className="atmo-mist" />
      <canvas className="atmo-weather-canvas" aria-hidden="true" ref={canvas}/>
      <button className="scenery-close" aria-label="关闭预览" autoFocus onClick={dismiss}><X size={20}/></button>
    </div>
    <div className="scenery-tools">
      <strong>{atmo.scene.title} · {TIME_META[atmo.time].label}</strong>
      <WeatherButtons atmo={atmo}/>
      <select aria-label="预览天气帧率上限" disabled={atmo.low || !atmo.strength} value={atmo.fps}
        onChange={e=>atmo.adjust({fps:FRAME_RATES.find(rate=>rate===Number(e.target.value))})}>
        {FRAME_RATES.map(rate=><option key={rate} value={rate}>{rateLabel(rate)}</option>)}
      </select>
    </div>
  </dialog>;
}

export function AtmosphereSettingsPanel() {
  const atmo = useAtmosphere('settings');
  const [preview, setPreview] = useState(false);
  const chosen=useRef<HTMLButtonElement>(null);
  const [intro, setIntro] = useState(preferences);
  const [persisted, setPersisted] = useState(true);
  // 只在序章设置展开时预解码一张垫图。模型和渲染器仍按需加载。
  useEffect(() => {
    if (atmo.low || !atmo.strength || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const poster = new Image();
    const shape = matchMedia('(max-aspect-ratio: 5/9)').matches ? 'tall'
      : matchMedia('(max-aspect-ratio: 11/10)').matches ? 'tablet' : 'wide';
    poster.src = '/backgrounds/bg-opening-' + shape + '.jpg';
    void poster.decode().catch(() => {});
  }, [atmo.low, atmo.strength]);
  function change(patch: Partial<typeof defaults>) {
    const next = { ...intro, ...patch };
    setIntro(next);
    setPersisted(saveOpening(next));
  }
  return (
    <section className="settings-editor scenery-editor">
      <header className="spread">
        <div>
          <h2>外观与画卷</h2>
          <p className="muted" aria-live="polite">{atmo.picture ? '全站使用' : '随页面切换'} · {atmo.scene.title} · {TIME_META[atmo.time].label} · {WEATHER_META[atmo.weather].label}</p>
        </div>
        <button type="button" className="small" onClick={()=>setPreview(true)}>
          <Maximize2 size={15}/>预览大图
        </button>
      </header>

      <div className="scenery-tabs" role="group" aria-label="背景选择">
        <button type="button" className="small" aria-pressed={!atmo.picture}
          onClick={()=>atmo.setScene()}>随页面</button>
        {Object.values(SCENES).map(scene=>
          <button type="button" className="small" key={scene.id} aria-pressed={atmo.picture===scene.id}
            title={scene.poetic} onClick={()=>atmo.setScene(scene.id)}>{scene.title}</button>)}
      </div>

      <div className="scenery-gallery" role="group" aria-label="选择画卷">
        {variants.map(time=>
          <button type="button" className="scenery-picture" key={time}
            ref={atmo.time===time ? chosen : undefined}
            aria-pressed={atmo.time===time} onClick={()=>atmo.setPicture(time)}>
            <img key={atmo.scene.id} src={sceneImage(atmo.scene.id,time,'sm')} alt="" />
            <span>{TIME_META[time].label}</span>
            {atmo.time===time && <Check size={16} aria-hidden="true"/>}
          </button>)}
      </div>

      <div className="spread scenery-options">
        <label className="scenery-quality">背景画质
          <select value={atmo.quality} onChange={e=>{
            const quality=e.target.value;
            if (quality==='auto'||quality==='standard'||quality==='4k') atmo.adjust({quality});
          }}>
            <option value="auto">自动</option>
            <option value="standard">标准</option>
            <option value="4k">4K 超清</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={atmo.automatic}
          onChange={e=>atmo.setPicture(e.target.checked?undefined:atmo.time)}/>按本机时间换图</label>
        <small>{atmo.picture ? '选「随页面」可恢复各页专属风景。' : '各页保留专属风景，共用所选光景。'}</small>
      </div>

      <section className="stack">
        <div className="spread">
          <h3>天气效果</h3>
          <label className="check"><input type="checkbox" checked={!atmo.weatherFixed}
            onChange={e=>atmo.setWeather(e.target.checked?undefined:atmo.weather)}/>自动轮换</label>
        </div>
        <WeatherButtons atmo={atmo}/>
      </section>
      {preview && <ScenePreview atmo={atmo} source={chosen} close={()=>setPreview(false)}/>}
      <details className="settings-advanced">
        <summary>高级设置 · 帧率、序章与动画</summary>
        <div className="stack">
          <FrameRate atmo={atmo}/>
          <h3>序章与动画</h3>
          <div className="row">
            <label className="check">
              <input
                type="checkbox"
                checked={intro.enabled}
                onChange={(e) => change({ enabled: e.target.checked })}
              />
              开场动画
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={intro.follow}
                onChange={(e) => change({ follow: e.target.checked })}
              />
              序章跟随昼夜变化
            </label>
          </div>
          <div className="row">
            <label>
              自动播放策略　
              <select
                disabled={!intro.enabled}
                value={intro.policy}
                onChange={(e) => change({ policy: e.target.value,
                  version: e.target.value === 'auto' ? automaticVersion() : intro.version })}
              >
                <option value="auto">首次《初明》，之后每次快速播放</option>
                {window.desktopFiles && <option value="launch">每次启动客户端按所选版本播放</option>}
                <option value="session">每个会话仅播一次，重访用快速版</option>
                <option value="always">每次载入首页都按所选版本播放</option>
              </select>
            </label>
            <label>
              序章版本　
              <select
                disabled={!intro.enabled}
                value={intro.version}
                onChange={(e) => change({ version: e.target.value === 'quick' ? 'quick' : 'full',
                  policy: intro.policy === 'auto' ? 'always' : intro.policy })}
              >
                <option value="full">初明 · 古建修缮局 · 19.6 秒</option>
                <option value="quick">手绘快速版 · 1.7 秒</option>
              </select>
            </label>
          </div>
          <div className="row">
            <label className="check">
              <input
                type="checkbox"
                checked={!!atmo.strength}
                onChange={(e) => atmo.adjust({ strength: e.target.checked ? 2 : 0 })}
              />
              动态背景
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={atmo.low}
                onChange={(e) => atmo.adjust({ low: e.target.checked })}
              />
              低性能模式
            </label>
            <label>
              动画强度　
              <select
                value={atmo.strength}
                disabled={atmo.low}
                onChange={(e) => atmo.adjust({ strength: Number(e.target.value) })}
              >
                <option value={0}>静止</option>
                <option value={1}>轻柔</option>
                <option value={2}>标准</option>
              </select>
            </label>
          </div>
          <small>
            {persisted ? (window.desktopFiles ? '偏好保存在本机客户端。' : '偏好保存在此浏览器。') : '未能保存序章偏好。'}
            低性能模式自动使用快速版。静止或系统减少动态时跳过自动播放，手动重播显示静帧。
          </small>
          <div className="row">
            <button onClick={() => window.dispatchEvent(new Event('play-scroll'))}>重新播放开场动画</button>
          </div>
        </div>
      </details>
      <div className="row">
        <button className="quiet"
          onClick={() => {
            atmo.reset();
            change(defaults);
          }}
        >
          恢复默认外观
        </button>
      </div>
    </section>
  );
}
