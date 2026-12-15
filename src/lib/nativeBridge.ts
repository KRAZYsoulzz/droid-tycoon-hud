import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  hudUpdateToRois,
  mergeHudUpdates,
  parseHudCropFromTextBoxes,
  parseTextFirstFrame,
  type OcrTextBox,
} from './textFirstParser';
import type { ParsedHudUpdate } from './ocrParser';
import type { CardToastPayload, DroidHudBridge, ScannerPushEvent } from '../types/global';

interface NativeBoxesEvent {
  kind: 'center' | 'hud' | 'hud_glare';
  texts: OcrTextBox[];
  imgW: number;
  imgH: number;
  elapsedMs: number;
  frameHash: string;
  monitorLabel: string;
  isManual: boolean;
  stage: 'text_first' | 'deep' | 'hud';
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

  let lastHudPass1: { hash: string; hud: ParsedHudUpdate } | null = null;
  let lastCenterKind = 'hud';

  const bridge: DroidHudBridge = {
    isElectron: true, // Signals desktop overlay shell capabilities to React UI
    loadState: () => invoke('state_load'),
    saveState: (state) => invoke('state_save', { state }),
    setMode: (mode) => invoke('window_set_mode', { mode }),
    resizeHud: (width, height, finalize = false) =>
      invoke('window_resize_hud', { width, height, finalize }),
    setClickThrough: (enabled) => invoke('window_set_click_through', { enabled }),
    setAlwaysOnTop: (enabled) => invoke('window_set_always_on_top', { enabled }),
    setOpacity: (opacity) => invoke('window_set_opacity', { opacity }),
    setCaptureProtection: (enabled) => invoke('window_set_capture_protection', { enabled }),
    minimize: () => invoke('window_minimize'),
    close: () => invoke('window_close'),
    scanScreen: (monitorIndex = -1) => invoke('scanner_scan_screen', { monitorIndex }),
    startStream: (opts) =>
      invoke('scanner_start_stream', {
        monitorIndex: opts?.monitorIndex ?? -1,
        inputTriggers: opts?.inputTriggers !== false,
      }),
    stopStream: () => invoke('scanner_stop_stream'),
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
        if (!disposed) cb(ev.payload);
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
          });
          const nextKind = parsed.screenKind || 'hud';
          if (nextKind !== lastCenterKind || nextKind === 'droid_card') {
            cb({
              push: true,
              event: 'modal_transition',
              prevKind: lastCenterKind,
              screenKind: nextKind,
              frameHash: msg.frameHash,
              confidence: nextKind === 'hud' ? 0.9 : 0.96,
              hudScale: 1,
              usedTemplate: false,
              ts: Date.now(),
            });
            lastCenterKind = nextKind;
          }
          if (nextKind !== 'hud' || msg.isManual) {
            cb({
              push: true,
              event: 'ocr_result',
              ...parsed.scan,
              ocrMode: 'paddle_onnx',
              ocrStage: msg.stage,
            });
          }
        } else if (msg.kind === 'hud' || msg.kind === 'hud_glare') {
          let hud = parseHudCropFromTextBoxes(msg.texts, msg.imgW, msg.imgH);
          if (msg.kind === 'hud') {
            lastHudPass1 = { hash: msg.frameHash, hud };
          } else if (lastHudPass1 && lastHudPass1.hash === msg.frameHash) {
            hud = mergeHudUpdates(lastHudPass1.hud, hud);
          }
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
  };

  window.droidHud = bridge;
}
