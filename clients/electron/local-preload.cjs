const {contextBridge, ipcRenderer} = require('electron');
if (location.protocol === 'data:') {
 ipcRenderer.on('startup-progress', (_event, n) => {
  window.dispatchEvent(new CustomEvent('gujian-startup', {detail:n}));
 });
}

// The service starts on a new port each run. Restore before the first page script.
if (window === window.top && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
 const saved = ipcRenderer.sendSync('read-ui-preferences');
 contextBridge.exposeInMainWorld('desktopFiles', {
  starting: saved?.starting === true,
  mcpExecutable: saved?.mcpExecutable,
  save: input => ipcRenderer.invoke('save-local-file', input),
 });
 if (saved) {
  try {
   for (const key of saved.keys) {
    const value = saved.values[key];
    if (typeof value === 'string') localStorage.setItem(key, value);
    else localStorage.removeItem(key);
   }
   let last = JSON.stringify(saved.values);
   function persist() {
    const next = {};
    for (const key of saved.keys) {
     const value = localStorage.getItem(key);
     if (value !== null && value.length <= 1024) next[key] = value;
    }
    const raw = JSON.stringify(next);
    if (last !== raw) {
     ipcRenderer.send('write-ui-preferences', raw);
     last = raw;
    }
   }
   window.addEventListener('gujian-atmosphere-change', persist);
   window.addEventListener('gujian-preference-change', persist);
  } catch { /* Storage may be disabled. Keep the workbench available. */ }
 }
}
