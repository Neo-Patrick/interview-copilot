const { contextBridge, ipcRenderer } = require('electron');

const EVENT_CHANNELS = [
  'asr:partial', 'asr:final', 'asr:no-question', 'asr:error', 'asr:state', 'asr:engine',
  'qa:start', 'qa:kb', 'qa:kb-ai', 'qa:kb-knowledge', 'qa:analyze', 'qa:resolved', 'qa:miss',
  'qa:llm-start', 'qa:llm-delta', 'qa:llm-done',
  'qa:fusion-start', 'qa:fusion-delta', 'qa:fusion-done',
  'ui:focus-input', 'kb:changed', 'history:changed', 'app:warmup',
];

contextBridge.exposeInMainWorld('cp', {
  on: (channel, cb) => {
    if (EVENT_CHANNELS.includes(channel)) {
      ipcRenderer.on(channel, (_e, data) => cb(data));
    }
  },
  sendAudio: (f32, source) => ipcRenderer.send('audio:chunk', f32, source || 'loop'),
  audioStatus: (s) => ipcRenderer.send('audio:status', s),
  uiReady: () => ipcRenderer.send('ui:ready'),
  ask: (text, trigger) => ipcRenderer.send('qa:ask', { text, trigger: trigger || 'manual' }),
  startInterview: () => ipcRenderer.invoke('interview:start'),
  endInterview: () => ipcRenderer.invoke('interview:end'),
  togglePause: () => ipcRenderer.send('toggle-pause'),
  hideWindow: () => ipcRenderer.send('window:hide'),
  quitApp: () => ipcRenderer.send('app:quit'),
  getState: () => ipcRenderer.invoke('app:get-state'),
  kbList: () => ipcRenderer.invoke('kb:list'),
  kbSave: (item) => ipcRenderer.invoke('kb:save', item),
  kbDelete: (id) => ipcRenderer.invoke('kb:delete', id),
  kbReload: () => ipcRenderer.invoke('kb:reload'),
  sceneList: () => ipcRenderer.invoke('scene:list'),
  sceneSetActive: (id) => ipcRenderer.invoke('scene:set-active', id),
  sceneSave: (profile) => ipcRenderer.invoke('scene:save', profile),
  sceneDelete: (id) => ipcRenderer.invoke('scene:delete', id),
  pinnedList: () => ipcRenderer.invoke('pinned:list'),
  pinnedAdd: (id) => ipcRenderer.invoke('pinned:add', id),
  pinnedRemove: (id) => ipcRenderer.invoke('pinned:remove', id),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyGet: (id) => ipcRenderer.invoke('history:get', id),
  historyDelete: (id) => ipcRenderer.invoke('history:delete', id),
  historyExport: (id, format) => ipcRenderer.invoke('history:export', { id, format }),
});
