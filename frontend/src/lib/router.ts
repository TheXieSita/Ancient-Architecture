import {turnPage} from './pageMotion';
import {enterSettings} from './nav';

export type Section = 'desk' | 'case' | 'tingyu' | 'gallery' | 'settings' | 'downloads' | 'workbench' | 'archive' | 'agents';

export function isReplayCase(id:string|null):boolean {
  return id==='qinian' || id==='retake-clear' || id==='retake-blur';
}

export function routeSection(search = location.search): Section {
  const q = new URLSearchParams(search);
  if (!window.qinianOffline && q.get('agents') === '1') return 'agents';
  if (q.has('archive')) return 'archive';
  if (q.has('downloads')) return 'downloads';
  if (q.has('modelProject')) return 'workbench';
  if (q.get('story') === 'qinian') return 'case';
  if (q.has('case')) return 'case';
  if (window.qinianOffline || q.get('replay') === 'qinian') return 'case';
  if (q.get('viewer') === 'sample') return 'gallery';
  if (q.get('scene') === 'tingyu') return 'tingyu';
  if (q.has('settings')) return 'settings';
  return 'desk';
}

export function routeGroup(search = location.search): string {
  const q = new URLSearchParams(search);
  if (!window.qinianOffline && q.get('agents') === '1') return 'agents';
  if (q.has('archive')) return 'archive';
  if (q.has('downloads')) return 'downloads';
  if (q.has('modelProject')) return 'workbench:' + (q.get('modelProject') || '');
  if (q.get('story') === 'qinian') return 'story:qinian';
  if (q.has('case')) return 'case:' + (q.get('case') || '') + ':' + (q.get('region') || '1');
  if (window.qinianOffline || q.get('replay') === 'qinian') return 'replay:qinian';
  if (q.get('viewer') === 'sample') return 'gallery';
  if (q.get('scene') === 'tingyu') return 'tingyu';
  // 会勘工作台与设置页共用挂载实例，进出设置不丢失已上传照片与草稿选区
  return 'workspace';
}

let displayed = routeGroup();
let position = Number(history.state?.deskIndex ?? 0);
type Guard = (destination: URL, proceed: () => void) => boolean;
let leaveGuard: Guard | undefined;
export function guardNavigation(guard: Guard) {
  leaveGuard = guard;
  return () => { if (leaveGuard === guard) leaveGuard = undefined; };
}

function display(scroll: boolean) {
  const previous = displayed;
  displayed = routeGroup();
  position = history.state?.deskIndex ?? position;
  const workspace = previous === 'workspace' || document.querySelector('.app-layout')?.matches('[data-section=desk],[data-section=settings]');
  turnPage(routeSection(), () => {
    if (workspace && displayed === 'workspace') window.dispatchEvent(new Event('desksettings'));
    window.dispatchEvent(new Event('appnav'));
    if (scroll) window.scrollTo({top: 0, behavior: 'instant'});
  });
}

export function navigateTo(href: string) {
  const next = new URL(href, location.origin);
  if (next.origin !== location.origin) {location.assign(href); return;}
  if (next.pathname === location.pathname && next.search === location.search) {
    if (next.hash && next.hash !== location.hash) location.hash = next.hash;
    return;
  }
  if (leaveGuard?.(next, () => navigateTo(href))) return;
  // PhotoWorkspace records the current viewport before opening settings.
  const settings = routeSection() === 'desk' && routeSection(next.search) === 'settings';
  if (settings) enterSettings(next.search);
  else history.pushState({deskIndex: position + 1}, '', next.pathname + next.search + next.hash);
  display(!settings && !next.hash);
}

/** 拦截同源内部链接点击，切换为无刷新 SPA 翻页；保留新标签页、下载和外链原生行为。 */
export function installLinkInterceptor() {
  function onClick(e: MouseEvent) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    const a = target?.closest<HTMLAnchorElement>('a[href]');
    if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
    const raw = a.getAttribute('href') || '';
    if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:')) return;
    const url = new URL(a.href, location.origin);
    if (url.origin !== location.origin) return;
    if (url.pathname !== '/' && url.pathname !== '/index.html') return;
    e.preventDefault();
    navigateTo(url.pathname + url.search + url.hash);
  }
  // popstate arrives after the address changes. Restore the current entry
  // before the user decides, keeping both Back and Forward history intact.
  if (history.state?.deskIndex == null) history.replaceState({...history.state, deskIndex:position}, '');
  let restoring = false;
  let deferred = 0;
  function onPop() {
    const delta = (history.state?.deskIndex ?? position) - position;
    if (restoring && !delta) {
      restoring = false;
      if (deferred) {history.go(deferred); deferred = 0;}
      return;
    }
    if (delta && leaveGuard?.(new URL(location.href), () => {
      if (restoring) deferred = delta;
      else history.go(delta);
    })) {
      restoring = true;
      history.go(-delta);
      return;
    }
    display(false);
  }
  window.addEventListener('popstate', onPop);
  document.addEventListener('click', onClick);
  return () => {
    window.removeEventListener('popstate', onPop);
    document.removeEventListener('click', onClick);
  };
}
