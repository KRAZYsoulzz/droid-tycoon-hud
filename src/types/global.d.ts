/// <reference types="vite/client" />
import type { OcrScanOutput } from '../lib/ocrParser';

export interface MonitorOption {
  index: number;
  label: string;
}

export interface StreamMetricsEvent {
  push: true;
  event: 'stream_metrics';
  fps: number;
  captureMs: number;
  width: number;
  height: number;
  hudScale: number;
  screenKind: string;
  monitorLabel: string;
  calibratedAnchors?: string[];
  engine?: string;
}

export interface ModalTransitionEvent {
  push: true;
  event: 'modal_transition';
  screenKind: string;
  prevKind: string;
  frameHash: string;
  hudScale: number;
  visualVariant?: string;
  confidence?: number;
  usedTemplate?: boolean;
  monitorLabel?: string;
  width?: number;
  height?: number;
  ts: number;
}

export interface InputSignalEvent {
  push: true;
  event: 'input_signal';
  action: 'click_sell' | 'confirm_sell' | 'cancel_sell' | 'close_card';
  source: string;
  nx: number;
  ny: number;
  screenKind: string;
  ts: number;
}

export interface RawInputEvent {
  push: true;
  event: 'raw_input';
  kind: 'lbutton_down' | 'key_f' | 'key_enter' | 'key_space' | 'key_esc';
  x: number;
  y: number;
  ts: number;
}

export interface OcrResultEvent extends OcrScanOutput {
  push: true;
  event: 'ocr_result';
}

export interface WorkerErrorEvent {
  push: true;
  event: 'worker_error';
  error: string;
}

export type ScannerPushEvent =
  | StreamMetricsEvent
  | ModalTransitionEvent
  | InputSignalEvent
  | RawInputEvent
  | OcrResultEvent
  | WorkerErrorEvent;

export type CalibrationSummary = Record<string, string[]>;

export interface UpdateStatusEvent {
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'up-to-date' | 'error' | 'dev';
  version?: string;
  progress?: number;
  message?: string;
}

export interface SerializedTemplate {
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
}

export interface DroidHudBridge {
  isElectron: boolean;
  loadState: () => Promise<unknown>;
  saveState: (state: unknown) => Promise<boolean>;
  setMode: (mode: 'hud' | 'deck') => Promise<void>;
  setClickThrough: (enabled: boolean) => Promise<boolean>;
  setAlwaysOnTop: (enabled: boolean) => Promise<void>;
  setCaptureProtection?: (enabled: boolean) => Promise<boolean>;
  minimize: () => Promise<void>;
  close: () => Promise<void>;
  scanScreen: (monitorIndex?: number, forceCardCheck?: boolean, includeCardImage?: boolean, skipHudOcr?: boolean) => Promise<OcrScanOutput>;
  startStream?: (opts: {
    monitorIndex: number;
    fps: number;
    inputTriggers: boolean;
    includeCardImage: boolean;
  }) => Promise<{ ok: boolean; streaming?: boolean; monitorLabel?: string; resKey?: string; calibration?: CalibrationSummary; error?: string }>;
  stopStream?: () => Promise<{ ok: boolean; streaming?: boolean }>;
  getDesktopSource?: (monitorIndex?: number) => Promise<{
    ok: boolean;
    sourceId?: string;
    monitorLabel?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    resKey?: string;
    templates?: SerializedTemplate[];
    calibration?: CalibrationSummary;
    error?: string;
  }>;
  ocrBandSheet?: (payload: {
    pngBase64: string;
    bands: Array<{ name: string; yStart: number; yEnd: number }>;
  }) => Promise<{ ok: boolean; elapsedMs?: number; rois?: Record<string, string[]>; error?: string }>;
  ocrRawBandSheet?: (payload: {
    width: number;
    height: number;
    grayBytes: Uint8Array;
    bands: Array<{ name: string; yStart: number; yEnd: number }>;
  }) => Promise<{
    ok: boolean;
    elapsedMs?: number;
    rois?: Record<string, string[]>;
    words?: Array<{ text: string; x: number; y: number; w: number; h: number }>;
    error?: string;
  }>;
  retryCardDeep?: () => Promise<{ ok: boolean }>;
  saveTemplate?: (template: SerializedTemplate) => Promise<{ ok: boolean; calibration?: CalibrationSummary; error?: string }>;
  startInputHooks?: () => Promise<{ ok: boolean; hooks?: boolean }>;
  stopInputHooks?: () => Promise<{ ok: boolean; hooks?: boolean }>;
  calibrateAnchor?: (opts: {
    anchor: 'droid_card' | 'sell_modal' | 'droid_sold';
    monitorIndex: number;
  }) => Promise<{ ok: boolean; anchor?: string; resKey?: string; activePixels?: number; calibration?: CalibrationSummary; error?: string }>;
  resetCalibration?: () => Promise<{ ok: boolean; calibration?: CalibrationSummary }>;
  getCalibration?: () => Promise<CalibrationSummary>;
  hasGeminiKey?: () => Promise<boolean>;
  decideCard: (payload: {
    imageBase64: string;
    droidIds: string[];
  }) => Promise<{
    ok: boolean;
    isOwnedCard?: boolean;
    ownedProbability?: number;
    droidId?: string | null;
    droidConfidence?: number;
    variant?: string | null;
    variantConfidence?: number;
    kyberColor?: string;
    error?: string;
  }>;
  scanFile: (filePath: string) => Promise<OcrScanOutput>;
  pickScreenshot: () => Promise<string | null>;
  getMonitors: () => Promise<Array<{ index: number; id: number; label: string; primary: boolean }>>;
  onScannerEvent?: (cb: (ev: ScannerPushEvent) => void) => () => void;
  onClickThroughChanged: (cb: (val: boolean) => void) => () => void;
  onTriggerScan: (cb: () => void) => () => void;
  onToggleMode: (cb: () => void) => () => void;
  checkForUpdates?: () => Promise<{ ok: boolean; version?: string; error?: string }>;
  installUpdate?: () => Promise<void>;
  onUpdaterStatus?: (cb: (ev: UpdateStatusEvent) => void) => () => void;
}

declare global {
  interface Window {
    droidHud?: DroidHudBridge;
  }
}

export {};
