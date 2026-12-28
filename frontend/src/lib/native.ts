// 客户端桥接：原图和所有相对 API/GLB 地址始终由远端网页自己的 origin 解析。
declare global {
  interface Window {
    desktopFiles?: {starting?: boolean; mcpExecutable?: string; save: (input: {url?: string; base64?: string; name: string}) => Promise<{saved: boolean}>};
    qinianOffline?: {record: import('../features/cases/CaseReplay').RecordFile; images: Record<string, string>};
  }
}

let nativePort: MessagePort | undefined;
const MOBILE_LIMIT = 200 * 1024 * 1024;

window.addEventListener('message', e => {
  if (window === parent || e.source !== parent || e.origin !== 'https://gujian-native.invalid' ||
      location.protocol !== 'https:' || e.data?.type !== 'gujian-client' || e.ports.length !== 1) return;
  nativePort?.close();
  nativePort = e.ports[0];
  nativePort.onmessage = event => {if (event.data?.type === 'gujian-back') history.back();};
  nativePort.postMessage({type: 'gujian-ready'});
});

function postToClient(blob: Blob, name: string) {
  const channel = nativePort;
  const reader = new FileReader();
  reader.onload = () => channel?.postMessage({type: 'gujian-save', name, data: String(reader.result).split(',')[1]});
  reader.readAsDataURL(blob);
}

export function nativeSave(blob: Blob, name: string) {
  if (!nativePort) return false;
  if (blob.size > MOBILE_LIMIT) {
    alert('文件超过手机端 200MB 保存上限，请在电脑下载');
    return true;
  }
  postToClient(blob, name);
  return true;
}

document.addEventListener('click', async e => {
  if (!nativePort) return;
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[download]');
  if (!a) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || !['https:', 'blob:'].includes(url.protocol)) return;
  e.preventDefault();
  try {
    const r = await fetch(a.href, {redirect:'error'});
    if (!r.ok) throw Error('下载失败，请重试');
    const blob = await r.blob();
    if (blob.size > MOBILE_LIMIT) throw Error('文件超过手机端 200MB 保存上限，请在电脑下载');
    postToClient(blob, a.download || url.pathname.split('/').pop() || '下载文件');
  } catch (err) {
    alert(err instanceof Error ? err.message : '保存失败');
  }
}, true);

/** 浏览器、桌面客户端和手机客户端统一的文件保存入口。 */
export function saveBlob(blob: Blob, name: string, onError?: (message: string) => void) {
  if (window.desktopFiles) {
    const r = new FileReader();
    r.onload = () => window.desktopFiles!.save({name, base64: String(r.result).split(',')[1]}).catch(e => onError?.(e.message));
    r.readAsDataURL(blob);
    return;
  }
  if (nativeSave(blob, name)) return;
  const link = document.createElement('a');
  const src = URL.createObjectURL(blob);
  link.href = src;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(src), 1000);
}

export function saveJson(data: unknown, name: string) {
  saveBlob(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}), name);
}
