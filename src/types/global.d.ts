/// <reference types="vite/client" />
import type { OcrScanOutput } from '../lib/ocrParser';
import type { ProbeDiagnostics } from '../lib/frameDetector';
import type {
  BugReportBundle,
  DiagCategory,
  DiagLevel,
  LiveProbeSnapshot,
} from '../lib/diagnostics';
import type { FriendLink, FriendProfileSnapshot } from './game';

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
  diagnostics?: ProbeDiagnostics;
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
  diagnostics?: ProbeDiagnostics;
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
  kind: 'lbutton_down' | 'key_e' | 'key_f' | 'key_enter' | 'key_space' | 'key_esc';
  x: number;
  y: number;
  ts: number;
}

export interface OcrResultEvent extends OcrScanOutput {
  push: true;
  event: 'ocr_result';
  ocrMode?: 'raw_gray8' | 'png' | 'native' | 'paddle_onnx';
  ocrStage?: 'fast' | 'deep' | 'hud' | 'manual' | 'text_first';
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
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'up-to-date' | 'portable' | 'error' | 'dev';
  version?: string;
  progress?: number;
  message?: string;
}

export interface DiagSystemInfo {
  version: string;
  platform: string;
  isElectron: boolean;
  electronVersion?: string;
  displays: Array<{
    id: number;
    bounds: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
    primary: boolean;
  }>;
  logPath: string;
  workerStderrTail?: string;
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

export interface PaddleStatusResult {
  ready: boolean;
  loading: boolean;
  error: string | null;
  initMs: number;
  engine: string;
}

export interface VisionInspectionResult {
  ok: boolean;
  error?: string;
  ts: number;
  width: number;
  height: number;
  elapsedMs: number;
  screenKind: string;
  fullBoxCount: number;
  hudBoxCount: number;
  modalSummary: string | null;
  hudSummary: string | null;
  detectedWords: string[];
  annotatedPngDataUrl?: string;
}

export interface DroidHudBridge {
  isElectron: boolean;
  loadState: () => Promise<unknown>;
  saveState: (state: unknown) => Promise<boolean>;
  setMode: (mode: 'hud' | 'mini' | 'bar' | 'deck') => Promise<void>;
  setClickThrough: (enabled: boolean) => Promise<boolean>;
  setAlwaysOnTop: (enabled: boolean) => Promise<void>;
  setOpacity?: (opacity: number) => Promise<number>;
  setCaptureProtection?: (enabled: boolean) => Promise<boolean>;
  minimize: () => Promise<void>;
  close: () => Promise<void>;
  resizeHud?: (width: number, height: number, finalize?: boolean, x?: number, y?: number) => Promise<boolean>;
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
  getPaddleStatus?: () => Promise<PaddleStatusResult>;
  ocrPaddleRaw?: (payload: {
    width: number;
    height: number;
    rgbaBytes: Uint8Array;
  }) => Promise<{
    ok: boolean;
    elapsedMs?: number;
    texts?: Array<{ text: string; mean?: number; box: number[][] }>;
    resizedImageWidth?: number;
    resizedImageHeight?: number;
    engine?: string;
    error?: string;
  }>;
  ocrPaddleFile?: (
    filePath: string,
    maxWidth?: number
  ) => Promise<{
    ok: boolean;
    elapsedMs?: number;
    texts?: Array<{ text: string; mean?: number; box: number[][] }>;
    resizedImageWidth?: number;
    resizedImageHeight?: number;
    engine?: string;
    error?: string;
  }>;
  retryCardDeep?: () => Promise<{ ok: boolean }>;
  setStreamFps?: (fps: number) => Promise<{ ok: boolean; fps?: number }>;
  triggerHudRefresh?: () => Promise<{ ok: boolean }>;
  markCardResolved?: (frameHash: string) => Promise<{ ok: boolean }>;
  inspectVision?: (monitorIndex?: number) => Promise<VisionInspectionResult>;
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
  writeDiagLog?: (entry: {
    ts: number;
    level: DiagLevel;
    category: DiagCategory;
    message: string;
    data?: Record<string, unknown>;
  }) => Promise<boolean>;
  getDiagInfo?: () => Promise<DiagSystemInfo>;
  exportBugReport?: (bundle: BugReportBundle) => Promise<{
    ok: boolean;
    filePath?: string;
    dirPath?: string;
    error?: string;
  }>;
  openLogsFolder?: () => Promise<{ ok: boolean; dirPath?: string; error?: string }>;
  openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  captureNativeDebugSnapshot?: (
    monitorIndex?: number
  ) => Promise<{ ok: boolean; error?: string } & Partial<LiveProbeSnapshot>>;
  showCardToast?: (payload: CardToastPayload, monitorIndex?: number) => Promise<boolean>;
  markToastReady?: () => Promise<CardToastPayload | null>;
  resizeCardToast?: (height: number, monitorIndex?: number) => Promise<number>;
  hideCardToast?: () => Promise<boolean>;
  onCardToastData?: (cb: (payload: CardToastPayload) => void) => () => void;
  openBuddyWindow?: (payload: BuddyWindowPayload) => Promise<boolean>;
  updateBuddyData?: (payload: BuddyWindowPayload) => Promise<boolean>;
  closeBuddyWindow?: () => Promise<boolean>;
  resizeBuddyWindow?: (width: number, height: number, finalize?: boolean, x?: number, y?: number) => Promise<boolean>;
  markBuddyReady?: () => Promise<BuddyWindowPayload | null>;
  onBuddyData?: (cb: (payload: BuddyWindowPayload) => void) => () => void;
  onBuddyWindowClosed?: (cb: () => void) => () => void;
  setRadarEnabled?: (enabled: boolean, monitorIndex?: number) => Promise<{ ok: boolean; enabled?: boolean }>;
  setRadarTargets?: (targets: RadarTarget[]) => Promise<{ ok: boolean; count?: number }>;
  onRadarPins?: (cb: (pins: RadarPin[]) => void) => () => void;
}

export interface RadarTarget {
  droidId: string;
  label: string;
  subtitle: string;
  isShortcut?: boolean;
  firstRb?: number;
  aliases?: string[];
}

export interface RadarPin {
  id: number;
  droidId: string;
  label: string;
  subtitle: string;
  isShortcut?: boolean;
  firstRb?: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
}

export interface BuddyWindowPayload {
  friends: FriendLink[];
  friendProfiles: Record<string, FriendProfileSnapshot>;
  shareCode: string;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  syncError: string | null;
}

export interface CardToastFlash {
  id: number;
  kind: 'added' | 'removed' | 'upgraded' | 'rebirth_ready';
  title: string;
  subtitle?: string;
}

export interface CardToastPayload {
  card?: {
    droidId: string;
    variant: string;
    verdict: unknown;
    timeline: unknown;
    isIconic?: boolean;
    friendMatches?: Array<{
      shareCode: string;
      name: string;
      firstNeededRb: number;
      requiredTier: string;
      viaShortcutFor?: string;
    }>;
  } | null;
  flash?: CardToastFlash | null;
  monitorIndex?: number;
}

declare global {
  interface Window {
    droidHud?: DroidHudBridge;
  }
}

export {};
