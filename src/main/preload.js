'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ev', {
  onShow: (fn) => ipcRenderer.on('show', (_e, info) => fn(info)),
  onConfirmRun: (fn) => ipcRenderer.on('confirm-run', () => fn()),
  onError: (fn) => ipcRenderer.on('error', (_e, message) => fn(message)),
  read: (kind, id) => ipcRenderer.invoke('read', kind, id),
  fit: (id, size) => ipcRenderer.send('fit', id, size),
  log: (message) => ipcRenderer.send('log', message),
  drawn: (id) => ipcRenderer.send('drawn', id),
  onPinned: (fn) => ipcRenderer.on('pinned', () => fn()),
  pin: () => ipcRenderer.send('pin'),
  close: () => ipcRenderer.send('close'),
  open: () => ipcRenderer.send('open'),
  drop: (file) => ipcRenderer.send('drop', webUtils.getPathForFile(file)),
});
