import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getModalSafeRect, resolveRawInputToAction } from './frameDetector';
import {
  hudUpdateToRois,
  mergeHudUpdates,
  parseHudCropFromTextBoxes,
  parseTextFirstFrame,
  type OcrTextBox,
  type ScourgedexCellScan,
  type DroidexCellScan,
  type SelectDroidSlotScan,
} from './textFirstParser';
import type { ParsedHudUpdate, ParsedSelectDroidCard } from './ocrParser';
import type {
  CardToastPayload,
  DroidHudBridge,
  RawInputEvent,
  ScannerPushEvent,
  VisionInspectionResult,
} from '../types/global';

interface NativeBoxesEvent {
  kind: 'center' | 'hud';
  texts: OcrTextBox[];
  imgW: number;
  imgH: number;
  glareTexts?: OcrTextBox[];
  glareImgW?: number;
  glareImgH?: number;
  scourgedexCells?: ScourgedexCellScan[];
  droidexCells?: DroidexCellScan[];
  droidexActiveTab?: string;
  droidexKyberFilter?: string;
  selectDroidSlots?: SelectDroidSlotScan[];
  elapsedMs: number;
  frameHash: string;
  monitorLabel: string;
  isManual: boolean;
  stage: 'text_first' | 'deep' | 'hud';
}

interface NativeVisionInspectPayload {
  ok: boolean;
  error?: string;
  monitorLabel?: string;
  width?: number;
  height?: number;
  captureMs?: number;
  ocrMs?: number;
  visibility?: {
    fortniteFound: boolean;
    fortniteOnMonitor: boolean;
    centerVisible: boolean;
    hudVisible: boolean;
  };
  centerTexts?: OcrTextBox[];
  centerW?: number;
  centerH?: number;
  scourgedexCells?: ScourgedexCellScan[];
  droidexCells?: DroidexCellScan[];
  droidexActiveTab?: string;
  droidexKyberFilter?: string;
  selectDroidSlots?: SelectDroidSlotScan[];
  hudTexts?: OcrTextBox[];
  hudW?: number;
  hudH?: number;
  hudGlareTexts?: OcrTextBox[];
  hudGlareW?: number;
  hudGlareH?: number;
  centerPreviewUrl?: string;
  hudPreviewUrl?: string;
}

function scoreHudCompleteness(h: ParsedHudUpdate): number {
  let score = 0;
  if (h.creditsText) {
    score += 2;
    if (/[KMBTQA]$/i.test(h.creditsText)) score += 2;
  }
  if (h.upgradeChipsText) score += 1;
  if (h.novaCrystalsText) score += 1;
  if (h.kyberCrystalsText) score += 1;
  if (typeof h.rebirthLevel === 'number') score += 2;
  return score;
}

function combineHudPasses(
  pass1Texts: OcrTextBox[],
  w1: number,
  h1: number,
  pass2Texts?: OcrTextBox[],
  w2?: number,
  h2?: number
): ParsedHudUpdate {
  const p1 = parseHudCropFromTextBoxes(pass1Texts, w1, h1);
  if (!pass2Texts || pass2Texts.length === 0) return p1;
  const p2 = parseHudCropFromTextBoxes(pass2Texts, w2 || w1, h2 || h1);
  return scoreHudCompleteness(p2) > scoreHudCompleteness(p1)
    ? mergeHudUpdates(p2, p1)
    : mergeHudUpdates(p1, p2);
}

async function renderAnnotatedVisionPreview(
  previewDataUrl: string,
  centerTexts: OcrTextBox[],
  cw: number,
  ch: number,
  hudTexts: OcrTextBox[],
  hw: number,
  hh: number
): Promise<string | undefined> {
  if (!previewDataUrl || typeof document === 'undefined') return undefined;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || cw || 768;
        canvas.height = img.naturalHeight || ch || 432;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(previewDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const sx = canvas.width / Math.max(1, cw);
        const sy = canvas.height / Math.max(1, ch);

        ctx.lineWidth = 2;
        ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Consolas, monospace';

        // Cyan boxes for full-frame / center detections
        for (const tb of centerTexts) {
          if (!tb.box || tb.box.length < 4) continue;
          const xs = tb.box.map((p) => p[0] * sx);
          const ys = tb.box.map((p) => p[1] * sy);
          const x0 = Math.min(...xs);
          const y0 = Math.min(...ys);
          const w = Math.max(4, Math.max(...xs) - x0);
          const h = Math.max(4, Math.max(...ys) - y0);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
          ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
          ctx.fillRect(x0, y0, w, h);
          ctx.strokeRect(x0, y0, w, h);
        }

        // Amber boxes mapped from bottom-left HUD crop (x: 0..0.40, y: 0.66..0.92)
        const hudOffY = canvas.height * 0.66;
        const hudScaleX = (canvas.width * 0.4) / Math.max(1, hw);
        const hudScaleY = (canvas.height * 0.26) / Math.max(1, hh);
        for (const tb of hudTexts) {
          if (!tb.box || tb.box.length < 4) continue;
          const xs = tb.box.map((p) => p[0] * hudScaleX);
          const ys = tb.box.map((p) => hudOffY + p[1] * hudScaleY);
          const x0 = Math.min(...xs);
          const y0 = Math.min(...ys);
          const w = Math.max(4, Math.max(...xs) - x0);
          const h = Math.max(4, Math.max(...ys) - y0);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
          ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
          ctx.fillRect(x0, y0, w, h);
          ctx.strokeRect(x0, y0, w, h);
        }

        resolve(canvas.toDataURL('image/jpeg', 0.86));
      } catch {
        resolve(previewDataUrl);
      }
    };
    img.onerror = () => resolve(previewDataUrl);
    img.src = previewDataUrl;
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Installs a drop-in `window.droidHud` bridge backed by Tauri v2 + native Rust
 * whenever the app is running inside the Tauri shell (leaves Electron untouched).
 */
export function installTauriBridgeIfPresent(): void {
  if (typeof window === 'undefined') return;
  if (window.droidHud?.isElectron) return;
  const isTauri = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
  if (!isTauri) return;

  // Enable native frameless window dragging on `.app-drag` regions in WebView2
  // (Electron handles `-webkit-app-region: drag`, while Tauri uses `startDragging()`).
  document.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.app-no-drag, button, input, select, textarea, a')) return;
    if (target.closest('.app-drag')) {
      void getCurrentWindow().startDragging();
    }
  });

  let lastCenterKind = 'hud';
  let prevCenterKind = 'hud';
  let lastCardSeenAtMs = 0;
  let lastClickSellAtMs = 0;
  let lastSelectDroidCards: ParsedSelectDroidCard[] = [];
  let activeMonitorBounds = {
    x: 0,
    y: 0,
    w: typeof window !== 'undefined' ? window.screen.width || 1920 : 1920,
    h: typeof window !== 'undefined' ? window.screen.height || 1080 : 1080,
  };
  let cachedMonitors: Array<{
    index: number;
    primary?: boolean;
    bounds?: { x: number; y: number; width: number; height: number };
  }> = [];

  let lastMonitorIndex = -1;
  const syncMonitorBounds = (monitorIndex: number) => {
    lastMonitorIndex = monitorIndex;
    const mon =
      monitorIndex >= 0 && monitorIndex < cachedMonitors.length
        ? cachedMonitors[monitorIndex]
        : cachedMonitors.find((m) => m.primary) ?? cachedMonitors[0];
    if (mon?.bounds) {
      activeMonitorBounds = {
        x: mon.bounds.x,
        y: mon.bounds.y,
        w: mon.bounds.width,
        h: mon.bounds.height,
      };
    }
  };

  void invoke<typeof cachedMonitors>('scanner_monitors')
    .then((mons) => {
      if (Array.isArray(mons)) {
        cachedMonitors = mons;
        syncMonitorBounds(lastMonitorIndex);
      }
    })
    .catch(() => {});

  const bridge: DroidHudBridge = {
    isElectron: true, // Signals desktop overlay shell capabilities to React UI
    loadState: () => invoke('state_load'),
    saveState: (state) => invoke('state_save', { state }),
    setMode: (mode) => invoke('window_set_mode', { mode }),
    resizeHud: (width, height, finalize = false, x, y) =>
      invoke('window_resize_hud', { width, height, finalize, x, y }),
    setClickThrough: (enabled) => invoke('window_set_click_through', { enabled }),
    setAlwaysOnTop: (enabled) => invoke('window_set_always_on_top', { enabled }),
    setOpacity: (opacity) => invoke('window_set_opacity', { opacity }),
    setCaptureProtection: (enabled) => invoke('window_set_capture_protection', { enabled }),
    minimize: () => invoke('window_minimize'),
    close: () => invoke('window_close'),
    scanScreen: async (monitorIndex = -1) => {
      const raw = await invoke<NativeVisionInspectPayload>('scanner_inspect_vision', {
        monitorIndex,
      });
      if (!raw.ok) {
        return {
          ok: false,
          error: raw.error || 'Native monitor capture failed',
          screenKind: 'hud',
          rois: {},
        };
      }
      const cTexts = raw.centerTexts ?? [];
      const cw = raw.centerW || 768;
      const ch = raw.centerH || 432;
      const parsedCenter = parseTextFirstFrame(cTexts, cw, ch, {
        elapsedMs: raw.ocrMs ?? 0,
        monitorLabel: raw.monitorLabel,
        scourgedexCells: raw.scourgedexCells,
        droidexCells: raw.droidexCells,
        droidexActiveTab: raw.droidexActiveTab,
        droidexKyberFilter: raw.droidexKyberFilter,
        selectDroidSlots: raw.selectDroidSlots,
      });
      const hud = combineHudPasses(
        raw.hudTexts ?? [],
        raw.hudW || 840,
        raw.hudH || 218,
        raw.hudGlareTexts,
        raw.hudGlareW,
        raw.hudGlareH
      );
      const hudRois = hudUpdateToRois(hud);
      return {
        ...parsedCenter.scan,
        elapsedMs: raw.ocrMs ?? parsedCenter.scan.elapsedMs ?? 0,
        monitorLabel: raw.monitorLabel,
        rois: {
          ...(parsedCenter.scan.rois ?? {}),
          ...hudRois,
        },
      };
    },
    startStream: (opts) => {
      syncMonitorBounds(opts?.monitorIndex ?? -1);
      if (typeof opts?.fps === 'number' && opts.fps > 0) {
        void invoke('scanner_set_fps', { fps: opts.fps }).catch(() => {});
      }
      return invoke('scanner_start_stream', {
        monitorIndex: opts?.monitorIndex ?? -1,
        inputTriggers: opts?.inputTriggers !== false,
      });
    },
    stopStream: () => invoke('scanner_stop_stream'),
    setStreamFps: (fps) => invoke('scanner_set_fps', { fps }),
    triggerHudRefresh: () => invoke('scanner_trigger_hud_refresh'),
    markCardResolved: (frameHash) => invoke('scanner_mark_card_resolved', { frameHash }),
    inspectVision: async (monitorIndex = -1): Promise<VisionInspectionResult> => {
      const t0 = performance.now();
      const raw = await invoke<NativeVisionInspectPayload>('scanner_inspect_vision', {
        monitorIndex,
      });
      if (!raw.ok) {
        return {
          ok: false,
          error: raw.error || 'Native monitor capture failed.',
          ts: Date.now(),
          width: raw.width || 0,
          height: raw.height || 0,
          elapsedMs: Math.round(performance.now() - t0),
          screenKind: 'hud',
          fullBoxCount: 0,
          hudBoxCount: 0,
          modalSummary: null,
          hudSummary: null,
          detectedWords: [],
        };
      }
      const cTexts = raw.centerTexts ?? [];
      const cw = raw.centerW || 768;
      const ch = raw.centerH || 432;
      const hTexts = raw.hudTexts ?? [];
      const hw = raw.hudW || 840;
      const hh = raw.hudH || 218;

      const parsedCenter = parseTextFirstFrame(cTexts, cw, ch, {
        elapsedMs: raw.ocrMs ?? 0,
        monitorLabel: raw.monitorLabel,
        scourgedexCells: raw.scourgedexCells,
        droidexCells: raw.droidexCells,
        droidexActiveTab: raw.droidexActiveTab,
        droidexKyberFilter: raw.droidexKyberFilter,
        selectDroidSlots: raw.selectDroidSlots,
      });
      const hud = combineHudPasses(
        hTexts,
        hw,
        hh,
        raw.hudGlareTexts,
        raw.hudGlareW,
        raw.hudGlareH
      );

      let modalSummary: string | null = null;
      const m = parsedCenter.parsed.modal;
      if (m) {
        if (m.kind === 'droid_card') {
          modalSummary = m.droidId
            ? `${m.droidId} [${m.variant || 'BASE'}]${m.isIconic ? ' (ICONIC)' : ''}`
            : `Droid Card (${parsedCenter.parsed.cardDiagnostic || 'unresolved'})`;
        } else if (m.kind === 'rebirth_modal') {
          modalSummary = `Rebirth Modal${typeof m.targetRank === 'number' ? ` (Rank ${m.targetRank})` : ''}`;
        } else if (m.kind === 'super_rebirth_modal') {
          modalSummary = `Super Rebirth Modal${typeof m.superRebirthRank === 'number' ? ` (#${m.superRebirthRank})` : ''}`;
        } else {
          modalSummary = m.kind;
        }
      } else if (raw.visibility && !raw.visibility.fortniteFound) {
        modalSummary = 'Fortnite not open (Watcher auto-paused)';
      } else if (raw.visibility && (!raw.visibility.centerVisible || !raw.visibility.hudVisible)) {
        modalSummary = 'Fortnite partially covered on this monitor';
      }

      const hudParts: string[] = [];
      if (hud.creditsText) hudParts.push(`Credits ${hud.creditsText}`);
      if (hud.upgradeChipsText) hudParts.push(`Chips ${hud.upgradeChipsText}`);
      if (hud.novaCrystalsText) hudParts.push(`Nova ${hud.novaCrystalsText}`);
      if (typeof hud.rebirthLevel === 'number') hudParts.push(`RB ${hud.rebirthLevel}`);
      if (hud.kyberCrystalsText) hudParts.push(`Kyber ${hud.kyberCrystalsText}`);

      const annotatedPngDataUrl = await renderAnnotatedVisionPreview(
        raw.centerPreviewUrl || '',
        cTexts,
        cw,
        ch,
        hTexts.length >= (raw.hudGlareTexts?.length ?? 0) ? hTexts : (raw.hudGlareTexts ?? hTexts),
        hw,
        hh
      );

      return {
        ok: true,
        ts: Date.now(),
        width: raw.width || cw,
        height: raw.height || ch,
        elapsedMs: raw.ocrMs || Math.round(performance.now() - t0),
        screenKind: parsedCenter.screenKind,
        fullBoxCount: cTexts.length,
        hudBoxCount: Math.max(hTexts.length, raw.hudGlareTexts?.length ?? 0),
        modalSummary,
        hudSummary: hudParts.length > 0 ? hudParts.join(' · ') : null,
        detectedWords: cTexts.map((t) => t.text).slice(0, 40),
        annotatedPngDataUrl,
      };
    },
    getPaddleStatus: () => invoke('scanner_paddle_status'),
    ocrPaddleRaw: (payload) => {
      const bytes =
        payload.rgbaBytes instanceof Uint8Array
          ? payload.rgbaBytes
          : new Uint8Array(payload.rgbaBytes);
      return invoke('scanner_ocr_paddle_raw', {
        rgbaBase64: bytesToBase64(bytes),
        width: payload.width,
        height: payload.height,
      });
    },
    ocrPaddleFile: (filePath, maxWidth = 960) =>
      invoke('scanner_ocr_paddle_file', { filePath, maxWidth }),
    retryCardDeep: () => invoke('scanner_retry_card_deep'),
    startInputHooks: () => invoke('scanner_start_input_hooks'),
    stopInputHooks: () => invoke('scanner_stop_input_hooks'),
    getCalibration: () => invoke('scanner_get_calibration'),
    resetCalibration: () => invoke('scanner_reset_calibration'),
    hasGeminiKey: async () => false,
    decideCard: async () => ({ ok: false, error: 'Local Rust PaddleOCR active' }),
    scanFile: async (filePath) => {
      const res = await bridge.ocrPaddleFile!(filePath, 960);
      if (!res.ok || !res.texts) {
        return { ok: false, error: res.error || 'OCR failed', screenKind: 'hud', rois: {} };
      }
      const parsed = parseTextFirstFrame(
        res.texts,
        res.resizedImageWidth || 960,
        res.resizedImageHeight || 540,
        { elapsedMs: res.elapsedMs }
      );
      return parsed.scan;
    },
    pickScreenshot: () => invoke('scanner_pick_file'),
    getMonitors: () => invoke('scanner_monitors'),
    onScannerEvent: (cb) => {
      const unsubs: Array<() => void> = [];
      let disposed = false;

      void listen<ScannerPushEvent>('scanner:event', (ev) => {
        if (disposed) return;
        const payload = ev.payload;
        if (payload.event === 'raw_input') {
          const raw = payload as RawInputEvent;

          // Normalize pointer position against the centered 16:9 safe modal viewport on the active monitor
          const safe = getModalSafeRect(activeMonitorBounds.w, activeMonitorBounds.h);
          const nx = (raw.x - (activeMonitorBounds.x + safe.x)) / Math.max(1, safe.w);
          const ny = (raw.y - (activeMonitorBounds.y + safe.y)) / Math.max(1, safe.h);

          // 1. SELECT DROID card click (records exact clicked droid + tier before HAND IN / SUBMIT confirmation)
          if (
            lastCenterKind === 'select_droid_modal' &&
            raw.kind === 'lbutton_down' &&
            lastSelectDroidCards.length > 0
          ) {
            const hit = lastSelectDroidCards.find(
              (c) => nx >= c.x0 && nx <= c.x1 && ny >= c.y0 && ny <= c.y1
            );
            if (hit) {
              cb({
                push: true,
                event: 'input_signal',
                action: 'select_droid_click',
                source: 'mouse_select_droid',
                nx,
                ny,
                screenKind: lastCenterKind,
                droidId: hit.droidId,
                variant: hit.variant,
                ts: raw.ts || Date.now(),
              });
              return;
            }
          }

          // 2. HAND IN DROID? confirm / cancel
          if (lastCenterKind === 'hand_in_modal') {
            const isCloseClick =
              raw.kind === 'lbutton_down' && nx >= 0.30 && nx <= 0.495 && ny >= 0.58 && ny <= 0.69;
            const isConfirmClick =
              raw.kind === 'lbutton_down' && nx >= 0.505 && nx <= 0.70 && ny >= 0.58 && ny <= 0.69;
            if (raw.kind === 'key_esc' || isCloseClick) {
              cb({
                push: true,
                event: 'input_signal',
                action: 'cancel_hand_in',
                source: raw.kind === 'key_esc' ? 'key_esc' : 'mouse_hand_in_close',
                nx,
                ny,
                screenKind: lastCenterKind,
                ts: raw.ts || Date.now(),
              });
              return;
            }
            if (raw.kind === 'key_enter' || raw.kind === 'key_space' || isConfirmClick) {
              cb({
                push: true,
                event: 'input_signal',
                action: 'confirm_hand_in',
                source: isConfirmClick ? 'mouse_hand_in_confirm' : raw.kind,
                nx,
                ny,
                screenKind: lastCenterKind,
                ts: raw.ts || Date.now(),
              });
              return;
            }
          }

          const resolved = resolveRawInputToAction(raw, {
            screenKind: lastCenterKind,
            prevScreenKind: prevCenterKind,
            lastCardSeenAtMs,
            lastClickSellAtMs,
            cardRect: { x0: 0.14, y0: 0.10, x1: 0.86, y1: 0.92 },
            sellBtnRect: { x0: 0.52, y0: 0.64, x1: 0.84, y1: 0.74 },
            closeBtnRect: { x0: 0.54, y0: 0.76, x1: 0.82, y1: 0.86 },
            sellConfirmRect: { x0: 0.44, y0: 0.56, x1: 0.76, y1: 0.82 },
            sellCloseRect: { x0: 0.16, y0: 0.56, x1: 0.46, y1: 0.82 },
            monitorBounds: activeMonitorBounds,
          });
          if (resolved) {
            if (resolved.action === 'click_sell') {
              lastClickSellAtMs = raw.ts || Date.now();
            } else if (resolved.action === 'confirm_sell' || resolved.action === 'cancel_sell') {
              lastClickSellAtMs = 0;
            }
            cb({
              push: true,
              event: 'input_signal',
              action: resolved.action,
              source: resolved.source,
              nx: resolved.nx,
              ny: resolved.ny,
              screenKind: lastCenterKind,
              ts: raw.ts || Date.now(),
            });
          }
          return;
        }
        cb(payload);
      }).then((u) => {
        if (disposed) u();
        else unsubs.push(u);
      });

      void listen<NativeBoxesEvent>('tauri:paddle-boxes', (ev) => {
        if (disposed) return;
        const msg = ev.payload;
        if (msg.kind === 'center') {
          const parsed = parseTextFirstFrame(msg.texts, msg.imgW, msg.imgH, {
            elapsedMs: msg.elapsedMs,
            frameHash: msg.frameHash,
            monitorLabel: msg.monitorLabel,
            scourgedexCells: msg.scourgedexCells,
            droidexCells: msg.droidexCells,
            droidexActiveTab: msg.droidexActiveTab,
            droidexKyberFilter: msg.droidexKyberFilter,
            selectDroidSlots: msg.selectDroidSlots,
          });
          const rawKind = parsed.screenKind || 'hud';
          const modal = parsed.parsed.modal;
          if (modal?.kind === 'select_droid_modal' && modal.cards.length > 0) {
            lastSelectDroidCards = modal.cards;
          } else if (rawKind !== 'select_droid_modal' && rawKind !== 'hand_in_modal') {
            lastSelectDroidCards = [];
          }
          const isVerifiedOwnerCard =
            rawKind === 'droid_card' &&
            modal?.kind === 'droid_card' &&
            modal.hasOwnerControls !== false &&
            !modal.isIconic;
          const effectiveKind =
            rawKind === 'droid_card' && modal?.kind !== 'droid_card' ? 'hud' : rawKind;

          if (isVerifiedOwnerCard) {
            lastCardSeenAtMs = Date.now();
          }
          if (
            modal?.kind === 'droid_card' &&
            (Boolean(modal.droidId && modal.variant) || Boolean(modal.isIconic)) &&
            msg.frameHash
          ) {
            void invoke('scanner_mark_card_resolved', { frameHash: msg.frameHash }).catch(() => {});
          }

          if (effectiveKind !== lastCenterKind || effectiveKind === 'droid_card') {
            cb({
              push: true,
              event: 'modal_transition',
              prevKind: lastCenterKind,
              screenKind: effectiveKind,
              frameHash: msg.frameHash,
              confidence: effectiveKind === 'hud' ? 0.9 : 0.96,
              hudScale: 1,
              usedTemplate: false,
              ts: Date.now(),
            });
            prevCenterKind = lastCenterKind;
            lastCenterKind = effectiveKind;
          } else if (effectiveKind === 'hud') {
            // Once settled in normal gameplay ('hud'), clear prevCenterKind so stale 'droid_card'
            // never keeps input hooks armed during normal Fortnite movement/combat!
            prevCenterKind = 'hud';
          }

          if (effectiveKind !== 'hud' || rawKind === 'droid_card' || msg.isManual) {
            cb({
              push: true,
              event: 'ocr_result',
              ...parsed.scan,
              ocrMode: 'paddle_onnx',
              ocrStage: msg.stage,
            });
          }
        } else if (msg.kind === 'hud') {
          const hud = combineHudPasses(
            msg.texts,
            msg.imgW,
            msg.imgH,
            msg.glareTexts,
            msg.glareImgW,
            msg.glareImgH
          );
          const rois = hudUpdateToRois(hud);
          if (Object.keys(rois).length > 0) {
            cb({
              push: true,
              event: 'ocr_result',
              ok: true,
              elapsedMs: msg.elapsedMs,
              screenKind: 'hud',
              frameHash: msg.frameHash,
              monitorLabel: msg.monitorLabel,
              rois,
              ocrMode: 'paddle_onnx',
              ocrStage: 'hud',
            });
          }
        }
      }).then((u) => {
        if (disposed) u();
        else unsubs.push(u);
      });

      return () => {
        disposed = true;
        for (const u of unsubs) u();
      };
    },
    onClickThroughChanged: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<boolean>('hud:click-through-changed', (ev) => {
        if (!disposed) cb(Boolean(ev.payload));
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    onTriggerScan: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen('hud:trigger-scan', () => {
        if (!disposed) cb();
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    onToggleMode: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen('hud:toggle-mode', () => {
        if (!disposed) cb();
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    writeDiagLog: (entry) => invoke('diag_log', { entry }),
    getDiagInfo: () => invoke('diag_get_info'),
    exportBugReport: (bundle) => invoke('diag_export_bundle', { bundle }),
    openLogsFolder: () => invoke('diag_open_logs_folder'),
    openExternal: (url) => invoke('app_open_external', { url }),
    captureNativeDebugSnapshot: async (monitorIndex = -1) => {
      const snap = await invoke<{
        ok: boolean;
        error?: string;
        width?: number;
        height?: number;
        imageDataUrl?: string;
      }>('scanner_capture_snapshot', { monitorIndex });
      if (!snap.ok) {
        return { ok: false, error: snap.error || 'Capture failed' };
      }
      return {
        ok: true,
        ts: Date.now(),
        screenKind: lastCenterKind,
        confidence: 0.95,
        hudScale: 1,
        usedTemplate: false,
        visualVariant: 'BASE',
        width: snap.width || activeMonitorBounds.w,
        height: snap.height || activeMonitorBounds.h,
        rawFramePngDataUrl: snap.imageDataUrl,
      };
    },
    checkForUpdates: () => invoke('updater_check'),
    installUpdate: () => invoke('updater_install'),
    onUpdaterStatus: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<Parameters<typeof cb>[0]>('updater:status', (ev) => {
        if (!disposed) cb(ev.payload);
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    showCardToast: (payload, monitorIndex = -1) =>
      invoke('toast_show', { payload, monitorIndex }),
    markToastReady: () => invoke<CardToastPayload | null>('toast_ready'),
    resizeCardToast: (height, monitorIndex = -1) =>
      invoke('toast_resize', { height, monitorIndex }),
    hideCardToast: () => invoke('toast_hide'),
    onCardToastData: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<Parameters<typeof cb>[0]>('toast:data', (ev) => {
        if (!disposed) cb(ev.payload);
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    openBuddyWindow: (payload) => invoke('buddy_open', { payload }),
    updateBuddyData: (payload) => invoke('buddy_update', { payload }),
    closeBuddyWindow: () => invoke('buddy_close'),
    resizeBuddyWindow: (width, height, finalize = false, x, y) =>
      invoke('buddy_resize', { width, height, finalize, x, y }),
    markBuddyReady: () => invoke('buddy_mark_ready'),
    onBuddyData: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<Parameters<typeof cb>[0]>('buddy:data', (ev) => {
        if (!disposed) cb(ev.payload);
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    onBuddyWindowClosed: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen('hud:buddy-window-closed', () => {
        if (!disposed) cb();
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    onFlushStateRequest: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen('app:flush-state-before-close', () => {
        if (!disposed) cb();
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    notifyFlushComplete: () => invoke('app_flush_complete'),
  };

  window.droidHud = bridge;
}
