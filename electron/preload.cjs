// Lets the page read a dropped file by its path. Files dragged straight out of WinRAR / 7-Zip are
// temp copies whose timestamps change right after the drop, and Chromium then refuses to read the
// File object ("could not be read ... after a reference to a file was acquired"). Reading the path
// in the main process has no such check.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('archnest', {
  readDropped(file) {
    let p = '';
    try { p = webUtils.getPathForFile(file); } catch (e) { return Promise.reject(e); }
    if (!p) return Promise.reject(new Error('no path'));
    return ipcRenderer.invoke('read-dropped', p);
  },
  // write saved settings to disk now (see electron/main.mjs)
  flush: () => ipcRenderer.invoke('flush-storage'),
  // updates inside the app (see electron/main.mjs)
  update: {
    info: () => ipcRenderer.invoke('update-info'),
    download: (version) => ipcRenderer.invoke('update-download', version),
    install: () => ipcRenderer.invoke('update-install'),
  },
});
