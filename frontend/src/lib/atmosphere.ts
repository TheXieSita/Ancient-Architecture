import {useEffect, useState} from 'react';
import type {Section} from './router';

export type TimePhase = 'dawn' | 'day' | 'dusk' | 'night';
export type WeatherKind = 'clear' | 'rain' | 'cloud' | 'mist' | 'petals' | 'snow';
export type SceneId = 'desk' | 'case' | 'tingyu' | 'gallery' | 'study';
// 0 跟随显示器，每个动画帧最多绘制一次。是否静止由 strength / low 单独控制。
export const FRAME_RATES = [30, 60, 90, 120, 144, 0] as const;
export type WeatherFps = typeof FRAME_RATES[number];
export type PictureQuality = 'auto' | 'standard' | '4k';

export type SceneSpec = {
  id: SceneId;
  title: string;
  poetic: string;
  image: string;
  objectPosition: string;
  weatherCycle: readonly WeatherKind[];
};

export const SCENES: Record<SceneId, SceneSpec> = {
  desk: {
    id: 'desk',
    title: '烟雨拱桥',
    poetic: '江南山雾 · 古阁石桥',
    image: '/backgrounds/bg-desk.jpg',
    objectPosition: 'center 52%',
    weatherCycle: ['clear', 'rain', 'petals', 'clear'],
  },
  case: {
    id: 'case',
    title: '云岭古刹',
    poetic: '层峦烟岚 · 松风飞檐',
    image: '/backgrounds/bg-case.jpg',
    objectPosition: 'center 48%',
    weatherCycle: ['clear', 'petals', 'rain', 'snow'],
  },
  tingyu: {
    id: 'tingyu',
    title: '雨打荷塘',
    poetic: '江南园林 · 烟雨莲池',
    image: '/backgrounds/bg-tingyu.jpg',
    objectPosition: 'center 54%',
    weatherCycle: ['rain', 'rain', 'petals', 'clear'],
  },
  gallery: {
    id: 'gallery',
    title: '竹海古亭',
    poetic: '翠竹幽林 · 静水飞檐',
    image: '/backgrounds/bg-gallery.jpg',
    objectPosition: 'center 52%',
    weatherCycle: ['clear', 'petals', 'rain', 'snow'],
  },
  study: {
    id: 'study',
    title: '溪村茶岭',
    poetic: '田园梯田 · 烟波古村',
    image: '/backgrounds/bg-study.jpg',
    objectPosition: 'center 52%',
    weatherCycle: ['clear', 'rain', 'petals', 'snow'],
  },
};

export function sceneImage(id: SceneId, time: TimePhase, variant?:'sm'|'4k') {
  const name='/backgrounds/bg-'+id+(time==='day' ? '' : '-'+time);
  if (variant) return name+'-'+variant+'.webp';
  return time === 'day' ? SCENES[id].image : name+'.webp';
}

export function sceneSources({scene,time,quality,low}:AtmosphereView) {
  const src=sceneImage(scene.id,time);
  const uhd=sceneImage(scene.id,time,'4k');
  if (quality==='standard' || (quality==='auto' && low)) return {src};
  if (quality==='4k') return {src,srcSet:uhd+' 1x'};
  // cover 在竖屏也会铺满高度，选择图片时需计入被裁去的宽度。
  return {src,srcSet:src+' '+(time==='day'?1376:1728)+'w, '+uhd+' 3840w',sizes:'max(100vw, 177.78vh)'};
}

export const TIME_META: Record<TimePhase, {label: string; short: string}> = {
  dawn: {label: '晨曦', short: '晨'},
  day: {label: '清昼', short: '昼'},
  dusk: {label: '暮霞', short: '暮'},
  night: {label: '星夜', short: '夜'},
};

export const WEATHER_META: Record<WeatherKind, {label: string; short: string}> = {
  clear: {label: '晴岚', short: '晴'},
  mist: {label:'薄雾',short:'雾'},
  cloud: {label:'阴天',short:'阴'},
  rain: {label: '烟雨', short: '雨'},
  petals: {label: '落英', short: '花'},
  snow: {label: '飞雪', short: '雪'},
};

const SHICHEN = ['子时', '丑时', '寅时', '卯时', '辰时', '巳时', '午时', '未时', '申时', '酉时', '戌时', '亥时'];

export function sectionToScene(section: Section): SceneId {
  if (section === 'desk' || section === 'case' || section === 'tingyu' || section === 'gallery') return section;
  return 'study';
}

export function shichenForHour(hour: number): string {
  return SHICHEN[Math.floor(((hour + 1) % 24) / 2)];
}

export function timePhaseForHour(hour: number): TimePhase {
  if (hour >= 5 && hour <= 8) return 'dawn';
  if (hour >= 9 && hour <= 16) return 'day';
  if (hour >= 17 && hour <= 19) return 'dusk';
  return 'night';
}

export function autoWeatherFor(scene: SceneId, now: Date): WeatherKind {
  const cycle = SCENES[scene].weatherCycle;
  // 每 90 秒随时间自动平滑流转自然天象，不同页面自带各自微气候
  const bucket = Math.floor(now.getTime() / 90_000);
  return cycle[bucket % cycle.length];
}

type Prefs = {
  mode: 'auto' | 'manual';
  explicit?: boolean;
  low?:boolean;
  strength?:number;
  fps?: WeatherFps;
  quality?: PictureQuality;
  picture?: SceneId;
  time?: TimePhase;
  weather?: WeatherKind;
};

const STORAGE_KEY = 'gujian-atmosphere-v2';
const EVENT_NAME = 'gujian-atmosphere-change';

const DEFAULT_PREFS: Prefs = {mode: 'manual', time: 'day', weather: 'clear'};

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {...DEFAULT_PREFS};
    const parsed = JSON.parse(raw) as Prefs;
    if (parsed && parsed.mode === 'manual') return parsed;
    if (parsed && parsed.mode === 'auto') {
      if (parsed.explicit) return parsed;
      return {...parsed, mode: 'manual', time: 'day'};
    }
  } catch { /* 隐私模式忽略 */ }
  return {...DEFAULT_PREFS};
}

function savePrefs(next: Prefs) {
  try {localStorage.setItem(STORAGE_KEY, JSON.stringify(next));} catch { /* 忽略 */ }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, {detail: next}));
}

export type AtmosphereView = {
  scene: SceneSpec;
  picture?: SceneId;
  automatic: boolean;
  time: TimePhase;
  weather: WeatherKind;
  weatherFixed: boolean;
  shichen: string;
  low:boolean;
  strength:number;
  fps:WeatherFps;
  quality:PictureQuality;
  adjust:(values:Pick<Prefs,'low'|'strength'|'fps'|'quality'>)=>void;
  reset:()=>void;
  setScene: (picture?: SceneId) => void;
  setPicture: (time?: TimePhase) => void;
  setWeather: (w?: WeatherKind) => void;
};

export function useAtmosphere(section: Section): AtmosphereView {
  const sceneId = sectionToScene(section);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<Prefs>).detail;
      setPrefs(detail ?? loadPrefs());
    };
    window.addEventListener(EVENT_NAME, onSync);
    // 每 20 秒同步一次时间与自动天气流转
    const id = window.setInterval(() => setNow(new Date()), 20_000);
    return () => {
      window.removeEventListener(EVENT_NAME, onSync);
      window.clearInterval(id);
    };
  }, []);

  const low=!!prefs.low;
  const strength=prefs.strength??2;
  const picture = prefs.picture && Object.hasOwn(SCENES, prefs.picture) ? prefs.picture : undefined;
  const time = prefs.mode === 'manual' && prefs.time && Object.hasOwn(TIME_META, prefs.time)
    ? prefs.time : timePhaseForHour(now.getHours());
  const scene = SCENES[picture ?? sceneId];
  const fixedWeather = prefs.weather && Object.hasOwn(WEATHER_META, prefs.weather) ? prefs.weather : undefined;
  const weather = fixedWeather ?? autoWeatherFor(scene.id, now);
  const shichen = shichenForHour(now.getHours());

  // 同步文档根节点属性，供全局 CSS 响应昼夜意境
  useEffect(() => {
    document.documentElement.dataset.motion=low||!strength?'off':'on';
    document.documentElement.dataset.power=low?'low':'normal';
    document.documentElement.dataset.time = time;
    document.documentElement.dataset.weather = weather;
    document.documentElement.dataset.scene = scene.id;
  }, [time, weather, scene.id, low, strength]);

  return {
    scene,
    picture,
    automatic: prefs.mode === 'auto',
    weatherFixed: !!fixedWeather,
    time,
    weather,
    shichen,
    low,strength,fps:FRAME_RATES.find(rate=>rate===prefs.fps) ?? 60,
    quality:prefs.quality==='4k'||prefs.quality==='standard' ? prefs.quality : 'auto',
    adjust:values=>savePrefs({...prefs,...values}),
    reset:()=>savePrefs({...DEFAULT_PREFS}),
    setScene: picture => savePrefs({...prefs,picture}),
    setPicture: time => savePrefs({...prefs,mode:time ? 'manual' : 'auto',explicit:true,time}),
    setWeather: w => savePrefs({...prefs,weather:w}),
  };
}
