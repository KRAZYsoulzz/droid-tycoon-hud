const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('droidHud', {
  isElectron: true,
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  setMode: (mode) => ipcRenderer.invoke('window:set-mode', mode),
  setClickThrough: (enabled) => ipcRenderer.invoke('window:set-click-through', enabled),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-always-on-top', enabled),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  scanScreen: (monitorIndex = -1, forceCardCheck = false, includeCardImage = false, skipHudOcr = false) =>
    ipcRenderer.invoke('scanner:scan-screen', monitorIndex, forceCardCheck, includeCardImage, skipHudOcr),
  hasGeminiKey: () => ipcRenderer.invoke('scanner:has-gemini-key'),
  decideCard: (payload) => ipcRenderer.invoke('scanner:decide-card', payload),
  scanFile: (filePath) => ipcRenderer.invoke('scanner:scan-file', filePath),
  pickScreenshot: () => ipcRenderer.invoke('scanner:pick-file'),
  getMonitors: () => ipcRenderer.invoke('scanner:monitors'),
  onClickThroughChanged: (cb) => {
    const handler = (_, val) => cb(val);
    ipcRenderer.on('hud:click-through-changed', handler);
    return () => ipcRenderer.removeListener('hud:click-through-changed', handler);
  },
  onTriggerScan: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('hud:trigger-scan', handler);
    return () => ipcRenderer.removeListener('hud:trigger-scan', handler);
  },
  onToggleMode: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('hud:toggle-mode', handler);
    return () => ipcRenderer.removeListener('hud:toggle-mode', handler);
  },
});
