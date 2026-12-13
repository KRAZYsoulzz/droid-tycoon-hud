import React, { useEffect, useState } from 'react';
import { Bug, ChevronDown, Copy, Crosshair, Download, FileImage, FolderOpen, RefreshCw, ScanSearch, Sparkles, Trash2 } from 'lucide-react';
import type { LastScanInfo } from '../../App';
import { diagLogger, type DiagEntry, type LastOcrDebugSnapshot } from '../../lib/diagnostics';
import type { TrackerState } from '../../store/useTrackerStore';
import type {
  CalibrationSummary,
  MonitorOption,
  PaddleStatusResult,
  StreamMetricsEvent,
  UpdateStatusEvent,
  VisionInspectionResult,
} from '../../types/global';
import { ToggleSwitch } from '../Badges';

interface WatcherStudioViewProps {
  state: TrackerState;
  monitors: MonitorOption[];
  hasGeminiKey: boolean;
  lastScanInfo: LastScanInfo | null;
  streamMetrics: StreamMetricsEvent | null;
  calibrationSummary: CalibrationSummary;
  calibratingAnchor: string | null;
  syncingHudLayout?: boolean;
  updateStatus?: UpdateStatusEvent | null;
  lastCardOcrDebug?: LastOcrDebugSnapshot | null;
  lastHudOcrDebug?: LastOcrDebugSnapshot | null;
  paddleStatus?: PaddleStatusResult | null;
  visionInspection?: VisionInspectionResult | null;
  inspectingVision?: boolean;
  onInspectVision?: () => void;
  exportingBugReport?: boolean;
  bugReportNotice?: string | null;
  onScanNow: () => void;
  onTestScreenshot: () => void;
  onCalibrateAnchor: (anchor: 'droid_card' | 'sell_modal' | 'droid_sold') => void;
  onResetCalibration: () => void;
  onAutoSyncHudLayout?: () => void;
  onResetHudLayout?: () => void;
  onCheckUpdates?: () => void;
  onInstallUpdate?: () => void;
  onExportBugReport?: () => void;
  onCopyDebugLog?: () => void;
  onOpenLogsFolder?: () => void;
  onSetScannerConfig: (
    patch: Partial<
      Pick<
        TrackerState,
        | 'overlayOpacity'
        | 'scanIntervalMs'
        | 'streamFps'
        | 'inputTriggersEnabled'
        | 'autoApplyCardAdds'
        | 'autoApplyUpgrades'
        | 'autoRemoveSold'
        | 'autoSyncRebirthScreen'
        | 'visitingMode'
        | 'selectedMonitor'
        | 'geminiDecisionEnabled'
        | 'hideFromCapture'
        | 'hudLayout'
        | 'captureEngine'
      >
    >
  ) => void;
}

export const WatcherStudioView: React.FC<WatcherStudioViewProps> = ({
  state,
  monitors,
  hasGeminiKey,
  lastScanInfo,
  streamMetrics,
  calibrationSummary,
  calibratingAnchor,
  syncingHudLayout,
  updateStatus,
  lastCardOcrDebug,
  lastHudOcrDebug,
  paddleStatus,
  visionInspection,
  inspectingVision,
  onInspectVision,
  exportingBugReport,
  bugReportNotice,
  onScanNow,
  onTestScreenshot,
  onCalibrateAnchor,
  onResetCalibration,
  onAutoSyncHudLayout,
  onResetHudLayout,
  onCheckUpdates,
  onInstallUpdate,
  onExportBugReport,
  onCopyDebugLog,
  onOpenLogsFolder,
  onSetScannerConfig,
}) => {
  const [rightTab, setRightTab] = useState<'feed' | 'trace'>('feed');
  const [diagEntries, setDiagEntries] = useState<DiagEntry[]>(() => diagLogger.getRecent(160));

  useEffect(() => {
    const sync = () => setDiagEntries(diagLogger.getRecent(160));
    sync();
    return diagLogger.subscribe(sync);
  }, []);

  const probeDiag = streamMetrics?.diagnostics;
  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* Left 5 Columns: Engine Controls & Calibration */}
      <div className="col-span-12 lg:col-span-5 space-y-4">
        <section className="glass-panel rounded-2xl p-4 space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-base font-bold text-white">Watcher</h2>
            <span
              className={`text-xs font-semibold ${
                window.droidHud?.isElectron ? 'text-emerald-300' : 'text-sky-300'
              }`}
            >
              {window.droidHud?.isElectron ? 'Ready' : 'Preview'}
            </span>
          </div>

          {/* Real Live Stream Readout */}
          {streamMetrics ? (
            <div className="glass-tile flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
              <span className="font-mono-tabular text-slate-300">
                <strong className="text-white">{streamMetrics.engine || 'Native'}</strong> ·{' '}
                {streamMetrics.width}×{streamMetrics.height} · {streamMetrics.hudScale.toFixed(2)}x
              </span>
              <span className="font-mono-tabular font-semibold text-emerald-300">
                {streamMetrics.fps.toFixed(0)} FPS · {streamMetrics.captureMs.toFixed(1)}ms ·{' '}
                <span className="text-sky-200">{streamMetrics.screenKind}</span>
              </span>
            </div>
          ) : (
            lastScanInfo && (
              <div className="glass-tile flex items-center justify-between rounded-xl px-3 py-2 text-xs text-slate-300">
                <span className="truncate">
                  Display: <strong className="text-white">{lastScanInfo.monitorLabel}</strong>
                </span>
                <span className="font-mono-tabular shrink-0 font-semibold text-sky-300">
                  {lastScanInfo.screenKind} · {lastScanInfo.elapsedMs}ms
                </span>
              </div>
            )
          )}

          {/* Local OCR Engine Status */}
          <div className="glass-tile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
            <span className="text-slate-400">OCR Engine</span>
            {!window.droidHud?.isElectron ? (
              <span className="font-mono-tabular font-semibold text-slate-300">
                PaddleOCR ONNX (Desktop App)
              </span>
            ) : paddleStatus?.ready ? (
              <span className="font-mono-tabular font-semibold text-emerald-300">
                PaddleOCR ONNX · Text-First ({paddleStatus.initMs ?? 0}ms)
              </span>
            ) : paddleStatus?.loading ? (
              <span className="font-mono-tabular font-semibold text-sky-300">
                Warming up PaddleOCR ONNX…
              </span>
            ) : (
              <span
                className="font-mono-tabular font-semibold text-amber-300 truncate max-w-[230px]"
                title={paddleStatus?.error || 'Using Windows WinRT OCR fallback'}
              >
                WinRT Fallback
              </span>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onScanNow}
              className="glass-btn-ice flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-all"
            >
              <ScanSearch className="h-4 w-4" />
              Scan Screen (F9)
            </button>
            <button
              type="button"
              onClick={onTestScreenshot}
              className="glass-tile flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 transition-all hover:border-sky-300/45 hover:text-sky-200"
            >
              <FileImage className="h-4 w-4" />
              Test Image
            </button>
          </div>

          {/* Core Selects */}
          <div className="space-y-3 border-t border-white/[0.08] pt-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-300">Capture Engine</span>
              <select
                value={state.captureEngine}
                onChange={(e) =>
                  onSetScannerConfig({ captureEngine: e.target.value as 'wgc' | 'native' })
                }
                className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
              >
                <option value="wgc">WGC GPU Capture (DX12 Best)</option>
                <option value="native">Windows Native (No Border)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-300">Target Monitor</span>
              <select
                value={state.selectedMonitor}
                onChange={(e) =>
                  onSetScannerConfig({ selectedMonitor: Number(e.target.value) })
                }
                className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
              >
                {(monitors.length > 0
                  ? monitors
                  : [
                      { index: -1, label: 'Primary Display (Recommended)' },
                      { index: -2, label: 'Follow HUD Window' },
                    ]
                ).map((m) => (
                  <option key={m.index} value={m.index}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-300">Stream Rate</span>
              <select
                value={state.streamFps}
                onChange={(e) =>
                  onSetScannerConfig({
                    streamFps: Number(e.target.value) as 60 | 30 | 15 | 0,
                  })
                }
                className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
              >
                <option value={60}>60 FPS Turbo (WGC)</option>
                <option value={30}>30 FPS Live Push (Recommended)</option>
                <option value={15}>15 FPS Eco Stream</option>
                <option value={0}>Manual Only (F9)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-300">
                Overlay Opacity{' '}
                <span className="font-mono-tabular text-slate-400">
                  ({Math.round(state.overlayOpacity * 100)}%)
                </span>
              </span>
              <input
                type="range"
                min={0.55}
                max={1}
                step={0.02}
                value={state.overlayOpacity}
                onChange={(e) =>
                  onSetScannerConfig({ overlayOpacity: Number(e.target.value) })
                }
                className="w-36 accent-sky-300"
              />
            </div>
          </div>

          {/* Automation Toggles */}
          <div className="divide-y divide-white/[0.07] border-t border-white/[0.08] pt-2">
            <ToggleSwitch
              checked={state.inputTriggersEnabled}
              onChange={(v) => onSetScannerConfig({ inputTriggersEnabled: v })}
              label="Click & F-key triggers"
            />
            <ToggleSwitch
              checked={state.autoApplyCardAdds}
              onChange={(v) => onSetScannerConfig({ autoApplyCardAdds: v })}
              label="Auto-add Droid Cards"
            />
            <ToggleSwitch
              checked={state.autoRemoveSold}
              onChange={(v) => onSetScannerConfig({ autoRemoveSold: v })}
              label="Auto-remove sold"
            />
            <ToggleSwitch
              checked={state.autoApplyUpgrades}
              onChange={(v) => onSetScannerConfig({ autoApplyUpgrades: v })}
              label="Auto-upgrade tier"
            />
            <ToggleSwitch
              checked={state.autoSyncRebirthScreen}
              onChange={(v) => onSetScannerConfig({ autoSyncRebirthScreen: v })}
              label="Auto-sync Rebirth"
            />
            <ToggleSwitch
              checked={state.visitingMode}
              onChange={(v) => onSetScannerConfig({ visitingMode: v })}
              label="Visiting Mode"
            />
            <ToggleSwitch
              checked={Boolean(state.hideFromCapture)}
              onChange={(v) => onSetScannerConfig({ hideFromCapture: v })}
              label="Hide HUD from Discord / Capture"
            />
            <ToggleSwitch
              checked={state.geminiDecisionEnabled}
              onChange={(v) => onSetScannerConfig({ geminiDecisionEnabled: v })}
              label={hasGeminiKey ? 'Gemini fallback' : 'Gemini fallback (no key)'}
            />
          </div>
        </section>

        {/* Live PaddleOCR Vision Inspector */}
        <section className="glass-panel rounded-2xl p-4 text-xs space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
              <Crosshair className="h-3.5 w-3.5 text-sky-300" />
              Vision Inspector
            </h3>
            <span className="font-mono-tabular text-[10px] text-slate-400">
              <span className="text-sky-300">Cyan</span> Frame · <span className="text-amber-300">Amber</span> HUD
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            PaddleOCR adapts automatically to any HUD scale (50%–125%). Snap a live frame anytime to confirm every detected box and parsed value.
          </p>
          <button
            type="button"
            disabled={Boolean(inspectingVision)}
            onClick={onInspectVision}
            className="glass-tile-ice w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-sky-100 transition-all hover:brightness-110 disabled:opacity-50"
          >
            <Crosshair className="h-3.5 w-3.5" />
            {inspectingVision ? 'Inspecting Live Frame…' : 'Inspect Live Frame'}
          </button>

          {visionInspection && !visionInspection.ok && (
            <div className="glass-tile-amber rounded-xl px-3 py-2 text-[11px] text-amber-100">
              {visionInspection.error || 'Could not capture live frame.'}
            </div>
          )}

          {visionInspection?.ok && (
            <div className="space-y-2">
              {visionInspection.annotatedPngDataUrl && (
                <div className="overflow-hidden rounded-xl border border-white/[0.12] bg-black/40">
                  <img
                    src={visionInspection.annotatedPngDataUrl}
                    alt="Annotated PaddleOCR bounding boxes"
                    className="block w-full h-auto"
                  />
                </div>
              )}
              <div className="glass-tile font-mono-tabular rounded-xl px-3 py-2 text-[11px] space-y-1">
                <div className="flex items-center justify-between gap-2 text-slate-400">
                  <span>
                    Screen: <strong className="text-white">{visionInspection.screenKind}</strong>
                  </span>
                  <span>
                    {visionInspection.elapsedMs}ms · {visionInspection.fullBoxCount}F / {visionInspection.hudBoxCount}H boxes
                  </span>
                </div>
                <div className="truncate text-sky-200">
                  <span className="text-slate-400">Modal:</span>{' '}
                  {visionInspection.modalSummary || 'None (World HUD)'}
                </div>
                <div className="truncate text-amber-200">
                  <span className="text-slate-400">HUD:</span>{' '}
                  {visionInspection.hudSummary || 'No bottom-left currencies visible'}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Legacy WinRT Fallback Calibration */}
        <details className="glass-panel rounded-2xl p-4 text-xs group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-slate-400 hover:text-slate-100">
            <span className="font-display text-xs font-bold uppercase tracking-wider">
              Legacy WinRT Fallback Tools
            </span>
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-3 space-y-3 border-t border-white/[0.08] pt-3">
            <p className="text-[11px] text-slate-400">
              Only used if PaddleOCR ONNX is unavailable and the app falls back to Windows WinRT OCR.
            </p>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">WinRT HUD Positions</span>
                {state.hudLayout && onResetHudLayout && (
                  <button
                    type="button"
                    onClick={onResetHudLayout}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-300"
                  >
                    Reset
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(syncingHudLayout)}
                onClick={onAutoSyncHudLayout}
                className="glass-tile w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-all hover:border-sky-300/45 hover:text-sky-200 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {syncingHudLayout ? 'Scanning WinRT HUD…' : 'Sync WinRT HUD Positions'}
              </button>
              {state.hudLayout && (
                <div className="glass-tile-emerald font-mono-tabular rounded-xl px-2.5 py-1.5 text-[11px] text-emerald-200">
                  {state.hudLayout.summary}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">WinRT Modal Anchors</span>
                {Object.keys(calibrationSummary).length > 0 && (
                  <button
                    type="button"
                    onClick={onResetCalibration}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-300"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(calibratingAnchor)}
                  onClick={() => onCalibrateAnchor('droid_card')}
                  className="glass-tile rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-sky-300/45 hover:text-sky-200 disabled:opacity-50"
                >
                  {calibratingAnchor === 'droid_card' ? 'Sampling…' : 'Calibrate Card'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(calibratingAnchor)}
                  onClick={() => onCalibrateAnchor('sell_modal')}
                  className="glass-tile rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-sky-300/45 hover:text-sky-200 disabled:opacity-50"
                >
                  {calibratingAnchor === 'sell_modal' ? 'Sampling…' : 'Calibrate Sell'}
                </button>
              </div>
              {Object.keys(calibrationSummary).length > 0 && (
                <div className="glass-tile-emerald font-mono-tabular rounded-xl px-2.5 py-1.5 text-[11px] text-emerald-200">
                  {Object.entries(calibrationSummary)
                    .map(([res, anchors]) => `${res}: ${anchors.join(', ')}`)
                    .join(' · ')}
                </div>
              )}
            </div>
          </div>
        </details>

        {/* Diagnostics & Bug Reporting */}
        <section className="glass-panel rounded-2xl p-4 text-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
              <Bug className="h-3.5 w-3.5 text-sky-300" />
              Diagnostics &amp; Bug Report
            </h3>
            <span className="font-mono-tabular text-[11px] text-slate-400">
              {diagEntries.length} trace
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Open a Droid Card or HUD that isn&apos;t scanning, then export a snapshot bundle or copy the debug trace to share.
          </p>

          {probeDiag && (
            <div className="glass-tile font-mono-tabular rounded-xl px-3 py-2 text-[11px] text-slate-300 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                <span>
                  Bars <strong className="text-white">{probeDiag.rawBars}</strong> · Aligned{' '}
                  <strong className="text-white">{probeDiag.alignedButtons}</strong> · Dark{' '}
                  <strong className="text-white">{probeDiag.cardDark}</strong>
                </span>
                <span>
                  SellRows <strong className="text-white">{probeDiag.sellMatchedRows}</strong>
                </span>
              </div>
              {probeDiag.rejectReason && (
                <div className="text-amber-300 truncate">Near-miss: {probeDiag.rejectReason}</div>
              )}
            </div>
          )}

          {(lastCardOcrDebug || lastHudOcrDebug) && (
            <div className="glass-tile font-mono-tabular rounded-xl px-3 py-2 text-[11px] text-slate-400 space-y-1">
              {lastCardOcrDebug && (
                <div className="truncate">
                  <span className="text-slate-500">Card OCR:</span>{' '}
                  <span className={lastCardOcrDebug.cardDiagnostic ? 'text-amber-300' : 'text-emerald-300'}>
                    {lastCardOcrDebug.cardDiagnostic || lastCardOcrDebug.parsedSummary.join(' · ') || 'ok'}
                  </span>{' '}
                  <span className="text-slate-500">
                    ({lastCardOcrDebug.elapsedMs}ms · {lastCardOcrDebug.stage}/{lastCardOcrDebug.mode})
                  </span>
                </div>
              )}
              {lastHudOcrDebug && (
                <div className="truncate">
                  <span className="text-slate-500">HUD OCR:</span>{' '}
                  <span className="text-slate-200">
                    {lastHudOcrDebug.parsedSummary.join(' · ') || 'none'}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={Boolean(exportingBugReport)}
              onClick={onExportBugReport}
              className="glass-tile-ice inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-sky-100 transition-all hover:brightness-110 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingBugReport ? 'Capturing…' : 'Save Bug Report'}
            </button>
            <button
              type="button"
              disabled={Boolean(exportingBugReport)}
              onClick={onCopyDebugLog}
              className="glass-tile inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 transition-all hover:border-sky-300/45 hover:text-sky-200 disabled:opacity-50"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Debug Log
            </button>
          </div>

          {onOpenLogsFolder && (
            <button
              type="button"
              onClick={onOpenLogsFolder}
              className="glass-tile w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-medium text-slate-300 transition-all hover:text-white"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open Logs Folder
            </button>
          )}

          {bugReportNotice && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] font-medium ${
                bugReportNotice.startsWith('Could not') || bugReportNotice.startsWith('Export failed')
                  ? 'glass-tile-amber text-amber-100'
                  : 'glass-tile-emerald text-emerald-100'
              }`}
            >
              {bugReportNotice}
            </div>
          )}
        </section>

        {/* App Updates */}
        <section className="glass-panel rounded-2xl p-4 text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white">App Updates</h3>
            <button
              type="button"
              onClick={onCheckUpdates}
              className="glass-tile inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-sky-300/45 hover:text-sky-200"
            >
              <RefreshCw className={`h-3 w-3 ${updateStatus?.state === 'checking' ? 'animate-spin' : ''}`} />
              Check Updates
            </button>
          </div>
          {updateStatus && (
            <div className="glass-tile font-mono-tabular flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] text-slate-300">
              <span className="truncate">
                {updateStatus.state === 'downloaded'
                  ? `Ready: v${updateStatus.version}`
                  : updateStatus.state === 'downloading'
                  ? `Downloading… ${updateStatus.progress ?? 0}%`
                  : updateStatus.state === 'available'
                  ? `Found v${updateStatus.version} — downloading…`
                  : updateStatus.state === 'up-to-date'
                  ? `Up to date (v${updateStatus.version || '1.0.0'})`
                  : updateStatus.state === 'checking'
                  ? 'Checking GitHub Releases…'
                  : updateStatus.state === 'dev'
                  ? `Dev build (v${updateStatus.version || '1.0.0'})`
                  : updateStatus.message || 'Update check failed'}
              </span>
              {updateStatus.state === 'downloaded' && onInstallUpdate && (
                <button
                  type="button"
                  onClick={onInstallUpdate}
                  className="glass-btn-emerald inline-flex items-center gap-1 shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold"
                >
                  <Download className="h-3 w-3" />
                  Restart
                </button>
              )}
            </div>
          )}
        </section>

        {/* Global Hotkeys */}
        <section className="glass-panel rounded-2xl p-4 text-xs">
          <h3 className="font-display mb-2 text-sm font-bold text-white">Global Hotkeys</h3>
          <div className="divide-y divide-white/[0.07]">
            <div className="flex items-center justify-between py-2 text-slate-300">
              <span>Lock / Click-Through Overlay</span>
              <kbd className="glass-tile font-mono-tabular rounded-lg px-2 py-0.5 font-bold text-sky-200">
                F8
              </kbd>
            </div>
            <div className="flex items-center justify-between py-2 text-slate-300">
              <span>Force Instant Scan</span>
              <kbd className="glass-tile font-mono-tabular rounded-lg px-2 py-0.5 font-bold text-sky-200">
                F9
              </kbd>
            </div>
            <div className="flex items-center justify-between py-2 text-slate-300">
              <span>Toggle Compact HUD / Full Deck</span>
              <kbd className="glass-tile font-mono-tabular rounded-lg px-2 py-0.5 font-bold text-sky-200">
                F10
              </kbd>
            </div>
          </div>
        </section>
      </div>

      {/* Right 7 Columns: Real-Time Detection Feed & Live Debug Trace */}
      <section className="glass-panel col-span-12 lg:col-span-7 lg:sticky lg:top-0 overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.09] bg-white/[0.02] px-4 py-2.5">
          <div className="glass-track flex items-center gap-0.5 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setRightTab('feed')}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                rightTab === 'feed'
                  ? 'glass-thumb-active'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Detection Feed{' '}
              <span className="font-mono-tabular ml-1 text-[11px] text-slate-300">
                {state.detectionLog.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setRightTab('trace')}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                rightTab === 'trace'
                  ? 'glass-thumb-active'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Debug Trace{' '}
              <span className="font-mono-tabular ml-1 text-[11px] text-slate-300">
                {diagEntries.length}
              </span>
            </button>
          </div>

          {rightTab === 'trace' && diagEntries.length > 0 ? (
            <button
              type="button"
              onClick={() => diagLogger.clear()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 transition-colors hover:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          ) : (
            <span className="font-mono-tabular text-xs text-slate-400">
              {rightTab === 'feed' ? `${state.detectionLog.length} events` : 'Live ring buffer'}
            </span>
          )}
        </div>

        {rightTab === 'feed' ? (
          <div className="hud-scroll max-h-[680px] divide-y divide-white/[0.07] overflow-y-auto">
            {state.detectionLog.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                <p className="font-display text-sm font-bold text-slate-300">
                  {streamMetrics
                    ? `Watching ${streamMetrics.monitorLabel} (${streamMetrics.fps.toFixed(0)} FPS) — open any Droid Card or press F9`
                    : 'Waiting for frames — check Target Monitor or press F9 to test'}
                </p>
              </div>
            ) : (
              state.detectionLog.map((ev) => (
                <div key={ev.id} className="px-4 py-2.5 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <span
                      className={`font-medium ${
                        ev.type === 'error' ? 'text-rose-300' : 'text-slate-100'
                      }`}
                    >
                      {ev.summary}
                    </span>
                    <span className="font-mono-tabular shrink-0 text-[11px] text-slate-400">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  {ev.rawLines && ev.rawLines.length > 0 && (
                    <div className="font-mono-tabular mt-1 truncate text-[11px] text-slate-400">
                      {ev.rawLines.join(' · ')}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="hud-scroll max-h-[680px] divide-y divide-white/[0.07] overflow-y-auto">
            {diagEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                <p className="font-display text-sm font-bold text-slate-300">
                  No diagnostic trace entries yet
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Probe transitions, raw OCR bands, HUD sync results, and worker errors will stream here automatically.
                </p>
              </div>
            ) : (
              [...diagEntries].reverse().map((entry) => (
                <div key={entry.id} className="px-4 py-2 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span
                        className={`font-mono-tabular shrink-0 text-[10px] font-bold uppercase ${
                          entry.level === 'error'
                            ? 'text-rose-300'
                            : entry.level === 'warn'
                            ? 'text-amber-300'
                            : 'text-slate-400'
                        }`}
                      >
                        [{entry.category}]
                      </span>
                      <span
                        className={`truncate font-medium ${
                          entry.level === 'error'
                            ? 'text-rose-200'
                            : entry.level === 'warn'
                            ? 'text-amber-200'
                            : 'text-slate-200'
                        }`}
                      >
                        {entry.message}
                      </span>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-[11px] text-slate-400">
                      {new Date(entry.ts).toLocaleTimeString()}
                    </span>
                  </div>
                  {entry.data && (
                    <div className="font-mono-tabular mt-1 break-all text-[11px] text-slate-400">
                      {JSON.stringify(entry.data)}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
};
