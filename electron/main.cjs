const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, dialog, Menu, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

let mainWindow = null;
let toastWindow = null;
let toastWindowReady = false;
let pendingToastPayload = null;
let lastToastHeight = 140;
let buddyWindow = null;
let buddyWindowReady = false;
let pendingBuddyPayload = null;
let isClickThrough = false;
let currentMode = 'hud'; // 'hud' | 'deck'

// Prevent duplicate Electron instances from spawning duplicate OCR workers or racing on save files
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });
}
let scannerProc = null;
let scannerReqSeq = 1;
const pendingScannerMap = new Map();
let scannerFallbackQueue = [];
let scannerBuffer = '';
let lastWorkerStderrTail = '';

// Coalesced async state persistence so disk writes never stall IPC during rapid scanning
let pendingStateWrite = null;
let stateWriteInFlight = false;
let stateWriteTimer = null;
let pendingBoundsPatch = null;
let boundsWriteTimer = null;
let isAppQuitting = false;

const STATE_FILE = path.join(app.getPath('userData'), 'droid-tycoon-state.json');
const BOUNDS_FILE = path.join(app.getPath('userData'), 'window-bounds.json');
const ANCHOR_TEMPLATES_FILE = path.join(app.getPath('userData'), 'anchor-templates.json');
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const DIAG_LOG_FILE = path.join(LOG_DIR, 'diagnostic.log');
const BUG_REPORTS_DIR = path.join(app.getPath('userData'), 'bug-reports');
const MAX_DIAG_LOG_BYTES = 2 * 1024 * 1024;

let diagLogQueue = [];
let diagLogFlushing = false;

async function flushDiagLogQueue() {
  if (diagLogFlushing || diagLogQueue.length === 0) return;
  diagLogFlushing = true;
  try {
    await fs.promises.mkdir(LOG_DIR, { recursive: true });
    while (diagLogQueue.length > 0) {
      const batch = diagLogQueue.splice(0, 64).join('');
      try {
        const st = await fs.promises.stat(DIAG_LOG_FILE).catch(() => null);
        if (st && st.size > MAX_DIAG_LOG_BYTES) {
          const rotated = `${DIAG_LOG_FILE}.1`;
          await fs.promises.unlink(rotated).catch(() => {});
          await fs.promises.rename(DIAG_LOG_FILE, rotated).catch(() => {});
        }
        await fs.promises.appendFile(DIAG_LOG_FILE, batch, 'utf8');
      } catch {
        // never crash app if log file is locked
      }
    }
  } finally {
    diagLogFlushing = false;
  }
}

function appendDiagLog(level, category, message, data, ts = Date.now()) {
  const iso = new Date(ts).toISOString();
  const lvl = String(level || 'info').toUpperCase();
  const cat = String(category || 'runtime');
  let suffix = '';
  if (data && typeof data === 'object') {
    try {
      suffix = ' ' + JSON.stringify(data);
    } catch {
      suffix = '';
    }
  }
  const line = `[${iso}] [${lvl}] [${cat}] ${String(message || '')}${suffix}\n`;
  diagLogQueue.push(line);
  if (diagLogQueue.length > 500) {
    diagLogQueue.splice(0, diagLogQueue.length - 500);
  }
  void flushDiagLogQueue();
}

function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    // ignore corrupt cache
  }
  return fallback;
}

function writeJsonSafe(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
    return true;
  } catch {
    return false;
  }
}

async function flushStateWriteAsync() {
  if (stateWriteInFlight || pendingStateWrite === null) return;
  stateWriteInFlight = true;
  while (pendingStateWrite !== null) {
    const snapshot = pendingStateWrite;
    pendingStateWrite = null;
    const json = JSON.stringify(snapshot);
    const tmpPath = `${STATE_FILE}.tmp`;
    try {
      await fs.promises.mkdir(path.dirname(STATE_FILE), { recursive: true });
      await fs.promises.writeFile(tmpPath, json, 'utf8');
      try {
        await fs.promises.rename(tmpPath, STATE_FILE);
      } catch {
        // Fallback if a transient Windows AV/indexer lock blocks atomic rename
        await fs.promises.writeFile(STATE_FILE, json, 'utf8');
        await fs.promises.unlink(tmpPath).catch(() => {});
      }
    } catch {
      await fs.promises.unlink(tmpPath).catch(() => {});
    }
  }
  stateWriteInFlight = false;
}

function scheduleStateWrite(data) {
  pendingStateWrite = data;
  if (stateWriteTimer) clearTimeout(stateWriteTimer);
  stateWriteTimer = setTimeout(() => {
    stateWriteTimer = null;
    void flushStateWriteAsync();
  }, 350);
  return true;
}

function flushBoundsPatchSync() {
  if (!pendingBoundsPatch) return;
  const patch = pendingBoundsPatch;
  pendingBoundsPatch = null;
  const cur = readJsonSafe(BOUNDS_FILE, {});
  writeJsonSafe(BOUNDS_FILE, { ...cur, ...patch });
}

function scheduleBoundsPatch(patch) {
  pendingBoundsPatch = pendingBoundsPatch ? { ...pendingBoundsPatch, ...patch } : { ...patch };
  if (boundsWriteTimer) clearTimeout(boundsWriteTimer);
  boundsWriteTimer = setTimeout(() => {
    boundsWriteTimer = null;
    if (!pendingBoundsPatch) return;
    const toWrite = pendingBoundsPatch;
    pendingBoundsPatch = null;
    void (async () => {
      try {
        const cur = readJsonSafe(BOUNDS_FILE, {});
        await fs.promises.mkdir(path.dirname(BOUNDS_FILE), { recursive: true });
        await fs.promises.writeFile(BOUNDS_FILE, JSON.stringify({ ...cur, ...toWrite }), 'utf8');
      } catch {
        // ignore transient bounds write errors
      }
    })();
  }, 250);
}

function resolveMonitorTarget(monitorIndex = -1) {
  const displays = screen.getAllDisplays();
  let targetDisplay = screen.getPrimaryDisplay();
  if (monitorIndex === -2 && mainWindow && !mainWindow.isDestroyed()) {
    targetDisplay = screen.getDisplayMatching(mainWindow.getBounds());
  } else if (monitorIndex >= 0 && monitorIndex < displays.length) {
    targetDisplay = displays[monitorIndex];
  } else {
    targetDisplay = screen.getPrimaryDisplay();
  }

  let bounds = targetDisplay.bounds;
  try {
    if (typeof screen.dipToScreenRect === 'function') {
      bounds = screen.dipToScreenRect(null, targetDisplay.bounds);
    }
  } catch {
    // fallback to logical bounds
  }

  const resolvedIdx = Math.max(0, displays.findIndex((d) => d.id === targetDisplay.id));
  const monitorLabel = `Display ${resolvedIdx + 1} (${bounds.width}x${bounds.height})`;
  const resKey = `${bounds.width}x${bounds.height}`;
  return { resolvedIdx, bounds, targetDisplay, monitorLabel, resKey };
}

function getSavedTemplatesForRes(resKey) {
  const store = readJsonSafe(ANCHOR_TEMPLATES_FILE, {});
  if (!store || typeof store !== 'object') return [];
  const exact = store[resKey];
  if (exact && typeof exact === 'object') {
    const exactList = Object.values(exact).filter((t) => t && t.name && t.meanRgb && t.mask);
    if (exactList.length > 0) return exactList;
  }
  // All templates are stored in canonical 16:9 normalized space (384x216), so a 1440p calibration also works on 1080p!
  for (const byRes of Object.values(store)) {
    if (byRes && typeof byRes === 'object') {
      const list = Object.values(byRes).filter((t) => t && t.name && t.meanRgb && t.mask);
      if (list.length > 0) return list;
    }
  }
  return [];
}

function getCalibrationSummary() {
  const store = readJsonSafe(ANCHOR_TEMPLATES_FILE, {});
  const summary = {};
  if (store && typeof store === 'object') {
    for (const [resKey, anchors] of Object.entries(store)) {
      if (anchors && typeof anchors === 'object') {
        summary[resKey] = Object.keys(anchors);
      }
    }
  }
  return summary;
}

function resolvePendingByRidOrFifo(parsed, fallbackErr) {
  if (parsed && typeof parsed._rid === 'number' && pendingScannerMap.has(parsed._rid)) {
    const entry = pendingScannerMap.get(parsed._rid);
    pendingScannerMap.delete(parsed._rid);
    const qIdx = scannerFallbackQueue.indexOf(entry);
    if (qIdx !== -1) scannerFallbackQueue.splice(qIdx, 1);
    entry.resolve(parsed);
    return;
  }
  const entry = scannerFallbackQueue.shift();
  if (entry) {
    pendingScannerMap.delete(entry.rid);
    entry.resolve(fallbackErr ?? parsed);
  }
}

function ensureScannerWorker() {
  if (scannerProc && !scannerProc.killed) return scannerProc;

  const workerDir = __dirname
    .replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1')
    .replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  const workerScript = path.join(workerDir, 'scanner-worker.ps1');
  appendDiagLog('info', 'worker', 'Spawning scanner-worker.ps1', { workerScript });
  scannerProc = spawn('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    workerScript,
  ], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  scannerProc.stdout.setEncoding('utf8');
  scannerProc.stdout.on('data', (chunk) => {
    scannerBuffer += chunk;
    const lines = scannerBuffer.split(/\r?\n/);
    scannerBuffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(trimmed.replace(/[\u0000-\u001f\u007f]/g, ' '));
      } catch (err) {
        appendDiagLog('error', 'worker', `Invalid worker JSON: ${err.message}`, {
          rawSnippet: trimmed.slice(0, 260),
        });
        resolvePendingByRidOrFifo(null, { ok: false, error: `Invalid worker JSON: ${err.message}`, raw: trimmed });
        continue;
      }

      // Unsolicited push-stream event from Thread 1 / Thread 2 -> forward straight to renderer!
      if (parsed && parsed.push === true) {
        if (parsed.event === 'hotkey' && typeof parsed.key === 'string') {
          triggerHotkey(parsed.key);
          continue;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('scanner:event', parsed);
        }
        continue;
      }

      resolvePendingByRidOrFifo(parsed, null);
    }
  });

  let workerErrTail = '';
  scannerProc.stderr.setEncoding('utf8');
  scannerProc.stderr.on('data', (errChunk) => {
    const clean = errChunk.trim();
    if (clean) {
      console.error('[scanner-worker]', clean);
      workerErrTail = clean.slice(0, 240);
      lastWorkerStderrTail = workerErrTail;
      appendDiagLog('warn', 'worker', 'Worker stderr', { stderr: clean.slice(0, 400) });
    }
  });

  scannerProc.on('exit', (code) => {
    appendDiagLog(code === 0 ? 'info' : 'error', 'worker', `Scanner worker exited with code ${code}`, {
      workerErrTail,
    });
    if (mainWindow && !mainWindow.isDestroyed() && (code !== 0 || workerErrTail)) {
      mainWindow.webContents.send('scanner:event', {
        push: true,
        event: 'worker_error',
        error: workerErrTail || `OCR worker exited with code ${code}`,
      });
    }
    for (const entry of pendingScannerMap.values()) {
      entry.resolve({ ok: false, error: workerErrTail || 'Scanner worker exited unexpectedly' });
    }
    pendingScannerMap.clear();
    scannerFallbackQueue = [];
    scannerProc = null;
  });

  return scannerProc;
}

function sendRawScannerLine(line, rid, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const proc = ensureScannerWorker();
    const entry = {
      rid,
      resolve: (res) => {
        clearTimeout(timer);
        resolve(res);
      },
    };
    const timer = setTimeout(() => {
      pendingScannerMap.delete(rid);
      const qIdx = scannerFallbackQueue.indexOf(entry);
      if (qIdx !== -1) scannerFallbackQueue.splice(qIdx, 1);
      resolve({ ok: false, error: 'Scanner timeout' });
    }, timeoutMs);

    pendingScannerMap.set(rid, entry);
    scannerFallbackQueue.push(entry);

    try {
      proc.stdin.write(line + '\n');
    } catch (err) {
      clearTimeout(timer);
      pendingScannerMap.delete(rid);
      const qIdx = scannerFallbackQueue.indexOf(entry);
      if (qIdx !== -1) scannerFallbackQueue.splice(qIdx, 1);
      resolve({ ok: false, error: err.message });
    }
  });
}

function sendScannerCommand(payload, timeoutMs = 8000) {
  const rid = scannerReqSeq++;
  const line = JSON.stringify({ ...payload, _rid: rid });
  return sendRawScannerLine(line, rid, timeoutMs);
}

function prewarmScannerWorker() {
  if (process.platform !== 'win32') return;
  try {
    ensureScannerWorker();
    void sendScannerCommand({ cmd: 'ping' }, 15000).then((res) => {
      if (res && res.ok !== false && mainWindow && !mainWindow.isDestroyed()) {
        void applyNativeRoundedCorners(mainWindow, false);
      }
      void sendScannerCommand({ cmd: 'start_input_hooks', rawToStdout: false }, 4000).catch(() => {});
    });
  } catch {
    // ignore pre-warm failures on non-Windows dev environments
  }
}

function resolveInitialWindowBounds(savedBounds) {
  const primary = screen.getPrimaryDisplay().workArea;
  const rawW = typeof savedBounds?.hudWidth === 'number' && savedBounds.hudWidth >= 280 ? savedBounds.hudWidth : 412;
  const rawH = typeof savedBounds?.hudHeight === 'number' && savedBounds.hudHeight >= 360 ? savedBounds.hudHeight : 700;
  const width = Math.min(rawW, Math.max(280, primary.width - 16));
  const height = Math.min(rawH, Math.max(360, primary.height - 16));

  if (typeof savedBounds?.x === 'number' && typeof savedBounds?.y === 'number') {
    const displays = screen.getAllDisplays();
    // Require a meaningful draggable header area (>= 80x80) to intersect a connected display's workArea
    const matching = displays.find((d) => {
      const wa = d.workArea;
      const overlapX = Math.min(savedBounds.x + width, wa.x + wa.width) - Math.max(savedBounds.x, wa.x);
      const overlapY = Math.min(savedBounds.y + height, wa.y + wa.height) - Math.max(savedBounds.y, wa.y);
      return overlapX >= 80 && overlapY >= 80;
    });
    if (matching) {
      const wa = matching.workArea;
      const clampedW = Math.min(rawW, Math.max(280, wa.width - 16));
      const clampedH = Math.min(rawH, Math.max(360, wa.height - 16));
      const clampedX = Math.max(wa.x, Math.min(wa.x + wa.width - clampedW, savedBounds.x));
      const clampedY = Math.max(wa.y, Math.min(wa.y + wa.height - clampedH, savedBounds.y));
      return { x: clampedX, y: clampedY, width: clampedW, height: clampedH };
    }
  }

  return {
    x: primary.x + Math.max(16, primary.width - width - 20),
    y: primary.y + 24,
    width,
    height,
  };
}

let lastCornerLogOk = null;

function applyNativeRoundedCorners(win, clear = false, radiusPx = 18) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return Promise.resolve(false);
  try {
    const buf = win.getNativeWindowHandle();
    if (!buf || buf.length < 4) return Promise.resolve(false);
    const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
    if (!hwnd) return Promise.resolve(false);
    let scaleFactor = 1;
    try {
      scaleFactor = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
    } catch {
      scaleFactor = 1;
    }
    const diameter = Math.max(2, Math.round(radiusPx * 2 * scaleFactor));
    return sendScannerCommand(
      { cmd: 'strip_window_frame', hwnd, diameter, ...(clear ? { clear: true } : {}) },
      10000
    )
      .then((res) => {
        const ok = Boolean(res && res.ok);
        if (!clear && win === mainWindow && ok !== lastCornerLogOk) {
          lastCornerLogOk = ok;
          appendDiagLog(ok ? 'info' : 'warn', 'window', `Rounded corners region ${ok ? 'applied' : 'failed'}`, {
            diameter,
            scaleFactor,
          });
        }
        return ok;
      })
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

function computeToastBounds(monitorIndex = -1, height = lastToastHeight) {
  const { targetDisplay } = resolveMonitorTarget(monitorIndex);
  const full = targetDisplay.bounds;
  const wa = targetDisplay.workArea || full;
  const aspect = full.width / Math.max(1, full.height);
  const safeW = aspect > 1.85 ? Math.round(full.height * (16 / 9)) : full.width;
  const safeH = full.height;
  const safeX = aspect > 1.85 ? full.x + Math.round((full.width - safeW) / 2) : full.x;
  const safeY = full.y;
  const w = Math.min(390, Math.max(300, Math.round(safeW * 0.27)));
  const h = Math.max(44, Math.min(340, Math.round(height || 140)));
  // Centered directly above the right-hand button stack (WORK / SWAP / FUSION / LOUNGE / CUSTOMIZE / SELL / CLOSE)
  const buttonColCenterX = safeX + safeW * 0.71;
  const x = Math.round(Math.max(wa.x + 8, Math.min(wa.x + wa.width - w - 8, buttonColCenterX - w / 2)));
  let y = Math.round(Math.max(wa.y + 8, safeY + Math.max(8, Math.round(safeH * 0.04))));
  // When Top Bar mode is active on the same monitor, anchor the card toast cleanly BELOW the bar so nothing overlaps.
  if (currentMode === 'bar' && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    const barBounds = mainWindow.getBounds();
    const sameMonitor =
      barBounds.x < full.x + full.width &&
      barBounds.x + barBounds.width > full.x &&
      barBounds.y < full.y + full.height &&
      barBounds.y + barBounds.height > full.y;
    if (sameMonitor) {
      y = Math.max(y, barBounds.y + barBounds.height + 6);
    }
  }
  return { x, y, width: w, height: h };
}

function ensureToastWindow(monitorIndex = -1) {
  if (toastWindow && !toastWindow.isDestroyed()) return toastWindow;
  const { x, y, width, height } = computeToastBounds(monitorIndex, lastToastHeight);
  toastWindowReady = false;
  toastWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    title: '',
    frame: false,
    thickFrame: false,
    transparent: false,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    roundedCorners: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#090d14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  toastWindow.on('page-title-updated', (e) => e.preventDefault());
  toastWindow.setAlwaysOnTop(true, 'screen-saver');
  toastWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  toastWindow.setIgnoreMouseEvents(true);
  try {
    toastWindow.setContentProtection(true);
  } catch {
    // ignore on platforms without content protection
  }
  try {
    toastWindow.setOpacity(0.96);
  } catch {
    // ignore on platforms without native opacity
  }
  toastWindow.webContents.once('did-finish-load', () => {
    toastWindowReady = true;
    void applyNativeRoundedCorners(toastWindow, false, 16);
    if (pendingToastPayload && toastWindow && !toastWindow.isDestroyed()) {
      toastWindow.webContents.send('toast:data', pendingToastPayload);
      toastWindow.showInactive();
      void applyNativeRoundedCorners(toastWindow, false, 16);
    }
  });
  toastWindow.on('closed', () => {
    toastWindow = null;
    toastWindowReady = false;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    const sep = devUrl.includes('?') ? '&' : '?';
    toastWindow.loadURL(`${devUrl}${sep}window=toast`);
  } else {
    toastWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      query: { window: 'toast' },
    });
  }
  return toastWindow;
}

function resolveBuddyBounds() {
  const saved = readJsonSafe(BOUNDS_FILE, {});
  const w = Math.max(250, Math.min(720, Math.round(Number(saved?.buddyWidth) || 320)));
  const h = Math.max(220, Math.min(1200, Math.round(Number(saved?.buddyHeight) || 460)));

  if (typeof saved?.buddyX === 'number' && typeof saved?.buddyY === 'number') {
    const disp = screen.getDisplayMatching({ x: saved.buddyX + 20, y: saved.buddyY + 20, width: w, height: h });
    const wa = disp.workArea;
    const cw = Math.min(w, Math.max(250, wa.width - 16));
    const ch = Math.min(h, Math.max(220, wa.height - 16));
    const cx = Math.max(wa.x, Math.min(wa.x + wa.width - cw, Math.round(saved.buddyX)));
    const cy = Math.max(wa.y, Math.min(wa.y + wa.height - ch, Math.round(saved.buddyY)));
    return { x: cx, y: cy, width: cw, height: ch };
  }

  const mainBounds =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.getBounds()
      : { x: screen.getPrimaryDisplay().workArea.x + 800, y: 80, width: 412, height: 700 };
  const wa = screen.getDisplayMatching(mainBounds).workArea;
  const cw = Math.min(w, Math.max(250, wa.width - 16));
  const ch = Math.min(h, Math.max(220, wa.height - 16));
  const leftCandidate = mainBounds.x - cw - 12;
  const preferredX = leftCandidate >= wa.x + 8 ? leftCandidate : mainBounds.x + mainBounds.width + 12;
  const cx = Math.max(wa.x + 8, Math.min(wa.x + wa.width - cw - 8, preferredX));
  const cy = Math.max(wa.y + 8, Math.min(wa.y + wa.height - ch - 8, mainBounds.y));
  return { x: cx, y: cy, width: cw, height: ch };
}

function ensureBuddyWindow() {
  if (buddyWindow && !buddyWindow.isDestroyed()) return buddyWindow;
  buddyWindowReady = false;
  const bounds = resolveBuddyBounds();
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  buddyWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 250,
    minHeight: 220,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    title: 'Droid Tycoon — Buddy',
    frame: false,
    thickFrame: false,
    transparent: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    roundedCorners: true,
    hasShadow: false,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#090d14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  buddyWindow.on('page-title-updated', (e) => e.preventDefault());
  buddyWindow.setAlwaysOnTop(true, 'screen-saver');
  buddyWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  buddyWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    const upper = String(input.key || '').toUpperCase();
    if (upper === 'F8' || upper === 'F9' || upper === 'F10') {
      event.preventDefault();
      triggerHotkey(upper);
    }
  });
  buddyWindow.webContents.once('did-finish-load', () => {
    buddyWindowReady = true;
    void applyNativeRoundedCorners(buddyWindow, false, 18);
    if (pendingBuddyPayload && buddyWindow && !buddyWindow.isDestroyed()) {
      buddyWindow.webContents.send('buddy:data', pendingBuddyPayload);
    }
  });
  buddyWindow.on('moved', () => {
    if (!buddyWindow || buddyWindow.isDestroyed() || !buddyWindow.isVisible()) return;
    const [bx, by] = buddyWindow.getPosition();
    scheduleBoundsPatch({ buddyX: bx, buddyY: by });
  });
  buddyWindow.on('close', (e) => {
    if (isAppQuitting) return;
    e.preventDefault();
    if (buddyWindow && !buddyWindow.isDestroyed()) {
      const b = buddyWindow.getBounds();
      scheduleBoundsPatch({ buddyX: b.x, buddyY: b.y, buddyWidth: b.width, buddyHeight: b.height });
      buddyWindow.hide();
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('hud:buddy-window-closed');
    }
  });
  buddyWindow.on('closed', () => {
    buddyWindow = null;
    buddyWindowReady = false;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    const sep = devUrl.includes('?') ? '&' : '?';
    buddyWindow.loadURL(`${devUrl}${sep}window=buddy`);
  } else {
    buddyWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      query: { window: 'buddy' },
    });
  }
  return buddyWindow;
}

function createWindow() {
  const savedBounds = readJsonSafe(BOUNDS_FILE, null);
  const { x, y, width, height } = resolveInitialWindowBounds(savedBounds);

  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 200,
    minHeight: 52,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    title: '',
    frame: false,
    thickFrame: false,
    transparent: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: false,
    maximizable: false,
    roundedCorners: true,
    hasShadow: false,
    autoHideMenuBar: true,
    backgroundColor: '#090d14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.on('page-title-updated', (e) => e.preventDefault());
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.once('ready-to-show', () => applyNativeRoundedCorners(mainWindow));
  mainWindow.webContents.once('did-finish-load', () => applyNativeRoundedCorners(mainWindow));
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    const upper = String(input.key || '').toUpperCase();
    if (upper === 'F8' || upper === 'F9' || upper === 'F10') {
      event.preventDefault();
      triggerHotkey(upper);
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('moved', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [wx, wy] = mainWindow.getPosition();
    scheduleBoundsPatch({ x: wx, y: wy });
  });

  mainWindow.on('resized', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [ww, wh] = mainWindow.getSize();
    applyNativeRoundedCorners(mainWindow);
    if (currentMode === 'hud') {
      scheduleBoundsPatch({ hudWidth: ww, hudHeight: wh });
    } else if (currentMode === 'mini') {
      scheduleBoundsPatch({ miniWidth: ww, miniHeight: wh });
    } else if (currentMode === 'bar') {
      scheduleBoundsPatch({ barWidth: ww, barHeight: wh });
    } else {
      scheduleBoundsPatch({ deckWidth: ww, deckHeight: wh });
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    isAppQuitting = true;
    if (buddyWindow && !buddyWindow.isDestroyed()) buddyWindow.destroy();
    if (toastWindow && !toastWindow.isDestroyed()) toastWindow.destroy();
    app.quit();
  });
}

const lastHotkeyAt = { F8: 0, F9: 0, F10: 0 };

function triggerHotkey(which) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (which !== 'F8' && which !== 'F9' && which !== 'F10') return;
  const now = Date.now();
  if (now - (lastHotkeyAt[which] || 0) < 220) return;
  lastHotkeyAt[which] = now;

  if (which === 'F8') {
    isClickThrough = !isClickThrough;
    mainWindow.setIgnoreMouseEvents(isClickThrough, { forward: true });
    mainWindow.webContents.send('hud:click-through-changed', isClickThrough);
  } else if (which === 'F9') {
    mainWindow.webContents.send('hud:trigger-scan');
  } else if (which === 'F10') {
    mainWindow.webContents.send('hud:toggle-mode');
  }
}

function registerShortcuts() {
  for (const key of ['F8', 'F9', 'F10']) {
    const ok = globalShortcut.register(key, () => triggerHotkey(key));
    if (!ok) {
      appendDiagLog('warn', 'hotkey', `globalShortcut.register(${key}) failed; WH_KEYBOARD_LL backup active`);
    }
  }
  if (!globalShortcut.isRegistered('F10')) {
    globalShortcut.register('Alt+F10', () => triggerHotkey('F10'));
  }
}

ipcMain.handle('state:load', () => readJsonSafe(STATE_FILE, null));
ipcMain.handle('state:save', (_, state) => scheduleStateWrite(state));

let lastHudPos = null;

ipcMain.handle('window:set-mode', async (_, mode) => {
  if (!mainWindow) return;
  const prevMode = currentMode;
  currentMode = mode === 'deck' ? 'deck' : mode === 'mini' ? 'mini' : mode === 'bar' ? 'bar' : 'hud';
  const savedBounds = readJsonSafe(BOUNDS_FILE, {});
  const display = screen.getDisplayMatching(mainWindow.getBounds()).workArea;

  if (currentMode === 'deck') {
    if (prevMode === 'hud' || prevMode === 'mini') {
      lastHudPos = mainWindow.getPosition();
    }
    const w = Math.min(savedBounds?.deckWidth || 1220, Math.max(800, display.width - 24));
    const h = Math.min(savedBounds?.deckHeight || 780, Math.max(540, display.height - 24));
    const x = Math.max(display.x + 12, Math.min(display.x + display.width - w - 12, mainWindow.getPosition()[0]));
    const y = Math.max(display.y + 12, Math.min(display.y + display.height - h - 12, mainWindow.getPosition()[1]));
    await applyNativeRoundedCorners(mainWindow, true);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setBounds({ x, y, width: w, height: h }, false);
    if (isClickThrough) {
      isClickThrough = false;
      mainWindow.setIgnoreMouseEvents(false);
      mainWindow.webContents.send('hud:click-through-changed', false);
    }
  } else if (currentMode === 'bar') {
    if (prevMode === 'hud' || prevMode === 'mini') {
      lastHudPos = mainWindow.getPosition();
    }
    const defaultW = Math.max(640, display.width - 32);
    const w = Math.max(600, Math.min(display.width - 16, savedBounds?.barWidth || defaultW));
    const h = Math.max(52, Math.min(140, savedBounds?.barHeight || 68));
    const x = display.x + Math.round((display.width - w) / 2);
    const y = display.y + 12;
    mainWindow.setBounds({ x, y, width: w, height: h }, false);
  } else if (currentMode === 'mini') {
    if (prevMode === 'hud') {
      lastHudPos = mainWindow.getPosition();
    }
    const w = Math.max(200, Math.min(480, savedBounds?.miniWidth || 236));
    const h = Math.max(220, Math.min(display.height - 16, savedBounds?.miniHeight || 360));
    const curPos = lastHudPos || mainWindow.getPosition();
    const hudDisplay = screen.getDisplayMatching({ x: curPos[0], y: curPos[1], width: w, height: h }).workArea;
    const clampedX = Math.max(hudDisplay.x, Math.min(hudDisplay.x + hudDisplay.width - w, curPos[0]));
    const clampedY = Math.max(hudDisplay.y, Math.min(hudDisplay.y + hudDisplay.height - h, curPos[1]));
    mainWindow.setBounds({ x: clampedX, y: clampedY, width: w, height: h }, false);
  } else {
    const w = Math.max(280, Math.min(680, savedBounds?.hudWidth || 412));
    const h = Math.max(360, Math.min(display.height - 16, savedBounds?.hudHeight || 700));
    const curPos = lastHudPos || mainWindow.getPosition();
    const hudDisplay = screen.getDisplayMatching({ x: curPos[0], y: curPos[1], width: w, height: h }).workArea;
    const clampedX = Math.max(hudDisplay.x, Math.min(hudDisplay.x + hudDisplay.width - w, curPos[0]));
    const clampedY = Math.max(hudDisplay.y, Math.min(hudDisplay.y + hudDisplay.height - h, curPos[1]));
    mainWindow.setBounds({ x: clampedX, y: clampedY, width: w, height: h }, false);
  }
  void applyNativeRoundedCorners(mainWindow, false);
  // Re-apply after Windows DWM finishes committing the new window bounds (prevents stale region corners on mode switch)
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      void applyNativeRoundedCorners(mainWindow, false);
    }
  }, 80);
});

ipcMain.handle('window:set-click-through', (_, enabled) => {
  if (!mainWindow) return false;
  isClickThrough = Boolean(enabled);
  mainWindow.setIgnoreMouseEvents(isClickThrough, { forward: true });
  mainWindow.webContents.send('hud:click-through-changed', isClickThrough);
  return isClickThrough;
});

ipcMain.handle('window:set-always-on-top', (_, enabled) => {
  if (!mainWindow) return;
  mainWindow.setAlwaysOnTop(Boolean(enabled), enabled ? 'screen-saver' : 'normal');
});

ipcMain.handle('window:set-opacity', (_, opacity) => {
  if (!mainWindow) return 1;
  const clamped = Math.max(0.35, Math.min(1, Number(opacity) || 1));
  try {
    mainWindow.setOpacity(clamped);
  } catch {
    // ignore on platforms without native window opacity
  }
  return clamped;
});

ipcMain.handle('window:set-capture-protection', (_, enabled) => {
  if (!mainWindow) return false;
  try {
    mainWindow.setContentProtection(Boolean(enabled));
    if (buddyWindow && !buddyWindow.isDestroyed()) {
      buddyWindow.setContentProtection(Boolean(enabled));
    }
    return Boolean(enabled);
  } catch {
    return false;
  }
});

ipcMain.handle('app:open-external', async (_, rawUrl) => {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'mailto:') {
      return { ok: false, error: 'Unsupported protocol' };
    }
    await shell.openExternal(parsed.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:close', () => {
  isAppQuitting = true;
  app.quit();
});

ipcMain.handle('window:resize-hud', (_, width, height, finalize = false, targetX, targetY) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const cur = mainWindow.getBounds();
  const wa = screen.getDisplayMatching(cur).workArea;
  const isDeck = currentMode === 'deck';
  const isMini = currentMode === 'mini';
  const isBar = currentMode === 'bar';
  const minW = isDeck ? 780 : isBar ? 560 : isMini ? 200 : 280;
  const maxW = isDeck || isBar ? wa.width - 16 : Math.min(isMini ? 520 : 720, wa.width - 16);
  const minH = isDeck ? 520 : isBar ? 52 : isMini ? 220 : 360;
  const maxH = isBar ? 220 : Math.max(minH, wa.height - 16);
  const nextW = Math.max(minW, Math.min(maxW, Math.round(Number(width) || cur.width)));
  const nextH = Math.max(minH, Math.min(maxH, Math.round(Number(height) || cur.height)));
  const prefX = typeof targetX === 'number' && Number.isFinite(targetX) ? Math.round(targetX) : cur.x;
  const prefY = typeof targetY === 'number' && Number.isFinite(targetY) ? Math.round(targetY) : cur.y;
  const nextX = Math.max(wa.x, Math.min(wa.x + wa.width - nextW, prefX));
  const nextY = Math.max(wa.y, Math.min(wa.y + wa.height - nextH, prefY));
  mainWindow.setBounds({ x: nextX, y: nextY, width: nextW, height: nextH }, false);
  if (finalize) {
    if (isDeck) {
      scheduleBoundsPatch({ deckWidth: nextW, deckHeight: nextH, deckX: nextX, deckY: nextY });
    } else if (isBar) {
      scheduleBoundsPatch({ barWidth: nextW, barHeight: nextH, barX: nextX, barY: nextY });
    } else {
      const sizeKey = isMini
        ? { miniWidth: nextW, miniHeight: nextH }
        : { hudWidth: nextW, hudHeight: nextH };
      scheduleBoundsPatch({ ...sizeKey, x: nextX, y: nextY });
    }
    void applyNativeRoundedCorners(mainWindow, false, 18);
  }
  return true;
});

ipcMain.handle('toast:show', (_, payload, monitorIndex = -1) => {
  if (!payload || typeof payload !== 'object') return false;
  pendingToastPayload = payload;
  const win = ensureToastWindow(monitorIndex);
  const nextBounds = computeToastBounds(monitorIndex, lastToastHeight);
  const cur = win.getBounds();
  const movedOrResized =
    cur.x !== nextBounds.x ||
    cur.y !== nextBounds.y ||
    cur.width !== nextBounds.width ||
    cur.height !== nextBounds.height;
  if (movedOrResized) {
    win.setBounds(nextBounds, false);
  }
  if (toastWindowReady) {
    win.webContents.send('toast:data', payload);
    if (!win.isVisible()) {
      win.showInactive();
      void applyNativeRoundedCorners(win, false, 16);
    } else if (movedOrResized) {
      void applyNativeRoundedCorners(win, false, 16);
    }
  }
  return true;
});

ipcMain.handle('toast:resize', (_, height, monitorIndex = -1) => {
  const nextH = Math.max(44, Math.min(340, Math.round(Number(height) || 140)));
  if (Math.abs(nextH - lastToastHeight) < 2) return lastToastHeight;
  lastToastHeight = nextH;
  if (toastWindow && !toastWindow.isDestroyed()) {
    const bounds = computeToastBounds(monitorIndex, nextH);
    toastWindow.setBounds(bounds, false);
    void applyNativeRoundedCorners(toastWindow, false, 16);
  }
  return lastToastHeight;
});

ipcMain.handle('toast:hide', () => {
  pendingToastPayload = null;
  if (toastWindow && !toastWindow.isDestroyed() && toastWindow.isVisible()) {
    toastWindow.hide();
  }
  return true;
});

ipcMain.handle('buddy:open', (_, payload) => {
  pendingBuddyPayload = payload || null;
  const win = ensureBuddyWindow();
  if (!win || win.isDestroyed()) return false;
  if (!win.isVisible()) {
    const b = resolveBuddyBounds();
    win.setBounds(b, false);
    win.show();
    win.setAlwaysOnTop(true, 'screen-saver');
    void applyNativeRoundedCorners(win, false, 18);
  }
  if (buddyWindowReady && pendingBuddyPayload) {
    win.webContents.send('buddy:data', pendingBuddyPayload);
  }
  win.focus();
  return true;
});

ipcMain.handle('buddy:update', (_, payload) => {
  pendingBuddyPayload = payload || null;
  if (buddyWindow && !buddyWindow.isDestroyed() && buddyWindowReady && pendingBuddyPayload) {
    buddyWindow.webContents.send('buddy:data', pendingBuddyPayload);
  }
  return true;
});

ipcMain.handle('buddy:close', () => {
  if (buddyWindow && !buddyWindow.isDestroyed()) {
    const b = buddyWindow.getBounds();
    scheduleBoundsPatch({ buddyX: b.x, buddyY: b.y, buddyWidth: b.width, buddyHeight: b.height });
    if (buddyWindow.isVisible()) buddyWindow.hide();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hud:buddy-window-closed');
  }
  return true;
});

ipcMain.handle('buddy:resize', (_, width, height, finalize = false, targetX, targetY) => {
  if (!buddyWindow || buddyWindow.isDestroyed()) return false;
  const cur = buddyWindow.getBounds();
  const wa = screen.getDisplayMatching(cur).workArea;
  const maxW = Math.min(720, wa.width - 16);
  const maxH = Math.max(220, wa.height - 16);
  const nextW = Math.max(250, Math.min(maxW, Math.round(Number(width) || cur.width)));
  const nextH = Math.max(220, Math.min(maxH, Math.round(Number(height) || cur.height)));
  const prefX = typeof targetX === 'number' && Number.isFinite(targetX) ? Math.round(targetX) : cur.x;
  const prefY = typeof targetY === 'number' && Number.isFinite(targetY) ? Math.round(targetY) : cur.y;
  const nextX = Math.max(wa.x, Math.min(wa.x + wa.width - nextW, prefX));
  const nextY = Math.max(wa.y, Math.min(wa.y + wa.height - nextH, prefY));
  buddyWindow.setBounds({ x: nextX, y: nextY, width: nextW, height: nextH }, false);
  if (finalize) {
    scheduleBoundsPatch({ buddyX: nextX, buddyY: nextY, buddyWidth: nextW, buddyHeight: nextH });
    void applyNativeRoundedCorners(buddyWindow, false, 18);
  }
  return true;
});

ipcMain.handle('buddy:ready', () => {
  buddyWindowReady = true;
  return pendingBuddyPayload;
});

ipcMain.handle('scanner:scan-screen', async (_, monitorIndex = -1, forceCardCheck = false, includeCardImage = false, skipHudOcr = false) => {
  const { resolvedIdx, bounds, monitorLabel, resKey } = resolveMonitorTarget(monitorIndex);
  const templates = getSavedTemplatesForRes(resKey);
  if (templates.length > 0) {
    await sendScannerCommand({ cmd: 'load_templates', templates }, 4000);
  }
  const res = await sendScannerCommand({
    cmd: 'scan_screen',
    monitorIndex: resolvedIdx,
    bounds,
    forceCardCheck: Boolean(forceCardCheck),
    includeCardImage: Boolean(includeCardImage),
    skipHudOcr: Boolean(skipHudOcr),
  });
  if (res && typeof res === 'object') {
    res.monitorLabel = monitorLabel;
  }
  return res;
});

ipcMain.handle('scanner:start-stream', async (_, opts = {}) => {
  const monitorIndex = typeof opts.monitorIndex === 'number' ? opts.monitorIndex : -1;
  const fps = typeof opts.fps === 'number' ? opts.fps : 30;
  const inputTriggers = opts.inputTriggers !== false;
  const includeCardImage = Boolean(opts.includeCardImage);

  const { resolvedIdx, bounds, monitorLabel, resKey } = resolveMonitorTarget(monitorIndex);
  const templates = getSavedTemplatesForRes(resKey);
  await sendScannerCommand({ cmd: 'load_templates', templates }, 4000);
  const res = await sendScannerCommand({
    cmd: 'start_stream',
    monitorIndex: resolvedIdx,
    bounds,
    monitorLabel,
    fps,
    inputTriggers,
    includeCardImage,
  });
  return {
    ...res,
    monitorLabel,
    resKey,
    calibration: getCalibrationSummary(),
  };
});

ipcMain.handle('scanner:stop-stream', async () => {
  return sendScannerCommand({ cmd: 'stop_stream' }, 4000);
});

ipcMain.handle('scanner:calibrate-anchor', async (_, opts = {}) => {
  const anchor = opts.anchor || 'droid_card';
  const monitorIndex = typeof opts.monitorIndex === 'number' ? opts.monitorIndex : -1;
  const { resolvedIdx, bounds, resKey } = resolveMonitorTarget(monitorIndex);

  const res = await sendScannerCommand({
    cmd: 'calibrate_anchor',
    anchor,
    monitorIndex: resolvedIdx,
    bounds,
  }, 10000);

  if (res && res.ok && res.template) {
    const store = readJsonSafe(ANCHOR_TEMPLATES_FILE, {});
    if (!store[resKey] || typeof store[resKey] !== 'object') {
      store[resKey] = {};
    }
    store[resKey][anchor] = res.template;
    writeJsonSafe(ANCHOR_TEMPLATES_FILE, store);
    return {
      ok: true,
      anchor,
      resKey,
      activePixels: res.template.activePixels,
      calibration: getCalibrationSummary(),
    };
  }
  return { ok: false, error: res?.error || 'Calibration failed' };
});

ipcMain.handle('scanner:reset-calibration', async () => {
  writeJsonSafe(ANCHOR_TEMPLATES_FILE, {});
  await sendScannerCommand({ cmd: 'reset_calibration' }, 4000);
  return { ok: true, calibration: {} };
});

ipcMain.handle('scanner:get-calibration', () => {
  return getCalibrationSummary();
});

ipcMain.handle('scanner:get-desktop-source', async (_, monitorIndex = -1) => {
  try {
    const { resolvedIdx, bounds, targetDisplay, monitorLabel, resKey } = resolveMonitorTarget(monitorIndex);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    if (!sources || sources.length === 0) {
      return { ok: false, error: 'No desktop capture sources available' };
    }
    const displayIdStr = String(targetDisplay.id);
    const matched =
      sources.find((s) => String(s.display_id) === displayIdStr) ||
      sources[resolvedIdx] ||
      sources[0];

    return {
      ok: true,
      sourceId: matched.id,
      monitorLabel,
      bounds,
      resKey,
      templates: getSavedTemplatesForRes(resKey),
      calibration: getCalibrationSummary(),
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to resolve WGC desktop source' };
  }
});

ipcMain.handle('scanner:ocr-band-sheet', async (_, payload) => {
  if (!payload?.pngBase64 || !Array.isArray(payload?.bands)) {
    return { ok: false, error: 'Invalid OCR band sheet payload' };
  }
  return sendScannerCommand(
    {
      cmd: 'ocr_band_sheet',
      pngBase64: payload.pngBase64,
      bands: payload.bands,
    },
    6000
  );
});

// Zero-PNG, zero-ConvertFrom-Json direct Gray8 binary OCR fast path!
ipcMain.handle('scanner:ocr-raw-band-sheet', async (_, payload) => {
  if (
    !payload ||
    !payload.grayBytes ||
    typeof payload.width !== 'number' ||
    typeof payload.height !== 'number' ||
    !Array.isArray(payload.bands)
  ) {
    return { ok: false, error: 'Invalid raw Gray8 OCR payload' };
  }
  const w = Math.max(1, Math.floor(payload.width));
  const h = Math.max(1, Math.floor(payload.height));
  const buf = Buffer.isBuffer(payload.grayBytes)
    ? payload.grayBytes
    : Buffer.from(payload.grayBytes.buffer, payload.grayBytes.byteOffset, payload.grayBytes.byteLength);
  if (buf.length < w * h) {
    return { ok: false, error: 'Truncated Gray8 buffer' };
  }
  const rid = scannerReqSeq++;
  const bandSpec = payload.bands
    .map((b) => `${String(b.name).replace(/[|;:]/g, '')}:${Math.round(b.yStart)}:${Math.round(b.yEnd)}`)
    .join(';');
  const b64 = buf.subarray(0, w * h).toString('base64');
  return sendRawScannerLine(`RAWOCR|${rid}|${w}|${h}|${bandSpec}|${b64}`, rid, 6000);
});

ipcMain.handle('scanner:retry-card-deep', async () => {
  return sendScannerCommand({ cmd: 'retry_card_deep' }, 3000);
});

ipcMain.handle('scanner:save-template', async (_, template) => {
  if (!template?.name || !template?.resKey || !template?.meanRgb || !template?.mask) {
    return { ok: false, error: 'Invalid template payload' };
  }
  const store = readJsonSafe(ANCHOR_TEMPLATES_FILE, {});
  if (!store[template.resKey] || typeof store[template.resKey] !== 'object') {
    store[template.resKey] = {};
  }
  store[template.resKey][template.name] = template;
  writeJsonSafe(ANCHOR_TEMPLATES_FILE, store);
  const templates = getSavedTemplatesForRes(template.resKey);
  await sendScannerCommand({ cmd: 'load_templates', templates }, 4000);
  return { ok: true, calibration: getCalibrationSummary() };
});

ipcMain.handle('scanner:start-input-hooks', async () => {
  return sendScannerCommand({ cmd: 'start_input_hooks' }, 4000);
});

ipcMain.handle('scanner:stop-input-hooks', async () => {
  return sendScannerCommand({ cmd: 'stop_input_hooks' }, 4000);
});

ipcMain.handle('scanner:has-gemini-key', () => Boolean(process.env.GEMINI_API_KEY));

ipcMain.handle('scanner:decide-card', async (_, { imageBase64, droidIds }) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY is not configured in the environment.' };
  if (!imageBase64) return { ok: false, error: 'Missing card image.' };
  try {
    const droidCriteria = {};
    for (const id of (droidIds || []).slice(0, 255)) {
      droidCriteria[id] = '';
    }
    const body = {
      model: 'gemini-decision-1',
      input: [
        {
          type: 'image',
          data: imageBase64,
          mime_type: 'image/jpeg',
          resolution: 'low',
        },
        {
          type: 'text',
          text: 'Identify whether this Star Wars: Droid Tycoon card is owned by the player (showing right-side action buttons like WORK, LOUNGE, SWAP, CUSTOMIZE, or SELL) and identify the exact droid name, variant tier, and Kyber glow color.',
        },
      ],
      questions: {
        is_owned_card: {
          type: 'noul',
          instructions: 'Does this image show a player-owned Droid Card with yellow right-side action buttons (WORK, LOUNGE, SWAP, CUSTOMIZE, or SELL) rather than a crafting pod or buddy base?',
          criteria: {
            true_description: 'A dark Droid Card modal with owner action buttons on the right.',
            false_description: 'World view, crafting hologram, or another player base.',
          },
        },
        droid_id: {
          type: 'choice',
          instructions: 'Select the exact droid name shown in large white text on the Droid Card.',
          criteria: droidCriteria,
        },
        variant: {
          type: 'choice',
          instructions: 'Select the exact variant/tier shown below the droid name.',
          criteria: {
            BASE: 'DEFAULT (white/gray)',
            GOLD: 'GOLD (yellow/gold)',
            DIAMOND: 'DIAMOND (cyan/light blue)',
            RAINBOW: 'RAINBOW (multi-color)',
            BESKAR: 'BESKAR (silver/metallic)',
            GALACTIC: 'GALACTIC (deep purple/cosmic)',
            STELLAR: 'STELLAR (bright blue/starry)',
            KYBER: 'KYBER (glowing crystal)',
            SCOURGE: 'SCOURGE (crimson/red)',
          },
        },
        kyber_color: {
          type: 'choice',
          instructions: 'If the variant is KYBER, select the crystal glow color; otherwise select NONE.',
          criteria: {
            NONE: 'Not a Kyber variant',
            GREEN: 'Green Kyber',
            BLUE: 'Blue Kyber',
            PURPLE: 'Purple Kyber',
            YELLOW: 'Yellow Kyber',
          },
        },
      },
    };
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, error: `Decisions API HTTP ${resp.status}: ${errText.slice(0, 180)}` };
    }
    const data = await resp.json();
    const ownedAns = data?.answers?.is_owned_card;
    const dAns = data?.answers?.droid_id;
    const vAns = data?.answers?.variant;
    const kAns = data?.answers?.kyber_color;
    return {
      ok: true,
      isOwnedCard: typeof ownedAns?.noul === 'number' ? ownedAns.noul >= 0.65 : true,
      ownedProbability: ownedAns?.noul ?? 1,
      droidId: dAns?.choice ?? null,
      droidConfidence: dAns?.confidence ?? 0,
      variant: vAns?.choice ?? null,
      variantConfidence: vAns?.confidence ?? 0,
      kyberColor: kAns?.choice && kAns.choice !== 'NONE' ? kAns.choice : undefined,
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Decision request failed' };
  }
});

ipcMain.handle('scanner:scan-file', async (_, filePath) => {
  return sendScannerCommand({ cmd: 'scan_file', path: filePath });
});

ipcMain.handle('scanner:pick-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Fortnite Droid Tycoon Screenshot',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('scanner:monitors', () => {
  const actual = screen.getAllDisplays().map((d, idx) => ({
    index: idx,
    id: d.id,
    label: `Display ${idx + 1} (${d.size.width}x${d.size.height})${d.id === screen.getPrimaryDisplay().id ? ' [Primary]' : ''}`,
    bounds: d.bounds,
    primary: d.id === screen.getPrimaryDisplay().id,
  }));
  return [
    {
      index: -1,
      id: -1,
      label: 'Primary Display (Recommended)',
      bounds: null,
      primary: true,
    },
    {
      index: -2,
      id: -2,
      label: 'Follow HUD Window',
      bounds: null,
      primary: false,
    },
    ...actual,
  ];
});

function sendUpdaterStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

let manualUpdateCheckRequested = false;

function isPortableBuild() {
  if (!app.isPackaged) return false;
  if (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR) return true;
  try {
    return !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged || process.env.VITE_DEV_SERVER_URL || isPortableBuild()) {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    sendUpdaterStatus({ state: 'checking' });
  });
  autoUpdater.on('update-available', (info) => {
    sendUpdaterStatus({ state: 'available', version: info?.version });
  });
  autoUpdater.on('download-progress', (prog) => {
    sendUpdaterStatus({ state: 'downloading', progress: Math.round(prog?.percent ?? 0) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    manualUpdateCheckRequested = false;
    sendUpdaterStatus({ state: 'downloaded', version: info?.version });
  });
  autoUpdater.on('update-not-available', (info) => {
    manualUpdateCheckRequested = false;
    sendUpdaterStatus({ state: 'up-to-date', version: info?.version });
  });
  autoUpdater.on('error', (err) => {
    const msg = err?.message || String(err || 'Update check failed');
    const isManual = manualUpdateCheckRequested;
    manualUpdateCheckRequested = false;
    appendDiagLog('warn', 'updater', `Auto-updater error (manual=${isManual}): ${msg.slice(0, 220)}`);
    if (!isManual) {
      // Suppress noisy startup updater errors (e.g., offline, portable, or transient GitHub errors)
      return;
    }
    sendUpdaterStatus({ state: 'error', message: msg.slice(0, 180) });
  });
}

ipcMain.handle('updater:check', async () => {
  if (!app.isPackaged || process.env.VITE_DEV_SERVER_URL) {
    sendUpdaterStatus({ state: 'dev', version: app.getVersion() });
    return { ok: true, version: app.getVersion() };
  }
  if (isPortableBuild()) {
    sendUpdaterStatus({
      state: 'portable',
      version: app.getVersion(),
      message: `Portable build (v${app.getVersion()}) — check GitHub Releases for updates`,
    });
    return { ok: true, version: app.getVersion() };
  }
  if (!autoUpdater) {
    return { ok: false, error: 'Updater module unavailable' };
  }
  try {
    manualUpdateCheckRequested = true;
    const res = await autoUpdater.checkForUpdates();
    return { ok: true, version: res?.updateInfo?.version };
  } catch (err) {
    manualUpdateCheckRequested = false;
    const msg = err?.message || 'Update check failed';
    sendUpdaterStatus({ state: 'error', message: msg.slice(0, 180) });
    return { ok: false, error: msg };
  }
});

function terminateWorkerProcesses() {
  isAppQuitting = true;
  if (toastWindow && !toastWindow.isDestroyed()) {
    try {
      toastWindow.destroy();
    } catch {
      // ignore
    }
    toastWindow = null;
  }
  if (paddleRestartTimer) {
    clearTimeout(paddleRestartTimer);
    paddleRestartTimer = null;
  }
  if (paddleWorker) {
    try {
      void paddleWorker.terminate();
    } catch {
      // ignore
    }
    paddleWorker = null;
  }
  if (scannerProc && !scannerProc.killed) {
    try {
      scannerProc.stdin.write(JSON.stringify({ cmd: 'exit' }) + '\n');
      scannerProc.kill();
    } catch {
      // ignore
    }
  }
}

ipcMain.handle('updater:install', () => {
  if (autoUpdater) {
    terminateWorkerProcesses();
    autoUpdater.quitAndInstall(false, true);
  }
});

ipcMain.handle('diag:log', (_, entry) => {
  if (!entry || typeof entry !== 'object') return false;
  appendDiagLog(entry.level, entry.category, entry.message, entry.data, entry.ts);
  return true;
});

ipcMain.handle('diag:get-info', () => {
  const primaryId = screen.getPrimaryDisplay().id;
  const displays = screen.getAllDisplays().map((d) => ({
    id: d.id,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor || 1,
    primary: d.id === primaryId,
  }));
  return {
    version: app.getVersion(),
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    isElectron: true,
    electronVersion: process.versions.electron,
    displays,
    logPath: DIAG_LOG_FILE,
    workerStderrTail: lastWorkerStderrTail || undefined,
  };
});

ipcMain.handle('diag:capture-native-snapshot', async (_, monitorIndex = -1) => {
  const { resolvedIdx, bounds } = resolveMonitorTarget(monitorIndex);
  return sendScannerCommand(
    {
      cmd: 'capture_debug_snapshot',
      monitorIndex: resolvedIdx,
      bounds,
    },
    6000
  );
});

ipcMain.handle('diag:export-bundle', async (_, bundle) => {
  try {
    await fs.promises.mkdir(BUG_REPORTS_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const baseName = `droid-tycoon-bug-report-${stamp}`;
    const jsonPath = path.join(BUG_REPORTS_DIR, `${baseName}.json`);

    // Extract embedded probe/frame images into sibling files so the JSON stays crisp and readable
    const cleanBundle = JSON.parse(JSON.stringify(bundle || {}));
    const savedAttachments = [];
    if (cleanBundle.lastProbe && typeof cleanBundle.lastProbe === 'object') {
      const probeUrl = cleanBundle.lastProbe.annotatedProbePngDataUrl;
      if (typeof probeUrl === 'string' && probeUrl.startsWith('data:image/')) {
        const b64 = probeUrl.split(',')[1] || '';
        if (b64) {
          const probeFile = `${baseName}-probe.png`;
          await fs.promises.writeFile(path.join(BUG_REPORTS_DIR, probeFile), Buffer.from(b64, 'base64'));
          cleanBundle.lastProbe.annotatedProbePngDataUrl = `[saved as ${probeFile}]`;
          savedAttachments.push(probeFile);
        }
      }
      const frameUrl = cleanBundle.lastProbe.rawFramePngDataUrl;
      if (typeof frameUrl === 'string' && frameUrl.startsWith('data:image/')) {
        const ext = frameUrl.startsWith('data:image/png') ? 'png' : 'jpg';
        const b64 = frameUrl.split(',')[1] || '';
        if (b64) {
          const frameFile = `${baseName}-frame.${ext}`;
          await fs.promises.writeFile(path.join(BUG_REPORTS_DIR, frameFile), Buffer.from(b64, 'base64'));
          cleanBundle.lastProbe.rawFramePngDataUrl = `[saved as ${frameFile}]`;
          savedAttachments.push(frameFile);
        }
      }
    }
    if (savedAttachments.length > 0) {
      cleanBundle.attachments = savedAttachments;
    }

    // Attach tail of persistent diagnostic.log if present
    try {
      if (fs.existsSync(DIAG_LOG_FILE)) {
        const rawLog = await fs.promises.readFile(DIAG_LOG_FILE, 'utf8');
        cleanBundle.diskLogTail = rawLog.split(/\r?\n/).filter(Boolean).slice(-250);
      }
    } catch {
      // ignore disk log read failures
    }

    await fs.promises.writeFile(jsonPath, JSON.stringify(cleanBundle, null, 2), 'utf8');
    appendDiagLog('info', 'runtime', 'Exported bug report bundle', {
      filePath: jsonPath,
      attachments: savedAttachments,
    });
    shell.showItemInFolder(jsonPath);
    return { ok: true, filePath: jsonPath, dirPath: BUG_REPORTS_DIR };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to export bug report' };
  }
});

ipcMain.handle('diag:open-logs-folder', async () => {
  try {
    await fs.promises.mkdir(LOG_DIR, { recursive: true });
    const errMsg = await shell.openPath(LOG_DIR);
    if (errMsg) return { ok: false, error: errMsg };
    return { ok: true, dirPath: LOG_DIR };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to open logs folder' };
  }
});

let paddleWorker = null;
let paddleReqSeq = 1;
const pendingPaddleMap = new Map();
let paddleRestartAttempts = 0;
let paddleRestartTimer = null;
let paddleConsecutiveFailures = 0;
let paddleRecycling = false;
let paddleStatus = {
  ready: false,
  loading: false,
  error: null,
  initMs: 0,
  engine: 'paddle_onnx',
};

function recyclePaddleWorker(reason) {
  if (isAppQuitting || paddleRecycling) return;
  paddleRecycling = true;
  paddleConsecutiveFailures = 0;
  appendDiagLog('warn', 'worker', `Recycling PaddleOCR worker: ${reason}`);
  const old = paddleWorker;
  paddleWorker = null;
  paddleStatus = { ...paddleStatus, ready: false, loading: true, error: null };
  for (const entry of pendingPaddleMap.values()) {
    entry.resolve({ ok: false, error: 'PaddleOCR worker recycling' });
  }
  pendingPaddleMap.clear();
  if (old) {
    try {
      void old.terminate();
    } catch {
      // ignore
    }
  }
  setTimeout(() => {
    paddleRecycling = false;
    if (!isAppQuitting && !paddleWorker) {
      ensurePaddleWorker();
    }
  }, 150);
}

function ensurePaddleWorker() {
  if (paddleWorker) return paddleWorker;
  paddleStatus = { ...paddleStatus, loading: true, error: null };
  const workerDir = __dirname
    .replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1')
    .replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  const workerPath = path.join(workerDir, 'paddle-worker.mjs');
  appendDiagLog('info', 'worker', 'Spawning PaddleOCR ONNX worker thread', { workerPath });

  try {
    paddleWorker = new Worker(workerPath);
  } catch (err) {
    paddleStatus = {
      ready: false,
      loading: false,
      error: err?.message || 'Failed to spawn PaddleOCR worker',
      initMs: 0,
      engine: 'paddle_onnx',
    };
    appendDiagLog('error', 'worker', 'PaddleOCR worker spawn failed', { error: paddleStatus.error });
    return null;
  }

  paddleWorker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.event === 'recycle') {
      recyclePaddleWorker(`preventive recycle after ${msg.detectCount || 1200} scans`);
      return;
    }
    if (msg.event === 'ready') {
      if (msg.ok) {
        paddleRestartAttempts = 0;
      }
      paddleStatus = {
        ready: Boolean(msg.ok),
        loading: false,
        error: msg.ok ? null : (msg.error || 'PaddleOCR init failed'),
        initMs: msg.initMs || 0,
        engine: 'paddle_onnx',
      };
      appendDiagLog(
        msg.ok ? 'info' : 'error',
        'worker',
        msg.ok
          ? `PaddleOCR ONNX ready in ${msg.initMs}ms`
          : `PaddleOCR ONNX failed to initialize: ${paddleStatus.error}`,
        msg.modelsDir ? { modelsDir: msg.modelsDir } : undefined
      );
      return;
    }
    if (msg.ok) {
      paddleConsecutiveFailures = 0;
    } else if (msg.fatal) {
      recyclePaddleWorker(`fatal error: ${msg.error || 'WASM crash'}`);
    } else {
      paddleConsecutiveFailures += 1;
      if (paddleConsecutiveFailures >= 5) {
        recyclePaddleWorker(`5 consecutive OCR failures (last: ${msg.error || 'unknown'})`);
      }
    }
    if (typeof msg.id === 'number' && pendingPaddleMap.has(msg.id)) {
      const entry = pendingPaddleMap.get(msg.id);
      pendingPaddleMap.delete(msg.id);
      entry.resolve(msg);
    }
  });

  paddleWorker.on('error', (err) => {
    const msg = err?.message || String(err);
    paddleStatus = { ready: false, loading: false, error: msg, initMs: 0, engine: 'paddle_onnx' };
    appendDiagLog('error', 'worker', 'PaddleOCR worker error', { error: msg });
  });

  paddleWorker.on('exit', (code) => {
    appendDiagLog(code === 0 ? 'info' : 'warn', 'worker', `PaddleOCR worker exited (${code})`);
    for (const entry of pendingPaddleMap.values()) {
      entry.resolve({ ok: false, error: 'PaddleOCR worker exited' });
    }
    pendingPaddleMap.clear();
    paddleWorker = null;
    if (code !== 0) {
      paddleStatus = {
        ...paddleStatus,
        ready: false,
        loading: false,
        error: paddleStatus.error || `PaddleOCR worker exited (${code})`,
      };
      if (!isAppQuitting && paddleRestartAttempts < 3) {
        const delayMs = [1500, 3000, 5000][paddleRestartAttempts] ?? 5000;
        paddleRestartAttempts += 1;
        appendDiagLog(
          'warn',
          'worker',
          `Scheduling PaddleOCR worker auto-restart (attempt ${paddleRestartAttempts}/3) in ${delayMs}ms`
        );
        if (paddleRestartTimer) clearTimeout(paddleRestartTimer);
        paddleRestartTimer = setTimeout(() => {
          paddleRestartTimer = null;
          if (!isAppQuitting && !paddleWorker) {
            ensurePaddleWorker();
          }
        }, delayMs);
      }
    }
  });

  return paddleWorker;
}

function sendPaddleCommand(payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const worker = ensurePaddleWorker();
    if (!worker) {
      resolve({ ok: false, error: paddleStatus.error || 'PaddleOCR unavailable' });
      return;
    }
    if (!paddleStatus.ready) {
      resolve({ ok: false, error: paddleStatus.error || 'PaddleOCR still warming up' });
      return;
    }
    const id = paddleReqSeq++;
    const timer = setTimeout(() => {
      pendingPaddleMap.delete(id);
      resolve({ ok: false, error: 'PaddleOCR timeout' });
    }, timeoutMs);
    pendingPaddleMap.set(id, {
      resolve: (res) => {
        clearTimeout(timer);
        resolve(res);
      },
    });
    try {
      const transferList =
        payload?.rgbaBytes instanceof Uint8Array &&
        payload.rgbaBytes.byteOffset === 0 &&
        payload.rgbaBytes.byteLength === payload.rgbaBytes.buffer.byteLength
          ? [payload.rgbaBytes.buffer]
          : undefined;
      worker.postMessage({ ...payload, id }, transferList);
    } catch (err) {
      clearTimeout(timer);
      pendingPaddleMap.delete(id);
      resolve({ ok: false, error: err?.message || 'Failed to dispatch PaddleOCR job' });
    }
  });
}

ipcMain.handle('scanner:paddle-status', () => {
  return { ...paddleStatus };
});

ipcMain.handle('scanner:ocr-paddle-raw', async (_, payload) => {
  if (!payload || !payload.rgbaBytes || typeof payload.width !== 'number' || typeof payload.height !== 'number') {
    return { ok: false, error: 'Invalid PaddleOCR RGBA payload' };
  }
  const bytes = Buffer.isBuffer(payload.rgbaBytes)
    ? new Uint8Array(payload.rgbaBytes.buffer, payload.rgbaBytes.byteOffset, payload.rgbaBytes.byteLength)
    : payload.rgbaBytes instanceof Uint8Array
    ? payload.rgbaBytes
    : new Uint8Array(payload.rgbaBytes);
  return sendPaddleCommand(
    {
      cmd: 'detect_rgba',
      width: Math.max(1, Math.floor(payload.width)),
      height: Math.max(1, Math.floor(payload.height)),
      rgbaBytes: bytes,
    },
    8000
  );
});

ipcMain.handle('scanner:ocr-paddle-file', async (_, filePath, maxWidth = 960) => {
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'Missing filePath' };
  }
  return sendPaddleCommand({ cmd: 'detect_file', filePath, maxWidth }, 10000);
});

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const displays = screen.getAllDisplays().map((d) => `${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}x`);
    appendDiagLog('info', 'runtime', `App ready v${app.getVersion()}`, {
      platform: `${os.platform()} ${os.release()}`,
      displays,
      portable: isPortableBuild(),
    });
    createWindow();
    registerShortcuts();
    // Immediately pre-warm PowerShell + WinRT OcrEngine AND local PaddleOCR PP-OCRv4 ONNX worker!
    prewarmScannerWorker();
    ensurePaddleWorker();
    setupAutoUpdater();
    if (app.isPackaged && autoUpdater && !process.env.VITE_DEV_SERVER_URL && !isPortableBuild()) {
      setTimeout(() => {
        void autoUpdater.checkForUpdatesAndNotify().catch(() => {});
      }, 3500);
    }
  });
}

app.on('before-quit', () => {
  isAppQuitting = true;
});

app.on('will-quit', () => {
  isAppQuitting = true;
  globalShortcut.unregisterAll();
  if (stateWriteTimer) {
    clearTimeout(stateWriteTimer);
    stateWriteTimer = null;
  }
  if (boundsWriteTimer) {
    clearTimeout(boundsWriteTimer);
    boundsWriteTimer = null;
  }
  flushBoundsPatchSync();
  if (pendingStateWrite !== null) {
    writeJsonSafe(STATE_FILE, pendingStateWrite);
    pendingStateWrite = null;
  }
  terminateWorkerProcesses();
  // Ensure native ONNX Runtime C++ threads never keep a zombie headless Electron process alive during NSIS updates
  setTimeout(() => process.exit(0), 250).unref();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
