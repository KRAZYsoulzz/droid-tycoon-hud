import type { HudLayoutCalibration, ProbeDiagnostics } from './frameDetector';
import type { CalibrationSummary, StreamMetricsEvent } from '../types/global';
import type { DetectionEvent } from '../types/game';

export type DiagCategory =
  | 'probe'
  | 'ocr'
  | 'parser'
  | 'sell'
  | 'worker'
  | 'hud_sync'
  | 'runtime';

export type DiagLevel = 'info' | 'warn' | 'error';

export interface DiagEntry {
  id: number;
  ts: number;
  level: DiagLevel;
  category: DiagCategory;
  message: string;
  data?: Record<string, unknown>;
}

export interface LastOcrDebugSnapshot {
  ts: number;
  screenKind: string;
  elapsedMs: number;
  mode?: 'raw_gray8' | 'png' | 'native' | 'paddle_onnx';
  stage?: 'fast' | 'deep' | 'hud' | 'manual' | 'text_first';
  frameHash?: string;
  rois: Record<string, string[]>;
  cardDiagnostic?: string | null;
  parsedSummary: string[];
}

export interface LiveProbeSnapshot {
  ts: number;
  screenKind: string;
  confidence: number;
  hudScale: number;
  usedTemplate: boolean;
  visualVariant: string;
  width: number;
  height: number;
  diagnostics: ProbeDiagnostics;
  annotatedProbePngDataUrl?: string;
  rawFramePngDataUrl?: string;
}

export interface BugReportBundle {
  schemaVersion: 1;
  generatedAt: string;
  appInfo: {
    version: string;
    platform: string;
    isElectron: boolean;
    electronVersion?: string;
    displays?: Array<{
      id: number;
      bounds: { x: number; y: number; width: number; height: number };
      scaleFactor: number;
      primary: boolean;
    }>;
    logPath?: string;
    workerStderrTail?: string;
  };
  settings: {
    captureEngine: string;
    selectedMonitor: number;
    streamFps: number;
    autoScanEnabled: boolean;
    inputTriggersEnabled: boolean;
    autoApplyCardAdds: boolean;
    autoApplyUpgrades: boolean;
    autoRemoveSold: boolean;
    visitingMode: boolean;
    hideFromCapture: boolean;
    hudLayout: HudLayoutCalibration | null;
    calibration: CalibrationSummary;
  };
  streamMetrics: StreamMetricsEvent | null;
  lastProbe: LiveProbeSnapshot | null;
  lastOcr: LastOcrDebugSnapshot | null;
  lastCardOcr: LastOcrDebugSnapshot | null;
  lastHudOcr: LastOcrDebugSnapshot | null;
  recentFeed: DetectionEvent[];
  diagnostics: DiagEntry[];
}

const MAX_DIAG_ENTRIES = 400;

export class DiagnosticRingBuffer {
  private entries: DiagEntry[] = [];
  private seq = 1;
  private listeners = new Set<() => void>();
  private version = 0;

  public push(
    level: DiagLevel,
    category: DiagCategory,
    message: string,
    data?: Record<string, unknown>
  ): DiagEntry {
    const entry: DiagEntry = {
      id: this.seq++,
      ts: Date.now(),
      level,
      category,
      message,
      ...(data ? { data } : {}),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_DIAG_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_DIAG_ENTRIES);
    }
    this.version++;
    for (const cb of this.listeners) cb();
    return entry;
  }

  public getAll(): DiagEntry[] {
    return this.entries.slice();
  }

  public getRecent(limit = 150): DiagEntry[] {
    if (this.entries.length <= limit) return this.entries.slice();
    return this.entries.slice(this.entries.length - limit);
  }

  public clear(): void {
    this.entries = [];
    this.version++;
    for (const cb of this.listeners) cb();
  }

  public getVersion(): number {
    return this.version;
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}

export const diagLogger = new DiagnosticRingBuffer();

export function recordDiag(
  level: DiagLevel,
  category: DiagCategory,
  message: string,
  data?: Record<string, unknown>
): DiagEntry {
  const entry = diagLogger.push(level, category, message, data);
  try {
    if (typeof window !== 'undefined' && window.droidHud?.writeDiagLog) {
      void window.droidHud.writeDiagLog({
        ts: entry.ts,
        level: entry.level,
        category: entry.category,
        message: entry.message,
        data: entry.data,
      });
    }
  } catch {
    // never let logging break scanning
  }
  return entry;
}

export function formatDiagnosticSummaryText(bundle: BugReportBundle): string {
  const lines: string[] = [];
  lines.push(`=== Droid Tycoon HUD Bug Report (${bundle.generatedAt}) ===`);
  lines.push(
    `App: v${bundle.appInfo.version} | Platform: ${bundle.appInfo.platform} | Electron: ${bundle.appInfo.isElectron}`
  );
  if (bundle.appInfo.displays && bundle.appInfo.displays.length > 0) {
    lines.push(
      `Displays: ${bundle.appInfo.displays
        .map(
          (d, i) =>
            `#${i + 1} ${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}x${d.primary ? ' [Primary]' : ''}`
        )
        .join(', ')}`
    );
  }
  lines.push(
    `Watcher: engine=${bundle.settings.captureEngine} mon=${bundle.settings.selectedMonitor} fps=${bundle.settings.streamFps} autoScan=${bundle.settings.autoScanEnabled} autoAdd=${bundle.settings.autoApplyCardAdds} visiting=${bundle.settings.visitingMode}`
  );
  if (bundle.settings.hudLayout) {
    lines.push(`HUD Auto-Sync: ${bundle.settings.hudLayout.summary}`);
  } else {
    lines.push('HUD Auto-Sync: default (not synced)');
  }
  const calKeys = Object.entries(bundle.settings.calibration || {});
  lines.push(
    `Calibrated Anchors: ${
      calKeys.length > 0 ? calKeys.map(([r, a]) => `${r}=[${a.join(',')}]`).join(' ') : 'none'
    }`
  );
  if (bundle.streamMetrics) {
    lines.push(
      `Live Stream: ${bundle.streamMetrics.engine ?? 'Native'} ${bundle.streamMetrics.width ?? 0}x${bundle.streamMetrics.height ?? 0} | ${(bundle.streamMetrics.fps ?? 0).toFixed(1)} FPS (${(bundle.streamMetrics.captureMs ?? 0).toFixed(1)}ms) | kind=${bundle.streamMetrics.screenKind} scale=${(bundle.streamMetrics.hudScale ?? 1).toFixed(2)}`
    );
  }
  if (bundle.lastProbe) {
    const d = bundle.lastProbe.diagnostics;
    lines.push(
      `Last Probe: kind=${bundle.lastProbe.screenKind} conf=${bundle.lastProbe.confidence.toFixed(2)} rawBars=${d.rawBars} alignedBtns=${d.alignedButtons} cardDark=${d.cardDark} sellOrange=${d.sellOrange} sellRows=${d.sellMatchedRows}${d.rejectReason ? ` reject=${d.rejectReason}` : ''}`
    );
  }
  if (bundle.lastCardOcr) {
    const roisStr = Object.entries(bundle.lastCardOcr.rois)
      .map(([k, v]) => `${k}=[${v.join(' | ')}]`)
      .join('; ');
    lines.push(
      `Last Card OCR (${bundle.lastCardOcr.elapsedMs}ms, ${bundle.lastCardOcr.mode ?? 'unknown'}/${bundle.lastCardOcr.stage ?? 'fast'}): diag=${bundle.lastCardOcr.cardDiagnostic ?? 'ok'} | ${roisStr || 'EMPTY'}`
    );
  }
  if (bundle.lastHudOcr) {
    const roisStr = Object.entries(bundle.lastHudOcr.rois)
      .filter(([, v]) => v.length > 0)
      .map(([k, v]) => `${k}=[${v.join(' | ')}]`)
      .join('; ');
    lines.push(
      `Last HUD OCR (${bundle.lastHudOcr.elapsedMs}ms): ${bundle.lastHudOcr.parsedSummary.join(' · ') || 'none'} | ${roisStr || 'EMPTY'}`
    );
  }
  if (bundle.appInfo.workerStderrTail) {
    lines.push(`Worker Stderr: ${bundle.appInfo.workerStderrTail}`);
  }
  lines.push('');
  lines.push('--- Recent Diagnostics (newest last) ---');
  for (const e of bundle.diagnostics.slice(-30)) {
    const t = new Date(e.ts).toISOString().slice(11, 23);
    const dataStr = e.data ? ` ${JSON.stringify(e.data)}` : '';
    lines.push(`[${t}] [${e.level.toUpperCase()}] [${e.category}] ${e.message}${dataStr}`);
  }
  return lines.join('\n');
}
