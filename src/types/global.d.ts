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
  action:
    | 'click_sell'
    | 'confirm_sell'
    | 'cancel_sell'
    | 'close_card'
    | 'select_droid_click'
    | 'confirm_hand_in'
    | 'cancel_hand_in';
  source: string;
  nx: number;
  ny: number;
  screenKind: string;
  droidId?: string;
  variant?: string | null;
  ts: number;
}

export interface RawInputEvent {
  push: true;
  event: 'raw_input';
  kind: 'lbutton_down' | 'key_q' | 'key_e' | 'key_f' | 'key_enter' | 'key_space' | 'key_esc';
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

export interface RebirthActivatedEvent {
  push: true;
  event: 'rebirth_activated';
  source?: 'center' | 'radar';
  rank?: number | null;
  ts: number;
}

export type ScannerPushEvent =
  | StreamMetricsEvent
  | ModalTransitionEvent
  | InputSignalEvent
  | RawInputEvent
  | OcrResultEvent
  | WorkerErrorEvent
  | RebirthActivatedEvent;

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
  getPaddleStatus?: () => Promise<PaddleStatusResult>;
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
  startInputHooks?: () => Promise<{ ok: boolean; hooks?: boolean }>;
  stopInputHooks?: () => Promise<{ ok: boolean; hooks?: boolean }>;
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
    kyberColor?: string;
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
