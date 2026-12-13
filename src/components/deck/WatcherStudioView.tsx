import React from 'react';
import { FileImage, ScanSearch } from 'lucide-react';
import type { LastScanInfo } from '../../App';
import type { TrackerState } from '../../store/useTrackerStore';
import type { CalibrationSummary, MonitorOption, StreamMetricsEvent } from '../../types/global';
import { ToggleSwitch } from '../Badges';

interface WatcherStudioViewProps {
  state: TrackerState;
  monitors: MonitorOption[];
  hasGeminiKey: boolean;
  lastScanInfo: LastScanInfo | null;
  streamMetrics: StreamMetricsEvent | null;
  calibrationSummary: CalibrationSummary;
  calibratingAnchor: string | null;
  onScanNow: () => void;
  onTestScreenshot: () => void;
  onCalibrateAnchor: (anchor: 'droid_card' | 'sell_modal' | 'droid_sold') => void;
  onResetCalibration: () => void;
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
  onScanNow,
  onTestScreenshot,
  onCalibrateAnchor,
  onResetCalibration,
  onSetScannerConfig,
}) => {
  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* Left 5 Columns: Engine Controls & Calibration */}
      <div className="col-span-12 lg:col-span-5 space-y-4">
        <section className="carbon-panel rounded-xl p-4 space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-base font-bold text-white">Watcher</h2>
            <span
              className={`text-xs font-semibold ${
                window.droidHud?.isElectron ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {window.droidHud?.isElectron ? 'Ready' : 'Preview'}
            </span>
          </div>

          {/* Real Live Stream Readout */}
          {streamMetrics ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0E1015] px-3 py-2 text-xs">
              <span className="font-mono-tabular text-zinc-300">
                <strong className="text-white">{streamMetrics.engine || 'Native'}</strong> ·{' '}
                {streamMetrics.width}×{streamMetrics.height} · {streamMetrics.hudScale.toFixed(2)}x
              </span>
              <span className="font-mono-tabular font-semibold text-emerald-400">
                {streamMetrics.fps.toFixed(0)} FPS · {streamMetrics.captureMs.toFixed(1)}ms ·{' '}
                <span className="text-amber-300">{streamMetrics.screenKind}</span>
              </span>
            </div>
          ) : (
            lastScanInfo && (
              <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#0E1015] px-3 py-2 text-xs text-zinc-300">
                <span className="truncate">
                  Display: <strong className="text-white">{lastScanInfo.monitorLabel}</strong>
                </span>
                <span className="font-mono-tabular shrink-0 font-semibold text-amber-300">
                  {lastScanInfo.screenKind} · {lastScanInfo.elapsedMs}ms
                </span>
              </div>
            )
          )}

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onScanNow}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-[#090A0D] transition-colors hover:bg-amber-400"
            >
              <ScanSearch className="h-4 w-4" />
              Scan Screen (F9)
            </button>
            <button
              type="button"
              onClick={onTestScreenshot}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.10] bg-[#0E1015] px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-amber-400/50 hover:text-amber-300"
            >
              <FileImage className="h-4 w-4" />
              Test Image
            </button>
          </div>

          {/* Core Selects */}
          <div className="space-y-3 border-t border-white/[0.075] pt-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-zinc-300">Capture Engine</span>
              <select
                value={state.captureEngine}
                onChange={(e) =>
                  onSetScannerConfig({ captureEngine: e.target.value as 'wgc' | 'native' })
                }
                className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400/70"
              >
                <option value="wgc">WGC GPU Capture (DX12 Best)</option>
                <option value="native">Windows Native (No Border)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-zinc-300">Target Monitor</span>
              <select
                value={state.selectedMonitor}
                onChange={(e) =>
                  onSetScannerConfig({ selectedMonitor: Number(e.target.value) })
                }
                className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400/70"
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
              <span className="font-medium text-zinc-300">Stream Rate</span>
              <select
                value={state.streamFps}
                onChange={(e) =>
                  onSetScannerConfig({
                    streamFps: Number(e.target.value) as 60 | 30 | 15 | 0,
                  })
                }
                className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400/70"
              >
                <option value={60}>60 FPS Turbo (WGC)</option>
                <option value={30}>30 FPS Live Push (Recommended)</option>
                <option value={15}>15 FPS Eco Stream</option>
                <option value={0}>Manual Only (F9)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-zinc-300">
                Overlay Opacity{' '}
                <span className="font-mono-tabular text-zinc-500">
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
                className="w-36 accent-amber-500"
              />
            </div>
          </div>

          {/* Automation Toggles */}
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.075] pt-2">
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

        {/* Live 10-Frame Calibration */}
        <section className="carbon-panel rounded-xl p-4 text-xs space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white">Calibration</h3>
            {Object.keys(calibrationSummary).length > 0 && (
              <button
                type="button"
                onClick={onResetCalibration}
                className="text-[11px] font-semibold text-zinc-400 transition-colors hover:text-rose-400"
              >
                Reset
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-500">
            Open a card or sell modal, then click to capture.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={Boolean(calibratingAnchor)}
              onClick={() => onCalibrateAnchor('droid_card')}
              className="rounded-lg border border-white/[0.10] bg-[#0E1015] px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
            >
              {calibratingAnchor === 'droid_card' ? 'Sampling…' : 'Calibrate Card'}
            </button>
            <button
              type="button"
              disabled={Boolean(calibratingAnchor)}
              onClick={() => onCalibrateAnchor('sell_modal')}
              className="rounded-lg border border-white/[0.10] bg-[#0E1015] px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
            >
              {calibratingAnchor === 'sell_modal' ? 'Sampling…' : 'Calibrate Sell'}
            </button>
          </div>
          {Object.keys(calibrationSummary).length > 0 && (
            <div className="font-mono-tabular rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-[11px] text-emerald-300">
              {Object.entries(calibrationSummary)
                .map(([res, anchors]) => `${res}: ${anchors.join(', ')}`)
                .join(' · ')}
            </div>
          )}
        </section>

        {/* Global Hotkeys */}
        <section className="carbon-panel rounded-xl p-4 text-xs">
          <h3 className="font-display mb-2 text-sm font-bold text-white">Global Hotkeys</h3>
          <div className="divide-y divide-white/[0.06]">
            <div className="flex items-center justify-between py-2 text-zinc-300">
              <span>Lock / Click-Through Overlay</span>
              <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#090A0D] px-2 py-0.5 font-bold text-amber-300">
                F8
              </kbd>
            </div>
            <div className="flex items-center justify-between py-2 text-zinc-300">
              <span>Force Instant Scan</span>
              <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#090A0D] px-2 py-0.5 font-bold text-amber-300">
                F9
              </kbd>
            </div>
            <div className="flex items-center justify-between py-2 text-zinc-300">
              <span>Toggle Compact HUD / Full Deck</span>
              <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#090A0D] px-2 py-0.5 font-bold text-amber-300">
                F10
              </kbd>
            </div>
          </div>
        </section>
      </div>

      {/* Right 7 Columns: Real-Time Detection Feed */}
      <section className="carbon-panel col-span-12 lg:col-span-7 overflow-hidden rounded-xl">
        <div className="flex items-baseline justify-between border-b border-white/[0.075] bg-[#10131A] px-4 py-3">
          <h2 className="font-display text-sm font-bold text-white">Detection Feed</h2>
          <span className="font-mono-tabular text-xs text-zinc-500">
            {state.detectionLog.length} events
          </span>
        </div>

        <div className="hud-scroll max-h-[620px] divide-y divide-white/[0.055] overflow-y-auto">
          {state.detectionLog.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
              <p className="font-display text-sm font-bold text-zinc-300">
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
                      ev.type === 'error' ? 'text-rose-400' : 'text-zinc-100'
                    }`}
                  >
                    {ev.summary}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[11px] text-zinc-500">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {ev.rawLines && ev.rawLines.length > 0 && (
                  <div className="font-mono-tabular mt-1 truncate text-[11px] text-zinc-500">
                    {ev.rawLines.join(' · ')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
