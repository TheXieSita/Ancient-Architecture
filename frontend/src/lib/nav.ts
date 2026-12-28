// 即使后台任务在设置页期间完成，也记住它对应的工作台地址。
let deskPath = '/';

export function replaceDeskLocation(value: string | URL) {
  const url = new URL(value, location.origin);
  url.searchParams.delete('settings');
  deskPath = url.pathname + url.search;
  if (!new URLSearchParams(location.search).has('settings')) history.replaceState(history.state, '', deskPath);
}

export function enterSettings(search: string) {
  deskPath = location.pathname + location.search;
  history.pushState({fromDesk: true, deskIndex: (history.state?.deskIndex ?? 0) + 1}, '', '/' + search);
}

export function restoreDeskPath() {
  history.replaceState(history.state, '', deskPath);
}

export const query = () => new URLSearchParams(location.search);

// 由独立 HTTP 入口在发送首页时标记。仅调整显示，授权由服务端判断。
export const httpDemo = typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="gujian-http-demo"][content="1"]');
export const isLocalHost = () => !httpDemo && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);
