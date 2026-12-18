// Desktop bridge for the renderer. contextIsolation keeps this object as the
// only thing the web app can reach: no Node, no filesystem, no raw IPC.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('inklingDesktop', {
  isDesktop: true,
  info: () => ipcRenderer.invoke('inkling:info'),
  checkForUpdates: () => ipcRenderer.invoke('inkling:check-updates'),
  openExternal: url => ipcRenderer.invoke('inkling:open-external', url),
  onUpdateStatus: cb => {
    const handler = (_e, s) => { try { cb(s); } catch { /* ignore */ } };
    ipcRenderer.on('inkling:update-status', handler);
    return () => ipcRenderer.removeListener('inkling:update-status', handler);
  },
});
