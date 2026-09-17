'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('cartaDesktop', {
  copyDiagnostics: () => ipcRenderer.invoke('carta:copy-diagnostics'),
  onStatus: (listener) => {
    const wrapped = (_event, status) => listener(status);
    ipcRenderer.on('carta:status', wrapped);
    return () => ipcRenderer.removeListener('carta:status', wrapped);
  },
  openHelp: () => ipcRenderer.invoke('carta:open-help'),
  retry: () => ipcRenderer.invoke('carta:retry'),
});

function containsFiles(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files');
}

window.addEventListener('dragover', (event) => {
  if (containsFiles(event)) event.preventDefault();
}, true);

window.addEventListener('drop', (event) => {
  if (!containsFiles(event)) return;
  event.preventDefault();
  event.stopPropagation();
  const nativePaths = Array.from(event.dataTransfer?.files || [])
    .map((file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  if (nativePaths.length > 0) {
    void ipcRenderer.invoke('carta:drop-files', nativePaths).catch(() => {});
  }
}, true);
