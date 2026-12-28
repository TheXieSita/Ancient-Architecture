const key = 'gujian-prologue-v1';
const seenKey = 'gujian-tracing-light-seen';
export type OpeningMode = 'full' | 'quick' | 'replay';
export const defaults = {
  enabled: true,
  follow: true,
  // 网页可能在同一台设备上轮流演示。只有桌面客户端默认按观看记录选版本。
  policy: window.desktopFiles ? 'auto' : 'always',
  version: 'full' as 'full' | 'quick',
};
export function automaticVersion(): 'full' | 'quick' {
  try { return localStorage.getItem(seenKey) === '1' ? 'quick' : 'full'; }
  catch { return 'full'; }
}
export function preferences() {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    const policy = v.policy === 'auto' || v.policy === 'always' || v.policy === 'session' ||
      (v.policy === 'launch' && window.desktopFiles) ? String(v.policy) :
      v.policy == null && v.version === 'quick' ? 'always' : defaults.policy;
    return {
      enabled: v.enabled !== false,
      follow: v.follow !== false,
      policy,
      version: policy === 'auto' ? automaticVersion() :
        v.version === 'quick' ? ('quick' as const) : ('full' as const),
    };
  } catch {
    return defaults;
  }
}
// 组件实际挂载（含用户主动跳过）后才记一次，单纯预加载和失败的导航不消耗首次播放。
export function markOpeningShown(mode: OpeningMode, version: 'quick' | 'full' | 'still') {
  if (mode === 'replay' || version === 'still') return;
  try {
    sessionStorage.setItem('scroll-seen', '1');
    if (version === 'full' && automaticVersion() === 'full') {
      localStorage.setItem(seenKey, '1');
      window.dispatchEvent(new Event('gujian-preference-change'));
    }
  } catch { /* 存储受限时不阻止进入工作台。 */ }
}
export function saveOpening(next: typeof defaults) {
  try {
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event('gujian-preference-change'));
    return true;
  } catch {
    return false;
  }
}
export function shouldOpen(): OpeningMode | false {
  if (location.hash || window.qinianOffline || !['/', '/index.html'].includes(location.pathname)) return false;
  try {
    const prefs = preferences();
    const launch = window.desktopFiles?.starting && prefs.policy !== 'session';
    // 分享软件附加的来源参数仍指向首页。与 index.html 的首帧判断保持一致。
    const query = new URLSearchParams(location.search);
    const home = [...query.keys()].every(key => /^(from|isappinstalled|utm_[\w-]+|spm|share_source)$/i.test(key));
    if (!home && (!launch || query.has('settings'))) return false;
    if (!prefs.enabled || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if ((prefs.policy === 'session' || prefs.policy === 'launch') && sessionStorage.getItem('scroll-seen')) return false;
    let atmo: {strength?: number; low?: boolean} = {};
    try { atmo = JSON.parse(localStorage.getItem('gujian-atmosphere-v2') || '{}') ?? {}; }
    catch { /* 隐私模式或丢失的偏好沿用默认外观。 */ }
    if (atmo.strength === 0) return false;
    const { hardwareConcurrency: cores, deviceMemory: memory } = navigator as Navigator & {
      deviceMemory?: number;
    };
    const returning = prefs.policy === 'session' && automaticVersion() === 'quick';
    return returning || atmo.low || (cores && cores <= 2) || (memory && memory <= 2)
      ? 'quick'
      : prefs.version;
  } catch {
    return false;
  }
}
