const { app, BrowserWindow, globalShortcut, ipcMain, dialog, screen } = require('electron');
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
      const pending = scannerQueue.shift();
      if (pending) {
        try {
          pending.resolve(JSON.parse(trimmed));
        } catch (err) {
          pending.resolve({ ok: false, error: `Invalid worker JSON: ${err.message}`, raw: trimmed });
        }
      }
    }
  });

  scannerProc.stderr.setEncoding('utf8');
  scannerProc.stderr.on('data', (errChunk) => {
    // Drain stderr so worker never blocks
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

function sendScannerCommand(payload) {
  return new Promise((resolve) => {
    const proc = ensureScannerWorker();
    const timer = setTimeout(() => {
      const idx = scannerQueue.findIndex((q) => q.resolve === resolve);
      if (idx !== -1) scannerQueue.splice(idx, 1);
      resolve({ ok: false, error: 'Scanner timeout' });
    }, 8000);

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

  const width = savedBounds?.hudWidth || 384;
  const height = savedBounds?.hudHeight || 660;
  const x = typeof savedBounds?.x === 'number' ? savedBounds.x : Math.max(16, display.width - width - 20);
  const y = typeof savedBounds?.y === 'number' ? savedBounds.y : 24;

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 340,
    minHeight: 420,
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
    const w = savedBounds?.deckWidth || 1140;
    const h = savedBounds?.deckHeight || 740;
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
    const w = savedBounds?.hudWidth || 384;
    const h = savedBounds?.hudHeight || 660;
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
  const displays = screen.getAllDisplays();
  let targetDisplay = screen.getPrimaryDisplay();
  if (monitorIndex === -1 && mainWindow && !mainWindow.isDestroyed()) {
    targetDisplay = screen.getDisplayMatching(mainWindow.getBounds());
  } else if (monitorIndex >= 0 && monitorIndex < displays.length) {
    targetDisplay = displays[monitorIndex];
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
  return sendScannerCommand({
    cmd: 'scan_screen',
    monitorIndex: resolvedIdx,
    bounds,
    forceCardCheck: Boolean(forceCardCheck),
    includeCardImage: Boolean(includeCardImage),
    skipHudOcr: Boolean(skipHudOcr),
  });
});

ipcMain.handle('scanner:decide-card', async (_, { imageBase64, apiKey, droidIds }) => {
  if (!apiKey || !imageBase64) return { ok: false, error: 'Missing API key or image' };
  try {
    const droidCriteria = {};
    for (const id of droidIds || []) {
      droidCriteria[id] = `The droid name shown on the card is ${id}.`;
    }
    const body = {
      model: 'gemini-decision-1',
      input: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: imageBase64 } },
            { text: 'Identify the Star Wars: Droid Tycoon droid name, tier/variant, and Kyber color (if Kyber) from this Droid Card.' },
          ],
        },
      ],
      questions: {
        droid_id: {
          type: 'choice',
          instructions: 'Select the exact droid name shown in large white text on the card.',
          criteria: droidCriteria,
        },
        variant: {
          type: 'choice',
          instructions: 'Select the exact tier/variant shown below the droid name.',
          criteria: {
            BASE: 'DEFAULT (gray/white)',
            GOLD: 'GOLD (yellow/gold)',
            DIAMOND: 'DIAMOND (cyan/light blue)',
            RAINBOW: 'RAINBOW (multi-color)',
            BESKAR: 'BESKAR (silver/metallic)',
            GALACTIC: 'GALACTIC (purple/space)',
            STELLAR: 'STELLAR (bright blue/starry)',
            KYBER: 'KYBER (glowing green, blue, purple, or yellow crystal)',
            SCOURGE: 'SCOURGE (red/crimson)',
          },
        },
        kyber_color: {
          type: 'choice',
          instructions: 'If the tier is KYBER, select its glow color; otherwise select NONE.',
          criteria: {
            NONE: 'Not a Kyber tier droid',
            GREEN: 'Green Kyber',
            BLUE: 'Blue Kyber',
            PURPLE: 'Purple Kyber',
            YELLOW: 'Yellow Kyber',
          },
        },
      },
    };
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/decisions?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    );
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, error: `HTTP ${resp.status}: ${errText.slice(0, 160)}` };
    }
    const data = await resp.json();
    const dAns = data?.answers?.droid_id;
    const vAns = data?.answers?.variant;
    const kAns = data?.answers?.kyber_color;
    return {
      ok: true,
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
      label: 'Auto (Follow HUD Window)',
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
