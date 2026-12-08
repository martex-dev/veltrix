/** The only bridge between the page and the desktop shell: the app's version and its updates. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('veltrixDesktop', {
  updateState: () => ipcRenderer.invoke('veltrix:update-state'),
  checkForUpdate: () => ipcRenderer.invoke('veltrix:update-check'),
  installUpdate: () => ipcRenderer.invoke('veltrix:update-install'),
  onUpdate: (cb) => {
    const f = (_e, s) => cb(s);
    ipcRenderer.on('veltrix:update', f);
    return () => ipcRenderer.removeListener('veltrix:update', f);
  },
});
