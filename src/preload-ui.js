const { contextBridge, ipcRenderer } = require('electron');

// Segurança: a interface só fala pelos canais do próprio app ("ui:") e só escuta os eventos conhecidos.
const RECEIVE = new Set(['tabs', 'config', 'downloads', 'find:open', 'find:close', 'find:result', 'focus-search',
  'fullscreen', 'lock', 'lock:focus', 'lock:status', 'pin:setup', 'pin:ask', 'pin:create', 'backup:status', 'disguise', 'pin:fails', 'update:status', 'update:progress']);
const okSend = (ch) => typeof ch === 'string' && ch.startsWith('ui:');

contextBridge.exposeInMainWorld('ms', {
  invoke: (ch, ...args) => (okSend(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('canal não permitido'))),
  send: (ch, ...args) => { if (okSend(ch)) ipcRenderer.send(ch, ...args); },
  on: (ch, fn) => {
    if (!RECEIVE.has(ch)) return () => {};
    const h = (_e, ...args) => fn(...args);
    ipcRenderer.on(ch, h);
    return () => ipcRenderer.removeListener(ch, h);
  }
});
