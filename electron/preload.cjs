const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('droidHud', {
  isElectron: true,
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  setMode: (mode) => ipcRenderer.invoke('window:set-mode', mode),
  setClickThrough: (enabled) => ipcRenderer.invoke('window:set-click-through', enabled),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-always-on-top', enabled),
  setOpacity: (opacity) => ipcRenderer.invoke('window:set-opacity', opacity),
  setCaptureProtection: (enabled) => ipcRenderer.invoke('window:set-capture-protection', enabled),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  resizeHud: (width, height, finalize = false, x, y) =>
    ipcRenderer.invoke('window:resize-hud', width, height, finalize, x, y),
  scanScreen: (monitorIndex = -1, forceCardCheck = false, includeCardImage = false, skipHudOcr = false) =>
    ipcRenderer.invoke('scanner:scan-screen', monitorIndex, forceCardCheck, includeCardImage, skipHudOcr),
  startStream: (opts) => ipcRenderer.invoke('scanner:start-stream', opts),
  stopStream: () => ipcRenderer.invoke('scanner:stop-stream'),
  getDesktopSource: (monitorIndex = -1) => ipcRenderer.invoke('scanner:get-desktop-source', monitorIndex),
  ocrBandSheet: (payload) => ipcRenderer.invoke('scanner:ocr-band-sheet', payload),
  ocrRawBandSheet: (payload) => ipcRenderer.invoke('scanner:ocr-raw-band-sheet', payload),
  getPaddleStatus: () => ipcRenderer.invoke('scanner:paddle-status'),
  ocrPaddleRaw: (payload) => ipcRenderer.invoke('scanner:ocr-paddle-raw', payload),
  ocrPaddleFile: (filePath, maxWidth = 960) => ipcRenderer.invoke('scanner:ocr-paddle-file', filePath, maxWidth),
  retryCardDeep: () => ipcRenderer.invoke('scanner:retry-card-deep'),
  saveTemplate: (template) => ipcRenderer.invoke('scanner:save-template', template),
  startInputHooks: () => ipcRenderer.invoke('scanner:start-input-hooks'),
  stopInputHooks: () => ipcRenderer.invoke('scanner:stop-input-hooks'),
  calibrateAnchor: (opts) => ipcRenderer.invoke('scanner:calibrate-anchor', opts),
  resetCalibration: () => ipcRenderer.invoke('scanner:reset-calibration'),
  getCalibration: () => ipcRenderer.invoke('scanner:get-calibration'),
  hasGeminiKey: () => ipcRenderer.invoke('scanner:has-gemini-key'),
  decideCard: (payload) => ipcRenderer.invoke('scanner:decide-card', payload),
  scanFile: (filePath) => ipcRenderer.invoke('scanner:scan-file', filePath),
  pickScreenshot: () => ipcRenderer.invoke('scanner:pick-file'),
  getMonitors: () => ipcRenderer.invoke('scanner:monitors'),
  onScannerEvent: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('scanner:event', handler);
    return () => ipcRenderer.removeListener('scanner:event', handler);
  },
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
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdaterStatus: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('updater:status', handler);
    return () => ipcRenderer.removeListener('updater:status', handler);
  },
  writeDiagLog: (entry) => ipcRenderer.invoke('diag:log', entry),
  getDiagInfo: () => ipcRenderer.invoke('diag:get-info'),
  exportBugReport: (bundle) => ipcRenderer.invoke('diag:export-bundle', bundle),
  openLogsFolder: () => ipcRenderer.invoke('diag:open-logs-folder'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  captureNativeDebugSnapshot: (monitorIndex = -1) =>
    ipcRenderer.invoke('diag:capture-native-snapshot', monitorIndex),
  showCardToast: (payload, monitorIndex = -1) => ipcRenderer.invoke('toast:show', payload, monitorIndex),
  resizeCardToast: (height, monitorIndex = -1) => ipcRenderer.invoke('toast:resize', height, monitorIndex),
  hideCardToast: () => ipcRenderer.invoke('toast:hide'),
  onCardToastData: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('toast:data', handler);
    return () => ipcRenderer.removeListener('toast:data', handler);
  },
  openBuddyWindow: (payload) => ipcRenderer.invoke('buddy:open', payload),
  updateBuddyData: (payload) => ipcRenderer.invoke('buddy:update', payload),
  closeBuddyWindow: () => ipcRenderer.invoke('buddy:close'),
  resizeBuddyWindow: (width, height, finalize = false, x, y) =>
    ipcRenderer.invoke('buddy:resize', width, height, finalize, x, y),
  markBuddyReady: () => ipcRenderer.invoke('buddy:ready'),
  onBuddyData: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('buddy:data', handler);
    return () => ipcRenderer.removeListener('buddy:data', handler);
  },
  onBuddyWindowClosed: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('hud:buddy-window-closed', handler);
    return () => ipcRenderer.removeListener('hud:buddy-window-closed', handler);
  },
});
