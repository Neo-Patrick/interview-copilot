const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('spike', {
  log: (msg) => ipcRenderer.send('log', String(msg)),
  done: (f32) => ipcRenderer.send('audio-done', f32),
});
