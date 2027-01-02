import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Eye, EyeOff, Minus, Radar, ScanSearch, X } from 'lucide-react';
import type { LastScanInfo } from '../App';
import {
  GAME_DATA,
  RARITY_STYLES,
  UPGRADEABLE_VARIANTS,
  VARIANT_RANK,
  VARIANT_STYLES,
} from '../data';
import { useRebirthDerivedState } from '../lib/hudRebirth';
import type { NextRebirthProgress } from '../lib/sellAdvisor';
import { useStreamMetrics } from '../store/telemetryStore';
import type { ScannerConfigPatch, TrackerState } from '../store/useTrackerStore';
import type {
  AdvisorOptions,
  CycleId,
  DroidLocation,
  FriendProfileSnapshot,
  SellVerdict,
  SuperRebirthGoal,
  UndoableNotice,
  UpcomingNeed,
  VariantId,
} from '../types/game';
import type {
  MonitorOption,
  PaddleStatusResult,
  StreamMetricsEvent,
  UpdateStatusEvent,
  VisionInspectionResult,
} from '../types/global';
import type { LastOcrDebugSnapshot } from '../lib/diagnostics';
import { ActionAlertBanner } from './ActionAlertBanner';
import { WindowResizeHandles } from './WindowResizeHandles';
import { DeckSidebar, type DeckTab } from './deck/DeckSidebar';

const CycleFinderModal = lazy(() =>
  import('./deck/CycleFinderModal').then((m) => ({ default: m.CycleFinderModal }))
);
const DroidexView = lazy(() =>
  import('./deck/DroidexView').then((m) => ({ default: m.DroidexView }))
);
const ScourgedexView = lazy(() =>
  import('./deck/ScourgedexView').then((m) => ({ default: m.ScourgedexView }))
);
const FriendsView = lazy(() =>
  import('./deck/FriendsView').then((m) => ({ default: m.FriendsView }))
);
const FusionLabView = lazy(() =>
  import('./deck/FusionLabView').then((m) => ({ default: m.FusionLabView }))
);
const OverviewWorkspace = lazy(() =>
  import('./deck/OverviewWorkspace').then((m) => ({ default: m.OverviewWorkspace }))
);
const RebirthRoadmapView = lazy(() =>
  import('./deck/RebirthRoadmapView').then((m) => ({ default: m.RebirthRoadmapView }))
);
const WatcherStudioView = lazy(() =>
  import('./deck/WatcherStudioView').then((m) => ({ default: m.WatcherStudioView }))
);

export type { DeckTab };

interface CommandDeckProps {
  state: TrackerState;
  appVersion?: string;
  verdicts: Record<string, SellVerdict>;
  nextRbProgress?: NextRebirthProgress;
  upcomingNeeds?: UpcomingNeed[];
  activeTab: DeckTab;
  isScanning: boolean;
  monitors: MonitorOption[];
  lastScanInfo: LastScanInfo | null;
  streamMetrics?: StreamMetricsEvent | null;
  undoNotice: UndoableNotice | null;
  onUndoNotice: () => void;
  onDismissUndo: () => void;
  onDismissAlert?: (id?: string) => void;
  onTabChange: (tab: DeckTab) => void;
  onToggleMode: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onCompleteRebirth: (nextRb: number) => void;
  onUpdateSuperRebirth: (patch: Partial<SuperRebirthGoal>) => void;
  onPerformSuperRebirth: (nextCycleId?: CycleId) => void;
  onAddDroid: (droidId: string, variant: VariantId, location: DroidLocation) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => void;
  onUpdateVariant: (uid: string, variant: VariantId) => void;
  onUpdateLocation: (uid: string, location: DroidLocation) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onToggleDroidex: (droidId: string, variant: VariantId) => void;
  onToggleScourgedex?: (droidId: string) => void;
  onResetScourgedexPrestige?: () => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onScanNow: () => void;
  onTestScreenshot: () => void;
  updateStatus?: UpdateStatusEvent | null;
  onCheckUpdates?: () => void;
  onInstallUpdate?: () => void;
  lastCardOcrDebug?: LastOcrDebugSnapshot | null;
  lastHudOcrDebug?: LastOcrDebugSnapshot | null;
  paddleStatus?: PaddleStatusResult | null;
  visionInspection?: VisionInspectionResult | null;
  inspectingVision?: boolean;
  onInspectVision?: () => void;
  exportingBugReport?: boolean;
  bugReportNotice?: string | null;
  onExportBugReport?: () => void;
  onCopyDebugLog?: () => void;
  onOpenLogsFolder?: () => void;
  onToggleAutoScan: () => void;
  onToggleVisitingMode: () => void;
  onSetScannerConfig: (patch: ScannerConfigPatch) => void;
  onLoadDemo: () => void;
  onClearInventory: () => void;
  onOpenTutorial: () => void;
  onOpenTip: () => void;
  onOpenFeedback?: () => void;
  friendProfiles: Record<string, FriendProfileSnapshot>;
  friendSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  friendSyncError: string | null;
  onUpdateFriendSync: (patch: { enabled?: boolean; displayName?: string }) => void;
  onAddFriend: (code: string, nickname?: string) => boolean;
  onRemoveFriend: (code: string) => void;
  onRefreshFriends: () => void;
  buddyWindowOpen?: boolean;
  onOpenBuddyWindow?: () => void;
  onCloseBuddyWindow?: () => void;
  cloudSyncCode?: string | null;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  cloudSyncError?: string | null;
  cloudLastSyncedAt?: string | null;
  onLinkCloudSync?: (code: string) => void;
  onUnlinkCloudSync?: () => void;
  onPushCloudSync?: () => void;
  onPullCloudSync?: () => void;
}

const ALL_DROIDS = Object.values(GAME_DATA.droids);

const TAB_TITLES: Record<DeckTab, string> = {
  inventory: 'Overview',
  rebirths: 'Rebirth Path',
  droidex: 'Droidex',
  scourgedex: 'Scourgedex',
  fusion: 'Fusion Lab',
  friends: 'Friends',
  scanner: 'Watcher',
};

interface CommandDeckLiveButtonProps {
  autoScanEnabled: boolean;
  onToggleAutoScan: () => void;
  streamMetricsOverride?: StreamMetricsEvent | null;
}

const CommandDeckLiveButton: React.FC<CommandDeckLiveButtonProps> = React.memo(
  ({ autoScanEnabled, onToggleAutoScan, streamMetricsOverride }) => {
    const streamMetrics = useStreamMetrics(streamMetricsOverride);
    return (
      <button
        type="button"
        onClick={onToggleAutoScan}
        title={
          autoScanEnabled
            ? streamMetrics
              ? `${streamMetrics.engine || 'Live'} · ${streamMetrics.fps.toFixed(0)} FPS (${streamMetrics.captureMs.toFixed(1)}ms) — click to pause`
              : 'Watcher Active — click to pause'
            : 'Watcher Paused — click to start'
        }
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
          autoScanEnabled
            ? 'border-white/[0.16] bg-white/[0.08] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:bg-white/[0.14]'
            : 'border-white/[0.09] bg-white/[0.03] text-slate-400 hover:bg-white/[0.08] hover:text-white'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
          }`}
          aria-hidden="true"
        />
        {autoScanEnabled ? (
          <Eye className="h-3.5 w-3.5 text-slate-300" />
        ) : (
          <EyeOff className="h-3.5 w-3.5" />
        )}
        <span>
          {autoScanEnabled
            ? streamMetrics
              ? streamMetrics.screenKind.startsWith('paused_')
                ? 'Auto-Paused'
                : `Live · ${streamMetrics.fps.toFixed(0)} fps`
              : 'Live'
            : 'Paused'}
        </span>
      </button>
    );
  }
);

export const CommandDeck: React.FC<CommandDeckProps> = ({
  state,
  appVersion,
  verdicts,
  nextRbProgress,
  upcomingNeeds: upcomingNeedsProp,
  activeTab,
  isScanning,
  monitors,
  lastScanInfo,
  streamMetrics,
  undoNotice,
  onUndoNotice,
  onDismissUndo,
  onDismissAlert,
  onTabChange,
  onToggleMode,
  onMinimize,
  onClose,
  onChangeCycle,
  onChangeRebirth,
  onCompleteRebirth,
  onUpdateSuperRebirth,
  onPerformSuperRebirth,
  onAddDroid,
  onFulfillRebirthReq,
  onUpdateVariant,
  onUpdateLocation,
  onUpgradeDroid,
  onRemoveDroid,
  onSellAllSafe,
  onToggleDroidex,
  onToggleScourgedex,
  onResetScourgedexPrestige,
  onUpdateAdvisorOptions,
  onScanNow,
  onTestScreenshot,
  updateStatus,
  onCheckUpdates,
  onInstallUpdate,
  lastCardOcrDebug,
  lastHudOcrDebug,
  paddleStatus,
  visionInspection,
  inspectingVision,
  onInspectVision,
  exportingBugReport,
  bugReportNotice,
  onExportBugReport,
  onCopyDebugLog,
  onOpenLogsFolder,
  onToggleAutoScan,
  onToggleVisitingMode,
  onSetScannerConfig,
  onLoadDemo,
  onClearInventory,
  onOpenTutorial,
  onOpenTip,
  onOpenFeedback,
  friendProfiles,
  friendSyncStatus,
  friendSyncError,
  onUpdateFriendSync,
  onAddFriend,
  onRemoveFriend,
  onRefreshFriends,
  buddyWindowOpen,
  onOpenBuddyWindow,
  onCloseBuddyWindow,
  cloudSyncCode,
  cloudSyncStatus,
  cloudSyncError,
  cloudLastSyncedAt,
  onLinkCloudSync,
  onUnlinkCloudSync,
  onPushCloudSync,
  onPullCloudSync,
}) => {
  const [showCycleFinder, setShowCycleFinder] = useState(false);

  const { nextRb, pendingNeeds: remainingNeeds } = useRebirthDerivedState(state, {
    nextRbProgress,
    upcomingNeeds: upcomingNeedsProp,
  });

  const safeToSell = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind === 'SAFE_TO_SELL'),
    [state.inventory, verdicts]
  );

  const safeSellChips = useMemo(
    () => safeToSell.reduce((sum, i) => sum + (verdicts[i.uid]?.estimatedChips ?? 0), 0),
    [safeToSell, verdicts]
  );

  const droidexPct = useMemo(() => {
    let total = 0;
    let collected = 0;
    for (const d of ALL_DROIDS) {
      const isIconic = d.rarity === 'ICONIC';
      total += isIconic ? 1 : UPGRADEABLE_VARIANTS.length + 1;
      const owned = state.droidex[d.id] ?? [];
      collected += isIconic ? (owned.includes('BASE') ? 1 : 0) : owned.length;
    }
    if (total === 0) return 0;
    return Math.round((collected / total) * 100);
  }, [state.droidex]);

  const readyFusionCount = useMemo(() => {
    const eligibleCounts = new Map<string, number>();
    for (const item of state.inventory) {
      if ((VARIANT_RANK[item.variant] ?? 1) >= 1) {
        eligibleCounts.set(item.droidId, (eligibleCounts.get(item.droidId) ?? 0) + 1);
      }
    }
    let count = 0;
    for (const ingredients of Object.values(GAME_DATA.fusionRecipes)) {
      const used = new Map<string, number>();
      const ready = ingredients.every((ing) => {
        const nextUsed = (used.get(ing) ?? 0) + 1;
        if (nextUsed > (eligibleCounts.get(ing) ?? 0)) return false;
        used.set(ing, nextUsed);
        return true;
      });
      if (ready) count++;
    }
    return count;
  }, [state.inventory]);

  const isDesktop = typeof window === 'undefined' || Boolean(window.droidHud?.isDesktop);
  const latestAlert = state.alerts[0];
  const activeTitle = TAB_TITLES[activeTab];

  return (
    <div
      className={`glass-shell relative flex h-full w-full overflow-hidden rounded-[18px] border border-white/[0.14] text-slate-100 ${
        isDesktop ? 'flex-row' : 'flex-col'
      }`}
    >
      {/* Left Navigation Rail (desktop app) or Compact Top Bar (web tracker) */}
      <DeckSidebar
        layout={isDesktop ? 'sidebar' : 'topbar'}
        state={state}
        activeTab={activeTab}
        onTabChange={onTabChange}
        safeToSellCount={safeToSell.length}
        nextRbMet={nextRb.metCount}
        nextRbTotal={nextRb.slots.length}
        droidexPct={droidexPct}
        readyFusionCount={readyFusionCount}
        streamMetrics={streamMetrics}
        onChangeCycle={onChangeCycle}
        onChangeRebirth={onChangeRebirth}
        onOpenCycleFinder={() => setShowCycleFinder(true)}
        onToggleVisitingMode={onToggleVisitingMode}
        onToggleMode={onToggleMode}
        onOpenTutorial={onOpenTutorial}
        onOpenTip={onOpenTip}
        onOpenFeedback={onOpenFeedback}
        onUpdateAdvisorOptions={onUpdateAdvisorOptions}
      />

      {/* Right Main Viewport */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
        {/* Crisp Single-Row Frosted Top Header (desktop app only — web uses compact topbar above) */}
        {isDesktop && (
          <header className="app-drag flex h-13 shrink-0 items-center justify-between gap-4 border-b border-white/[0.09] bg-white/[0.025] px-5 backdrop-blur-md">
            <h1 className="font-display text-[15px] font-bold tracking-tight text-white whitespace-nowrap">
              {activeTitle}
            </h1>

            <div className="app-no-drag flex items-center gap-2 shrink-0">
              <CommandDeckLiveButton
                autoScanEnabled={state.autoScanEnabled}
                onToggleAutoScan={onToggleAutoScan}
                streamMetricsOverride={streamMetrics}
              />

              <button
                type="button"
                onClick={onScanNow}
                title="Scan screen now (F9)"
                className="glass-btn-ice inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-all"
              >
                <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                Scan Now
              </button>

              <div className="ml-1 flex items-center gap-0.5 border-l border-white/[0.1] pl-2">
                <button
                  type="button"
                  onClick={onMinimize}
                  aria-label="Minimize"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </header>
        )}

        {/* Contextual Inline Banners */}
        {state.visitingMode && (
          <div className="mx-5 mt-3 flex items-center justify-between gap-3 rounded-xl glass-tile-amber px-4 py-2 text-xs text-amber-100">
            <span>Visiting Mode — Auto-logging paused</span>
            <button
              type="button"
              onClick={onToggleVisitingMode}
              className="font-semibold text-amber-200 hover:underline whitespace-nowrap"
            >
              Resume
            </button>
          </div>
        )}

        {undoNotice && (
          <ActionAlertBanner
            notice={undoNotice}
            onUndo={onUndoNotice}
            onDismiss={onDismissUndo}
          />
        )}

        {state.sandcrawlerAlerts !== false &&
          latestAlert &&
          Date.now() - latestAlert.timestamp < 30_000 && (
          <div className="mx-5 mt-3 flex items-center justify-between gap-3 rounded-xl glass-tile-amber px-4 py-2 text-xs text-amber-100">
            <div className="flex items-center gap-2 truncate">
              <Radar className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate font-medium">
                Sandcrawler Spawn:{' '}
                <span className={`font-semibold ${VARIANT_STYLES[latestAlert.variant].text}`}>
                  {VARIANT_STYLES[latestAlert.variant].label}
                </span>
                {latestAlert.rarity && (
                  <>
                    {' · '}
                    <span className={`font-semibold ${RARITY_STYLES[latestAlert.rarity].text}`}>
                      {RARITY_STYLES[latestAlert.rarity].label}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {latestAlert.isNeeded && (
                <span className="font-mono-tabular text-xs font-bold text-emerald-300">
                  NEEDED FOR PATH
                </span>
              )}
              {onDismissAlert && (
                <button
                  type="button"
                  onClick={() => onDismissAlert(latestAlert.id)}
                  aria-label="Dismiss Sandcrawler alert"
                  className="rounded p-0.5 text-amber-200/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Scrollable Workspace Content */}
        <main className={`hud-scroll min-h-0 flex-1 overflow-y-auto ${isDesktop ? 'px-5 py-5' : 'px-3 sm:px-4 pt-4 pb-20 md:pb-4'}`}>
          <div className={`mx-auto ${isDesktop ? 'max-w-[1360px]' : 'max-w-[1600px]'}`}>
            <Suspense
              fallback={
                <div className="flex min-h-[240px] items-center justify-center text-xs text-slate-400">
                  Loading view…
                </div>
              }
            >
              {activeTab === 'inventory' && (
                <OverviewWorkspace
                  state={state}
                  verdicts={verdicts}
                  nextRb={nextRb}
                  remainingNeeds={remainingNeeds}
                  safeToSell={safeToSell}
                  safeSellChips={safeSellChips}
                  onCompleteRebirth={onCompleteRebirth}
                  onFulfillRebirthReq={onFulfillRebirthReq}
                  onAddDroid={onAddDroid}
                  onUpdateVariant={onUpdateVariant}
                  onUpdateLocation={onUpdateLocation}
                  onUpgradeDroid={onUpgradeDroid}
                  onRemoveDroid={onRemoveDroid}
                  onSellAllSafe={onSellAllSafe}
                  onUpdateAdvisorOptions={onUpdateAdvisorOptions}
                  onLoadDemo={onLoadDemo}
                  onClearInventory={onClearInventory}
                />
              )}

              {activeTab === 'rebirths' && (
                <RebirthRoadmapView
                  state={state}
                  remainingNeeds={remainingNeeds}
                  onChangeCycle={onChangeCycle}
                  onChangeRebirth={onChangeRebirth}
                  onFulfillRebirthReq={onFulfillRebirthReq}
                  onAddDroid={onAddDroid}
                  onUpdateVariant={onUpdateVariant}
                  onRemoveDroid={onRemoveDroid}
                  onUpdateSuperRebirth={onUpdateSuperRebirth}
                  onPerformSuperRebirth={onPerformSuperRebirth}
                  onOpenCycleFinder={() => setShowCycleFinder(true)}
                />
              )}

              {activeTab === 'droidex' && (
                <DroidexView state={state} onToggleDroidex={onToggleDroidex} />
              )}

              {activeTab === 'scourgedex' && (
                <ScourgedexView
                  state={state}
                  onToggleScourgedex={onToggleScourgedex}
                  onResetScourgedexPrestige={onResetScourgedexPrestige}
                />
              )}

              {activeTab === 'fusion' && <FusionLabView state={state} />}

              {activeTab === 'friends' && (
                <FriendsView
                  state={state}
                  friendProfiles={friendProfiles}
                  syncStatus={friendSyncStatus}
                  syncError={friendSyncError}
                  onUpdateFriendSync={onUpdateFriendSync}
                  onAddFriend={onAddFriend}
                  onRemoveFriend={onRemoveFriend}
                  onRefreshFriends={onRefreshFriends}
                  buddyWindowOpen={buddyWindowOpen}
                  onOpenBuddyWindow={onOpenBuddyWindow}
                  onCloseBuddyWindow={onCloseBuddyWindow}
                  cloudSyncCode={cloudSyncCode}
                  cloudSyncStatus={cloudSyncStatus}
                  cloudSyncError={cloudSyncError}
                  cloudLastSyncedAt={cloudLastSyncedAt}
                  onLinkCloudSync={onLinkCloudSync}
                  onUnlinkCloudSync={onUnlinkCloudSync}
                  onPushCloudSync={onPushCloudSync}
                  onPullCloudSync={onPullCloudSync}
                />
              )}

              {isDesktop && activeTab === 'scanner' && (
                <WatcherStudioView
                  state={state}
                  appVersion={appVersion}
                  monitors={monitors}
                  lastScanInfo={lastScanInfo}
                  streamMetrics={streamMetrics}
                  updateStatus={updateStatus}
                  onScanNow={onScanNow}
                  onTestScreenshot={onTestScreenshot}
                  onCheckUpdates={onCheckUpdates}
                  onInstallUpdate={onInstallUpdate}
                  lastCardOcrDebug={lastCardOcrDebug}
                  lastHudOcrDebug={lastHudOcrDebug}
                  paddleStatus={paddleStatus}
                  visionInspection={visionInspection}
                  inspectingVision={inspectingVision}
                  onInspectVision={onInspectVision}
                  exportingBugReport={exportingBugReport}
                  bugReportNotice={bugReportNotice}
                  onExportBugReport={onExportBugReport}
                  onCopyDebugLog={onCopyDebugLog}
                  onOpenLogsFolder={onOpenLogsFolder}
                  onSetScannerConfig={onSetScannerConfig}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Gonk-Style Discover My Path Modal */}
      {showCycleFinder && (
        <Suspense fallback={null}>
          <CycleFinderModal
            currentCycleId={state.cycleId}
            currentRebirth={state.currentRebirth}
            onSelectCycle={(cycleId, rb) => {
              onChangeCycle(cycleId);
              if (typeof rb === 'number') onChangeRebirth(rb);
            }}
            onClose={() => setShowCycleFinder(false)}
          />
        </Suspense>
      )}
      {typeof window !== 'undefined' && Boolean(window.droidHud?.isDesktop) && (
        <WindowResizeHandles
          minWidth={780}
          maxWidth={3840}
          minHeight={520}
          maxHeight={2160}
          label="Full Deck"
          onResize={(w, h, finalize, x, y) => void window.droidHud?.resizeHud?.(w, h, finalize, x, y)}
        />
      )}
    </div>
  );
};
