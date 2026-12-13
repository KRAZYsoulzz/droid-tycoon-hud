const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

let mainWindow = null;
let isClickThrough = false;
let currentMode = 'hud'; // 'hud' | 'deck'
let scannerProc = null;
let scannerQueue = [];
let scannerBuffer = '';

const STATE_FILE = path.join(app.getPath('userData'), 'droid-tycoon-state.json');
const BOUNDS_FILE = path.join(app.getPath('userData'), 'window-bounds.json');
const ANCHOR_TEMPLATES_FILE = path.join(app.getPath('userData'), 'anchor-templates.json');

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
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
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

function ensureScannerWorker() {
  if (scannerProc && !scannerProc.killed) return scannerProc;

  const workerScript = path.join(__dirname, 'scanner-worker.ps1');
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
        parsed = JSON.parse(trimmed);
      } catch (err) {
        const pending = scannerQueue.shift();
        if (pending) {
          pending.resolve({ ok: false, error: `Invalid worker JSON: ${err.message}`, raw: trimmed });
        }
        continue;
      }

      // Unsolicited push-stream event from Thread 1 / Thread 2 -> forward straight to renderer!
      if (parsed && parsed.push === true) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('scanner:event', parsed);
        }
        continue;
      }

      const pending = scannerQueue.shift();
      if (pending) {
        pending.resolve(parsed);
      }
    }
  });

  scannerProc.stderr.setEncoding('utf8');
  scannerProc.stderr.on('data', (errChunk) => {
    if (errChunk.trim()) {
      console.error('[scanner-worker]', errChunk.trim());
    }
  });

  scannerProc.on('exit', () => {
    while (scannerQueue.length > 0) {
      const pending = scannerQueue.shift();
      pending.resolve({ ok: false, error: 'Scanner worker exited unexpectedly' });
    }
    scannerProc = null;
  });

  return scannerProc;
}

function sendScannerCommand(payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const proc = ensureScannerWorker();
    const timer = setTimeout(() => {
      const idx = scannerQueue.findIndex((q) => q.resolve === resolve);
      if (idx !== -1) scannerQueue.splice(idx, 1);
      resolve({ ok: false, error: 'Scanner timeout' });
    }, timeoutMs);

    scannerQueue.push({
      resolve: (res) => {
        clearTimeout(timer);
        resolve(res);
      },
    });

    try {
      proc.stdin.write(JSON.stringify(payload) + '\n');
    } catch (err) {
      clearTimeout(timer);
      const idx = scannerQueue.findIndex((q) => q.resolve === resolve);
      if (idx !== -1) scannerQueue.splice(idx, 1);
      resolve({ ok: false, error: err.message });
    }
  });
}

function createWindow() {
  const savedBounds = readJsonSafe(BOUNDS_FILE, null);
  const display = screen.getPrimaryDisplay().workArea;

  const width = savedBounds?.hudWidth || 412;
  const height = savedBounds?.hudHeight || 700;
  const x = typeof savedBounds?.x === 'number' ? savedBounds.x : Math.max(16, display.width - width - 20);
  const y = typeof savedBounds?.y === 'number' ? savedBounds.y : 24;

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 360,
    minHeight: 460,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Windows 10 (2004+) / Windows 11 WDA_EXCLUDEFROMCAPTURE:
  // Keeps the HUD 100% visible to the player while making it invisible to screen capture so it NEVER blocks its own scanner!
  try {
    mainWindow.setContentProtection(true);
  } catch {
    // ignore on platforms without content protection support
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('moved', () => {
    if (!mainWindow) return;
    const [wx, wy] = mainWindow.getPosition();
    const cur = readJsonSafe(BOUNDS_FILE, {});
    writeJsonSafe(BOUNDS_FILE, { ...cur, x: wx, y: wy });
  });

  mainWindow.on('resized', () => {
    if (!mainWindow) return;
    const [ww, wh] = mainWindow.getSize();
    const cur = readJsonSafe(BOUNDS_FILE, {});
    if (currentMode === 'hud') {
      writeJsonSafe(BOUNDS_FILE, { ...cur, hudWidth: ww, hudHeight: wh });
    } else {
      writeJsonSafe(BOUNDS_FILE, { ...cur, deckWidth: ww, deckHeight: wh });
    }
  });
}

function registerShortcuts() {
  globalShortcut.register('F8', () => {
    if (!mainWindow) return;
    isClickThrough = !isClickThrough;
    mainWindow.setIgnoreMouseEvents(isClickThrough, { forward: true });
    mainWindow.webContents.send('hud:click-through-changed', isClickThrough);
  });

  globalShortcut.register('F9', () => {
    if (!mainWindow) return;
    mainWindow.webContents.send('hud:trigger-scan');
  });

  globalShortcut.register('F10', () => {
    if (!mainWindow) return;
    mainWindow.webContents.send('hud:toggle-mode');
  });
}

ipcMain.handle('state:load', () => readJsonSafe(STATE_FILE, null));
ipcMain.handle('state:save', (_, state) => writeJsonSafe(STATE_FILE, state));

ipcMain.handle('window:set-mode', (_, mode) => {
  if (!mainWindow) return;
  currentMode = mode === 'deck' ? 'deck' : 'hud';
  const savedBounds = readJsonSafe(BOUNDS_FILE, {});
  const display = screen.getPrimaryDisplay().workArea;

  if (currentMode === 'deck') {
    const w = savedBounds?.deckWidth || 1220;
    const h = savedBounds?.deckHeight || 780;
    const x = Math.max(display.x + 12, Math.min(display.x + display.width - w - 12, mainWindow.getPosition()[0]));
    const y = Math.max(display.y + 12, Math.min(display.y + display.height - h - 12, mainWindow.getPosition()[1]));
    mainWindow.setSize(w, h, true);
    mainWindow.setPosition(x, y, true);
    if (isClickThrough) {
      isClickThrough = false;
      mainWindow.setIgnoreMouseEvents(false);
      mainWindow.webContents.send('hud:click-through-changed', false);
    }
  } else {
    const w = savedBounds?.hudWidth || 412;
    const h = savedBounds?.hudHeight || 700;
    mainWindow.setSize(w, h, true);
  }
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

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:close', () => app.quit());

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

app.whenReady().then(() => {
  createWindow();
  registerShortcuts();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (scannerProc && !scannerProc.killed) {
    try {
      scannerProc.stdin.write(JSON.stringify({ cmd: 'exit' }) + '\n');
      scannerProc.kill();
    } catch {
      // ignore
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
