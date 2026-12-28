import {httpDemo} from './nav';

/** Relative to the checkout that started the current service. */
export function pairingFile() {
  if (window.desktopFiles) return '工作台 → 打开本地档案目录 → agent-center/pair.txt';
  if (location.port === '18437') return 'work/center/pair.txt';
  if (location.port === '8256') return 'work/agent-preview/pair.txt';
  return 'work/agent-center/pair.txt';
}

/** Only an active, local web service may advertise the collaboration route.
 * The desktop edition also requires its own preload and an integrated backend.
 */
export async function centerOrigin(onLock?: (locked:boolean)=>void): Promise<string | null> {
  if (httpDemo || (window.desktopFiles && !window.desktopFiles.mcpExecutable) || window.qinianOffline || window.parent !== window ||
      location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname)) return null;
  try {
    const response = await fetch('/api/agent/instance', {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const info = await response.json();
    if (typeof info.integrated !== 'boolean' || !/^[a-f0-9]{40}$/.test(info.instance)) return null;
    const port = Number(location.port || 80);
    if (window.desktopFiles && (!info.integrated || info.port !== port)) return null;
    // Vite proxies discovery only. Authentication stays on the canonical service.
    if (info.port !== port && !(port === 5173 && info.port === 8000)) return null;
    const origin = new URL('http://127.0.0.1:' + info.port).origin;
    if (origin === location.origin && info.pair_workbench === true) onLock?.(info.workbench_locked === true);
    return origin;
  } catch {
    return null;
  }
}

export function centerLink(origin: string) {
  const query = new URLSearchParams(location.search);
  const photo = ['project', 'photo', 'case'].map(key => query.get(key) ?? '').find(id => /^[a-f0-9]{64}$/i.test(id));
  const link = new URL('/?agents=1', origin);
  if (photo) {
    link.searchParams.set('project', photo.toLowerCase());
    const region = query.get('region') ?? '';
    if (query.has('region')) {
      const valid = /^[1-9]\d*$/.test(region) && Number(region) <= 1_000_000 && query.getAll('region').length === 1;
      link.searchParams.set('region', valid ? region : 'invalid');
    }
  }
  return link.href;
}
