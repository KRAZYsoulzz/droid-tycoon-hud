import {
  PROBE_H,
  PROBE_W,
  buildCalibratedTemplateFromRgbaBurst,
  convertSheetRgbaToGray8,
  detectScreenFromProbeRgba,
  fitHudLayoutFromWords,
  getCardDeepPassBands,
  getCardFastPassBands,
  getModalSafeRect,
  isHighPriorityScreenKind,
  resolveRawInputToAction,
  type BandCropSpec,
  type BandSpec,
  type GrayBandRegion,
  type HudLayoutCalibration,
  type HudWordBox,
  type ProbeDetection,
  type RawInputEventData,
  type RectNorm,
  type SafeRect,
} from './frameDetector';
import type { CalibratedTemplate } from './roiMatcher';
import { recordDiag, type LiveProbeSnapshot } from './diagnostics';
import {
  hudUpdateToRois,
  isolateHudTextRgba,
  isolatePurpleTierRgba,
  mergeHudUpdates,
  parseHudCropFromTextBoxes,
  parseTextFirstFrame,
  type OcrTextBox,
} from './textFirstParser';
import type { ScannerPushEvent, VisionInspectionResult } from '../types/global';

export interface WgcWatcherOptions {
  monitorIndex: number;
  fps: number;
  inputTriggers: boolean;
  includeCardImage: boolean;
  onEvent: (ev: ScannerPushEvent) => void;
  onFatalError?: (err: string) => void;
  hudLayout?: HudLayoutCalibration | null;
  onHudLayoutSynced?: (layout: HudLayoutCalibration) => void;
}

interface QueuedOcrPayload {
  priority: number;
  mode: 'raw_gray8' | 'png';
  stage: 'fast' | 'deep' | 'hud';
  width: number;
  height: number;
  grayBytes?: Uint8Array;
  pngBase64?: string;
  bands: BandSpec[];
  screenKind: string;
  frameHash: string;
  hudScale: number;
  visualVariant: string;
  cardImageBase64?: string;
  rebirthBadges?: Array<'met' | 'missing' | 'unknown'>;
  monitorWidth?: number;
  monitorHeight?: number;
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function uint8ToBase64(arr: Uint8Array): string {
  let bin = '';
  const chunk = 8192;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Pure helper for progressive Droid Card OCR scheduling & priority queue arbitration.
 * - Stage 1 (Fast Pass) fires immediately on card open (~10x smaller sheet).
 * - If resolved, stops re-OCRing the same card completely (0 wasted CPU/OCR!).
 * - If unresolved (e.g. fade-in or glowing variant), escalates to Stage 2 Deep Pass in 65ms
 *   instead of waiting 550ms, then backs off 180ms -> 450ms.
 * - High-priority modals always evict queued background HUD jobs and can never be overwritten by HUD.
 */
export function selectQueuedOcrJob<T extends { priority: number }>(
  existing: T | null,
  incoming: T
): T {
  if (!existing) return incoming;
  if (incoming.priority >= existing.priority) return incoming;
  return existing;
}

export function getCardRetryDelayMs(retryStage: number): number {
  if (retryStage <= 0) return 65;
  if (retryStage === 1) return 180;
  return 450;
}

export const CENTER_GRID_W = 16;
export const CENTER_GRID_H = 9;
export const CENTER_GRID_LEN = CENTER_GRID_W * CENTER_GRID_H;

export const HUD_GRID_W = 12;
export const HUD_GRID_H = 6;
export const HUD_GRID_LEN = HUD_GRID_W * HUD_GRID_H;

/**
 * Samples a lightweight 16x9 grayscale grid across the center modal area (x: 14%-86%, y: 10%-90%)
 * from the already-captured 384x216 RGBA probe buffer (< 0.05ms, zero allocations).
 * Completely color-independent and works identically for PS5/Xbox controllers and KB+M!
 */
export function sampleCenterLumaGrid(probeRgba: Uint8ClampedArray, out: Uint8Array): void {
  const xStart = Math.floor(PROBE_W * 0.14);
  const xSpan = Math.max(1, Math.floor(PROBE_W * 0.72));
  const yStart = Math.floor(PROBE_H * 0.10);
  const ySpan = Math.max(1, Math.floor(PROBE_H * 0.80));
  let idx = 0;
  for (let gy = 0; gy < CENTER_GRID_H; gy++) {
    const py = yStart + Math.floor(((gy + 0.5) * ySpan) / CENTER_GRID_H);
    const rowOff = py * PROBE_W;
    for (let gx = 0; gx < CENTER_GRID_W; gx++) {
      const px = xStart + Math.floor(((gx + 0.5) * xSpan) / CENTER_GRID_W);
      const off = (rowOff + px) * 4;
      // Fast integer luma: (77*R + 150*G + 29*B) >> 8
      out[idx++] = (77 * probeRgba[off] + 150 * probeRgba[off + 1] + 29 * probeRgba[off + 2]) >> 8;
    }
  }
}

/**
 * Samples a lightweight 12x6 grayscale grid across the bottom-left HUD area (x: 2%-42%, y: 60%-94%)
 * so real-time currency scans fire immediately (~350ms) whenever digits change and skip idle frames!
 */
export function sampleHudLumaGrid(probeRgba: Uint8ClampedArray, out: Uint8Array): void {
  const xStart = Math.floor(PROBE_W * 0.02);
  const xSpan = Math.max(1, Math.floor(PROBE_W * 0.40));
  const yStart = Math.floor(PROBE_H * 0.60);
  const ySpan = Math.max(1, Math.floor(PROBE_H * 0.34));
  let idx = 0;
  for (let gy = 0; gy < HUD_GRID_H; gy++) {
    const py = yStart + Math.floor(((gy + 0.5) * ySpan) / HUD_GRID_H);
    const rowOff = py * PROBE_W;
    for (let gx = 0; gx < HUD_GRID_W; gx++) {
      const px = xStart + Math.floor(((gx + 0.5) * xSpan) / HUD_GRID_W);
      const off = (rowOff + px) * 4;
      out[idx++] = (77 * probeRgba[off] + 150 * probeRgba[off + 1] + 29 * probeRgba[off + 2]) >> 8;
    }
  }
}

export function computeGridMeanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / n;
}

/**
 * Quantized perceptual hash of the 16x9 center luma grid (16 luma buckets per cell).
 * Minor 3D background shimmer keeps the same hash (0% idle CPU!), while any modal open/close/swap changes it.
 */
export function computeGridHash(grid: Uint8Array): string {
  let h1 = 2166136261 >>> 0;
  let h2 = 0x811c9dc5 >>> 0;
  for (let i = 0; i < grid.length; i++) {
    const bucket = grid[i] >> 4;
    h1 ^= bucket;
    h1 = Math.imul(h1, 16777619) >>> 0;
    h2 ^= (bucket + (i & 7)) & 0x1f;
    h2 = Math.imul(h2, 2246822519) >>> 0;
  }
  return `${h1.toString(36)}-${h2.toString(36)}`;
}

/**
 * Electron GPU-Native Windows Graphics Capture (WGC) Live Stream Watcher.
 * - Captures via Chromium's built-in WgcCapturerWin (0 DX12 black screens, 0 GDI CPU stalls!)
 * - Downsamples on GPU to 384x216 (<0.5ms), runs zero-alloc Button-Stack + Masked NCC detection (<0.3ms)
 * - Progressive 2-stage ROI OCR (Stage 1 Fast Pass ~110K pixels -> Stage 2 Deep Pass only on miss)
 * - Zero-PNG direct Gray8 binary transfer over Electron IPC (eliminates PNG zlib encode/decode!)
 * - Strict modal-over-HUD OCR priority queue so background HUD telemetry never blocks a new droid
 * - Consumes hardware WH_MOUSE_LL / WH_KEYBOARD_LL raw input hooks for 100% zero-miss Sell tracking
 */
export class WgcLiveWatcher {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private running = false;
  private rafId = 0;
  private vfcId = 0;
  private pumpTimerId = 0;
  private watchdogTimerId = 0;
  private totalFramesProcessed = 0;

  private probeCanvas: HTMLCanvasElement;
  private probeCtx: CanvasRenderingContext2D;
  private cropCanvas: HTMLCanvasElement;
  private cropCtx: CanvasRenderingContext2D;
  private sheetCanvas: HTMLCanvasElement;
  private sheetCtx: CanvasRenderingContext2D;
  private cardJpegCanvas: HTMLCanvasElement;
  private cardJpegCtx: CanvasRenderingContext2D;
  private paddleCanvas: HTMLCanvasElement;
  private paddleCtx: CanvasRenderingContext2D;
  private grayScratch: Uint8Array = new Uint8Array(640 * 480);

  // Text-First PaddleOCR ONNX state (works for PS5/Xbox controller & KB+M with zero RGB gatekeeper!)
  private paddleReady = false;
  private paddlePermanentError = false;
  private lastPaddleStatusCheckAtMs = 0;
  private paddleInFlight = false;
  private lastPaddleCenterAtMs = 0;
  private lastPaddleCenterHash = '';
  private lastPaddleHudAtMs = 0;
  private lastPaddleHudHash = '';
  private lastSeenRebirthLevel = 0;
  private lastHudRetryEmptyAtMs = 0;
  private paddleTriggerAtMs = 0;
  private paddleForceNext = false;
  private paddleCardRetryAtMs = 0;
  private sceneInMotion = false;
  private centerLumaCur = new Uint8Array(CENTER_GRID_LEN);
  private centerLumaPrev = new Uint8Array(CENTER_GRID_LEN);
  private hudLumaCur = new Uint8Array(HUD_GRID_LEN);
  private hasPrevCenterLuma = false;

  private opts: WgcWatcherOptions;
  private monitorBounds: SafeRect = { x: 0, y: 0, w: 1920, h: 1080 };
  private monitorLabel = 'Primary Display';
  private resKey = '1920x1080';

  private templates: {
    droid_card?: CalibratedTemplate | null;
    sell_modal?: CalibratedTemplate | null;
    droid_sold?: CalibratedTemplate | null;
  } = {};

  private lastKind = 'hud';
  private prevKind = 'hud';
  private lastHash = '';
  private lockedHudScale = 1.0;
  private lastModalAtMs = 0;
  private lastHudOcrAtMs = 0;
  private lastCardOcrAtMs = 0;
  private lastCardSeenAtMs = 0;
  private lastClickSellAtMs = 0;
  private lastFrameProcessedAt = 0;

  // Progressive card OCR state (stops re-OCRing once resolved; escalates fast on miss!)
  private resolvedCardHash: string | null = null;
  private cardRetryStage = 0;
  private cardNeedsDeepRetry = false;
  private cardNextRetryAtMs = 0;

  private ocrInFlight = false;
  private disableRawGray = false;
  private lastOcrErrAtMs = 0;
  private lastEmptyHudWarnAtMs = 0;
  private queuedOcrPayload: QueuedOcrPayload | null = null;
  private hudLayout: HudLayoutCalibration | null = null;
  private hudMissStreak = 0;
  private autoCalAttempted = false;

  private cardRect: RectNorm = { x0: 0.14, y0: 0.10, x1: 0.86, y1: 0.92 };
  private sellBtnRect: RectNorm = { x0: 0.52, y0: 0.64, x1: 0.84, y1: 0.74 };
  private closeBtnRect: RectNorm = { x0: 0.54, y0: 0.76, x1: 0.82, y1: 0.86 };
  private sellConfirmRect: RectNorm = { x0: 0.44, y0: 0.56, x1: 0.76, y1: 0.82 };
  private sellCloseRect: RectNorm = { x0: 0.16, y0: 0.56, x1: 0.46, y1: 0.82 };
  private lastDetection: ProbeDetection | null = null;

  // Metrics
  private metricsWindowStart = performance.now();
  private framesInWindow = 0;
  private captureMsAccum = 0;

  // Calibration capture queue
  private calibResolve: ((frames: Uint8ClampedArray[]) => void) | null = null;
  private calibFrames: Uint8ClampedArray[] = [];

  constructor(opts: WgcWatcherOptions) {
    this.opts = opts;
    this.hudLayout = opts.hudLayout ?? null;
    this.probeCanvas = document.createElement('canvas');
    this.probeCanvas.width = PROBE_W;
    this.probeCanvas.height = PROBE_H;
    this.probeCtx = this.probeCanvas.getContext('2d', { willReadFrequently: true })!;

    this.cropCanvas = document.createElement('canvas');
    this.cropCtx = this.cropCanvas.getContext('2d', { willReadFrequently: true })!;

    this.sheetCanvas = document.createElement('canvas');
    this.sheetCtx = this.sheetCanvas.getContext('2d', { willReadFrequently: true })!;

    this.cardJpegCanvas = document.createElement('canvas');
    this.cardJpegCtx = this.cardJpegCanvas.getContext('2d')!;

    this.paddleCanvas = document.createElement('canvas');
    this.paddleCtx = this.paddleCanvas.getContext('2d', { willReadFrequently: true })!;
  }

  public setHudLayout(layout: HudLayoutCalibration | null): void {
    this.hudLayout = layout;
    this.hudMissStreak = 0;
    if (layout) this.autoCalAttempted = true;
  }

  public async autoCalibrateHudLayout(): Promise<{
    ok: boolean;
    hudLayout?: HudLayoutCalibration;
    wordCount?: number;
    error?: string;
  }> {
    if (!this.running || !this.video || this.video.readyState < 2) {
      return { ok: false, error: 'Live video stream is not active' };
    }
    const bridge = window.droidHud;
    if (!bridge?.ocrRawBandSheet) {
      return { ok: false, error: 'Raw OCR bridge unavailable' };
    }
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw < 160 || vh < 160) {
      return { ok: false, error: 'Video frame too small' };
    }

    const sy = Math.floor(vh * 0.56);
    const cw = Math.max(64, Math.floor(vw * 0.5) & ~3);
    const ch = Math.max(64, Math.min(vh - sy, Math.ceil(vh * 0.42)));

    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ok: false, error: '2D canvas unavailable' };
    ctx.drawImage(this.video, 0, sy, cw, ch, 0, 0, cw, ch);
    const rgba = ctx.getImageData(0, 0, cw, ch).data;

    let normWords: HudWordBox[] = [];
    let layout: HudLayoutCalibration | null = null;
    for (const filterMode of ['none', 'white_soft_inv'] as const) {
      const gray = convertSheetRgbaToGray8(rgba, cw, ch, [{ x: 0, y: 0, w: cw, h: ch, filter: filterMode }]);
      const res = await bridge.ocrRawBandSheet({
        width: cw,
        height: ch,
        grayBytes: gray,
        bands: [{ name: '__words__', yStart: 0, yEnd: ch }],
      });
      if (!res?.ok || !Array.isArray(res.words)) {
        if (filterMode === 'white_soft_inv') {
          recordDiag('error', 'hud_sync', `Auto-sync HUD OCR failed: ${res?.error || 'no words'}`);
          return { ok: false, error: res?.error || 'Could not read HUD words' };
        }
        continue;
      }
      normWords = res.words.map((w) => ({
        text: w.text,
        rx: w.x / vw,
        ry: (sy + w.y) / vh,
        rw: w.w / vw,
        rh: w.h / vh,
      }));
      layout = fitHudLayoutFromWords(normWords);
      if (layout) {
        recordDiag('info', 'hud_sync', `Synced HUD layout (${filterMode}, ${normWords.length} words)`, {
          summary: layout.summary,
          sampleWords: normWords.slice(0, 12).map((w) => `${w.text}@(${w.rx.toFixed(2)},${w.ry.toFixed(2)})`),
        });
        break;
      }
    }

    if (!layout) {
      recordDiag('warn', 'hud_sync', `Auto-sync found ${normWords.length} words but no Credits/Chips row`, {
        sampleWords: normWords.slice(0, 15).map((w) => `${w.text}@(${w.rx.toFixed(2)},${w.ry.toFixed(2)})`),
      });
      return {
        ok: false,
        wordCount: normWords.length,
        error: `Found ${normWords.length} words in bottom-left, but couldn't locate Credits/Chips row. Make sure the game HUD (not a menu) is visible.`,
      };
    }

    this.hudLayout = layout;
    this.hudMissStreak = 0;
    this.autoCalAttempted = true;
    this.lastHudOcrAtMs = 0; // trigger immediate re-read using calibrated bands!
    this.opts.onHudLayoutSynced?.(layout);
    return { ok: true, hudLayout: layout, wordCount: normWords.length };
  }

  /**
   * Captures the current live probe frame with annotated ROI overlays + full ProbeDiagnostics
   * so users/friends can export a 1-click bug snapshot while a Droid Card is open.
   */
  public captureDebugSnapshot(): LiveProbeSnapshot | null {
    if (!this.running || !this.video || this.video.readyState < 2) return null;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw < 64 || vh < 64) return null;
    const safe = getModalSafeRect(vw, vh);

    this.probeCtx.drawImage(this.video, safe.x, safe.y, safe.w, safe.h, 0, 0, PROBE_W, PROBE_H);
    const probeData = this.probeCtx.getImageData(0, 0, PROBE_W, PROBE_H).data;
    const det = detectScreenFromProbeRgba(probeData, this.templates, this.lastKind, this.lockedHudScale);
    this.lastDetection = det;

    // Draw annotated 384x216 probe overlay
    const annCanvas = document.createElement('canvas');
    annCanvas.width = PROBE_W;
    annCanvas.height = PROBE_H;
    const annCtx = annCanvas.getContext('2d');
    let annotatedProbePngDataUrl: string | undefined;
    if (annCtx) {
      annCtx.drawImage(this.probeCanvas, 0, 0);
      const drawRect = (r: RectNorm, color: string, label: string) => {
        const x = Math.round(r.x0 * PROBE_W);
        const y = Math.round(r.y0 * PROBE_H);
        const w = Math.max(2, Math.round((r.x1 - r.x0) * PROBE_W));
        const h = Math.max(2, Math.round((r.y1 - r.y0) * PROBE_H));
        annCtx.strokeStyle = color;
        annCtx.lineWidth = 1.5;
        annCtx.strokeRect(x, y, w, h);
        annCtx.fillStyle = color;
        annCtx.font = 'bold 9px monospace';
        annCtx.fillText(label, x + 2, Math.max(9, y + 9));
      };
      if (det.screenKind === 'droid_card') {
        drawRect(det.cardRect, '#22d3ee', `CARD(${det.alignedButtons})`);
        drawRect(det.topBtnRect, '#34d399', 'TOP');
        drawRect(det.sellBtnRect, '#f59e0b', 'SELL');
      } else if (det.screenKind === 'sell_modal') {
        drawRect(det.sellCloseRect, '#94a3b8', 'CLOSE');
        drawRect(det.sellConfirmRect, '#f59e0b', 'CONFIRM');
      }
      if (this.hudLayout) {
        const b = this.hudLayout.creditsBand;
        drawRect({ x0: b.rx, y0: b.ry, x1: b.rx + b.rw, y1: b.ry + b.rh }, '#e879f9', 'HUD_CR');
      }
      annCtx.fillStyle = 'rgba(0,0,0,0.72)';
      annCtx.fillRect(0, 0, PROBE_W, 14);
      annCtx.fillStyle = '#fde68a';
      annCtx.font = 'bold 9px monospace';
      annCtx.fillText(
        `${det.screenKind} bars=${det.diagnostics.alignedButtons}/${det.diagnostics.rawBars} dark=${det.diagnostics.cardDark} sellR=${det.diagnostics.sellMatchedRows} ${vw}x${vh}`,
        4,
        10
      );
      annotatedProbePngDataUrl = annCanvas.toDataURL('image/png');
    }

    // Compact 960px-wide JPEG of full frame for visual ground-truth inspection
    const snapW = Math.min(960, vw);
    const snapH = Math.max(120, Math.round(vh * (snapW / vw)));
    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = snapW;
    snapCanvas.height = snapH;
    const snapCtx = snapCanvas.getContext('2d');
    let rawFramePngDataUrl: string | undefined;
    if (snapCtx) {
      snapCtx.drawImage(this.video, 0, 0, vw, vh, 0, 0, snapW, snapH);
      rawFramePngDataUrl = snapCanvas.toDataURL('image/jpeg', 0.78);
    }

    return {
      ts: Date.now(),
      screenKind: det.screenKind,
      confidence: det.confidence,
      hudScale: det.hudScale,
      usedTemplate: det.usedTemplate,
      visualVariant: det.visualVariant,
      width: vw,
      height: vh,
      diagnostics: det.diagnostics,
      annotatedProbePngDataUrl,
      rawFramePngDataUrl,
    };
  }

  /**
   * Immediately schedules a fresh bottom-left HUD scan (used right after Upgrade/Sell modals close).
   */
  public triggerImmediateHudRefresh(): void {
    this.lastPaddleHudAtMs = 0;
    this.lastPaddleHudHash = '';
    this.lastModalAtMs = Math.min(this.lastModalAtMs, Date.now() - 400);
  }

  /**
   * Snaps the live screen, runs PaddleOCR on BOTH the full frame and the bottom-left HUD crop,
   * and returns an annotated screenshot with labeled cyan (modal/card) & amber (HUD currency)
   * bounding boxes so users can visually confirm alignment and parsed output in 1 click.
   */
  public async inspectLiveVision(): Promise<VisionInspectionResult> {
    const now = Date.now();
    if (!this.running || !this.video || this.video.readyState < 2) {
      return {
        ok: false,
        error: 'Turn Live Watcher ON first so there is an active video frame to inspect.',
        ts: now,
        width: 0,
        height: 0,
        elapsedMs: 0,
        screenKind: 'hud',
        fullBoxCount: 0,
        hudBoxCount: 0,
        modalSummary: null,
        hudSummary: null,
        detectedWords: [],
      };
    }

    const bridge = window.droidHud;
    if (!bridge?.ocrPaddleRaw) {
      return {
        ok: false,
        error: 'PaddleOCR engine bridge is unavailable in this environment.',
        ts: now,
        width: 0,
        height: 0,
        elapsedMs: 0,
        screenKind: 'hud',
        fullBoxCount: 0,
        hudBoxCount: 0,
        modalSummary: null,
        hudSummary: null,
        detectedWords: [],
      };
    }

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw < 64 || vh < 64) {
      return {
        ok: false,
        error: 'Video stream has not delivered a valid frame yet.',
        ts: now,
        width: vw,
        height: vh,
        elapsedMs: 0,
        screenKind: 'hud',
        fullBoxCount: 0,
        hudBoxCount: 0,
        modalSummary: null,
        hudSummary: null,
        detectedWords: [],
      };
    }

    const safe = getModalSafeRect(vw, vh);
    const t0 = performance.now();

    // Freeze a clean 960px-wide snapshot canvas immediately so full + HUD OCR inspect the exact same instant
    const snapW = Math.min(960, vw);
    const snapH = Math.max(120, Math.round(vh * (snapW / vw)));
    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = snapW;
    snapCanvas.height = snapH;
    const snapCtx = snapCanvas.getContext('2d');
    if (!snapCtx) {
      return {
        ok: false,
        error: 'Canvas 2D context unavailable.',
        ts: now,
        width: vw,
        height: vh,
        elapsedMs: 0,
        screenKind: 'hud',
        fullBoxCount: 0,
        hudBoxCount: 0,
        modalSummary: null,
        hudSummary: null,
        detectedWords: [],
      };
    }
    snapCtx.drawImage(this.video, 0, 0, vw, vh, 0, 0, snapW, snapH);

    // 1. Full safe-frame PaddleOCR pass (640px, auto-retries 960px for small-text modals)
    const fullCrop = this.capturePaddleCropRgba(this.video, safe.x, safe.y, safe.w, safe.h, 640);
    let fullRes = await bridge.ocrPaddleRaw(fullCrop);
    let fullBoxes: OcrTextBox[] = fullRes?.ok && Array.isArray(fullRes.texts) ? fullRes.texts : [];
    let fullW = fullRes?.resizedImageWidth || fullCrop.width;
    let fullH = fullRes?.resizedImageHeight || fullCrop.height;
    let built = parseTextFirstFrame(fullBoxes, fullW, fullH, {
      elapsedMs: fullRes?.elapsedMs ?? 0,
      monitorLabel: this.monitorLabel,
    });

    const needs960 =
      (built.screenKind === 'droid_card' &&
        (!built.parsed.modal || built.parsed.modal.kind !== 'droid_card' || built.parsed.modal.variant === null)) ||
      (built.screenKind === 'upgrade_modal' &&
        built.parsed.modal?.kind === 'upgrade_modal' &&
        built.parsed.modal.fromVariant === null &&
        built.parsed.modal.toVariant === null) ||
      (built.screenKind === 'super_rebirth_modal' &&
        built.parsed.modal?.kind === 'super_rebirth_modal' &&
        (built.parsed.modal.requiredRarity === null || built.parsed.modal.requiredVariant === null));

    if (needs960) {
      const hiCrop = this.capturePaddleCropRgba(this.video, safe.x, safe.y, safe.w, safe.h, 960);
      const hiRes = await bridge.ocrPaddleRaw(hiCrop);
      if (hiRes?.ok && Array.isArray(hiRes.texts)) {
        fullRes = hiRes;
        fullBoxes = hiRes.texts;
        fullW = hiRes.resizedImageWidth || hiCrop.width;
        fullH = hiRes.resizedImageHeight || hiCrop.height;
        built = parseTextFirstFrame(fullBoxes, fullW, fullH, {
          elapsedMs: hiRes.elapsedMs ?? 0,
          monitorLabel: this.monitorLabel,
        });
      }
    }

    // 2. Bottom-left HUD PaddleOCR pass (exact production crop: x 0..38%, y 66..98% @ 880px)
    const hsx = 0;
    const hsy = Math.floor(vh * 0.66);
    const hsw = Math.max(64, Math.ceil(vw * 0.38));
    const hsh = Math.max(64, Math.min(vh - hsy, Math.ceil(vh * 0.32)));
    const hudCrop = this.capturePaddleCropRgba(this.video, hsx, hsy, hsw, hsh, 880);
    const hudRes = await bridge.ocrPaddleRaw(hudCrop);
    const hudBoxes: OcrTextBox[] = hudRes?.ok && Array.isArray(hudRes.texts) ? hudRes.texts : [];
    const hudW = hudRes?.resizedImageWidth || hudCrop.width;
    const hudH = hudRes?.resizedImageHeight || hudCrop.height;
    const hudParsed = parseHudCropFromTextBoxes(hudBoxes, hudW, hudH);

    const totalMs = Math.round(performance.now() - t0);

    // 3. Draw crisp highlight boxes onto snapCanvas
    const drawBoxList = (
      boxes: OcrTextBox[],
      srcW: number,
      srcH: number,
      offsetX: number,
      offsetY: number,
      regionW: number,
      regionH: number,
      strokeColor: string,
      fillTint: string
    ) => {
      const sxScale = snapW / vw;
      const syScale = snapH / vh;
      for (const item of boxes) {
        if (!Array.isArray(item.box) || item.box.length < 2) continue;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const pt of item.box) {
          if (!Array.isArray(pt) || pt.length < 2) continue;
          minX = Math.min(minX, Number(pt[0]));
          minY = Math.min(minY, Number(pt[1]));
          maxX = Math.max(maxX, Number(pt[0]));
          maxY = Math.max(maxY, Number(pt[1]));
        }
        if (!Number.isFinite(minX) || !Number.isFinite(minY)) continue;
        const x = (offsetX + (minX / Math.max(1, srcW)) * regionW) * sxScale;
        const y = (offsetY + (minY / Math.max(1, srcH)) * regionH) * syScale;
        const w = Math.max(4, ((maxX - minX) / Math.max(1, srcW)) * regionW * sxScale);
        const h = Math.max(4, ((maxY - minY) / Math.max(1, srcH)) * regionH * syScale);

        snapCtx.fillStyle = fillTint;
        snapCtx.fillRect(x, y, w, h);
        snapCtx.strokeStyle = strokeColor;
        snapCtx.lineWidth = 1.75;
        snapCtx.strokeRect(x, y, w, h);

        const label = String(item.text || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 26);
        if (label) {
          snapCtx.font = 'bold 10px monospace';
          const tw = snapCtx.measureText(label).width;
          const ly = y >= 15 ? y - 13 : y + h + 2;
          snapCtx.fillStyle = 'rgba(9,10,13,0.84)';
          snapCtx.fillRect(x, ly, tw + 6, 12);
          snapCtx.fillStyle = strokeColor;
          snapCtx.fillText(label, x + 3, ly + 9.5);
        }
      }
    };

    // Highlight active bottom-left HUD scan zone
    const hudZoneX = (hsx / vw) * snapW;
    const hudZoneY = (hsy / vh) * snapH;
    const hudZoneW = (hsw / vw) * snapW;
    const hudZoneH = (hsh / vh) * snapH;
    snapCtx.save();
    snapCtx.setLineDash([6, 4]);
    snapCtx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    snapCtx.lineWidth = 1.75;
    snapCtx.strokeRect(hudZoneX, hudZoneY, hudZoneW, hudZoneH);
    snapCtx.restore();
    snapCtx.fillStyle = 'rgba(9,10,13,0.84)';
    snapCtx.fillRect(hudZoneX + 2, hudZoneY + 2, 138, 14);
    snapCtx.fillStyle = '#34d399';
    snapCtx.font = 'bold 10px monospace';
    snapCtx.fillText('HUD ZONE (0-38% x 66-98%)', hudZoneX + 5, hudZoneY + 12);

    // Draw full-frame boxes (cyan) and HUD boxes (amber)
    drawBoxList(fullBoxes, fullW, fullH, safe.x, safe.y, safe.w, safe.h, '#22d3ee', 'rgba(34,211,238,0.12)');
    drawBoxList(hudBoxes, hudW, hudH, hsx, hsy, hsw, hsh, '#fbbf24', 'rgba(251,191,36,0.15)');

    // Top telemetry ribbon
    const hudParts = [
      hudParsed.creditsText ? `CR ${hudParsed.creditsText}` : null,
      hudParsed.upgradeChipsText ? `CHIPS ${hudParsed.upgradeChipsText}` : null,
      hudParsed.novaCrystalsText ? `NOVA ${hudParsed.novaCrystalsText}` : null,
      typeof hudParsed.rebirthLevel === 'number' ? `RB ${hudParsed.rebirthLevel}` : null,
      hudParsed.kyberCrystalsText ? `KYBER ${hudParsed.kyberCrystalsText}` : null,
      hudParsed.companions.length > 0 ? `COMP ${hudParsed.companions.join('+')}` : null,
    ].filter((x): x is string => Boolean(x));

    const modalSummary = built.parsed.rawSummary.length > 0 ? built.parsed.rawSummary.join(' · ') : null;
    const hudSummary = hudParts.length > 0 ? hudParts.join(' · ') : null;

    snapCtx.fillStyle = 'rgba(9,10,13,0.86)';
    snapCtx.fillRect(0, 0, snapW, 22);
    snapCtx.fillStyle = '#fde68a';
    snapCtx.font = 'bold 11px monospace';
    snapCtx.fillText(
      `PaddleOCR ONNX · ${built.screenKind} · ${totalMs}ms · ${fullBoxes.length} frame / ${hudBoxes.length} HUD boxes · ${vw}x${vh}`,
      8,
      15
    );

    const detectedWords = [...fullBoxes, ...hudBoxes]
      .map((b) => String(b.text || '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 32);

    recordDiag('info', 'ocr', `Vision Inspector: ${built.screenKind} (${totalMs}ms, ${fullBoxes.length}/${hudBoxes.length} boxes)`, {
      modalSummary,
      hudSummary,
    });

    return {
      ok: true,
      ts: now,
      width: vw,
      height: vh,
      elapsedMs: totalMs,
      screenKind: built.screenKind,
      fullBoxCount: fullBoxes.length,
      hudBoxCount: hudBoxes.length,
      modalSummary,
      hudSummary,
      detectedWords,
      annotatedPngDataUrl: snapCanvas.toDataURL('image/png'),
    };
  }

  public isRunning(): boolean {
    return this.running;
  }

  public isPaddleReady(): boolean {
    return this.paddleReady;
  }

  private refreshPaddleStatus(): void {
    const bridge = window.droidHud;
    if (!bridge?.getPaddleStatus || !bridge?.ocrPaddleRaw) {
      this.paddlePermanentError = true;
      return;
    }
    this.lastPaddleStatusCheckAtMs = Date.now();
    bridge
      .getPaddleStatus()
      .then((status) => {
        if (!status) return;
        if (status.ready) {
          if (!this.paddleReady) {
            this.paddleReady = true;
            this.paddlePermanentError = false;
            this.paddleForceNext = true;
            this.paddleTriggerAtMs = Date.now() + 80;
            recordDiag('info', 'ocr', `PaddleOCR ONNX active (${status.initMs ?? 0}ms init) — Text-First mode enabled`);
          }
        } else if (!status.loading && status.error) {
          this.paddleReady = false;
          this.paddlePermanentError = true;
          recordDiag('warn', 'ocr', `PaddleOCR unavailable, using WinRT fallback: ${status.error}`);
        }
      })
      .catch(() => {
        // retry on next check window
      });
  }

  public updateOptions(patch: Partial<Pick<WgcWatcherOptions, 'fps' | 'inputTriggers' | 'includeCardImage'>>): void {
    this.opts = { ...this.opts, ...patch };
  }

  /**
   * Closed-loop feedback from App.tsx after parseScannerFrame():
   * - resolved=true  -> lock this frameHash so we stop burning OCR cycles while the card stays open!
   * - resolved=false -> immediately arm Stage 2 Deep Pass on the next frame (after ~65ms min settle)!
   */
  public markCardOcrOutcome(frameHash: string | undefined, resolved: boolean): void {
    if (!frameHash || this.lastKind !== 'droid_card') return;
    if (resolved) {
      this.resolvedCardHash = frameHash;
      this.cardNeedsDeepRetry = false;
      this.cardRetryStage = 0;
      return;
    }
    if (frameHash !== this.lastHash) return;
    if (this.resolvedCardHash === frameHash) return;
    const nowMs = Date.now();
    const delay = getCardRetryDelayMs(this.cardRetryStage);
    this.cardNeedsDeepRetry = true;
    this.cardNextRetryAtMs = Math.max(nowMs, this.lastCardOcrAtMs + delay);
  }

  public loadRawTemplates(
    list: Array<{
      name: string;
      resKey: string;
      rx: number;
      ry: number;
      rw: number;
      rh: number;
      meanRgb: string;
      mask: string;
      activePixels: number;
      threshold: number;
    }>
  ): void {
    this.templates = {};
    for (const t of list) {
      if (!t?.name || !t.meanRgb || !t.mask) continue;
      const decoded: CalibratedTemplate = {
        name: t.name as CalibratedTemplate['name'],
        resKey: t.resKey || this.resKey,
        rx: t.rx,
        ry: t.ry,
        rw: t.rw,
        rh: t.rh,
        meanRgb: base64ToUint8(t.meanRgb),
        mask: base64ToUint8(t.mask),
        activePixels: t.activePixels,
        threshold: t.threshold || 0.72,
      };
      if (t.name === 'droid_card') this.templates.droid_card = decoded;
      else if (t.name === 'sell_modal') this.templates.sell_modal = decoded;
      else if (t.name === 'droid_sold') this.templates.droid_sold = decoded;
    }
  }

  public async start(): Promise<{ ok: boolean; error?: string; monitorLabel?: string; resKey?: string }> {
    const bridge = window.droidHud;
    if (!bridge?.getDesktopSource) {
      return { ok: false, error: 'Desktop source bridge unavailable' };
    }

    const srcInfo = await bridge.getDesktopSource(this.opts.monitorIndex);
    if (!srcInfo?.ok || !srcInfo.sourceId) {
      return { ok: false, error: srcInfo?.error || 'Could not resolve WGC monitor source' };
    }

    this.monitorLabel = srcInfo.monitorLabel || 'Primary Display';
    this.resKey = srcInfo.resKey || '1920x1080';
    if (srcInfo.bounds) {
      this.monitorBounds = {
        x: srcInfo.bounds.x,
        y: srcInfo.bounds.y,
        w: srcInfo.bounds.width,
        h: srcInfo.bounds.height,
      };
    }
    if (Array.isArray(srcInfo.templates)) {
      this.loadRawTemplates(srcInfo.templates);
    }

    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          // @ts-expect-error Electron Chromium desktop capture mandatory constraints
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: srcInfo.sourceId,
            // 10 FPS capture is plenty for instant modal detection (~100ms) while cutting
            // renderer/GPU video decode load by ~3x compared to 30 FPS while playing.
            maxFrameRate: Math.max(8, Math.min(12, Math.min(this.opts.fps || 10, 12))),
          },
        },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('aria-hidden', 'true');
      video.style.cssText =
        'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1;';
      document.body.appendChild(video);
      video.srcObject = stream;
      await video.play();
      this.video = video;

      this.running = true;
      this.totalFramesProcessed = 0;
      this.lastFrameProcessedAt = 0;
      this.lastKind = 'hud';
      this.prevKind = 'hud';
      this.lastHash = '';
      this.resolvedCardHash = null;
      this.cardRetryStage = 0;
      this.cardNeedsDeepRetry = false;
      this.hasPrevCenterLuma = false;
      this.sceneInMotion = false;
      this.lastPaddleCenterHash = '';
      this.lastPaddleCenterAtMs = 0;
      this.lastPaddleHudAtMs = 0;
      this.paddleTriggerAtMs = 0;
      this.paddleCardRetryAtMs = 0;
      this.paddleForceNext = true;
      this.paddleInFlight = false;
      this.metricsWindowStart = performance.now();
      this.framesInWindow = 0;
      this.captureMsAccum = 0;

      this.refreshPaddleStatus();

      if (this.opts.inputTriggers && bridge.startInputHooks) {
        void bridge.startInputHooks();
      }

      this.scheduleNextFrame();

      // Safety pump: guarantees frames continue even if rVFC pauses on unfocused/static desktops
      this.pumpTimerId = window.setInterval(() => {
        if (!this.running || !this.video || this.video.readyState < 2) return;
        if (performance.now() - this.lastFrameProcessedAt >= 180) {
          this.processVideoFrame();
        }
      }, 120);

      // Watchdog: if WGC produces 0 frames in 3.5s on a friend's GPU/driver, auto-fallback to Native capture
      this.watchdogTimerId = window.setTimeout(() => {
        if (this.running && this.totalFramesProcessed === 0) {
          this.opts.onFatalError?.('WGC capture delivered no frames — switching to Windows Native capture');
        }
      }, 3500);

      return { ok: true, monitorLabel: this.monitorLabel, resKey: this.resKey };
    } catch (err) {
      this.stop();
      return { ok: false, error: err instanceof Error ? err.message : 'WGC stream failed to start' };
    }
  }

  public stop(): void {
    this.running = false;
    if (this.pumpTimerId) {
      window.clearInterval(this.pumpTimerId);
      this.pumpTimerId = 0;
    }
    if (this.watchdogTimerId) {
      window.clearTimeout(this.watchdogTimerId);
      this.watchdogTimerId = 0;
    }
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.video && this.vfcId && 'cancelVideoFrameCallback' in this.video) {
      try {
        (this.video as HTMLVideoElement & { cancelVideoFrameCallback: (id: number) => void }).cancelVideoFrameCallback(
          this.vfcId
        );
      } catch {
        // ignore
      }
      this.vfcId = 0;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      try {
        this.video.remove();
      } catch {
        // ignore
      }
      this.video = null;
    }
    this.queuedOcrPayload = null;
    this.resolvedCardHash = null;
    this.cardNeedsDeepRetry = false;
    this.lastSeenRebirthLevel = 0;
    this.lastHudRetryEmptyAtMs = 0;
    void window.droidHud?.stopInputHooks?.();
  }

  /**
   * Handles hardware WH_MOUSE_LL / WH_KEYBOARD_LL raw input event from scanner-worker.ps1 in < 0.2ms.
   */
  public handleRawInput(ev: RawInputEventData): void {
    if (!this.running || !this.opts.inputTriggers) return;

    // Any interact/confirm/click key immediately schedules a Text-First PaddleOCR check (150ms fade-in settle)
    if (
      this.paddleReady &&
      (ev.kind === 'key_e' ||
        ev.kind === 'lbutton_down' ||
        ev.kind === 'key_f' ||
        ev.kind === 'key_esc' ||
        ev.kind === 'key_enter' ||
        ev.kind === 'key_space')
    ) {
      this.paddleForceNext = true;
      this.paddleTriggerAtMs = Date.now() + 150;
    }

    const resolved = resolveRawInputToAction(ev, {
      screenKind: this.lastKind,
      prevScreenKind: this.prevKind,
      lastCardSeenAtMs: this.lastCardSeenAtMs,
      lastClickSellAtMs: this.lastClickSellAtMs,
      cardRect: this.cardRect,
      sellBtnRect: this.sellBtnRect,
      closeBtnRect: this.closeBtnRect,
      sellConfirmRect: this.sellConfirmRect,
      sellCloseRect: this.sellCloseRect,
      monitorBounds: this.monitorBounds,
    });
    if (!resolved) return;

    if (resolved.action === 'click_sell') {
      this.lastClickSellAtMs = ev.ts || Date.now();
    } else if (resolved.action === 'confirm_sell' || resolved.action === 'cancel_sell') {
      this.lastClickSellAtMs = 0;
    }

    this.opts.onEvent({
      push: true,
      event: 'input_signal',
      action: resolved.action,
      source: resolved.source,
      nx: resolved.nx,
      ny: resolved.ny,
      screenKind: this.lastKind,
      ts: ev.ts || Date.now(),
    });
  }

  /**
   * Manual F9 trigger: runs an immediate high-res Text-First PaddleOCR pass on the live WGC frame
   * (center modal crop + bottom-left HUD crop if no modal is open).
   */
  public async scanNowTextFirst(): Promise<boolean> {
    if (!this.running || !this.video || this.video.readyState < 2 || !this.paddleReady) {
      return false;
    }
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw < 64 || vh < 64) return false;
    const safe = getModalSafeRect(vw, vh);
    const centerHash = `manual-${Date.now().toString(36)}`;
    const resKind = await this.runPaddleCenterScan(this.video, safe, vw, vh, centerHash, 768, true);
    if (resKind === 'hud') {
      await this.runPaddleHudScan(this.video, safe, vw, vh);
    }
    return true;
  }

  /**
   * 1-click Live Anchor Calibration directly from 10 live GPU WGC frames (~330ms).
   */
  public async calibrateFromLiveFrames(
    anchorName: 'droid_card' | 'sell_modal' | 'droid_sold'
  ): Promise<{ ok: boolean; activePixels?: number; resKey?: string; error?: string }> {
    if (!this.running) return { ok: false, error: 'Live WGC stream is not running' };
    const frames = await new Promise<Uint8ClampedArray[]>((resolve) => {
      this.calibFrames = [];
      this.calibResolve = resolve;
      setTimeout(() => {
        if (this.calibResolve) {
          const collected = this.calibFrames;
          this.calibResolve = null;
          this.calibFrames = [];
          resolve(collected);
        }
      }, 1500);
    });
    if (frames.length < 3) {
      return { ok: false, error: 'Not enough live frames captured for calibration' };
    }
    const tpl = buildCalibratedTemplateFromRgbaBurst(anchorName, this.resKey, frames);
    if (anchorName === 'droid_card') this.templates.droid_card = tpl;
    else if (anchorName === 'sell_modal') this.templates.sell_modal = tpl;
    else this.templates.droid_sold = tpl;

    if (window.droidHud?.saveTemplate) {
      await window.droidHud.saveTemplate({
        name: tpl.name,
        resKey: tpl.resKey,
        rx: tpl.rx,
        ry: tpl.ry,
        rw: tpl.rw,
        rh: tpl.rh,
        meanRgb: uint8ToBase64(tpl.meanRgb),
        mask: uint8ToBase64(tpl.mask),
        activePixels: tpl.activePixels,
        threshold: tpl.threshold,
      });
    }
    return { ok: true, activePixels: tpl.activePixels, resKey: tpl.resKey };
  }

  private scheduleNextFrame(): void {
    if (!this.running || !this.video) return;
    const vid = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof vid.requestVideoFrameCallback === 'function') {
      this.vfcId = vid.requestVideoFrameCallback(() => {
        this.processVideoFrame();
        this.scheduleNextFrame();
      });
    } else {
      this.rafId = requestAnimationFrame(() => {
        this.processVideoFrame();
        this.scheduleNextFrame();
      });
    }
  }

  private processVideoFrame(): void {
    if (!this.running || !this.video || this.video.readyState < 2) return;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw < 64 || vh < 64) return;

    const nowPerf = performance.now();
    const minInterval = Math.max(14, 1000 / Math.max(15, this.opts.fps || 30) - 2);
    if (nowPerf - this.lastFrameProcessedAt < minInterval) return;
    this.lastFrameProcessedAt = nowPerf;
    this.totalFramesProcessed += 1;

    const t0 = performance.now();
    const safe = getModalSafeRect(vw, vh);

    // GPU-accelerated downsample directly onto 384x216 probe canvas (< 0.5ms!)
    this.probeCtx.drawImage(this.video, safe.x, safe.y, safe.w, safe.h, 0, 0, PROBE_W, PROBE_H);
    const probeData = this.probeCtx.getImageData(0, 0, PROBE_W, PROBE_H).data;

    if (this.calibResolve) {
      this.calibFrames.push(new Uint8ClampedArray(probeData));
      if (this.calibFrames.length >= 10) {
        const done = this.calibResolve;
        const collected = this.calibFrames;
        this.calibResolve = null;
        this.calibFrames = [];
        done(collected);
      }
    }

    const nowMs = Date.now();

    // Periodically check PaddleOCR worker readiness until ready or permanently errored
    if (!this.paddleReady && !this.paddlePermanentError && nowMs - this.lastPaddleStatusCheckAtMs >= 2000) {
      this.refreshPaddleStatus();
    }

    if (this.paddleReady) {
      // =========================================================================
      // AUTHORITATIVE TEXT-FIRST PADDLEOCR PATH (100% PS5/Xbox Controller & KB+M!)
      // Zero legacy RGB detector per-frame overhead (<0.1ms luma sampling only!)
      // =========================================================================
      sampleCenterLumaGrid(probeData, this.centerLumaCur);
      const frameDiff = this.hasPrevCenterLuma
        ? computeGridMeanAbsDiff(this.centerLumaCur, this.centerLumaPrev)
        : 255;
      this.centerLumaPrev.set(this.centerLumaCur);
      this.hasPrevCenterLuma = true;

      const centerHash = computeGridHash(this.centerLumaCur);
      sampleHudLumaGrid(probeData, this.hudLumaCur);
      const hudHash = computeGridHash(this.hudLumaCur);

      // Motion-settle detector: do NOT spam heavy Center PaddleOCR every 140ms while
      // the player is continuously running/turning around. Fire immediately once motion
      // actually settles (e.g. a Droid Card / modal opened!) or on explicit input triggers.
      if (frameDiff >= 9.0) {
        this.sceneInMotion = true;
        this.paddleTriggerAtMs = 0;
      } else if (this.sceneInMotion && frameDiff < 3.2) {
        this.sceneInMotion = false;
        this.paddleTriggerAtMs = nowMs + 45;
      }

      if (!this.paddleInFlight) {
        const hashChanged = centerHash !== this.lastPaddleCenterHash;
        const shouldForce = this.paddleForceNext && nowMs >= this.paddleTriggerAtMs;
        const shouldOnSettle =
          !this.sceneInMotion &&
          this.paddleTriggerAtMs > 0 &&
          nowMs >= this.paddleTriggerAtMs &&
          hashChanged;
        const shouldRetryCard =
          this.paddleCardRetryAtMs > 0 && nowMs >= this.paddleCardRetryAtMs;
        const shouldHeartbeat =
          hashChanged &&
          nowMs - this.lastPaddleCenterAtMs >= (this.sceneInMotion ? 2600 : 1200);

        const hudChanged = hudHash !== this.lastPaddleHudHash;
        const hudDue =
          this.lastKind === 'hud' &&
          !this.paddleForceNext &&
          nowMs - this.lastModalAtMs >= 300 &&
          ((hudChanged && nowMs - this.lastPaddleHudAtMs >= 950) ||
            nowMs - this.lastPaddleHudAtMs >= 3800);

        if (shouldForce || shouldOnSettle || shouldRetryCard) {
          this.paddleForceNext = false;
          this.paddleTriggerAtMs = 0;
          this.paddleCardRetryAtMs = 0;
          this.lastPaddleCenterAtMs = nowMs;
          const targetW = shouldRetryCard ? 960 : 640;
          void this.runPaddleCenterScan(this.video, safe, vw, vh, centerHash, targetW, false);
        } else if (hudDue) {
          this.lastPaddleHudAtMs = nowMs;
          this.lastPaddleHudHash = hudHash;
          void this.runPaddleHudScan(this.video, safe, vw, vh);
        } else if (shouldHeartbeat) {
          this.lastPaddleCenterAtMs = nowMs;
          void this.runPaddleCenterScan(this.video, safe, vw, vh, centerHash, 640, false);
        }
      }
    } else {
      // =========================================================================
      // LEGACY WINRT FALLBACK PATH (only while PaddleOCR warms up or unavailable)
      // =========================================================================
      const det = detectScreenFromProbeRgba(probeData, this.templates, this.lastKind, this.lockedHudScale);
      this.lastDetection = det;

      if (det.screenKind === 'droid_card') {
        this.lockedHudScale = det.hudScale;
        this.cardRect = det.cardRect;
        this.sellBtnRect = det.sellBtnRect;
        this.closeBtnRect = det.closeBtnRect;
        this.lastCardSeenAtMs = nowMs;
      } else if (det.screenKind === 'sell_modal') {
        this.sellConfirmRect = det.sellConfirmRect;
        this.sellCloseRect = det.sellCloseRect;
      }

      if (det.screenKind !== 'hud') {
        this.lastModalAtMs = nowMs;
        if (this.queuedOcrPayload && this.queuedOcrPayload.priority === 0) {
          this.queuedOcrPayload = null;
        }
      }

      const kindChanged = det.screenKind !== this.lastKind;
      const cardHashChanged = det.screenKind === 'droid_card' && det.frameHash !== this.lastHash;
      const rbHashChanged = det.screenKind === 'rebirth_modal' && det.frameHash !== this.lastHash;

      if (kindChanged || cardHashChanged || rbHashChanged) {
        const prevKind = this.lastKind;
        this.prevKind = prevKind;
        this.lastKind = det.screenKind;
        this.lastHash = det.frameHash;

        if (det.screenKind === 'droid_card') {
          this.resolvedCardHash = null;
          this.cardRetryStage = 0;
          this.cardNeedsDeepRetry = false;
          this.cardNextRetryAtMs = nowMs + 140;
        } else {
          this.resolvedCardHash = null;
          this.cardRetryStage = 0;
          this.cardNeedsDeepRetry = false;
        }

        this.opts.onEvent({
          push: true,
          event: 'modal_transition',
          screenKind: det.screenKind,
          prevKind,
          frameHash: det.frameHash,
          hudScale: det.hudScale,
          visualVariant: det.visualVariant,
          confidence: det.confidence,
          usedTemplate: det.usedTemplate,
          monitorLabel: this.monitorLabel,
          width: vw,
          height: vh,
          diagnostics: det.diagnostics,
          ts: nowMs,
        });

        if (isHighPriorityScreenKind(det.screenKind)) {
          if (det.screenKind === 'droid_card') {
            this.lastCardOcrAtMs = nowMs;
          }
          this.snapshotAndDispatchOcr(this.video, safe, vw, vh, det, false);
        }
      } else if (
        det.screenKind === 'droid_card' &&
        this.resolvedCardHash !== det.frameHash &&
        ((this.cardNeedsDeepRetry && nowMs >= this.cardNextRetryAtMs) ||
          (!this.ocrInFlight && nowMs - this.lastCardOcrAtMs >= getCardRetryDelayMs(this.cardRetryStage) + 120))
      ) {
        this.cardNeedsDeepRetry = false;
        this.cardRetryStage = Math.min(3, this.cardRetryStage + 1);
        this.lastCardOcrAtMs = nowMs;
        this.cardNextRetryAtMs = nowMs + getCardRetryDelayMs(this.cardRetryStage);
        this.snapshotAndDispatchOcr(this.video, safe, vw, vh, det, true);
      } else if (
        det.screenKind === 'hud' &&
        !this.ocrInFlight &&
        nowMs - this.lastModalAtMs >= 2000 &&
        nowMs - this.lastHudOcrAtMs >= 3500
      ) {
        this.lastHudOcrAtMs = nowMs;
        this.snapshotAndDispatchOcr(this.video, { x: 0, y: 0, w: vw, h: vh }, vw, vh, det, false);
      }
    }

    const elapsed = performance.now() - t0;
    this.framesInWindow++;
    this.captureMsAccum += elapsed;

    const metricsElapsed = performance.now() - this.metricsWindowStart;
    if (metricsElapsed >= 1200) {
      const actualFps = this.framesInWindow / Math.max(0.2, metricsElapsed / 1000);
      const avgMs = this.captureMsAccum / Math.max(1, this.framesInWindow);
      const calibratedAnchors: string[] = [];
      if (this.templates.droid_card) calibratedAnchors.push('droid_card');
      if (this.templates.sell_modal) calibratedAnchors.push('sell_modal');
      if (this.templates.droid_sold) calibratedAnchors.push('droid_sold');

      this.opts.onEvent({
        push: true,
        event: 'stream_metrics',
        fps: actualFps,
        captureMs: avgMs,
        width: vw,
        height: vh,
        hudScale: this.lockedHudScale,
        screenKind: this.lastKind,
        monitorLabel: this.monitorLabel,
        calibratedAnchors,
        engine: this.paddleReady
          ? 'WGC + PaddleOCR ONNX'
          : this.disableRawGray
          ? 'WGC-GPU (PNG)'
          : 'WGC-GPU',
        diagnostics: this.lastDetection?.diagnostics,
      });

      this.framesInWindow = 0;
      this.captureMsAccum = 0;
      this.metricsWindowStart = performance.now();
    }
  }

  private capturePaddleCropRgba(
    video: HTMLVideoElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    targetMaxWidth: number,
    highContrast = false
  ): { rgbaBytes: Uint8Array; width: number; height: number } {
    const scale = sw > targetMaxWidth ? targetMaxWidth / sw : 1;
    const dw = Math.max(64, Math.round(sw * scale));
    const dh = Math.max(48, Math.round(sh * scale));
    if (this.paddleCanvas.width !== dw || this.paddleCanvas.height !== dh) {
      this.paddleCanvas.width = dw;
      this.paddleCanvas.height = dh;
    }
    this.paddleCtx.imageSmoothingEnabled = true;
    this.paddleCtx.filter = highContrast ? 'contrast(1.38) brightness(0.92)' : 'none';
    this.paddleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    this.paddleCtx.filter = 'none';
    const imgData = this.paddleCtx.getImageData(0, 0, dw, dh);
    return {
      rgbaBytes: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
      width: dw,
      height: dh,
    };
  }

  private async runPaddleCenterScan(
    video: HTMLVideoElement,
    safe: SafeRect,
    vw: number,
    vh: number,
    centerHash: string,
    targetWidth: number,
    isManual: boolean
  ): Promise<string> {
    const bridge = window.droidHud;
    if (!bridge?.ocrPaddleRaw) return 'hud';
    this.paddleInFlight = true;
    try {
      // Full safe frame (0% top/side clip!) so top-edge REBIRTH Rank / PATH headers & large cards never clip
      const sx = safe.x;
      const sy = safe.y;
      const sw = Math.max(64, Math.min(vw - sx, safe.w));
      const sh = Math.max(64, Math.min(vh - sy, safe.h));

      const { rgbaBytes, width, height } = this.capturePaddleCropRgba(video, sx, sy, sw, sh, targetWidth);
      const visualVariantHint = this.lastDetection?.visualVariant ?? 'UNKNOWN';
      const res = await bridge.ocrPaddleRaw({ rgbaBytes, width, height });

      if (!this.running) return 'hud';
      if (!res?.ok || !Array.isArray(res.texts)) {
        if (res?.error) {
          recordDiag('warn', 'ocr', `PaddleOCR center scan failed: ${res.error}`);
        }
        return this.lastKind;
      }

      this.lastPaddleCenterHash = centerHash;
      const nowMs = Date.now();
      let resW = res.resizedImageWidth || width;
      let resH = res.resizedImageHeight || height;
      let texts = res.texts;
      let built = parseTextFirstFrame(texts, resW, resH, {
        elapsedMs: res.elapsedMs ?? 0,
        frameHash: centerHash,
        monitorLabel: this.monitorLabel,
        visualVariant: visualVariantHint,
      });

      // If a Droid Card lacks an explicit tier (e.g. dark-purple SCOURGE on hot-pink Mythic
      // or bright-orange Legendary), run the focused purple-channel pass around the rarity badge!
      if (
        built.screenKind === 'droid_card' &&
        built.parsed.modal?.kind === 'droid_card' &&
        built.parsed.modal.variant === null
      ) {
        const scaleX = sw / Math.max(1, resW);
        const scaleY = sh / Math.max(1, resH);
        const rarityBox = texts.find((tb) => {
          const u = String(tb.text || '').toUpperCase();
          const b = tb.box;
          if (!Array.isArray(b) || b.length < 4) return false;
          const cxNorm = ((b[0][0] + b[2][0]) * 0.5) / Math.max(1, resW);
          return (
            cxNorm < 0.65 &&
            ['MYTHIC', 'LEGENDARY', 'ICONIC', 'EPIC', 'RARE', 'UNCOMMON', 'COMMON'].some((r) =>
              u.includes(r)
            )
          );
        });

        let tx0: number;
        let ty0: number;
        let tw: number;
        let th: number;
        if (rarityBox?.box) {
          const rx0 = rarityBox.box[0][0] * scaleX;
          const ry0 = rarityBox.box[0][1] * scaleY;
          const rx1 = rarityBox.box[2][0] * scaleX;
          const ry1 = rarityBox.box[2][1] * scaleY;
          const rw = Math.max(24, rx1 - rx0);
          const rh = Math.max(16, ry1 - ry0);
          const padLeft = rw > rh * 6.5 ? rh * 1.5 : rh * 7.5;
          tx0 = Math.max(sx, Math.floor(sx + rx0 - padLeft));
          ty0 = Math.max(sy, Math.floor(sy + ry0 - rh * 0.85));
          const tx1 = Math.min(sx + sw, Math.ceil(sx + rx1 + rh * 0.6));
          const ty1 = Math.min(sy + sh, Math.ceil(sy + ry1 + rh * 0.85));
          tw = Math.max(32, Math.min(sx + sw - tx0, tx1 - tx0));
          th = Math.max(32, Math.min(sy + sh - ty0, ty1 - ty0));
        } else {
          tx0 = sx + Math.floor(sw * 0.05);
          ty0 = sy + Math.floor(sh * 0.25);
          tw = Math.max(32, Math.min(sx + sw - tx0, Math.ceil(sw * 0.45)));
          th = Math.max(32, Math.min(sy + sh - ty0, Math.ceil(sh * 0.20)));
        }

        const tierCrop = this.capturePaddleCropRgba(video, tx0, ty0, tw, th, 512, false);
        const tierIso = isolatePurpleTierRgba(tierCrop.rgbaBytes);
        const tierRes = await bridge.ocrPaddleRaw({
          rgbaBytes: tierIso,
          width: tierCrop.width,
          height: tierCrop.height,
        });
        if (!this.running) return 'hud';
        if (tierRes?.ok && Array.isArray(tierRes.texts) && tierRes.texts.length > 0) {
          const sxScale = resW / Math.max(1, sw);
          const syScale = resH / Math.max(1, sh);
          const bxScale = tw / Math.max(1, tierRes.resizedImageWidth || tierCrop.width);
          const byScale = th / Math.max(1, tierRes.resizedImageHeight || tierCrop.height);
          const mapped = tierRes.texts.map((tb) => ({
            ...tb,
            box: tb.box.map(([px, py]) => [
              (tx0 - sx + px * bxScale) * sxScale,
              (ty0 - sy + py * byScale) * syScale,
            ]) as typeof tb.box,
          }));
          texts = [...texts, ...mapped];
          built = parseTextFirstFrame(texts, resW, resH, {
            elapsedMs: (res.elapsedMs ?? 0) + (tierRes.elapsedMs ?? 0),
            frameHash: centerHash,
            monitorLabel: this.monitorLabel,
            visualVariant: visualVariantHint,
          });
        }
      }

      const nextKind = built.screenKind;
      if (nextKind === 'droid_card') {
        this.lastCardSeenAtMs = nowMs;
      }
      if (nextKind !== 'hud') {
        this.lastModalAtMs = nowMs;
      }

      const kindChanged = nextKind !== this.lastKind;
      const cardHashChanged = nextKind === 'droid_card' && centerHash !== this.lastHash;
      if (kindChanged || cardHashChanged) {
        const prevKind = this.lastKind;
        this.prevKind = prevKind;
        this.lastKind = nextKind;
        this.lastHash = centerHash;

        // Immediately schedule post-modal verification when exiting sell_modal or upgrade_modal!
        if (prevKind === 'sell_modal' && nextKind === 'hud') {
          // Catch brief "DROID SOLD!" toast + refresh HUD currencies immediately
          this.paddleForceNext = true;
          this.paddleTriggerAtMs = nowMs + 90;
          this.lastPaddleHudAtMs = 0;
          this.lastPaddleHudHash = '';
        } else if (prevKind === 'upgrade_modal' && nextKind === 'hud') {
          // Immediately refresh bottom-left Upgrade Chips to verify Upgrade vs B-CLOSE cancel
          this.lastPaddleHudAtMs = 0;
          this.lastPaddleHudHash = '';
          this.lastModalAtMs = nowMs - 250;
        }

        this.opts.onEvent({
          push: true,
          event: 'modal_transition',
          screenKind: nextKind,
          prevKind,
          frameHash: centerHash,
          hudScale: this.lockedHudScale,
          visualVariant: visualVariantHint,
          confidence: nextKind === 'hud' ? 0.9 : 0.96,
          usedTemplate: false,
          monitorLabel: this.monitorLabel,
          width: vw,
          height: vh,
          diagnostics: this.lastDetection?.diagnostics,
          ts: nowMs,
        });
      }

      // If a card, upgrade modal, or super rebirth modal has small tier/rarity text unreadable at 640px, retry once at 960px!
      if (
        targetWidth < 960 &&
        ((nextKind === 'droid_card' &&
          (!built.parsed.modal ||
            built.parsed.modal.kind !== 'droid_card' ||
            built.parsed.modal.variant === null)) ||
          (nextKind === 'upgrade_modal' &&
            built.parsed.modal?.kind === 'upgrade_modal' &&
            built.parsed.modal.fromVariant === null &&
            built.parsed.modal.toVariant === null) ||
          (nextKind === 'super_rebirth_modal' &&
            built.parsed.modal?.kind === 'super_rebirth_modal' &&
            (built.parsed.modal.requiredRarity === null ||
              built.parsed.modal.requiredVariant === null)))
      ) {
        this.paddleCardRetryAtMs = nowMs + 220;
      }

      // Emit ocr_result for any detected modal, sandcrawler alert, or manual F9 scan
      const rois = built.scan.rois ?? {};
      if (
        nextKind !== 'hud' ||
        isManual ||
        (rois.sandcrawler_feed?.length ?? 0) > 0
      ) {
        let rebirthBadges: Array<'met' | 'missing' | 'unknown'> | undefined;
        if (nextKind === 'rebirth_modal' && this.video && this.video.readyState >= 2) {
          rebirthBadges = this.sampleRebirthNeedBadges(this.video, safe);
        }
        this.opts.onEvent({
          push: true,
          event: 'ocr_result',
          ok: true,
          screenKind: nextKind,
          unchanged: false,
          frameHash: centerHash,
          monitorLabel: this.monitorLabel,
          width: vw,
          height: vh,
          hudScale: this.lockedHudScale,
          visualVariant: visualVariantHint,
          elapsedMs: res.elapsedMs ?? 0,
          ocrMode: 'paddle_onnx',
          ocrStage: 'text_first',
          rois,
          badges: rebirthBadges ? { rebirthNeed: rebirthBadges } : {},
        });
      }

      return nextKind;
    } finally {
      this.paddleInFlight = false;
    }
  }

  private async runPaddleHudScan(
    video: HTMLVideoElement,
    safe: SafeRect,
    vw: number,
    vh: number
  ): Promise<void> {
    const bridge = window.droidHud;
    if (!bridge?.ocrPaddleRaw) return;
    this.paddleInFlight = true;
    try {
      // Bottom-left HUD crop: on 16:9/16:10 safe.x is already 0 (unchanged).
      // On 21:9/32:9 ultrawide (e.g. 3440x1440), Fortnite can anchor the bottom-left HUD
      // to the physical left edge (x = 0) instead of the centered 16:9 safe box (x = 440),
      // so start at x = 0 and span through safe.x + 40% of safe.w to cover both layouts.
      const isUltrawide = vw / Math.max(1, vh) > 1.85;
      const sx = isUltrawide ? 0 : safe.x;
      const sy = safe.y + Math.floor(safe.h * 0.66);
      const sw = Math.max(
        64,
        Math.min(vw - sx, isUltrawide ? safe.x + Math.ceil(safe.w * 0.36) : Math.ceil(safe.w * 0.40))
      );
      const sh = Math.max(64, Math.min(vh - sy, Math.ceil(safe.h * 0.26)));

      const pass1 = this.capturePaddleCropRgba(video, sx, sy, sw, sh, isUltrawide ? 1080 : 840, false);
      let res = await bridge.ocrPaddleRaw({ rgbaBytes: pass1.rgbaBytes, width: pass1.width, height: pass1.height });
      if (!this.running) return;

      let hud =
        res?.ok && Array.isArray(res.texts)
          ? parseHudCropFromTextBoxes(
              res.texts,
              res.resizedImageWidth || pass1.width,
              res.resizedImageHeight || pass1.height
            )
          : { companions: [] };
      let rois = hudUpdateToRois(hud);

      if (typeof hud.rebirthLevel === 'number' && hud.rebirthLevel > 0) {
        this.lastSeenRebirthLevel = hud.rebirthLevel;
      }

      // Retry at 1080px with white + neon-green color isolation when glare/sand/walls hide any HUD metric
      const missingCurrency =
        !hud.creditsText ||
        !hud.upgradeChipsText ||
        !hud.novaCrystalsText ||
        !hud.kyberCrystalsText;
      const missingRebirth = hud.rebirthLevel === undefined && this.lastSeenRebirthLevel > 0;
      const nowMs = performance.now();
      const shouldRetry =
        Object.keys(rois).length === 0 ||
        ((missingCurrency || missingRebirth) && nowMs - this.lastHudRetryEmptyAtMs >= 4000);

      if (shouldRetry) {
        const pass2 = this.capturePaddleCropRgba(video, sx, sy, sw, sh, 1080, false);
        const isoBytes = isolateHudTextRgba(pass2.rgbaBytes);
        const res2 = await bridge.ocrPaddleRaw({
          rgbaBytes: isoBytes,
          width: pass2.width,
          height: pass2.height,
        });
        if (!this.running) return;
        if (res2?.ok && Array.isArray(res2.texts)) {
          const hud2 = parseHudCropFromTextBoxes(
            res2.texts,
            res2.resizedImageWidth || pass2.width,
            res2.resizedImageHeight || pass2.height
          );
          const merged = mergeHudUpdates(hud, hud2);
          const gainedField =
            Boolean(merged.creditsText && !hud.creditsText) ||
            Boolean(merged.upgradeChipsText && !hud.upgradeChipsText) ||
            Boolean(merged.novaCrystalsText && !hud.novaCrystalsText) ||
            Boolean(merged.kyberCrystalsText && !hud.kyberCrystalsText) ||
            (typeof merged.rebirthLevel === 'number' && hud.rebirthLevel === undefined);
          if (gainedField) {
            if (!res?.ok) res = res2;
            hud = merged;
            rois = hudUpdateToRois(merged);
            if (typeof hud.rebirthLevel === 'number' && hud.rebirthLevel > 0) {
              this.lastSeenRebirthLevel = hud.rebirthLevel;
            }
          } else {
            this.lastHudRetryEmptyAtMs = nowMs;
          }
        } else {
          this.lastHudRetryEmptyAtMs = nowMs;
        }
      }

      if (!res?.ok || !Array.isArray(res.texts)) {
        recordDiag('warn', 'ocr', `HUD crop OCR failed: ${res?.error || 'no texts'}`);
        return;
      }

      if (Object.keys(rois).length === 0) {
        const nowWarn = Date.now();
        if (nowWarn - this.lastEmptyHudWarnAtMs >= 30_000) {
          this.lastEmptyHudWarnAtMs = nowWarn;
          recordDiag('warn', 'ocr', 'HUD crop OCR returned empty ROIs', {
            elapsedMs: res.elapsedMs ?? 0,
            rawTexts: res.texts.map((t: { text?: string }) => t?.text || '').filter(Boolean).slice(0, 12),
          });
        }
        return;
      }

      this.opts.onEvent({
        push: true,
        event: 'ocr_result',
        ok: true,
        screenKind: 'hud',
        unchanged: false,
        frameHash: `paddle-hud-${Date.now().toString(36)}`,
        monitorLabel: this.monitorLabel,
        width: vw,
        height: vh,
        hudScale: this.lockedHudScale,
        visualVariant: 'UNKNOWN',
        elapsedMs: res.elapsedMs ?? 0,
        ocrMode: 'paddle_onnx',
        ocrStage: 'hud',
        rois,
        badges: {},
      });
    } finally {
      this.paddleInFlight = false;
    }
  }

  /**
   * Zero-allocation single-pass band sheet builder:
   * - Draws all bands directly from GPU <video> onto reused sheetCanvas (0 createElement('canvas')!)
   * - Reads getImageData() ONCE and converts directly into compact 1-byte Gray8 buffer (0 PNG encode!)
   */
  private buildRawGrayBandSheet(
    video: HTMLVideoElement,
    safe: SafeRect,
    reqs: BandCropSpec[]
  ): { width: number; height: number; grayBytes: Uint8Array; bands: BandSpec[] } {
    const pad = 12;
    const resNorm = 1080 / Math.max(720, safe.h);

    const layout: Array<{
      name: string;
      sx: number;
      sy: number;
      sw: number;
      sh: number;
      dx: number;
      dy: number;
      dw: number;
      dh: number;
      filter: BandCropSpec['filter'];
    }> = [];

    let maxW = 128;
    let yCursor = pad;

    for (const r of reqs) {
      const sx = Math.max(0, safe.x + Math.floor(safe.w * r.rx));
      const sy = Math.max(0, safe.y + Math.floor(safe.h * r.ry));
      const sw = Math.max(8, Math.min(video.videoWidth - sx, Math.ceil(safe.w * r.rw)));
      const sh = Math.max(8, Math.min(video.videoHeight - sy, Math.ceil(safe.h * r.rh)));
      const effScale = Math.max(0.8, Math.min(2.1, r.scale * resNorm));
      const dw = Math.max(16, Math.round(sw * effScale));
      const dh = Math.max(16, Math.round(sh * effScale));

      layout.push({
        name: r.name,
        sx,
        sy,
        sw,
        sh,
        dx: pad,
        dy: yCursor,
        dw,
        dh,
        filter: r.filter,
      });

      if (dw + pad * 2 > maxW) maxW = dw + pad * 2;
      yCursor += dh + pad;
    }

    // Align width to 4 bytes for clean WinRT SoftwareBitmap row stride
    const sheetW = (maxW + 3) & ~3;
    const sheetH = Math.max(48, yCursor);

    if (this.sheetCanvas.width !== sheetW || this.sheetCanvas.height !== sheetH) {
      this.sheetCanvas.width = sheetW;
      this.sheetCanvas.height = sheetH;
    }

    this.sheetCtx.imageSmoothingEnabled = true;
    this.sheetCtx.fillStyle = '#ffffff';
    this.sheetCtx.fillRect(0, 0, sheetW, sheetH);

    const bands: BandSpec[] = [];
    const regions: GrayBandRegion[] = [];
    for (const item of layout) {
      this.sheetCtx.drawImage(video, item.sx, item.sy, item.sw, item.sh, item.dx, item.dy, item.dw, item.dh);
      bands.push({ name: item.name, yStart: Math.max(0, item.dy - 5), yEnd: item.dy + item.dh + 5 });
      regions.push({ x: item.dx, y: item.dy, w: item.dw, h: item.dh, filter: item.filter });
    }

    const imgData = this.sheetCtx.getImageData(0, 0, sheetW, sheetH);
    const needed = sheetW * sheetH;
    if (this.grayScratch.length < needed) {
      this.grayScratch = new Uint8Array(needed);
    }
    const view = convertSheetRgbaToGray8(imgData.data, sheetW, sheetH, regions, this.grayScratch);
    // Copy exact slice so async IPC transfer never races with a subsequent frame's scratch reuse
    const grayBytes = view.slice();
    return { width: sheetW, height: sheetH, grayBytes, bands };
  }

  private sampleRebirthNeedBadges(
    video: HTMLVideoElement,
    safe: SafeRect
  ): Array<'met' | 'missing' | 'unknown'> {
    const boxes = [
      [0.365, 0.39, 0.605, 0.64],
      [0.432, 0.456, 0.605, 0.64],
      [0.496, 0.52, 0.605, 0.64],
      [0.56, 0.584, 0.605, 0.64],
    ];
    return boxes.map(([rx0, rx1, ry0, ry1]) => {
      const sx = Math.max(0, safe.x + Math.floor(safe.w * rx0));
      const sy = Math.max(0, safe.y + Math.floor(safe.h * ry0));
      const sw = Math.max(6, Math.ceil(safe.w * (rx1 - rx0)));
      const sh = Math.max(6, Math.ceil(safe.h * (ry1 - ry0)));
      this.cropCanvas.width = sw;
      this.cropCanvas.height = sh;
      this.cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      const data = this.cropCtx.getImageData(0, 0, sw, sh).data;
      let gCnt = 0;
      let rCnt = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (g > 140 && g - r > 60 && g - b > 40) gCnt++;
        if (r > 160 && r - g > 80 && r - b > 60) rCnt++;
      }
      if (gCnt >= 35 && gCnt > rCnt * 2) return 'met';
      if (rCnt >= 35 && rCnt > gCnt * 2) return 'missing';
      return 'unknown';
    });
  }

  private captureCardJpeg(video: HTMLVideoElement, safe: SafeRect, card: RectNorm): string {
    const rx0 = Math.max(0, card.x0 - 0.02);
    const ry0 = Math.max(0, card.y0 - 0.02);
    const rw = Math.min(1 - rx0, card.x1 - card.x0 + 0.04);
    const rh = Math.min(1 - ry0, card.y1 - card.y0 + 0.04);
    const sx = Math.max(0, safe.x + Math.floor(safe.w * rx0));
    const sy = Math.max(0, safe.y + Math.floor(safe.h * ry0));
    const sw = Math.max(32, Math.min(video.videoWidth - sx, Math.ceil(safe.w * rw)));
    const sh = Math.max(32, Math.min(video.videoHeight - sy, Math.ceil(safe.h * rh)));
    const dw = Math.min(520, sw);
    const dh = Math.max(64, Math.round(sh * (dw / Math.max(1, sw))));
    this.cardJpegCanvas.width = dw;
    this.cardJpegCanvas.height = dh;
    this.cardJpegCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    const dataUrl = this.cardJpegCanvas.toDataURL('image/jpeg', 0.8);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  }

  private snapshotAndDispatchOcr(
    video: HTMLVideoElement,
    safe: SafeRect,
    vw: number,
    vh: number,
    det: ProbeDetection,
    deepCardPass: boolean
  ): void {
    let reqs: BandCropSpec[] = [];
    let rebirthBadges: Array<'met' | 'missing' | 'unknown'> | undefined;
    let cardImageBase64: string | undefined;

    if (det.screenKind === 'droid_card') {
      reqs = deepCardPass ? getCardDeepPassBands(det) : getCardFastPassBands(det);
      // Only spend JPEG encode cycles if Gemini fallback is enabled AND we're already on Stage 2 Deep Pass
      if (this.opts.includeCardImage && deepCardPass) {
        cardImageBase64 = this.captureCardJpeg(video, safe, det.cardRect);
      }
    } else if (det.screenKind === 'upgrade_modal') {
      reqs = [
        { name: 'upgrade_header', rx: 0.16, ry: 0.12, rw: 0.68, rh: 0.16, scale: 1.15, filter: 'none' },
        { name: 'upgrade_left', rx: 0.24, ry: 0.52, rw: 0.24, rh: 0.15, scale: 1.5, filter: 'white_on_black_inv' },
        { name: 'upgrade_right', rx: 0.49, ry: 0.52, rw: 0.24, rh: 0.15, scale: 1.5, filter: 'white_on_black_inv' },
        { name: 'upgrade_left_meta', rx: 0.25, ry: 0.56, rw: 0.22, rh: 0.11, scale: 1.5, filter: 'adaptive_bright_inv' },
        { name: 'upgrade_right_meta', rx: 0.50, ry: 0.56, rw: 0.22, rh: 0.11, scale: 1.5, filter: 'adaptive_bright_inv' },
        { name: 'upgrade_cost_raw', rx: 0.36, ry: 0.65, rw: 0.26, rh: 0.16, scale: 1.25, filter: 'none' },
      ];
    } else if (det.screenKind === 'rebirth_modal') {
      reqs = [
        { name: 'rebirth_header', rx: 0.0, ry: 0.0, rw: 0.28, rh: 0.09, scale: 1.65, filter: 'none' },
        { name: 'rebirth_rank', rx: 0.14, ry: 0.0, rw: 0.16, rh: 0.08, scale: 1.9, filter: 'white_soft_inv' },
        { name: 'rebirth_path', rx: 0.82, ry: 0.0, rw: 0.15, rh: 0.08, scale: 1.75, filter: 'white_soft_inv' },
      ];
      rebirthBadges = this.sampleRebirthNeedBadges(video, safe);
    } else if (det.screenKind === 'super_rebirth_modal') {
      reqs = [
        { name: 'upgrade_header', rx: 0.16, ry: 0.12, rw: 0.68, rh: 0.16, scale: 1.2, filter: 'none' },
        { name: 'super_workshop', rx: 0.80, ry: 0.18, rw: 0.16, rh: 0.08, scale: 1.65, filter: 'none' },
        { name: 'super_reqs_inv', rx: 0.10, ry: 0.41, rw: 0.22, rh: 0.33, scale: 1.55, filter: 'white_soft_inv' },
        { name: 'super_gain', rx: 0.37, ry: 0.20, rw: 0.26, rh: 0.56, scale: 1.25, filter: 'none' },
      ];
    } else {
      const credBand = this.hudLayout?.creditsBand ?? {
        name: 'hud_credits',
        rx: 0.06,
        ry: 0.725,
        rw: 0.155,
        rh: 0.085,
        scale: 1.0,
        filter: 'white_on_black_inv' as const,
      };
      const topBand = this.hudLayout?.rowTopBand ?? {
        name: 'hud_row_top',
        rx: 0.06,
        ry: 0.725,
        rw: 0.325,
        rh: 0.065,
        scale: 1.25,
        filter: 'none' as const,
      };
      const botBand = this.hudLayout?.rowBotBand ?? {
        name: 'hud_row_bot',
        rx: 0.165,
        ry: 0.775,
        rw: 0.18,
        rh: 0.06,
        scale: 1.25,
        filter: 'none' as const,
      };

      // Use calibrated HUD layout if synced, otherwise primary 80% + 100% fallback strips
      // Includes a high-contrast white_soft_inv pass for top/bot rows so bright 3D scenes never wash out HUD digits!
      reqs = [
        { ...credBand, name: 'hud_credits', filter: 'white_on_black_inv' },
        { ...credBand, name: 'hud_credits', filter: 'none' },
        { ...topBand, name: 'hud_row_top', filter: 'none' },
        { ...topBand, name: 'hud_row_top_inv', filter: 'white_soft_inv' },
        { ...botBand, name: 'hud_row_bot', filter: 'none' },
        { ...botBand, name: 'hud_row_bot_inv', filter: 'white_soft_inv' },
        ...(this.hudLayout
          ? []
          : [
              { name: 'hud_s100_credits', rx: 0.055, ry: 0.65, rw: 0.195, rh: 0.085, scale: 1.0, filter: 'white_on_black_inv' as const },
              { name: 'hud_s100_credits', rx: 0.055, ry: 0.65, rw: 0.195, rh: 0.085, scale: 1.0, filter: 'none' as const },
              { name: 'hud_s100_row_top', rx: 0.055, ry: 0.65, rw: 0.405, rh: 0.075, scale: 1.15, filter: 'none' as const },
              { name: 'hud_s100_row_bot', rx: 0.16, ry: 0.715, rw: 0.26, rh: 0.065, scale: 1.15, filter: 'none' as const },
            ]),
        { name: 'hud_bottom_left', rx: 0.0, ry: 0.83, rw: 0.36, rh: 0.15, scale: 1.1, filter: 'none' },
        { name: 'sandcrawler_feed', rx: 0.0, ry: 0.31, rw: 0.35, rh: 0.18, scale: 1.2, filter: 'none' },
      ];
    }

    const bridge = window.droidHud;
    const useRawGray = Boolean(bridge?.ocrRawBandSheet) && !this.disableRawGray;
    const { width, height, grayBytes, bands } = this.buildRawGrayBandSheet(video, safe, reqs);

    let pngBase64: string | undefined;
    if (!useRawGray) {
      // Write filtered Gray8 pixels back onto sheetCanvas so PNG fallback preserves all thresholding filters!
      const outImg = this.sheetCtx.createImageData(width, height);
      const dst = outImg.data;
      for (let i = 0, j = 0; i < grayBytes.length; i++, j += 4) {
        const v = grayBytes[i];
        dst[j] = v;
        dst[j + 1] = v;
        dst[j + 2] = v;
        dst[j + 3] = 255;
      }
      this.sheetCtx.putImageData(outImg, 0, 0);
      pngBase64 = this.sheetCanvas.toDataURL('image/png').split(',')[1];
    }

    const payload: QueuedOcrPayload = {
      priority: isHighPriorityScreenKind(det.screenKind) ? 2 : 0,
      mode: useRawGray ? 'raw_gray8' : 'png',
      stage: det.screenKind === 'hud' ? 'hud' : deepCardPass ? 'deep' : 'fast',
      width,
      height,
      ...(useRawGray ? { grayBytes } : { pngBase64 }),
      bands,
      screenKind: det.screenKind,
      frameHash: det.frameHash,
      hudScale: det.hudScale,
      visualVariant: det.visualVariant,
      cardImageBase64,
      rebirthBadges,
      monitorWidth: vw,
      monitorHeight: vh,
    };

    if (this.ocrInFlight) {
      // Priority-aware 1-slot queue: modal always wins over HUD, never vice versa!
      this.queuedOcrPayload = selectQueuedOcrJob(this.queuedOcrPayload, payload);
      return;
    }

    void this.sendOcrPayload(payload);
  }

  private async sendOcrPayload(payload: QueuedOcrPayload): Promise<void> {
    const bridge = window.droidHud;
    if (!bridge?.ocrRawBandSheet && !bridge?.ocrBandSheet) return;
    this.ocrInFlight = true;
    try {
      const res =
        payload.mode === 'raw_gray8' && payload.grayBytes && bridge.ocrRawBandSheet
          ? await bridge.ocrRawBandSheet({
              width: payload.width,
              height: payload.height,
              grayBytes: payload.grayBytes,
              bands: payload.bands,
            })
          : bridge.ocrBandSheet && payload.pngBase64
          ? await bridge.ocrBandSheet({
              pngBase64: payload.pngBase64,
              bands: payload.bands,
            })
          : null;

      if (this.running && res?.ok) {
        const rois = res.rois ?? {};
        if (payload.screenKind === 'hud' && !this.hudLayout && !this.autoCalAttempted) {
          const gotPrimary =
            (rois.hud_credits?.length ?? 0) > 0 ||
            (rois.hud_row_top?.length ?? 0) > 0 ||
            (rois.hud_s100_credits?.length ?? 0) > 0 ||
            (rois.hud_s100_row_top?.length ?? 0) > 0;
          if (gotPrimary) {
            this.hudMissStreak = 0;
          } else {
            this.hudMissStreak += 1;
            if (this.hudMissStreak >= 3) {
              this.autoCalAttempted = true;
              void this.autoCalibrateHudLayout();
            }
          }
        }
        this.opts.onEvent({
          push: true,
          event: 'ocr_result',
          ok: true,
          screenKind: payload.screenKind as ProbeDetection['screenKind'],
          unchanged: false,
          frameHash: payload.frameHash,
          monitorLabel: this.monitorLabel,
          width: payload.monitorWidth ?? this.monitorBounds.w,
          height: payload.monitorHeight ?? this.monitorBounds.h,
          hudScale: payload.hudScale,
          visualVariant: payload.visualVariant,
          elapsedMs: res.elapsedMs ?? 0,
          ocrMode: payload.mode,
          ocrStage: payload.stage,
          rois,
          badges: payload.rebirthBadges ? { rebirthNeed: payload.rebirthBadges } : {},
          ...(payload.cardImageBase64 ? { cardImageBase64: payload.cardImageBase64 } : {}),
        });
      } else if (this.running && res && !res.ok && res.error) {
        // Only disable raw Gray8 on actual binary/bitmap decode errors — never on transient JSON/timeout errors
        if (
          payload.mode === 'raw_gray8' &&
          /Malformed RAWOCR|Gray8|SoftwareBitmap|Truncated/i.test(res.error)
        ) {
          this.disableRawGray = true;
          recordDiag('warn', 'worker', `Switching WGC OCR from Gray8 to filtered PNG fallback: ${res.error}`);
        } else {
          recordDiag('error', 'ocr', `OCR request failed (${payload.screenKind}/${payload.stage}): ${res.error}`);
        }
        const now = Date.now();
        if (now - this.lastOcrErrAtMs >= 10000) {
          this.lastOcrErrAtMs = now;
          this.opts.onEvent({
            push: true,
            event: 'worker_error',
            error: res.error,
          });
        }
      }
    } finally {
      this.ocrInFlight = false;
      if (this.queuedOcrPayload && this.running) {
        const next = this.queuedOcrPayload;
        this.queuedOcrPayload = null;
        void this.sendOcrPayload(next);
      }
    }
  }
}
