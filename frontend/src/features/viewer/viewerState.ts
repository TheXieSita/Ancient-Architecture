import { useEffect, useRef, useState } from 'react';
import { parts } from './hall';
import { type HallRenderer } from './hallFrame';

type CameraOrbit = { theta: number; phi: number; radius: number };
export type ModelElement = HTMLElement & HallRenderer & {
  resetTurntableRotation(theta?: number): void;
  turntableRotation: number;
  cameraOrbit: string;
  fieldOfView: string;
  cameraTarget: string;
  model?: {
    materials: {
      name: string;
      setEmissiveFactor: (rgb: [number, number, number]) => void;
      emissiveFactor: readonly number[];
    }[];
  };
  loaded: boolean;
  currentTime: number;
  pause(): void;
  zoom(n: number): void;
  getCameraTarget(): { x: number; y: number; z: number };
  getCameraOrbit(): CameraOrbit;
  getFieldOfView(): number;
  jumpCameraToGoal(): void;
  toBlob(options: object): Promise<Blob>;
  getDimensions(): { x: number; y: number; z: number };
  getBoundingBoxCenter(): { x: number; y: number; z: number };
};

export type ViewName = 'top' | 'iso' | 'front' | 'angle' | 'door' | 'side' | 'back' | 'eave';
export type DetailViews = Partial<Record<ViewName, { target: string; orbit: string }>>;

export const SONG_HOME_ORBIT = '28deg 76deg 16.6m';
export const SONG_VIEWS: DetailViews = {
  front: { target: '0m 2.05m 0.2m', orbit: '0deg 77deg 14.4m' },
  angle: { target: '0m 1.95m 0.2m', orbit: '45deg 71deg 18.9m' },
  door: { target: '0m 1.72m 1.75m', orbit: '0deg 82deg 5.8m' },
  side: { target: '0m 2.05m 0.2m', orbit: '90deg 75deg 16.8m' },
  back: { target: '0m 2.05m 0.2m', orbit: '180deg 75deg 14.2m' },
  eave: { target: '2.05m 3.05m 1.75m', orbit: '38deg 72deg 5.9m' },
};

// The lightweight classroom and the gallery use the same metre-based poses.
// Frame the building against the actual canvas, including side-by-side panels.
// Leave close-ups and relative orbits in the model viewer's own coordinate system.
export function fitHallOrbit(host: HTMLElement | null, orbit: string, minimum = 0) {
  if (!host?.clientHeight || !host.clientWidth) return orbit;
  const [theta, phi, radius] = orbit.split(' ');
  if (!radius?.endsWith('m')) return orbit;
  const aspect = host.clientWidth / host.clientHeight;
  const fit = Math.max(1, 1.4 / Math.max(1.025, aspect));
  const distance = Math.max(minimum, parseFloat(radius) * fit);
  return [theta, phi, distance.toFixed(2) + 'm'].join(' ');
}

export const INITIAL_ORBIT = '29deg 72deg 105%';
export const HALL_POSTER = new URL('./hall-poster.webp', import.meta.url).href;
export const PRESETS: { id: ViewName; label: string }[] = [
  { id: 'front', label: '正面视角' },
  { id: 'angle', label: '45度全貌' },
  { id: 'door', label: '门窗细节' },
  { id: 'side', label: '侧面视角' },
  { id: 'top', label: '俯视图' },
  { id: 'iso', label: '轴测视角' },
  { id: 'back', label: '背面视角' },
  { id: 'eave', label: '屋檐近景' },
];

export const LAYER_NOTES: Record<number, { tag: string; title: string; desc: string }> = {
  1: {
    tag: '分层 02 · 内檐空间',
    title: '室内书斋视域',
    desc: '越过前檐隔扇进入内室，平视书斋梁架净高、内柱分布与案几陈设尺度。',
  },
  2: {
    tag: '分层 03 · 俯视梁架',
    title: '揭顶勘察构造',
    desc: '隐去歇山瓦垄与望板，自上向下检视举折屋架、槫枋交接与檐下铺作承托关系。',
  },
  3: {
    tag: '分层 04 · 传力轴线',
    title: '全屋结构分解',
    desc: '将歇山屋盖、斗拱铺作层、朱漆柱网与青石台基沿竖向拉开，直观阅读荷载传递次第。',
  },
  4: {
    tag: '分层 05 · 铺作专研',
    title: '独看宋式斗拱',
    desc: '抽离柱头、补间与转角铺作层，聚焦栌斗、华栱、泥道栱及出跳榫卯咬合节点。',
  },
};

export const MATERIAL_NOTES: Record<string, string> = {
  黛瓦: '屋面筒板瓦垄与脊饰：重点排查瓦件滑移、勾头滴水残损与山花博风交接缝隙。',
  朱漆梁柱: '檐柱与框架主材：对照柱身侧脚垂直度，核查柱脚受潮糟朽与表面地仗漆皮起甲。',
  青绿彩画: '额枋与斗拱铺作层：观察斗口劈裂、栱端剪切断裂及檐下渗水导致的彩画晕褪。',
  听雨轩匾额: '明间檐下华带匾：核对字面贴金剥落、匾框拼缝变形与背后挂钩铁件锈蚀风险。',
  青石台基: '台明条石与覆盆柱础：检查踏道沉降错台、石缝积水返潮及木石交界处通风状况。',
};

export const TOUR_STOP_MS = 4850;
export const TOUR_NOTES = [
  '远观歇山屋顶与庭前竹石比例，建立整体立面坐标。',
  '45° 仰视歇山两坡与四坡转折，核对正脊、垂脊与戗脊线形。',
  '抵近翼角仰视老角梁与仔角梁起翘，观察飞檐椽头序列。',
  '聚焦柱头与补间铺作，分辨栌斗承栱与层层出跳构造。',
  '平视明间檐下《听雨轩》华带匾与普拍枋、阑额交接。',
  '透过隔扇门格心直棂，观察内室书案陈设与采光进深。',
  '下移至覆盆柱础、青石踏道与太湖漏石，留意地面排水高差。',
  '退回全庭标准机位，完成一轮由表及里的宋式木构巡检。',
] as const;

export function reducedMotion() {
  const { power, motion } = document.documentElement.dataset;
  return matchMedia('(prefers-reduced-motion: reduce)').matches || power === 'low' || motion === 'off';
}

export function useViewerState({
  active = true,
  url,
  onReview,
  onComponentChange,
  syncGroup,
  preserveCamera = false,
  detailViews,
  homeOrbit = INITIAL_ORBIT,
}: {
  url: string;
  active?: boolean;
  onReview?: (blob: Blob) => Promise<void>;
  onComponentChange?: (component: 'hall' | 'column' | 'dougong') => void;
  syncGroup?: string;
  preserveCamera?: boolean;
  detailViews?: DetailViews;
  homeOrbit?: string;
}) {
  const shell = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const element = useRef<ModelElement | null>(null);
  const saved = useRef<{ orbit: string; target: string; fov: string; rotation: number } | null>(null);
  const [quiet, setQuiet] = useState(reducedMotion);
  const [started, setStarted] = useState(active);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [attempt, retry] = useState(0);
  const [rotating, setRotating] = useState(false);
  const [progress, setProgress] = useState(0);

  const [material, setMaterial] = useState('');
  const [opaque, setOpaque] = useState(false);
  const [activePreset, setActivePreset] = useState<ViewName | ''>('');

  const [scene, setScene] = useState('ink');
  const [layer, setLayer] = useState(0);
  const [pins, setPins] = useState(false);
  const [selected, select] = useState(-1);
  const [tour, step] = useState(-1);
  const [paused, pause] = useState(false);
  const tourOwnedLayer = useRef(false);
  const [placardDismissed, setPlacardDismissed] = useState(false);
  const [placardFocus, setPlacardFocus] = useState<'layer' | 'material'>('layer');
  // A placard can change without resizing the page. Let Lingling find a clear landing spot.
  useEffect(() => {
    if (active && ready) window.dispatchEvent(new Event('gujian-exhibit-change'));
  }, [active, ready, tour, selected, layer, material, placardFocus, placardDismissed]);
  // Each tour stop owns its time budget. Cleanup for an old stop must not
  // overwrite the next one when a motion preference or the model changes.
  const tourClock = useRef({ remaining: TOUR_STOP_MS });
  const tourFill = useRef<HTMLSpanElement>(null);
  const song = url.startsWith('/examples/song-hall');
  const preview = song && !url.includes('-blender') && !saved.current && !error && !ready;
  const layers = ['完整建筑', '室内书斋', '揭顶', '结构分解', '独看斗拱'];
  useEffect(() => {
    if (!active || !onComponentChange) return;
    const name = song && selected >= 0 ? parts[selected][0] : '';
    onComponentChange(name === '斗拱' || (song && layer === 4) ? 'dougong'
      : name === '朱漆立柱' || name === '柱础' ? 'column' : 'hall');
  }, [active, onComponentChange, song, selected, layer]);
  const exposure = { ink: 1.12, paper: 1.03, mist: 1.04, dusk: 0.94, night: 0.78 }[scene] ?? 1;
  const light = song ? '/examples/hall-' + scene + '.hdr' : 'neutral';
  const accents = ['黛瓦', '朱漆梁柱', '青绿彩画', '听雨轩匾额', '青石台基'];

  return {
    active, url, onReview, syncGroup, preserveCamera, detailViews, homeOrbit, shell, host, element,
    saved, quiet, setQuiet, started, setStarted, ready, setReady, error, setError, busy, setBusy,
    full, setFull, attempt, retry, rotating, setRotating, progress, setProgress, material,
    setMaterial, opaque, setOpaque, activePreset, setActivePreset, scene, setScene, layer, setLayer,
    pins, setPins, selected, select, tour, step, paused, pause, tourOwnedLayer, placardDismissed,
    setPlacardDismissed, placardFocus, setPlacardFocus, tourClock, tourFill, song,
    preview, layers, exposure, light, accents
  };
}
export type ViewerState = ReturnType<typeof useViewerState>;
