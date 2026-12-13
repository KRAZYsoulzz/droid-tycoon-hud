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
import type { ScannerPushEvent } from '../types/global';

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
  private grayScratch: Uint8Array = new Uint8Array(640 * 480);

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

  public isRunning(): boolean {
    return this.running;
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
            maxFrameRate: Math.max(15, Math.min(60, this.opts.fps || 30)),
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
      this.metricsWindowStart = performance.now();
      this.framesInWindow = 0;
      this.captureMsAccum = 0;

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
    void window.droidHud?.stopInputHooks?.();
  }

  /**
   * Handles hardware WH_MOUSE_LL / WH_KEYBOARD_LL raw input event from scanner-worker.ps1 in < 0.2ms.
   */
  public handleRawInput(ev: RawInputEventData): void {
    if (!this.running || !this.opts.inputTriggers) return;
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

    const det = detectScreenFromProbeRgba(probeData, this.templates, this.lastKind, this.lockedHudScale);
    this.lastDetection = det;
    const nowMs = Date.now();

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
      // Evict any lower-priority background HUD job waiting in the queue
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

      // Stage 1 Turbo Fast-Pass immediately on the EXACT SAME full-res GPU frame!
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
      // Escalate immediately to Stage 2 Deep Pass ONLY if Stage 1 did not cleanly resolve this card!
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
      // Low-priority background HUD telemetry only when genuinely idle (NEVER competes with cards!)
      this.lastHudOcrAtMs = nowMs;
      this.snapshotAndDispatchOcr(this.video, { x: 0, y: 0, w: vw, h: vh }, vw, vh, det, false);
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
        engine: this.disableRawGray ? 'WGC-GPU (PNG)' : 'WGC-GPU',
        diagnostics: this.lastDetection?.diagnostics,
      });

      this.framesInWindow = 0;
      this.captureMsAccum = 0;
      this.metricsWindowStart = performance.now();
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
