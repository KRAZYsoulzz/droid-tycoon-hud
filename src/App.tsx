import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandDeck, type DeckTab } from './components/CommandDeck';
import { CompactHud } from './components/CompactHud';
import { MiniHud } from './components/MiniHud';
import { TopBarHud } from './components/TopBarHud';
import { FeedbackModal } from './components/FeedbackModal';
import {
  CHANGELOG_SEEN_KEY,
  CURRENT_CHANGELOG_VERSION,
  ChangelogModal,
} from './components/ChangelogModal';
import { RebirthSellModal, type RebirthSellNotice } from './components/RebirthSellModal';
import { TipCreatorModal } from './components/TipCreatorModal';
import { TutorialModal } from './components/TutorialModal';
import {
  GAME_DATA,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatKyberStatusLabel,
  getNextVariant,
  getPreviousVariant,
  getVariantLabel,
  normalizeKyberColor,
  parseCompactNumber,
} from './data';
import { parseScannerFrame, type OcrScanOutput } from './lib/ocrParser';
import {
  canReachRequirement,
  copyMeetsRequirement,
  copyStrengthRank,
  evaluateInventory,
  evaluateScannedCardVerdict,
  getDroidNeedTimeline,
  getFusionCoveredBaseIds,
  getNewlySafeToSellAfterRebirth,
  getNextRebirthProgress,
  getUpcomingNeeds,
  isIconicDroidId,
} from './lib/sellAdvisor';
import {
  createInitialSellMachineState,
  onDroidCardResolved,
  onInputSignal,
  onModalTransition,
  verifyUpgradeOutcome,
  type SellMachineAction,
  type SellMachineState,
} from './lib/sellStateMachine';
import {
  createInitialTradeFusionState,
  onFusionModalFrame,
  onTradeModalFrame,
  pruneExpiredTradeFusion,
  type TradeFusionMachineState,
} from './lib/tradeFusionStateMachine';
import { WgcLiveWatcher } from './lib/wgcWatcher';
import {
  buildMyFriendSnapshot,
  fetchFriendProfiles,
  findFriendsNeedingDroid,
  pushMyFriendSnapshot,
  subscribeFriendProfiles,
} from './lib/friendSync';
import { getHudRebirthRequiredFrames, parseTextFirstFrame } from './lib/textFirstParser';
import {
  diagLogger,
  formatDiagnosticSummaryText,
  recordDiag,
  type BugReportBundle,
  type LastOcrDebugSnapshot,
  type LiveProbeSnapshot,
} from './lib/diagnostics';
import { useTrackerStore } from './store/useTrackerStore';
import type { CycleId, DroidLocation, FriendProfileSnapshot, KyberColor, OwnedDroid, UndoableNotice, VariantId } from './types/game';
import type {
  CalibrationSummary,
  CardToastFlash,
  PaddleStatusResult,
  ScannerPushEvent,
  StreamMetricsEvent,
  UpdateStatusEvent,
  VisionInspectionResult,
} from './types/global';

function getInitialMode(): 'hud' | 'mini' | 'bar' | 'deck' {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'deck') return 'deck';
    if (params.get('mode') === 'mini') return 'mini';
    if (params.get('mode') === 'bar') return 'bar';
    // In browser preview (outside Electron), default to full Command Deck on wide viewports
    if (!window.droidHud?.isElectron && window.innerWidth >= 900) return 'deck';
  }
  return 'hud';
}

export interface LastScanInfo {
  monitorLabel: string;
  screenKind: string;
  elapsedMs: number;
  at: number;
}

export function App() {
  const {
    state,
    hydratedFromElectron,
    setCycleId,
    setCurrentRebirth,
    addDroid,
    addDroidFromScan,
    applyFusion,
    applyTrade,
    revertInventoryDelta,
    updateDroidVariant,
    stepUpgradeDroid,
    updateDroidLocation,
    removeDroid,
    restoreDroid,
    restoreDroids,
    promoteDroidByNameAndVariant,
    toggleDroidexVariant,
    syncScourgedexPage,
    syncDroidexPage,
    updateAdvisorOptions,
    updateTelemetry,
    pushAlert,
    dismissAlert,
    pushDetection,
    fulfillRebirthReq,
    setScannerConfig,
    updateSuperRebirth,
    performSuperRebirth,
    updateFriendSync,
    addFriendLink,
    removeFriendLink,
    loadDemoBase,
    clearInventory,
  } = useTrackerStore();

  const [mode, setMode] = useState<'hud' | 'mini' | 'bar' | 'deck'>(getInitialMode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [deckTab, setDeckTab] = useState<DeckTab>('inventory');
  const [isClickThrough, setIsClickThrough] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [monitors, setMonitors] = useState<Array<{ index: number; label: string }>>([]);
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [lastScanInfo, setLastScanInfo] = useState<LastScanInfo | null>(null);
  const [streamMetrics, setStreamMetrics] = useState<StreamMetricsEvent | null>(null);
  const [calibrationSummary, setCalibrationSummary] = useState<CalibrationSummary>({});
  const [calibratingAnchor, setCalibratingAnchor] = useState<string | null>(null);
  const [syncingHudLayout, setSyncingHudLayout] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusEvent | null>(null);
  const [undoNotice, setUndoNotice] = useState<UndoableNotice | null>(null);
  const [lastCardOcrDebug, setLastCardOcrDebug] = useState<LastOcrDebugSnapshot | null>(null);
  const [lastHudOcrDebug, setLastHudOcrDebug] = useState<LastOcrDebugSnapshot | null>(null);
  const [exportingBugReport, setExportingBugReport] = useState(false);
  const [bugReportNotice, setBugReportNotice] = useState<string | null>(null);
  const [paddleStatus, setPaddleStatus] = useState<PaddleStatusResult | null>(null);
  const [visionInspection, setVisionInspection] = useState<VisionInspectionResult | null>(null);
  const [inspectingVision, setInspectingVision] = useState(false);
  const [activeCardToast, setActiveCardToast] = useState<{
    droidId: string;
    variant: VariantId;
    kyberColor?: KyberColor;
    isIconic?: boolean;
  } | null>(null);
  const hideCardToastTimerRef = useRef<number | null>(null);
  const clearHideCardToastTimer = useCallback(() => {
    if (hideCardToastTimerRef.current !== null) {
      window.clearTimeout(hideCardToastTimerRef.current);
      hideCardToastTimerRef.current = null;
    }
  }, []);
  const [appVersion, setAppVersion] = useState<string | undefined>(undefined);
  const [friendProfiles, setFriendProfiles] = useState<Record<string, FriendProfileSnapshot>>({});
  const [friendSyncStatus, setFriendSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [friendSyncError, setFriendSyncError] = useState<string | null>(null);
  const lastFriendPushRef = useRef<string>('');
  const friendSyncCodesKey = useMemo(
    () => state.friendSync.friends.map((f) => f.code).sort().join(','),
    [state.friendSync.friends]
  );
  const [flashToast, setFlashToast] = useState<CardToastFlash | null>(null);
  const lastRebirthReadyRef = useRef<number | null>(null);
  const lastFlashNoticeTsRef = useRef<number | null>(null);
  const toastVisibleRef = useRef(false);
  const lastToastKeyRef = useRef<string>('');
  const [showTipModal, setShowTipModal] = useState(false);
  const [buddyWindowOpen, setBuddyWindowOpen] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [rebirthSellNotice, setRebirthSellNotice] = useState<RebirthSellNotice | null>(null);
  const lastRbAdvanceAtRef = useRef<number>(0);
  const prevRbTrackerRef = useRef<{ cycleId: CycleId; rb: number; ready: boolean }>({
    cycleId: state.cycleId,
    rb: state.currentRebirth,
    ready: false,
  });
  const [showTutorialModal, setShowTutorialModal] = useState(() => {
    try {
      return localStorage.getItem('droid_hud_tutorial_seen_v1') !== '1';
    } catch {
      return false;
    }
  });
  const [showChangelogModal, setShowChangelogModal] = useState(() => {
    try {
      return localStorage.getItem(CHANGELOG_SEEN_KEY) !== CURRENT_CHANGELOG_VERSION;
    } catch {
      return false;
    }
  });

  const handleCloseTutorial = useCallback(() => {
    setShowTutorialModal(false);
    try {
      localStorage.setItem('droid_hud_tutorial_seen_v1', '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleCloseChangelog = useCallback(() => {
    setShowChangelogModal(false);
    try {
      localStorage.setItem(CHANGELOG_SEEN_KEY, CURRENT_CHANGELOG_VERSION);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    return () => {
      if (hideCardToastTimerRef.current !== null) {
        window.clearTimeout(hideCardToastTimerRef.current);
        hideCardToastTimerRef.current = null;
      }
    };
  }, []);

  const sellMachineRef = useRef<SellMachineState>(createInitialSellMachineState());
  const tradeFusionMachineRef = useRef<TradeFusionMachineState>(createInitialTradeFusionState());
  const wgcWatcherRef = useRef<WgcLiveWatcher | null>(null);
  const lastCardKeyRef = useRef<string | null>(null);
  const lastForceCopyHashRef = useRef<string | null>(null);
  const pendingCardAddRef = useRef<{ key: string; count: number; ts: number } | null>(null);
  const recentCardVariantRef = useRef<{ droidId: string; variant: VariantId; ts: number } | null>(null);
  const openCardLockedVariantRef = useRef<{ droidId: string; variant: VariantId } | null>(null);
  const lastRebirthKeyRef = useRef<string | null>(null);
  const lastSuperKeyRef = useRef<string | null>(null);
  const pendingHudRbRef = useRef<{ value: number; count: number; ts: number; lastAt: number } | null>(null);
  const pendingModalRbRef = useRef<{ value: number; count: number; ts: number } | null>(null);
  const rbPeakCreditsRef = useRef<{ rb: number; peak: number } | null>(null);
  const pendingCurrencyRef = useRef<
    Partial<
      Record<
        'creditsText' | 'upgradeChipsText' | 'novaCrystalsText' | 'kyberCrystalsText',
        { value: string; count: number }
      >
    >
  >({});
  const pendingUpgradeRef = useRef<{
    droidId: string;
    fromVariant: VariantId;
    toVariant: VariantId;
    chipCost: number | null;
    preChips: number | null;
    closedAt: number | null;
    fallbackTimerId?: number;
  } | null>(null);
  const lastUpgradeLogKeyRef = useRef<string | null>(null);
  const scourgedexSessionRef = useRef<Map<string, boolean>>(new Map());
  const lastScourgedexCountRef = useRef<number | null>(null);
  const lastScourgedexLogKeyRef = useRef<string | null>(null);
  const lastDroidexLogKeyRef = useRef<string | null>(null);
  const recentlyRemovedScourgeRef = useRef<Map<string, number>>(new Map());
  const pendingTurnInRef = useRef<{ droidId: string; variant: VariantId | null; ts: number } | null>(null);
  const scanInFlightRef = useRef(false);
  const decisionInFlightRef = useRef(false);
  const lastDecisionHashRef = useRef<string | null>(null);
  const lastNativeDeepHashRef = useRef<string | null>(null);
  const loggedFirstHudLockRef = useRef(false);
  const lastOcrDebugRef = useRef<LastOcrDebugSnapshot | null>(null);
  const lastCardFailNoticeAtRef = useRef(0);
  const lastCloseCardAtRef = useRef(0);

  // Capture uncaught renderer errors & unhandled promise rejections into the diagnostic trace
  useEffect(() => {
    const onErr = (ev: ErrorEvent) => {
      recordDiag('error', 'runtime', ev.message || 'Uncaught window error', {
        source: ev.filename,
        line: ev.lineno,
        col: ev.colno,
      });
    };
    const onRej = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? 'Unknown rejection');
      recordDiag('error', 'runtime', `Unhandled rejection: ${reason}`);
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    };
  }, []);

  // Ensure Windows Graphics Capture tracks always release cleanly before Chromium unloads
  useEffect(() => {
    const stopWatcher = () => {
      wgcWatcherRef.current?.stop();
    };
    window.addEventListener('beforeunload', stopWatcher);
    window.addEventListener('pagehide', stopWatcher);
    return () => {
      window.removeEventListener('beforeunload', stopWatcher);
      window.removeEventListener('pagehide', stopWatcher);
    };
  }, []);

  // Clear pending upgrade verification timer on unmount
  useEffect(() => {
    return () => {
      if (pendingUpgradeRef.current?.fallbackTimerId) {
        window.clearTimeout(pendingUpgradeRef.current.fallbackTimerId);
      }
    };
  }, []);

  // Auto-dismiss bug report status notice
  useEffect(() => {
    if (!bugReportNotice) return;
    const timer = setTimeout(() => setBugReportNotice(null), 6500);
    return () => clearTimeout(timer);
  }, [bugReportNotice]);

  // Auto-dismiss undo notice (4.5s for normal actions, 8s for bulk clear / trade / fusion)
  useEffect(() => {
    if (!undoNotice) return;
    const ms =
      undoNotice.kind === 'removed_bulk' ||
      undoNotice.kind === 'fusion' ||
      undoNotice.kind === 'trade'
        ? 8_000
        : 4_500;
    const timer = setTimeout(() => setUndoNotice(null), ms);
    return () => clearTimeout(timer);
  }, [undoNotice]);

  const verdicts = useMemo(
    () =>
      evaluateInventory(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions,
        state.superRebirth
      ),
    [state.inventory, state.cycleId, state.currentRebirth, state.advisorOptions, state.superRebirth]
  );

  const upcomingNeeds = useMemo(
    () =>
      getUpcomingNeeds(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions.lookaheadScope,
        state.advisorOptions.targetRebirth
      ),
    [
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth,
    ]
  );

  const handleToggleMode = useCallback(() => {
    const prev = modeRef.current;
    const next: 'hud' | 'mini' | 'bar' | 'deck' =
      prev === 'hud' ? 'mini' : prev === 'mini' ? 'bar' : prev === 'bar' ? 'deck' : 'hud';
    modeRef.current = next;
    setMode(next);
    window.droidHud?.setMode(next);
  }, []);

  useEffect(() => {
    window.droidHud?.setOpacity?.(mode === 'deck' ? 1 : state.overlayOpacity);
  }, [mode, state.overlayOpacity, isClickThrough]);

  const handleToggleClickThrough = useCallback(() => {
    setIsClickThrough((prev) => {
      const next = !prev;
      window.droidHud?.setClickThrough(next);
      return next;
    });
  }, []);

  // Clear pending OCR rebirth streaks whenever RB changes manually or from Rebirth screen
  useEffect(() => {
    pendingHudRbRef.current = null;
    pendingModalRbRef.current = null;
  }, [state.currentRebirth]);

  const findBestSellMatch = useCallback(
    (droidId: string, variant: VariantId | null): OwnedDroid | undefined => {
      if (variant) {
        return state.inventory.find((i) => i.droidId === droidId && i.variant === variant);
      }
      const sameDroid = state.inventory.filter((i) => i.droidId === droidId);
      if (sameDroid.length <= 1) return sameDroid[0];
      return [...sameDroid].sort((a, b) => {
        const aSafe = verdicts[a.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
        const bSafe = verdicts[b.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
        if (aSafe !== bSafe) return aSafe - bSafe;
        return (VARIANT_RANK[a.variant] ?? 1) - (VARIANT_RANK[b.variant] ?? 1);
      })[0];
    },
    [state.inventory, verdicts]
  );

  const executeSellAction = useCallback(
    (action: SellMachineAction) => {
      if (action.type === 'none') return;

      if (action.type === 'armed') {
        pushDetection({
          type: 'sell_modal',
          summary: action.droidId
            ? `Sell armed (${action.source}): ${action.droidId}${action.variant ? ` [${action.variant}]` : ''}`
            : `Sell armed (${action.source}) — resolving active droid`,
        });
        return;
      }

      if (action.type === 'cancelled') {
        pushDetection({
          type: 'sell_modal',
          summary: action.droidId
            ? `Sell cancelled (${action.source}): kept ${action.droidId}`
            : `Sell cancelled (${action.source})`,
        });
        return;
      }

      if (action.type === 'awaiting_card_for_sell') {
        pushDetection({
          type: 'sell_modal',
          summary: `Fast sell detected (${action.source}) — awaiting card OCR backfill`,
        });
        return;
      }

      if (action.type === 'commit_sell' || action.type === 'skip_add_and_commit_sell') {
        setActiveCardToast(null);
        if (!state.autoRemoveSold) return;
        const match = findBestSellMatch(action.droidId, action.variant);
        lastCardKeyRef.current = null;
        if (match) {
          removeDroid(match.uid);
          recordDiag('info', 'sell', `Committed sale (${action.source}): ${match.droidId} [${match.variant}]`);
          setUndoNotice({
            id: `${Date.now()}`,
            kind: 'removed',
            titleLabel: 'Sold & Removed',
            source: 'scan',
            message: `Sold & removed ${match.droidId} (${VARIANT_STYLES[match.variant].label})`,
            droidId: match.droidId,
            variant: match.variant,
            removedItem: match,
            timestamp: Date.now(),
          });
          pushDetection({
            type: 'sell_modal',
            summary: `Sold & Removed (${action.source}): ${match.droidId} [${match.variant}]`,
          });
        } else {
          const otherCopies = state.inventory.filter((i) => i.droidId === action.droidId);
          if (otherCopies.length > 0) {
            const ownedLabels = otherCopies
              .map((i) => VARIANT_STYLES[i.variant]?.label ?? i.variant)
              .join(', ');
            setFlashToast({
              id: Date.now(),
              kind: 'removed',
              title: `Sold ${action.droidId} (not matched)`,
              subtitle: `Kept ${ownedLabels} copy in log`,
            });
            pushDetection({
              type: 'sell_modal',
              summary: `Sold (${action.source}): ${action.droidId}${action.variant ? ` [${action.variant}]` : ''} — kept ${ownedLabels} in log`,
            });
          } else {
            pushDetection({
              type: 'sell_modal',
              summary: `Sold (${action.source}): ${action.droidId}${action.variant ? ` [${action.variant}]` : ''} (not in base log)`,
            });
          }
        }
      }
    },
    [findBestSellMatch, pushDetection, removeDroid, state.autoRemoveSold, state.inventory]
  );

  const handleUndoNotice = useCallback(() => {
    if (!undoNotice) return;
    if (undoNotice.kind === 'removed' && undoNotice.removedItem) {
      restoreDroid(undoNotice.removedItem);
    } else if (undoNotice.kind === 'removed_bulk' && undoNotice.removedItems) {
      restoreDroids(undoNotice.removedItems);
    } else if (undoNotice.kind === 'added' && undoNotice.droidId && undoNotice.variant) {
      const match = state.inventory.find(
        (i) => i.droidId === undoNotice.droidId && i.variant === undoNotice.variant
      );
      if (match) removeDroid(match.uid);
    } else if (undoNotice.kind === 'upgraded' && undoNotice.prevVariant && undoNotice.droidId && undoNotice.variant) {
      const match = state.inventory.find(
        (i) => i.droidId === undoNotice.droidId && i.variant === undoNotice.variant
      );
      if (match) updateDroidVariant(match.uid, undoNotice.prevVariant, 'manual');
    } else if (undoNotice.kind === 'fusion' || undoNotice.kind === 'trade') {
      revertInventoryDelta(
        (undoNotice.addedItems ?? []).map((i) => i.uid),
        undoNotice.removedItems ?? []
      );
    } else if (undoNotice.kind === 'rebirth' && typeof undoNotice.prevRebirth === 'number') {
      setCurrentRebirth(undoNotice.prevRebirth);
    }
    setUndoNotice(null);
  }, [undoNotice, restoreDroid, restoreDroids, revertInventoryDelta, state.inventory, removeDroid, updateDroidVariant, setCurrentRebirth]);

  const handleRemoveWithUndo = useCallback(
    (uid: string) => {
      const item = state.inventory.find((i) => i.uid === uid);
      removeDroid(uid);
      if (item) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed',
          titleLabel: 'Removed from Base',
          source: 'manual',
          message: `Removed ${item.droidId} (${VARIANT_STYLES[item.variant].label})`,
          droidId: item.droidId,
          variant: item.variant,
          removedItem: item,
          timestamp: Date.now(),
        });
      }
    },
    [state.inventory, removeDroid]
  );

  const handleAddDroidWithNotice = useCallback(
    (droidId: string, variant: VariantId, location: DroidLocation = 'work') => {
      addDroid(droidId, variant, location, 'manual');
      setUndoNotice({
        id: `${Date.now()}`,
        kind: 'added',
        titleLabel: 'Added to Base',
        source: 'manual',
        message: `Added ${droidId} (${VARIANT_STYLES[variant].label})`,
        droidId,
        variant,
        timestamp: Date.now(),
      });
    },
    [addDroid]
  );

  const handleUpgradeDroidWithNotice = useCallback(
    (uid: string) => {
      const item = state.inventory.find((i) => i.uid === uid);
      if (!item) return;
      const nextVar = getNextVariant(item.variant);
      if (!nextVar) return;
      stepUpgradeDroid(uid);
      setUndoNotice({
        id: `${Date.now()}`,
        kind: 'upgraded',
        titleLabel: 'Tier Upgraded',
        source: 'manual',
        message: `Upgraded ${item.droidId} (${VARIANT_STYLES[item.variant].label} → ${VARIANT_STYLES[nextVar].label})`,
        droidId: item.droidId,
        variant: nextVar,
        prevVariant: item.variant,
        timestamp: Date.now(),
      });
    },
    [state.inventory, stepUpgradeDroid]
  );

  const handleUpdateVariantWithNotice = useCallback(
    (uid: string, nextVariant: VariantId) => {
      const item = state.inventory.find((i) => i.uid === uid);
      updateDroidVariant(uid, nextVariant, 'manual');
      if (item && item.variant !== nextVariant) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'upgraded',
          titleLabel: 'Tier Updated',
          source: 'manual',
          message: `Updated ${item.droidId} (${VARIANT_STYLES[item.variant].label} → ${VARIANT_STYLES[nextVariant].label})`,
          droidId: item.droidId,
          variant: nextVariant,
          prevVariant: item.variant,
          timestamp: Date.now(),
        });
      }
    },
    [state.inventory, updateDroidVariant]
  );

  const handleFulfillRebirthReq = useCallback(
    (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => {
      const ownedMatches = state.inventory
        .filter((i) => i.droidId === droidId)
        .sort(
          (a, b) =>
            (canReachRequirement(b.variant, b.kyberColor, requiredTier, requiredColour) ? 1 : 0) -
              (canReachRequirement(a.variant, a.kyberColor, requiredTier, requiredColour) ? 1 : 0) ||
            copyStrengthRank(b.variant, b.kyberColor) - copyStrengthRank(a.variant, a.kyberColor)
        );
      const directMet = ownedMatches.find((i) =>
        copyMeetsRequirement(i.variant, i.kyberColor, requiredTier, requiredColour)
      );

      if (directMet) {
        removeDroid(directMet.uid);
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed',
          titleLabel: 'Removed from Base',
          source: 'manual',
          message: `Unmarked ${directMet.droidId} (${getVariantLabel(directMet.variant, directMet.kyberColor)})`,
          droidId: directMet.droidId,
          variant: directMet.variant,
          removedItem: directMet,
          timestamp: Date.now(),
        });
        return;
      }

      // Check covering fusion (all fusion recipes + shortcuts, e.g. LOW-MO -> LOADLIFTER, RIV-3T -> RIC/IG/KX)
      const shortcutMet = state.inventory.find((i) => {
        const covers = getFusionCoveredBaseIds(i.droidId);
        return (
          covers.includes(droidId) &&
          copyMeetsRequirement(i.variant, i.kyberColor, requiredTier, requiredColour)
        );
      });
      if (shortcutMet) {
        removeDroid(shortcutMet.uid);
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed',
          titleLabel: 'Removed from Base',
          source: 'manual',
          message: `Unmarked ${shortcutMet.droidId} (${getVariantLabel(shortcutMet.variant, shortcutMet.kyberColor)})`,
          droidId: shortcutMet.droidId,
          variant: shortcutMet.variant,
          removedItem: shortcutMet,
          timestamp: Date.now(),
        });
        return;
      }

      const ownedLower = ownedMatches.find((i) =>
        canReachRequirement(i.variant, i.kyberColor, requiredTier, requiredColour)
      );
      const reqLabel = getVariantLabel(requiredTier, requiredColour);
      fulfillRebirthReq(droidId, requiredTier, requiredColour);
      if (ownedLower) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'upgraded',
          titleLabel: 'Tier Upgraded',
          source: 'manual',
          message: `Upgraded ${droidId} (${getVariantLabel(ownedLower.variant, ownedLower.kyberColor)} → ${reqLabel})`,
          droidId,
          variant: requiredTier,
          prevVariant: ownedLower.variant,
          timestamp: Date.now(),
        });
      } else {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'added',
          titleLabel: 'Added to Base',
          source: 'manual',
          message: `Added ${droidId} (${reqLabel})`,
          droidId,
          variant: requiredTier,
          timestamp: Date.now(),
        });
      }
    },
    [fulfillRebirthReq, removeDroid, state.inventory]
  );

  const commitDetectedCard = useCallback(
    (
      droidId: string,
      variant: VariantId,
      hasOwnerControls: boolean,
      isManual: boolean,
      sourceLabel: string,
      rawSummary?: string[],
      kyberColor?: KyberColor,
      detectedLocation: DroidLocation = 'work',
      frameHash?: string,
      explicitIconic?: boolean,
      isInactiveKyber = false,
      forceNewCopy = false
    ) => {
      const iconicCard = isIconicDroidId(droidId, explicitIconic);

      // Iconic droids (B2EMO, BB-8, R2-D2, CHOPPER, etc.) are never part of Rebirths or Fusions:
      // show a clean "ICONIC · NOT IN REBIRTHS" toast and never pollute Rebirth inventory or arm sells!
      if (iconicCard) {
        if (hasOwnerControls && (isManual || Date.now() - lastCloseCardAtRef.current >= 450)) {
          clearHideCardToastTimer();
          setActiveCardToast({ droidId, variant, isIconic: true });
        }
        const iconicKey = `ICONIC:${droidId}:${variant}`;
        if (iconicKey !== lastCardKeyRef.current || isManual) {
          lastCardKeyRef.current = iconicKey;
          if (isManual) {
            pushDetection({
              type: 'droid_card',
              summary: `Iconic Card: ${droidId} [${variant}] · Not needed for Rebirths`,
              rawLines: rawSummary,
            });
          }
        }
        return;
      }

      const { next, action } = onDroidCardResolved(
        sellMachineRef.current,
        { droidId, variant, frameHash },
        Date.now()
      );
      sellMachineRef.current = next;

      // If user already confirmed a rapid sell while OCR was in flight, remove instead of re-adding!
      if (action.type === 'skip_add_and_commit_sell') {
        executeSellAction(action);
        return;
      }
      if (action.type !== 'none') {
        executeSellAction(action);
      }

      // Always show the live Droid Info Panel toast while the card is open (even if already in base).
      // Never inherit a color from another Kyber copy in inventory when the card on screen is explicitly INACTIVE.
      const existingKyberColor =
        variant === 'KYBER' && !isInactiveKyber
          ? kyberColor ??
            state.inventory.find((i) => i.droidId === droidId && i.variant === 'KYBER')?.kyberColor
          : undefined;
      if (hasOwnerControls && (isManual || Date.now() - lastCloseCardAtRef.current >= 450)) {
        clearHideCardToastTimer();
        setActiveCardToast({
          droidId,
          variant,
          ...(existingKyberColor ? { kyberColor: existingKyberColor } : {}),
          isIconic: false,
        });
      }

      const normScanKyber = variant === 'KYBER' ? (normalizeKyberColor(kyberColor) ?? undefined) : undefined;
      const cardKey =
        variant === 'KYBER'
          ? `${droidId}:${variant}:${normScanKyber ?? (isInactiveKyber ? 'INACTIVE' : '')}`
          : `${droidId}:${variant}`;
      const nowMs = Date.now();

      // If the player just closed an Upgrade Modal for this droid and opens the upgraded card
      // before the 2.4s chip-verification timer expires, confirm the upgrade in place instead of
      // letting auto-add create a ghost duplicate alongside the pending promotion!
      const pendingUp = pendingUpgradeRef.current;
      if (
        hasOwnerControls &&
        !state.visitingMode &&
        pendingUp &&
        pendingUp.droidId === droidId
      ) {
        if (pendingUp.toVariant === variant) {
          if (pendingUp.fallbackTimerId) window.clearTimeout(pendingUp.fallbackTimerId);
          pendingUpgradeRef.current = null;
          pendingCardAddRef.current = null;
          lastCardKeyRef.current = cardKey;
          recentCardVariantRef.current = { droidId, variant, ts: nowMs };
          if (state.autoApplyUpgrades) {
            promoteDroidByNameAndVariant(pendingUp.droidId, pendingUp.fromVariant, pendingUp.toVariant);
            setUndoNotice({
              id: `${nowMs}`,
              kind: 'upgraded',
              titleLabel: 'Tier Upgraded',
              source: 'scan',
              message: `Upgraded ${pendingUp.droidId} to ${VARIANT_STYLES[pendingUp.toVariant].label}`,
              droidId: pendingUp.droidId,
              variant: pendingUp.toVariant,
              prevVariant: pendingUp.fromVariant,
              timestamp: nowMs,
            });
            pushDetection({
              type: 'upgrade_modal',
              summary: `Auto-Promoted (Card verified): ${pendingUp.droidId} (${pendingUp.fromVariant} -> ${pendingUp.toVariant})`,
            });
          }
          return;
        }
        if (pendingUp.fromVariant !== variant) {
          // Different tier while an upgrade verification for this droid is still in flight:
          // don't auto-add a second copy while the promotion timer resolves.
          lastCardKeyRef.current = cardKey;
          return;
        }
      }

      const isRepeatedForceCopyFrame = Boolean(
        forceNewCopy && frameHash && frameHash === lastForceCopyHashRef.current
      );
      if (
        (isRepeatedForceCopyFrame ||
          (!forceNewCopy &&
            cardKey === lastCardKeyRef.current &&
            !isManual &&
            pendingCardAddRef.current?.key !== cardKey))
      ) {
        return;
      }
      lastCardKeyRef.current = cardKey;
      if (forceNewCopy && frameHash) {
        lastForceCopyHashRef.current = frameHash;
      }

      if (state.visitingMode) {
        if (isManual) {
          pushDetection({
            type: 'droid_card',
            summary: `Visiting Mode active — skipped logging ${droidId} [${variant}]`,
            rawLines: rawSummary,
          });
        }
        return;
      }

      const alreadyInBase = forceNewCopy
        ? false
        : variant === 'KYBER'
        ? normScanKyber
          ? state.inventory.some(
              (i) =>
                i.droidId === droidId &&
                i.variant === 'KYBER' &&
                (normalizeKyberColor(i.kyberColor) === normScanKyber || i.kyberColor === undefined)
            )
          : isInactiveKyber
          ? state.inventory.some(
              (i) => i.droidId === droidId && i.variant === 'KYBER' && i.kyberColor === undefined
            )
          : state.inventory.some((i) => i.droidId === droidId && i.variant === 'KYBER')
        : state.inventory.some((i) => i.droidId === droidId && i.variant === variant);
      const ownsSameDroidDifferentVariant =
        !alreadyInBase && state.inventory.some((i) => i.droidId === droidId);

      // Always record the exact droid+variant that just passed so fast flicker on the same open card never logs a second copy.
      const recentlySawDifferentVariantOfSameCard =
        recentCardVariantRef.current &&
        recentCardVariantRef.current.droidId === droidId &&
        recentCardVariantRef.current.variant !== variant &&
        nowMs - recentCardVariantRef.current.ts < 4500;
      const lockedOpenVariant =
        openCardLockedVariantRef.current?.droidId === droidId
          ? openCardLockedVariantRef.current.variant
          : null;

      if (alreadyInBase) {
        pendingCardAddRef.current = null;
        recentCardVariantRef.current = { droidId, variant, ts: nowMs };
        if (!lockedOpenVariant) {
          openCardLockedVariantRef.current = { droidId, variant };
        }
        if (variant === 'KYBER' && normScanKyber) {
          addDroidFromScan(droidId, variant, detectedLocation, 'ocr-card', normScanKyber, {
            isInactiveKyber,
          });
        }
      } else if (state.autoApplyCardAdds && hasOwnerControls) {
        let shouldAdd = true;
        if (!isManual && !forceNewCopy && lockedOpenVariant && lockedOpenVariant !== variant) {
          // Hard lock: never auto-log a second tier while the exact same droid card is still open!
          shouldAdd = false;
          pendingCardAddRef.current = null;
          recordDiag('info', 'parser', `Blocked mid-card tier flicker: ${droidId} ${lockedOpenVariant} -> ${variant}`);
        } else if (!isManual && !forceNewCopy && ownsSameDroidDifferentVariant) {
          if (recentlySawDifferentVariantOfSameCard) {
            shouldAdd = false;
            pendingCardAddRef.current = null;
          } else if (
            pendingCardAddRef.current &&
            pendingCardAddRef.current.key === cardKey &&
            nowMs - pendingCardAddRef.current.ts < 3000
          ) {
            pendingCardAddRef.current.count += 1;
            pendingCardAddRef.current.ts = nowMs;
            shouldAdd = pendingCardAddRef.current.count >= 2;
          } else {
            pendingCardAddRef.current = { key: cardKey, count: 1, ts: nowMs };
            shouldAdd = false;
          }
        }

        if (shouldAdd) {
          pendingCardAddRef.current = null;
          recentCardVariantRef.current = { droidId, variant, ts: nowMs };
          openCardLockedVariantRef.current = { droidId, variant };
          addDroidFromScan(droidId, variant, detectedLocation, 'ocr-card', normScanKyber, {
            forceNewCopy,
            isInactiveKyber,
          });
          recordDiag('info', 'parser', `Logged ${droidId} [${formatKyberStatusLabel(variant, normScanKyber)}] (${sourceLabel})`);
          setUndoNotice({
            id: `${nowMs}`,
            kind: 'added',
            titleLabel: forceNewCopy ? 'Logged Extra Copy' : 'Logged to Base',
            source: 'scan',
            message: `Logged ${droidId} (${formatKyberStatusLabel(variant, normScanKyber)})`,
            droidId,
            variant,
            timestamp: nowMs,
          });
          pushDetection({
            type: 'droid_card',
            summary: `${sourceLabel}: ${droidId} [${formatKyberStatusLabel(variant, normScanKyber)}]${forceNewCopy ? ' (+copy)' : ''}`,
            rawLines: rawSummary,
          });
        }
      } else if (isManual) {
        pushDetection({
          type: 'droid_card',
          summary: alreadyInBase
            ? `In Base (${sourceLabel}): ${droidId} [${formatKyberStatusLabel(variant, kyberColor)}]`
            : `Detected Card (${sourceLabel}): ${droidId} [${variant}]`,
          rawLines: rawSummary,
        });
      }
    },
    [
      addDroidFromScan,
      clearHideCardToastTimer,
      executeSellAction,
      promoteDroidByNameAndVariant,
      pushDetection,
      state.autoApplyCardAdds,
      state.autoApplyUpgrades,
      state.inventory,
      state.visitingMode,
    ]
  );

  const triggerDecisionFallback = useCallback(
    (res: OcrScanOutput, isManual: boolean) => {
      const wantFallbackImage = Boolean(state.geminiDecisionEnabled && hasGeminiKey);
      if (
        !wantFallbackImage ||
        decisionInFlightRef.current ||
        !res.ok ||
        res.screenKind !== 'droid_card' ||
        !res.cardImageBase64 ||
        !window.droidHud?.decideCard
      ) {
        return;
      }
      if (!isManual && res.frameHash && res.frameHash === lastDecisionHashRef.current) {
        return;
      }
      lastDecisionHashRef.current = res.frameHash ?? null;
      decisionInFlightRef.current = true;
      const imgB64 = res.cardImageBase64;
      void window.droidHud
        .decideCard({
          imageBase64: imgB64,
          droidIds: Object.keys(GAME_DATA.droids),
        })
        .then((dec) => {
          if (dec.ok && dec.isOwnedCard !== false && dec.droidId && dec.variant) {
            commitDetectedCard(
              dec.droidId,
              dec.variant as VariantId,
              true,
              isManual,
              `Gemini Decision (${Math.round((dec.variantConfidence ?? 0) * 100)}%)`,
              undefined,
              dec.kyberColor as KyberColor | undefined,
              'work',
              res.frameHash
            );
          } else if (!dec.ok && dec.error) {
            pushDetection({
              type: 'error',
              summary: `Gemini Decision fallback failed: ${dec.error}`,
            });
          }
        })
        .finally(() => {
          decisionInFlightRef.current = false;
        });
    },
    [commitDetectedCard, hasGeminiKey, pushDetection, state.geminiDecisionEnabled]
  );

  const processScanResult = useCallback(
    (
      res: OcrScanOutput,
      isManual: boolean,
      fromPushStream = false,
      ocrMeta?: {
        mode?: 'raw_gray8' | 'png' | 'native' | 'paddle_onnx';
        stage?: 'fast' | 'deep' | 'hud' | 'manual' | 'text_first';
      }
    ): { needsDecisionFallback: boolean; cardResolved: boolean; cardDiagnostic: string | null } => {
      if (!res.ok) {
        recordDiag('error', 'ocr', res.error || 'OCR scan failed', {
          screenKind: res.screenKind,
          isManual,
        });
        if (isManual && res.error) {
          pushDetection({ type: 'error', summary: `Scan failed: ${res.error}` });
        }
        return { needsDecisionFallback: false, cardResolved: false, cardDiagnostic: res.error || null };
      }

      setLastScanInfo({
        monitorLabel: res.monitorLabel || 'Primary Display',
        screenKind: res.screenKind || 'hud',
        elapsedMs: res.elapsedMs ?? 0,
        at: Date.now(),
      });

      const parsed = parseScannerFrame(res);
      const ocrSnap: LastOcrDebugSnapshot = {
        ts: Date.now(),
        screenKind: res.screenKind || 'hud',
        elapsedMs: res.elapsedMs ?? 0,
        mode: ocrMeta?.mode ?? (fromPushStream ? 'native' : 'native'),
        stage: ocrMeta?.stage ?? (isManual ? 'manual' : 'fast'),
        frameHash: res.frameHash,
        rois: res.rois ?? {},
        cardDiagnostic: parsed.cardDiagnostic ?? null,
        parsedSummary: parsed.rawSummary,
      };
      lastOcrDebugRef.current = ocrSnap;

      if (res.screenKind === 'droid_card' || parsed.modal?.kind === 'droid_card') {
        setLastCardOcrDebug(ocrSnap);
        const resolvedOk =
          parsed.modal?.kind === 'droid_card' &&
          parsed.modal.variant !== null &&
          Boolean(parsed.modal.hasOwnerControls);
        recordDiag(
          resolvedOk ? 'info' : 'warn',
          'parser',
          resolvedOk && parsed.modal?.kind === 'droid_card'
            ? `Card parsed: ${parsed.modal.droidId} [${parsed.modal.variant}] (${res.elapsedMs ?? 0}ms)`
            : `Card unresolved (${ocrSnap.stage}/${ocrSnap.mode}): ${parsed.cardDiagnostic || 'no match'}`,
          {
            elapsedMs: res.elapsedMs ?? 0,
            rois: res.rois,
            visualVariant: res.visualVariant,
          }
        );
      } else if (
        parsed.hud.creditsText ||
        parsed.hud.upgradeChipsText ||
        parsed.hud.novaCrystalsText ||
        parsed.hud.kyberCrystalsText ||
        typeof parsed.hud.rebirthLevel === 'number'
      ) {
        setLastHudOcrDebug(ocrSnap);
      }

      // Update live HUD numbers (with 2-frame spike guard against single-frame OCR glitches like CR 1 or Kyber 646)
      if (
        parsed.hud.creditsText ||
        parsed.hud.upgradeChipsText ||
        parsed.hud.novaCrystalsText ||
        parsed.hud.kyberCrystalsText ||
        parsed.hud.companions.length > 0
      ) {
        const guardCurrency = (
          field: 'creditsText' | 'upgradeChipsText' | 'novaCrystalsText' | 'kyberCrystalsText',
          incoming: string | undefined,
          current: string | undefined
        ): string | undefined => {
          if (!incoming) return undefined;
          if (isManual || !current || current === '—') {
            delete pendingCurrencyRef.current[field];
            return incoming;
          }
          const prevNum = parseCompactNumber(current);
          const nextNum = parseCompactNumber(incoming);
          if (prevNum !== null && prevNum > 0 && nextNum !== null) {
            const suddenDrop =
              (prevNum >= 100 && nextNum < prevNum * 0.15) ||
              (prevNum >= 10 && nextNum <= Math.floor(prevNum * 0.25));
            const suddenSpike = nextNum > prevNum * 5 && nextNum - prevNum >= 50;
            if (suddenDrop || suddenSpike) {
              const prevPending = pendingCurrencyRef.current[field];
              if (prevPending && prevPending.value === incoming) {
                prevPending.count += 1;
                if (prevPending.count >= 2) {
                  delete pendingCurrencyRef.current[field];
                  return incoming;
                }
              } else {
                pendingCurrencyRef.current[field] = { value: incoming, count: 1 };
              }
              return undefined;
            }
          }
          delete pendingCurrencyRef.current[field];
          return incoming;
        };

        const guardedCredits = guardCurrency('creditsText', parsed.hud.creditsText, state.telemetry.creditsText);
        const guardedChips = guardCurrency(
          'upgradeChipsText',
          parsed.hud.upgradeChipsText,
          state.telemetry.upgradeChipsText
        );
        const guardedNova = guardCurrency('novaCrystalsText', parsed.hud.novaCrystalsText, state.telemetry.novaCrystalsText);
        const guardedKyber = guardCurrency(
          'kyberCrystalsText',
          parsed.hud.kyberCrystalsText,
          state.telemetry.kyberCrystalsText
        );

        const telemetryPatch: Partial<typeof state.telemetry> = {
          ...(guardedCredits ? { creditsText: guardedCredits } : {}),
          ...(guardedChips ? { upgradeChipsText: guardedChips } : {}),
          ...(guardedNova ? { novaCrystalsText: guardedNova } : {}),
          ...(guardedKyber ? { kyberCrystalsText: guardedKyber } : {}),
          ...(parsed.hud.companions.length > 0 ? { companions: parsed.hud.companions } : {}),
        };

        if (Object.keys(telemetryPatch).length > 0) {
          updateTelemetry(telemetryPatch);
        }
        if (!loggedFirstHudLockRef.current) {
          const parts = [
            guardedCredits && `Credits ${guardedCredits}`,
            guardedChips && `Chips ${guardedChips}`,
            guardedNova && `Nova ${guardedNova}`,
            guardedKyber && `Kyber ${guardedKyber}`,
          ].filter(Boolean);
          if (guardedCredits && parts.length >= 2) {
            loggedFirstHudLockRef.current = true;
            pushDetection({
              type: 'hud',
              summary: `Live HUD Synced: ${parts.join(' · ')} (${res.monitorLabel ?? 'Display'})`,
            });
          }
        }

        // Chip-drop verification for a recently closed Upgrade Modal (catches PS5 B-CLOSE cancels!)
        if (parsed.hud.upgradeChipsText && pendingUpgradeRef.current?.closedAt) {
          const pending = pendingUpgradeRef.current;
          const postChips = parseCompactNumber(parsed.hud.upgradeChipsText);
          const outcome = verifyUpgradeOutcome(pending.preChips, pending.chipCost, postChips);
          if (outcome === 'confirmed') {
            if (pending.fallbackTimerId) window.clearTimeout(pending.fallbackTimerId);
            pendingUpgradeRef.current = null;
            if (state.autoApplyUpgrades) {
              promoteDroidByNameAndVariant(pending.droidId, pending.fromVariant, pending.toVariant);
              setUndoNotice({
                id: `${Date.now()}`,
                kind: 'upgraded',
                titleLabel: 'Tier Upgraded',
                source: 'scan',
                message: `Upgraded ${pending.droidId} to ${VARIANT_STYLES[pending.toVariant].label}`,
                droidId: pending.droidId,
                variant: pending.toVariant,
                prevVariant: pending.fromVariant,
                timestamp: Date.now(),
              });
              pushDetection({
                type: 'upgrade_modal',
                summary: `Auto-Promoted (Chips verified): ${pending.droidId} (${pending.fromVariant} -> ${pending.toVariant})`,
              });
            }
          } else if (outcome === 'cancelled') {
            if (pending.fallbackTimerId) window.clearTimeout(pending.fallbackTimerId);
            pendingUpgradeRef.current = null;
            pushDetection({
              type: 'upgrade_modal',
              summary: `Upgrade Cancelled (Chips unchanged): ${pending.droidId}`,
            });
          }
        }
      }

      // Debounced HUD rebirth sync: strictly locked to +1 steps with Credits-drop
      // cross-check and consecutive frame confirmation.
      if (state.autoSyncRebirthScreen) {
        const liveCreditsVal = parseCompactNumber(parsed.hud.creditsText ?? state.telemetry.creditsText);
        if (liveCreditsVal !== null && Number.isFinite(liveCreditsVal)) {
          if (!rbPeakCreditsRef.current || rbPeakCreditsRef.current.rb !== state.currentRebirth) {
            rbPeakCreditsRef.current = { rb: state.currentRebirth, peak: liveCreditsVal };
          } else if (liveCreditsVal > rbPeakCreditsRef.current.peak) {
            rbPeakCreditsRef.current.peak = liveCreditsVal;
          }
        }
        const nowRbTs = Date.now();
        if (pendingHudRbRef.current && nowRbTs - pendingHudRbRef.current.ts > 15_000) {
          pendingHudRbRef.current = null;
        }
        if (typeof parsed.hud.rebirthLevel !== 'number' || !parsed.hud.kyberCrystalsText) {
          // Keep pendingHudRbRef across brief HUD OCR misses
        } else {
          const detectedRb = parsed.hud.rebirthLevel;
          if (isManual && (state.currentRebirth === 0 || detectedRb > state.currentRebirth)) {
            pendingHudRbRef.current = null;
            rbPeakCreditsRef.current =
              liveCreditsVal !== null ? { rb: detectedRb, peak: liveCreditsVal } : null;
            setCurrentRebirth(detectedRb);
            pushDetection({
              type: 'hud',
              summary: `HUD Rebirth Sync: RB ${detectedRb}`,
            });
          } else if (detectedRb === state.currentRebirth) {
            // Reset any pending glitch streak whenever the live HUD agrees with current RB.
            pendingHudRbRef.current = null;
          } else {
            const peakCredits =
              rbPeakCreditsRef.current && rbPeakCreditsRef.current.rb === state.currentRebirth
                ? rbPeakCreditsRef.current.peak
                : null;
            const freshCreditsVal = parsed.hud.creditsText
              ? parseCompactNumber(parsed.hud.creditsText)
              : null;
            const requiredFrames = getHudRebirthRequiredFrames(
              state.currentRebirth,
              detectedRb,
              freshCreditsVal,
              peakCredits
            );
            if (requiredFrames === null) {
              pendingHudRbRef.current = null;
            } else if (pendingHudRbRef.current?.value === detectedRb) {
              // Gate only rapid duplicate events (<400ms), NOT periodic heartbeat HUD scans when
              // standing still where the quantized background grid hash hasn't changed!
              if (nowRbTs - pendingHudRbRef.current.lastAt >= 400) {
                pendingHudRbRef.current.count += 1;
                pendingHudRbRef.current.lastAt = nowRbTs;
              }
              pendingHudRbRef.current.ts = nowRbTs;
              if (pendingHudRbRef.current.count >= requiredFrames) {
                pendingHudRbRef.current = null;
                rbPeakCreditsRef.current =
                  liveCreditsVal !== null ? { rb: detectedRb, peak: liveCreditsVal } : null;
                setCurrentRebirth(detectedRb);
                pushDetection({
                  type: 'hud',
                  summary: `HUD Rebirth Sync: RB ${detectedRb}`,
                });
              }
            } else {
              pendingHudRbRef.current = {
                value: detectedRb,
                count: 1,
                ts: nowRbTs,
                lastAt: nowRbTs,
              };
            }
          }
        }
      }

      // Sandcrawler spawn alerts (respect toggle & match rarity against actual unready path needs)
      if (state.sandcrawlerAlerts !== false) {
        for (const spawn of parsed.sandcrawlerSpawns) {
          const isNeeded = upcomingNeeds.some((n) => {
            if (n.status === 'READY') return false;
            if (!spawn.rarity) return true;
            return GAME_DATA.droids[n.droidId]?.rarity === spawn.rarity;
          });
          pushAlert({
            variant: spawn.variant,
            rarity: spawn.rarity,
            rawText: spawn.rawText,
            isNeeded,
          });
          pushDetection({
            type: 'sandcrawler',
            summary: `Sandcrawler Spawn: ${spawn.variant}${spawn.rarity ? ` (${spawn.rarity})` : ''}${isNeeded ? ' · Needed' : ''}`,
            rawLines: [spawn.rawText],
          });
        }
      }

      // Commit or cancel a pending Upgrade when the modal closes (also cancel an armed chip-verification
      // timer if the player cancelled back to the unupgraded Droid Card).
      if (pendingUpgradeRef.current && parsed.modal?.kind !== 'upgrade_modal') {
        const pending = pendingUpgradeRef.current;
        const returnedToUnupgradedCard =
          parsed.modal?.kind === 'droid_card' &&
          parsed.modal.droidId === pending.droidId &&
          parsed.modal.variant === pending.fromVariant;

        if (returnedToUnupgradedCard) {
          if (pending.fallbackTimerId) window.clearTimeout(pending.fallbackTimerId);
          pendingUpgradeRef.current = null;
        } else if (!pending.closedAt) {
          const canVerifyChips =
            pending.preChips != null &&
            pending.chipCost != null &&
            pending.chipCost >= Math.max(20, pending.preChips * 0.015) &&
            Boolean(
              (wgcWatcherRef.current?.isRunning() && wgcWatcherRef.current?.isPaddleReady()) ||
                (state.autoScanEnabled && window.droidHud?.triggerHudRefresh && paddleStatus?.ready)
            );
          pending.closedAt = Date.now();
          if (canVerifyChips) {
            wgcWatcherRef.current?.triggerImmediateHudRefresh();
            void window.droidHud?.triggerHudRefresh?.();
          }
          // Wait 650ms even when chips aren't verifiable so a 180–400ms upgrade animation
          // flicker (upgrade_modal -> hud -> upgrade_modal) cancels cleanly without double-promoting!
          const waitMs = canVerifyChips ? 900 : 450;
          if (pending.fallbackTimerId) window.clearTimeout(pending.fallbackTimerId);
          pending.fallbackTimerId = window.setTimeout(() => {
            const cur = pendingUpgradeRef.current;
            if (!cur || cur !== pending) return;
            pendingUpgradeRef.current = null;
            lastUpgradeLogKeyRef.current = null;
            if (state.autoApplyUpgrades) {
              promoteDroidByNameAndVariant(cur.droidId, cur.fromVariant, cur.toVariant);
              recordDiag('info', 'parser', `Auto-Promoted: ${cur.droidId} (${cur.fromVariant} -> ${cur.toVariant})`);
              setUndoNotice({
                id: `${Date.now()}`,
                kind: 'upgraded',
                titleLabel: 'Tier Upgraded',
                source: 'scan',
                message: `Upgraded ${cur.droidId} to ${VARIANT_STYLES[cur.toVariant].label}`,
                droidId: cur.droidId,
                variant: cur.toVariant,
                prevVariant: cur.fromVariant,
                timestamp: Date.now(),
              });
              pushDetection({
                type: 'upgrade_modal',
                summary: `Auto-Promoted: ${cur.droidId} (${cur.fromVariant} -> ${cur.toVariant})`,
              });
            }
          }, waitMs);
        }
      }

      // For manual / non-stream scans, also drive the sell state machine with the parsed modal kind
      if (!fromPushStream) {
        const kind = parsed.modal?.kind ?? res.screenKind ?? 'hud';
        const sellInfo =
          parsed.modal?.kind === 'sell_modal'
            ? { droidId: parsed.modal.droidId, variant: parsed.modal.variant }
            : undefined;
        const { next, action } = onModalTransition(sellMachineRef.current, kind, Date.now(), sellInfo);
        sellMachineRef.current = next;
        if (isManual && parsed.modal?.kind === 'sell_modal' && state.autoRemoveSold) {
          const targetId = next.pendingSell?.droidId ?? parsed.modal.droidId;
          const targetVar = next.pendingSell?.variant ?? parsed.modal.variant;
          if (targetId) {
            sellMachineRef.current = { ...next, pendingSell: null, activeCard: null, lastCommittedSaleAt: Date.now() };
            executeSellAction({
              type: 'commit_sell',
              droidId: targetId,
              variant: targetVar,
              source: 'manual_f9',
            });
          } else {
            executeSellAction(action);
          }
        } else {
          executeSellAction(action);
        }
      }

      // Keep pendingModalRbRef across brief HUD frames within its 8s window so fast open->rebirth->close
      // visits still accumulate confirmation instead of resetting on every exit!
      if (parsed.modal?.kind && parsed.modal.kind !== 'rebirth_modal') {
        pendingModalRbRef.current = null;
      }

      // Modal handling
      if (parsed.modal?.kind === 'scourgedex_modal') {
        lastCardKeyRef.current = null;
        const sc = parsed.modal;
        if (sc.entries.length >= 3) {
          const nowMs = Date.now();
          const prevTotal = lastScourgedexCountRef.current;
          const totalIncreased =
            typeof sc.submittedCount === 'number' &&
            prevTotal !== null &&
            sc.submittedCount > prevTotal;
          const newlyRemovedUids = new Set<string>();

          for (const entry of sc.entries) {
            const prevSeen = scourgedexSessionRef.current.get(entry.droidId);
            const transitionedToSubmitted =
              (prevSeen === false && entry.submitted) ||
              (prevSeen === undefined &&
                entry.submitted &&
                totalIncreased &&
                !state.scourgedex.includes(entry.droidId));

            if (
              transitionedToSubmitted &&
              state.autoRemoveSold &&
              !state.visitingMode
            ) {
              const lastRemovedAt = recentlyRemovedScourgeRef.current.get(entry.droidId) ?? 0;
              if (nowMs - lastRemovedAt >= 15_000) {
                const target = state.inventory.find(
                  (i) =>
                    i.droidId === entry.droidId &&
                    i.variant === 'SCOURGE' &&
                    !newlyRemovedUids.has(i.uid)
                );
                if (target) {
                  newlyRemovedUids.add(target.uid);
                  recentlyRemovedScourgeRef.current.set(entry.droidId, nowMs);
                  removeDroid(target.uid);
                  setUndoNotice({
                    id: `${nowMs}-${target.uid}`,
                    kind: 'removed',
                    titleLabel: 'Scourgedex Submitted',
                    source: 'scan',
                    message: `Submitted ${target.droidId} (Scourge) — removed from Base`,
                    droidId: target.droidId,
                    variant: target.variant,
                    removedItem: target,
                    timestamp: nowMs,
                  });
                  pushDetection({
                    type: 'droid_card',
                    summary: `Scourgedex turn-in: ${target.droidId} [SCOURGE] marked & removed from Base`,
                  });
                }
              }
            }
            scourgedexSessionRef.current.set(entry.droidId, entry.submitted);
          }

          if (typeof sc.submittedCount === 'number') {
            lastScourgedexCountRef.current = sc.submittedCount;
          }
          syncScourgedexPage(sc.entries);

          const submittedOnPage = sc.entries.filter((e) => e.submitted).length;
          const scKey = `${sc.page ?? '?'}/${sc.totalPages ?? '?'}:${sc.submittedCount ?? '?'}:${submittedOnPage}/${sc.entries.length}`;
          if (scKey !== lastScourgedexLogKeyRef.current || isManual) {
            lastScourgedexLogKeyRef.current = scKey;
            pushDetection({
              type: 'hud',
              summary: `Scourgedex${sc.page && sc.totalPages ? ` ${sc.page}/${sc.totalPages}` : ''} synced (${submittedOnPage}/${sc.entries.length} submitted${typeof sc.submittedCount === 'number' && typeof sc.totalCount === 'number' ? ` · ${sc.submittedCount}/${sc.totalCount} total` : ''})`,
            });
          }
        }
      } else if (parsed.modal?.kind === 'droidex_modal') {
        lastCardKeyRef.current = null;
        const dx = parsed.modal;
        const minEntries = dx.variant !== 'BASE' && dx.page === 6 ? 1 : 5;
        if (dx.variant && dx.entries.length >= minEntries && !state.visitingMode) {
          // On KYBER, NONE of the 6 color dots is "All" (White = Unactivated, plus Green/Blue/Purple/Yellow/Red),
          // and traded activated colors can be owned without Unactivated — so always sync Kyber additively!
          const additiveOnly = dx.variant === 'KYBER';
          syncDroidexPage(dx.variant, dx.entries, { additiveOnly });
          const ownedOnPage = dx.entries.filter((e) => e.owned).length;
          const colorTag =
            dx.variant === 'KYBER' && dx.kyberFilter
              ? ` (${dx.kyberFilter[0]}${dx.kyberFilter.slice(1).toLowerCase()})`
              : '';
          const dxKey = `${dx.variant}:${dx.kyberFilter ?? ''}:${dx.page ?? '?'}/${dx.totalPages ?? '?'}:${dx.collectedCount ?? '?'}:${ownedOnPage}/${dx.entries.length}`;
          if (dxKey !== lastDroidexLogKeyRef.current || isManual) {
            lastDroidexLogKeyRef.current = dxKey;
            pushDetection({
              type: 'hud',
              summary: `Droidex ${VARIANT_STYLES[dx.variant]?.label ?? dx.variant}${colorTag}${dx.page && dx.totalPages ? ` ${dx.page}/${dx.totalPages}` : ''} synced (${ownedOnPage}/${dx.entries.length} owned${additiveOnly ? ' · add-only' : ''}${typeof dx.collectedCount === 'number' && typeof dx.totalCount === 'number' ? ` · ${dx.collectedCount}/${dx.totalCount} total` : ''})`,
            });
          }
        }
      } else if (parsed.modal?.kind === 'select_droid_modal' || parsed.modal?.kind === 'hand_in_modal') {
        lastCardKeyRef.current = null;
      } else if (parsed.modal?.kind === 'fusion_modal') {
        lastCardKeyRef.current = null;
        if (state.visitingMode) {
          if (isManual) {
            pushDetection({
              type: 'fusion_modal',
              summary: 'Visiting Mode active — ignored Fusion Station modal',
              rawLines: parsed.rawSummary,
            });
          }
        } else {
          const nowMs = Date.now();
          const { next, action } = onFusionModalFrame(
            tradeFusionMachineRef.current,
            parsed.modal,
            nowMs
          );
          tradeFusionMachineRef.current = next;
          if (action.type === 'fusion_armed') {
            pushDetection({
              type: 'fusion_modal',
              summary: `Fusion Station: ${action.targetDroidId ?? 'Unknown'} (${action.ingredientCount} ingredients staged)`,
              rawLines: parsed.rawSummary,
            });
          } else if (action.type === 'commit_fusion') {
            const { removedItems, addedItems } = applyFusion(action.target, action.ingredients);
            const targetLabel = `${action.target.droidId} (${formatKyberStatusLabel(
              action.target.variant,
              action.target.kyberColor
            )})`;
            const removedLabel =
              removedItems.length > 0
                ? removedItems.map((i) => i.droidId).join(', ')
                : action.ingredients.map((i) => i.droidId).join(', ');
            recordDiag(
              'info',
              'parser',
              `Fusion committed (${action.source}): +${targetLabel} / -${removedLabel}`
            );
            setUndoNotice({
              id: `${nowMs}-fusion`,
              kind: 'fusion',
              titleLabel: 'Fusion Complete',
              source: 'scan',
              message: `Fused ${targetLabel} (used ${removedLabel})`,
              droidId: action.target.droidId,
              variant: action.target.variant,
              removedItems,
              addedItems,
              timestamp: nowMs,
            });
            pushDetection({
              type: 'fusion_modal',
              summary: `Fusion Complete: +${targetLabel} · removed ${removedLabel}`,
              rawLines: parsed.rawSummary,
            });
          }
        }
      } else if (parsed.modal?.kind === 'trade_modal') {
        lastCardKeyRef.current = null;
        if (state.visitingMode) {
          if (isManual) {
            pushDetection({
              type: 'trade_modal',
              summary: 'Visiting Mode active — ignored Trade modal',
              rawLines: parsed.rawSummary,
            });
          }
        } else {
          const nowMs = Date.now();
          const { next, action } = onTradeModalFrame(
            tradeFusionMachineRef.current,
            parsed.modal,
            nowMs
          );
          tradeFusionMachineRef.current = next;
          if (action.type === 'trade_armed') {
            pushDetection({
              type: 'trade_modal',
              summary: `Trade staged: ${action.offeredCount} offered · ${action.receivedCount} received`,
              rawLines: parsed.rawSummary,
            });
          } else if (action.type === 'trade_cancelled') {
            pushDetection({
              type: 'trade_modal',
              summary: 'Trade cancelled — inventory unchanged',
              rawLines: parsed.rawSummary,
            });
          } else if (action.type === 'commit_trade') {
            const { removedItems, addedItems } = applyTrade(action.offered, action.received);
            const outLabel =
              action.offered.length > 0
                ? action.offered
                    .map((d) => `${d.droidId} (${formatKyberStatusLabel(d.variant, d.kyberColor)})`)
                    .join(', ')
                : 'none';
            const inLabel =
              action.received.length > 0
                ? action.received
                    .map((d) => `${d.droidId} (${formatKyberStatusLabel(d.variant, d.kyberColor)})`)
                    .join(', ')
                : 'none';
            recordDiag(
              'info',
              'parser',
              `Trade committed (${action.source}): -${outLabel} / +${inLabel}`
            );
            setUndoNotice({
              id: `${nowMs}-trade`,
              kind: 'trade',
              titleLabel: 'Trade Complete',
              source: 'scan',
              message: `Traded ${outLabel} → ${inLabel}`,
              removedItems,
              addedItems,
              timestamp: nowMs,
            });
            pushDetection({
              type: 'trade_modal',
              summary: `Trade Complete: -${outLabel} · +${inLabel}`,
              rawLines: parsed.rawSummary,
            });
          }
        }
      } else if (parsed.modal?.kind === 'super_rebirth_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        const srb = parsed.modal;
        const superKey = `${srb.superRebirthRank ?? '?'}:${srb.requiredRebirthRank ?? '?'}:${srb.requiredVariant ?? '?'}:${srb.requiredRarity ?? '?'}`;

        if (state.autoSyncRebirthScreen) {
          updateSuperRebirth({
            ...(typeof srb.superRebirthRank === 'number' ? { superRebirthRank: srb.superRebirthRank } : {}),
            ...(typeof srb.requiredRebirthRank === 'number' ? { requiredRebirthRank: srb.requiredRebirthRank } : {}),
            ...(srb.requiredVariant ? { requiredVariant: srb.requiredVariant } : {}),
            ...(srb.requiredRarity ? { requiredRarity: srb.requiredRarity } : {}),
            ...(typeof srb.novaReward === 'number' ? { novaReward: srb.novaReward } : {}),
          });
        }

        if (superKey !== lastSuperKeyRef.current || isManual) {
          lastSuperKeyRef.current = superKey;
          pushDetection({
            type: 'super_rebirth_modal',
            summary: `Super Rebirth #${srb.superRebirthRank ?? '?'} · Req RB ${srb.requiredRebirthRank ?? '?'} & ${srb.requiredVariant ?? '?'} ${srb.requiredRarity ?? '?'}`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'rebirth_modal') {
        lastCardKeyRef.current = null;
        lastSuperKeyRef.current = null;
        const rb = parsed.modal;
        const resolvedCycle = rb.cycleId ?? state.cycleId;
        const resolvedTarget = rb.targetRank ?? state.currentRebirth + 1;
        const rbKey = `${resolvedCycle}:${resolvedTarget}:${rb.slotStates.join(',')}`;

        if (state.autoSyncRebirthScreen) {
          if (rb.cycleId) setCycleId(rb.cycleId);
          if (typeof rb.targetRank === 'number' && rb.targetRank >= 1) {
            const nowModalTs = Date.now();
            if (pendingModalRbRef.current && nowModalTs - pendingModalRbRef.current.ts > 8_000) {
              pendingModalRbRef.current = null;
            }
            const modalRb = rb.targetRank - 1;
            const isForwardStep = modalRb === state.currentRebirth + 1;
            const hasFullRebirthContext =
              rb.cycleId !== null || rb.slotStates.length > 0 || rb.creditsMet !== null;
            if (isManual || modalRb === state.currentRebirth) {
              pendingModalRbRef.current = null;
              if (modalRb !== state.currentRebirth) setCurrentRebirth(modalRb);
            } else if (isForwardStep) {
              // Require 2 agreeing frames on +1 so a single clipped Rank digit never jumps early.
              if (pendingModalRbRef.current?.value === modalRb) {
                pendingModalRbRef.current.count += 1;
                pendingModalRbRef.current.ts = nowModalTs;
                if (pendingModalRbRef.current.count >= 2) {
                  pendingModalRbRef.current = null;
                  setCurrentRebirth(modalRb);
                }
              } else {
                pendingModalRbRef.current = { value: modalRb, count: 1, ts: nowModalTs };
              }
            } else if (hasFullRebirthContext) {
              // Non-+1 jumps (especially downward resets like 17 -> 2) require full Rebirth modal
              // context and 4 consecutive agreeing frames within 8s so stray text never causes jumps.
              if (pendingModalRbRef.current?.value === modalRb) {
                pendingModalRbRef.current.count += 1;
                pendingModalRbRef.current.ts = nowModalTs;
                if (pendingModalRbRef.current.count >= 4) {
                  pendingModalRbRef.current = null;
                  setCurrentRebirth(modalRb);
                }
              } else {
                pendingModalRbRef.current = { value: modalRb, count: 1, ts: nowModalTs };
              }
            } else {
              pendingModalRbRef.current = null;
            }
          }
        }

        if (rbKey !== lastRebirthKeyRef.current || isManual) {
          lastRebirthKeyRef.current = rbKey;
          pushDetection({
            type: 'rebirth_modal',
            summary: `Rebirth Screen: ${resolvedCycle} RB ${resolvedTarget} [${rb.slotStates.join('/') || 'detected'}]`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'sell_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        lastSuperKeyRef.current = null;
      } else if (parsed.modal?.kind === 'upgrade_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        lastSuperKeyRef.current = null;
        const { droidId, fromVariant, toVariant, chipCost } = parsed.modal;
        const viewedVariant =
          sellMachineRef.current.activeCard?.droidId === droidId
            ? sellMachineRef.current.activeCard.variant
            : null;
        const existing = state.inventory.find((i) => i.droidId === droidId);
        const inferredFromTo = toVariant ? getPreviousVariant(toVariant) : null;
        const prevPending = pendingUpgradeRef.current;
        if (prevPending?.fallbackTimerId) window.clearTimeout(prevPending.fallbackTimerId);
        // Never silently drop a closed upgrade for Droid A when rapidly opening Upgrade Modal on Droid B!
        if (
          prevPending &&
          prevPending.droidId !== droidId &&
          prevPending.closedAt !== null &&
          state.autoApplyUpgrades
        ) {
          promoteDroidByNameAndVariant(prevPending.droidId, prevPending.fromVariant, prevPending.toVariant);
          recordDiag('info', 'parser', `Auto-Promoted (Switch flush): ${prevPending.droidId} (${prevPending.fromVariant} -> ${prevPending.toVariant})`);
          pushDetection({
            type: 'upgrade_modal',
            summary: `Auto-Promoted (Rapid switch): ${prevPending.droidId} (${prevPending.fromVariant} -> ${prevPending.toVariant})`,
          });
        }

        // Multi-click Upgrade Modal tracking:
        // Advance immediately when chipCost increases OR the visible tier badge steps forward
        // (even if the player clicks faster than OCR can catch intermediate steps or glowing text drops out).
        const sameDroidPending = prevPending?.droidId === droidId ? prevPending : null;
        const parsedFrom = fromVariant ?? inferredFromTo ?? null;
        const parsedTo = toVariant ?? (parsedFrom ? getNextVariant(parsedFrom) : null);
        const chipAdvanced =
          Boolean(sameDroidPending) &&
          chipCost != null &&
          sameDroidPending!.chipCost != null &&
          chipCost > sameDroidPending!.chipCost;
        const tierAdvanced =
          Boolean(sameDroidPending) &&
          ((parsedFrom != null && VARIANT_RANK[parsedFrom] > VARIANT_RANK[sameDroidPending!.fromVariant]) ||
            (parsedTo != null && VARIANT_RANK[parsedTo] > VARIANT_RANK[sameDroidPending!.toVariant]));
        const advancedStep = chipAdvanced || tierAdvanced;

        let resolvedFrom = parsedFrom ?? viewedVariant ?? existing?.variant ?? 'BASE';
        let resolvedTo = parsedTo ?? getNextVariant(resolvedFrom) ?? 'GOLD';
        if (advancedStep && sameDroidPending) {
          // If OCR skipped an intermediate tier (e.g. BASE -> GOLD straight to DIAMOND -> RAINBOW),
          // promote directly to the new visible `from` tier so inventory stays synced!
          const promotedTo =
            parsedFrom && VARIANT_RANK[parsedFrom] > VARIANT_RANK[sameDroidPending.toVariant]
              ? parsedFrom
              : sameDroidPending.toVariant;
          if (state.autoApplyUpgrades) {
            const nowUp = Date.now();
            promoteDroidByNameAndVariant(sameDroidPending.droidId, sameDroidPending.fromVariant, promotedTo);
            setUndoNotice({
              id: `${nowUp}`,
              kind: 'upgraded',
              titleLabel: 'Tier Upgraded',
              source: 'scan',
              message: `Upgraded ${sameDroidPending.droidId} to ${VARIANT_STYLES[promotedTo].label}`,
              droidId: sameDroidPending.droidId,
              variant: promotedTo,
              prevVariant: sameDroidPending.fromVariant,
              timestamp: nowUp,
            });
            pushDetection({
              type: 'upgrade_modal',
              summary: `Auto-Promoted (Rapid): ${sameDroidPending.droidId} (${sameDroidPending.fromVariant} -> ${promotedTo})`,
            });
          }
          resolvedFrom =
            parsedFrom && VARIANT_RANK[parsedFrom] >= VARIANT_RANK[promotedTo] ? parsedFrom : promotedTo;
          resolvedTo = parsedTo && VARIANT_RANK[parsedTo] > VARIANT_RANK[resolvedFrom]
            ? parsedTo
            : getNextVariant(resolvedFrom) ?? resolvedFrom;
        } else if (sameDroidPending && !parsedFrom && !parsedTo) {
          // Keep previous tier if a mid-animation frame only read the droid name
          resolvedFrom = sameDroidPending.fromVariant;
          resolvedTo = sameDroidPending.toVariant;
        }
        const preChips =
          sameDroidPending && !advancedStep && sameDroidPending.preChips != null
            ? sameDroidPending.preChips
            : parseCompactNumber(state.telemetry.upgradeChipsText);

        pendingUpgradeRef.current = {
          droidId,
          fromVariant: resolvedFrom,
          toVariant: resolvedTo,
          chipCost: chipCost ?? (!advancedStep ? sameDroidPending?.chipCost : null) ?? null,
          preChips,
          closedAt: null,
        };
        // Entering the Upgrade Modal must disarm any pending sell / active card so Space/Enter can never sell the droid.
        sellMachineRef.current = {
          ...sellMachineRef.current,
          currentScreenKind: 'upgrade_modal',
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          completedSellAwaitingCard: null,
        };

        const upgLogKey = `${droidId}:${resolvedFrom}:${resolvedTo}:${chipCost ?? ''}`;
        if (upgLogKey !== lastUpgradeLogKeyRef.current || isManual) {
          lastUpgradeLogKeyRef.current = upgLogKey;
          pushDetection({
            type: 'upgrade_modal',
            summary: `Upgrade Screen: ${droidId} (${resolvedFrom} -> ${resolvedTo}${chipCost ? `, ${chipCost} chips` : ''})`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'droid_card') {
        const card = parsed.modal;

        if (typeof card.workUsed === 'number' && typeof card.workMax === 'number') {
          updateTelemetry({ workSlotsUsed: card.workUsed, workSlotsMax: card.workMax });
        }
        if (typeof card.loungeUsed === 'number' && typeof card.loungeMax === 'number') {
          updateTelemetry({ loungeSlotsUsed: card.loungeUsed, loungeSlotsMax: card.loungeMax });
        }

        if (card.variant === null) {
          // Still feed into sellMachineRef so fast sells know the droidId even if variant is unclear!
          const { next, action } = onDroidCardResolved(
            sellMachineRef.current,
            { droidId: card.droidId, variant: null, frameHash: res.frameHash },
            Date.now()
          );
          sellMachineRef.current = next;
          executeSellAction(action);
          if (isManual) {
            pushDetection({
              type: 'droid_card',
              summary: `Detected ${card.droidId} — variant unclear`,
              rawLines: parsed.rawSummary,
            });
          }
          return {
            needsDecisionFallback: true,
            cardResolved: false,
            cardDiagnostic: parsed.cardDiagnostic ?? 'variant_unclear',
          };
        }

        commitDetectedCard(
          card.droidId,
          card.variant,
          Boolean(card.hasOwnerControls),
          isManual,
          'Card Logged',
          parsed.rawSummary,
          card.kyberColor,
          card.detectedLocation ?? 'work',
          res.frameHash,
          card.isIconic,
          Boolean(card.isInactiveKyber),
          Boolean(res.forceNewCopy)
        );
        return {
          needsDecisionFallback: false,
          cardResolved: Boolean(card.hasOwnerControls),
          cardDiagnostic: parsed.cardDiagnostic ?? null,
        };
      } else {
        lastCardKeyRef.current = null;
        tradeFusionMachineRef.current = pruneExpiredTradeFusion(
          tradeFusionMachineRef.current,
          Date.now()
        );
        if (res.screenKind === 'droid_card') {
          if (isManual && parsed.cardDiagnostic) {
            pushDetection({
              type: 'error',
              summary: `Card scan unresolved: ${parsed.cardDiagnostic}`,
              rawLines: parsed.rawSummary,
            });
          }
          return {
            needsDecisionFallback: Boolean(parsed.cardDiagnostic),
            cardResolved: false,
            cardDiagnostic: parsed.cardDiagnostic ?? null,
          };
        }
        if (isManual && parsed.rawSummary.length === 0) {
          const nonEmptyRois = Object.entries(res.rois ?? {})
            .filter(([, lines]) => Array.isArray(lines) && lines.length > 0)
            .slice(0, 4)
            .map(([k, lines]) => `${k}: ${lines.join(' ')}`);
          pushDetection({
            type: 'hud',
            summary: `Scanned (${res.elapsedMs ?? 0}ms, ${res.screenKind ?? 'hud'}, ${res.monitorLabel ?? 'Display'}) · No active modal`,
            ...(nonEmptyRois.length > 0 ? { rawLines: nonEmptyRois } : {}),
          });
        } else if (isManual && parsed.rawSummary.length > 0) {
          pushDetection({
            type: 'hud',
            summary: parsed.rawSummary.join(' · '),
          });
        }
      }

      return { needsDecisionFallback: false, cardResolved: false, cardDiagnostic: parsed.cardDiagnostic ?? null };
    },
    [
      addDroidFromScan,
      applyFusion,
      applyTrade,
      commitDetectedCard,
      executeSellAction,
      promoteDroidByNameAndVariant,
      pushAlert,
      pushDetection,
      removeDroid,
      setCurrentRebirth,
      setCycleId,
      state.autoApplyUpgrades,
      state.autoRemoveSold,
      state.autoSyncRebirthScreen,
      state.currentRebirth,
      state.cycleId,
      state.inventory,
      state.sandcrawlerAlerts,
      state.scourgedex,
      state.telemetry.upgradeChipsText,
      state.visitingMode,
      syncScourgedexPage,
      syncDroidexPage,
      upcomingNeeds,
      updateSuperRebirth,
      updateTelemetry,
    ]
  );

  // Handle real-time push-stream events from Thread 1 (30 FPS) and Thread 2 (Background WinRT OCR)
  const handleScannerPushEvent = useCallback(
    (ev: ScannerPushEvent) => {
      if (ev.event === 'stream_metrics') {
        setStreamMetrics(ev);
        return;
      }

      if (ev.event === 'worker_error') {
        recordDiag('error', 'worker', ev.error);
        pushDetection({ type: 'error', summary: `Stream worker: ${ev.error}` });
        return;
      }

      if (ev.event === 'rebirth_activated') {
        const hasExactRank =
          typeof ev.rank === 'number' && Number.isFinite(ev.rank) && ev.rank >= 1 && ev.rank <= 55;
        const targetRb = hasExactRank
          ? Math.round(ev.rank as number)
          : Math.min(55, state.currentRebirth + 1);
        if (hasExactRank && state.currentRebirth >= 10 && targetRb < state.currentRebirth) {
          recordDiag(
            'info',
            'parser',
            `Ignoring implausible backward REBIRTH Rank ${targetRb} screen (current RB ${state.currentRebirth})`,
            { source: ev.source }
          );
          return;
        }
        if (!hasExactRank && Date.now() - lastRbAdvanceAtRef.current < 8_000) {
          recordDiag('info', 'parser', 'Ignoring REBIRTH ACTIVATED banner (RB already advanced recently)');
          return;
        }
        recordDiag(
          'info',
          'parser',
          hasExactRank
            ? `REBIRTH Rank ${targetRb} screen -> RB ${state.currentRebirth} -> ${targetRb}`
            : `REBIRTH ACTIVATED banner -> RB ${state.currentRebirth} -> ${targetRb}`,
          { source: ev.source }
        );
        if (targetRb !== state.currentRebirth) {
          lastRbAdvanceAtRef.current = Date.now();
          setCurrentRebirth(targetRb);
          pushDetection({
            type: 'rebirth_modal',
            summary: hasExactRank
              ? `Rebirth Rank ${targetRb} Complete! RB ${state.currentRebirth} → RB ${targetRb}`
              : `Rebirth Activated! RB ${state.currentRebirth} → RB ${targetRb}`,
          });
        }
        return;
      }

      if (ev.event === 'raw_input') {
        wgcWatcherRef.current?.handleRawInput(ev);
        return;
      }

      if (ev.event === 'input_signal') {
        recordDiag('info', 'sell', `Input trigger: ${ev.action} (${ev.source})`, {
          screenKind: ev.screenKind,
          nx: ev.nx,
          ny: ev.ny,
        });
        if (ev.action === 'select_droid_click') {
          if (ev.droidId) {
            pendingTurnInRef.current = {
              droidId: ev.droidId,
              variant: (ev.variant as VariantId | null) ?? null,
              ts: ev.ts || Date.now(),
            };
          }
          return;
        }
        if (ev.action === 'cancel_hand_in') {
          pendingTurnInRef.current = null;
          return;
        }
        if (ev.action === 'confirm_hand_in') {
          const pending = pendingTurnInRef.current;
          pendingTurnInRef.current = null;
          const nowMs = ev.ts || Date.now();
          if (
            pending &&
            nowMs - pending.ts <= 15_000 &&
            state.autoRemoveSold &&
            !state.visitingMode
          ) {
            const match =
              (pending.variant
                ? state.inventory.find(
                    (i) => i.droidId === pending.droidId && i.variant === pending.variant
                  )
                : null) ?? state.inventory.find((i) => i.droidId === pending.droidId);
            if (match) {
              if (match.variant === 'SCOURGE') {
                recentlyRemovedScourgeRef.current.set(match.droidId, nowMs);
              }
              removeDroid(match.uid);
              setUndoNotice({
                id: `${nowMs}-${match.uid}`,
                kind: 'removed',
                titleLabel: 'Droid Handed In',
                source: 'scan',
                message: `Handed in ${match.droidId} (${getVariantLabel(match.variant, match.kyberColor)})`,
                droidId: match.droidId,
                variant: match.variant,
                removedItem: match,
                timestamp: nowMs,
              });
              pushDetection({
                type: 'sell_modal',
                summary: `Turn-in confirmed: removed ${match.droidId} [${match.variant}]`,
              });
            }
          }
          return;
        }
        if (ev.action === 'close_card' || ev.action === 'confirm_sell') {
          clearHideCardToastTimer();
          lastCloseCardAtRef.current = Date.now();
          setActiveCardToast(null);
        }
        const { next, action } = onInputSignal(
          sellMachineRef.current,
          {
            action: ev.action,
            source: ev.source,
            screenKind: ev.screenKind,
          },
          ev.ts || Date.now()
        );
        sellMachineRef.current = next;
        executeSellAction(action);
        return;
      }

      if (ev.event === 'modal_transition') {
        recordDiag('info', 'probe', `${ev.prevKind} -> ${ev.screenKind}`, {
          conf: ev.confidence,
          scale: ev.hudScale,
          tpl: ev.usedTemplate,
          ...(ev.diagnostics ? { diag: ev.diagnostics } : {}),
        });
        if (ev.screenKind === 'droid_card') {
          clearHideCardToastTimer();
        } else if (ev.screenKind === 'hud') {
          // ~400ms grace period before clearing on noisy OCR transition to 'hud' so a single
          // dropped frame while viewing a card never flashes/re-shows the floating toast.
          if (hideCardToastTimerRef.current === null) {
            hideCardToastTimerRef.current = window.setTimeout(() => {
              hideCardToastTimerRef.current = null;
              setActiveCardToast(null);
            }, 400);
          }
        } else {
          // Instant clear on sell_modal, droid_sold, upgrade_modal, rebirth_modal, super_rebirth_modal
          clearHideCardToastTimer();
          setActiveCardToast(null);
        }
        if (ev.screenKind !== 'droid_card') {
          openCardLockedVariantRef.current = null;
        }
        if (ev.screenKind === 'hud') {
          lastCardKeyRef.current = null;
          lastNativeDeepHashRef.current = null;
        }
        setLastScanInfo({
          monitorLabel: ev.monitorLabel || 'Primary Display',
          screenKind: ev.screenKind,
          elapsedMs: 1,
          at: ev.ts || Date.now(),
        });

        // Verify or commit pending upgrade when exiting upgrade_modal
        if (
          pendingUpgradeRef.current &&
          !pendingUpgradeRef.current.closedAt &&
          ev.screenKind !== 'upgrade_modal' &&
          ev.screenKind !== 'droid_card'
        ) {
          const pending = pendingUpgradeRef.current;
          const canVerifyChips =
            pending.preChips != null &&
            pending.chipCost != null &&
            pending.chipCost >= Math.max(20, pending.preChips * 0.015) &&
            Boolean(
              (wgcWatcherRef.current?.isRunning() && wgcWatcherRef.current?.isPaddleReady()) ||
                (state.autoScanEnabled && window.droidHud?.triggerHudRefresh && paddleStatus?.ready)
            );
          pending.closedAt = Date.now();
          if (canVerifyChips) {
            wgcWatcherRef.current?.triggerImmediateHudRefresh();
            void window.droidHud?.triggerHudRefresh?.();
          }
          const waitMs = canVerifyChips ? 900 : 450;
          if (pending.fallbackTimerId) window.clearTimeout(pending.fallbackTimerId);
          pending.fallbackTimerId = window.setTimeout(() => {
            const cur = pendingUpgradeRef.current;
            if (!cur || cur !== pending) return;
            pendingUpgradeRef.current = null;
            lastUpgradeLogKeyRef.current = null;
            if (state.autoApplyUpgrades) {
              promoteDroidByNameAndVariant(cur.droidId, cur.fromVariant, cur.toVariant);
              recordDiag('info', 'parser', `Auto-Promoted: ${cur.droidId} (${cur.fromVariant} -> ${cur.toVariant})`);
              setUndoNotice({
                id: `${Date.now()}`,
                kind: 'upgraded',
                titleLabel: 'Tier Upgraded',
                source: 'scan',
                message: `Upgraded ${cur.droidId} to ${VARIANT_STYLES[cur.toVariant].label}`,
                droidId: cur.droidId,
                variant: cur.toVariant,
                prevVariant: cur.fromVariant,
                timestamp: Date.now(),
              });
              pushDetection({
                type: 'upgrade_modal',
                summary: `Auto-Promoted: ${cur.droidId} (${cur.fromVariant} -> ${cur.toVariant})`,
              });
            }
          }, waitMs);
        }

        const { next, action } = onModalTransition(
          sellMachineRef.current,
          ev.screenKind,
          ev.ts || Date.now()
        );
        sellMachineRef.current = next;
        executeSellAction(action);
        return;
      }

      if (ev.event === 'ocr_result') {
        const { needsDecisionFallback, cardResolved, cardDiagnostic } = processScanResult(ev, false, true, {
          mode: ev.ocrMode,
          stage: ev.ocrStage,
        });
        if (ev.screenKind === 'droid_card') {
          if (wgcWatcherRef.current?.isRunning()) {
            wgcWatcherRef.current.markCardOcrOutcome(ev.frameHash, cardResolved);
          } else if (!cardResolved && ev.frameHash && ev.frameHash !== lastNativeDeepHashRef.current) {
            lastNativeDeepHashRef.current = ev.frameHash;
            void window.droidHud?.retryCardDeep?.();
          }
          // Surface a clear throttled diagnostic notice if Stage 2 Deep Pass still could not read the card
          if (!cardResolved && ev.ocrStage === 'deep' && cardDiagnostic) {
            const now = Date.now();
            if (now - lastCardFailNoticeAtRef.current > 4000) {
              lastCardFailNoticeAtRef.current = now;
              pushDetection({
                type: 'error',
                summary: `Card detected but OCR unresolved: ${cardDiagnostic}`,
              });
            }
          }
        }
        if (needsDecisionFallback) {
          triggerDecisionFallback(ev, false);
        }
      }
    },
    [
      clearHideCardToastTimer,
      executeSellAction,
      paddleStatus?.ready,
      processScanResult,
      promoteDroidByNameAndVariant,
      pushDetection,
      removeDroid,
      setCurrentRebirth,
      state.autoApplyUpgrades,
      state.autoRemoveSold,
      state.autoScanEnabled,
      state.currentRebirth,
      state.inventory,
      state.visitingMode,
      triggerDecisionFallback,
    ]
  );

  const handleScannerPushEventRef = useRef(handleScannerPushEvent);
  handleScannerPushEventRef.current = handleScannerPushEvent;

  const runLiveScan = useCallback(
    async (isManual = false) => {
      if (!window.droidHud?.scanScreen) {
        if (isManual) {
          pushDetection({
            type: 'hud',
            summary: 'Live Screen Watcher requires the Droid Tycoon HUD desktop app.',
          });
        }
        return;
      }
      if (scanInFlightRef.current) return;
      scanInFlightRef.current = true;
      setIsScanning(true);
      try {
        // When live WGC + PaddleOCR ONNX is active, run an immediate color-independent Text-First pass!
        if (
          isManual &&
          wgcWatcherRef.current?.isRunning() &&
          wgcWatcherRef.current?.isPaddleReady()
        ) {
          const handled = await wgcWatcherRef.current.scanNowTextFirst();
          if (handled) return;
        }
        const wantFallbackImage = Boolean(state.geminiDecisionEnabled && hasGeminiKey);
        const res = await window.droidHud.scanScreen(
          state.selectedMonitor,
          isManual,
          wantFallbackImage,
          !isManual
        );
        const { needsDecisionFallback } = processScanResult(res, isManual, false);
        if (needsDecisionFallback) {
          triggerDecisionFallback(res, isManual);
        }
      } finally {
        scanInFlightRef.current = false;
        setIsScanning(false);
      }
    },
    [hasGeminiKey, processScanResult, pushDetection, state.geminiDecisionEnabled, state.selectedMonitor, triggerDecisionFallback]
  );

  const runLiveScanRef = useRef(runLiveScan);
  runLiveScanRef.current = runLiveScan;

  const handleTestScreenshot = useCallback(async () => {
    if (!window.droidHud?.pickScreenshot || !window.droidHud?.scanFile) {
      pushDetection({
        type: 'error',
        summary: 'File screenshot test requires running inside the desktop app.',
      });
      return;
    }
    const filePath = await window.droidHud.pickScreenshot();
    if (!filePath) return;
    setIsScanning(true);
    try {
      // Prefer Text-First PaddleOCR ONNX on screenshot files when ready
      if (window.droidHud.ocrPaddleFile && paddleStatus?.ready) {
        const paddleRes = await window.droidHud.ocrPaddleFile(filePath, 960);
        if (paddleRes?.ok && Array.isArray(paddleRes.texts) && paddleRes.texts.length > 0) {
          const built = parseTextFirstFrame(
            paddleRes.texts,
            paddleRes.resizedImageWidth || 960,
            paddleRes.resizedImageHeight || 540,
            {
              elapsedMs: paddleRes.elapsedMs ?? 0,
              frameHash: `file-${Date.now().toString(36)}`,
              monitorLabel: 'Test Image',
            }
          );
          processScanResult(built.scan, true, false, { mode: 'paddle_onnx', stage: 'manual' });
          return;
        }
      }
      const res = await window.droidHud.scanFile(filePath);
      processScanResult(res, true, false);
    } finally {
      setIsScanning(false);
    }
  }, [paddleStatus?.ready, processScanResult, pushDetection]);

  const handleCalibrateAnchor = useCallback(
    async (anchor: 'droid_card' | 'sell_modal' | 'droid_sold') => {
      if (!window.droidHud?.calibrateAnchor) {
        pushDetection({
          type: 'error',
          summary: 'Live Anchor Calibration is not required in PaddleOCR Text-First mode.',
        });
        return;
      }
      setCalibratingAnchor(anchor);
      try {
        // Prefer calibrating directly from live GPU WGC stream when active!
        if (wgcWatcherRef.current?.isRunning()) {
          const wgcRes = await wgcWatcherRef.current.calibrateFromLiveFrames(anchor);
          if (wgcRes.ok) {
            const cal = await window.droidHud.getCalibration?.();
            if (cal) setCalibrationSummary(cal);
            pushDetection({
              type: 'hud',
              summary: `Calibrated ${anchor} via WGC-GPU (${wgcRes.resKey ?? 'display'}, ${wgcRes.activePixels ?? 0} masked static pixels)`,
            });
            return;
          }
        }

        const res = await window.droidHud.calibrateAnchor({
          anchor,
          monitorIndex: state.selectedMonitor,
        });
        if (res.ok) {
          if (res.calibration) setCalibrationSummary(res.calibration);
          pushDetection({
            type: 'hud',
            summary: `Calibrated ${anchor} template (${res.resKey ?? 'display'}, ${res.activePixels ?? 0} masked static UI pixels)`,
          });
        } else {
          pushDetection({
            type: 'error',
            summary: `Calibration failed: ${res.error ?? 'unknown error'}`,
          });
        }
      } finally {
        setCalibratingAnchor(null);
      }
    },
    [pushDetection, state.selectedMonitor]
  );

  const handleResetCalibration = useCallback(async () => {
    if (!window.droidHud?.resetCalibration) return;
    const res = await window.droidHud.resetCalibration();
    wgcWatcherRef.current?.loadRawTemplates([]);
    if (res.ok) {
      setCalibrationSummary(res.calibration ?? {});
      pushDetection({
        type: 'hud',
        summary: 'Reset calibrated templates — using built-in button-stack anchors',
      });
    }
  }, [pushDetection]);

  const handleAutoSyncHudLayout = useCallback(async () => {
    const watcher = wgcWatcherRef.current;
    if (!watcher?.isRunning()) {
      pushDetection({
        type: 'error',
        summary: 'Turn Live Watcher ON with the game HUD visible before auto-syncing layout.',
      });
      return;
    }
    setSyncingHudLayout(true);
    try {
      const res = await watcher.autoCalibrateHudLayout();
      if (res.ok && res.hudLayout) {
        setScannerConfig({ hudLayout: res.hudLayout });
        pushDetection({
          type: 'hud',
          summary: `Auto-Synced HUD Layout: ${res.hudLayout.summary}`,
        });
      } else {
        pushDetection({
          type: 'error',
          summary: res.error || 'Could not auto-detect game HUD positions.',
        });
      }
    } finally {
      setSyncingHudLayout(false);
    }
  }, [pushDetection, setScannerConfig]);

  const handleResetHudLayout = useCallback(() => {
    setScannerConfig({ hudLayout: null });
    wgcWatcherRef.current?.setHudLayout(null);
    pushDetection({
      type: 'hud',
      summary: 'Reset HUD scale layout to automatic 80% / 100% defaults',
    });
  }, [pushDetection, setScannerConfig]);

  const handleCheckUpdates = useCallback(async () => {
    await window.droidHud?.checkForUpdates?.();
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    wgcWatcherRef.current?.stop();
    await new Promise((r) => window.setTimeout(r, 150));
    await window.droidHud?.installUpdate?.();
  }, []);

  const handleInspectVision = useCallback(async () => {
    if (window.droidHud?.inspectVision) {
      setInspectingVision(true);
      try {
        const res = await window.droidHud.inspectVision(state.selectedMonitor);
        setVisionInspection(res);
        if (res.ok) {
          pushDetection({
            type: 'hud',
            summary: `Vision Check (${res.elapsedMs}ms): ${res.screenKind} · ${res.fullBoxCount} frame / ${res.hudBoxCount} HUD boxes`,
          });
        }
      } finally {
        setInspectingVision(false);
      }
      return;
    }
    const watcher = wgcWatcherRef.current;
    if (!watcher?.isRunning()) {
      setVisionInspection({
        ok: false,
        error: 'Turn Live Watcher ON (with the game visible on Target Monitor) to inspect live bounding boxes.',
        ts: Date.now(),
        width: 0,
        height: 0,
        elapsedMs: 0,
        screenKind: 'hud',
        fullBoxCount: 0,
        hudBoxCount: 0,
        modalSummary: null,
        hudSummary: null,
        detectedWords: [],
      });
      return;
    }
    setInspectingVision(true);
    try {
      const res = await watcher.inspectLiveVision();
      setVisionInspection(res);
      if (res.ok) {
        pushDetection({
          type: 'hud',
          summary: `Vision Check (${res.elapsedMs}ms): ${res.screenKind} · ${res.fullBoxCount} frame / ${res.hudBoxCount} HUD boxes`,
        });
      }
    } finally {
      setInspectingVision(false);
    }
  }, [pushDetection, state.selectedMonitor]);

  const buildBugReportBundle = useCallback(async (): Promise<BugReportBundle> => {
    let appInfo: BugReportBundle['appInfo'] = {
      version: 'web-preview',
      platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
      isElectron: Boolean(window.droidHud?.isElectron),
    };
    if (window.droidHud?.getDiagInfo) {
      try {
        const info = await window.droidHud.getDiagInfo();
        if (info) appInfo = info;
      } catch {
        // fallback to defaults
      }
    }

    let lastProbe: LiveProbeSnapshot | null = null;
    if (wgcWatcherRef.current?.isRunning()) {
      lastProbe = wgcWatcherRef.current.captureDebugSnapshot();
      // Attach crisp PaddleOCR bounding-box highlight overlay to the exported Bug Report when active!
      if (lastProbe && wgcWatcherRef.current.isPaddleReady()) {
        try {
          const vision = await wgcWatcherRef.current.inspectLiveVision();
          if (vision.ok && vision.annotatedPngDataUrl) {
            lastProbe = {
              ...lastProbe,
              screenKind: vision.screenKind,
              annotatedProbePngDataUrl: vision.annotatedPngDataUrl,
            };
          }
        } catch {
          // keep baseline probe snapshot
        }
      }
    } else if (window.droidHud?.captureNativeDebugSnapshot) {
      try {
        const snap = await window.droidHud.captureNativeDebugSnapshot(state.selectedMonitor);
        if (snap?.ok) {
          let annotatedProbePngDataUrl = snap.annotatedProbePngDataUrl;
          let screenKind = snap.screenKind ?? 'hud';
          if (window.droidHud.inspectVision) {
            try {
              const vision = await window.droidHud.inspectVision(state.selectedMonitor);
              if (vision.ok) {
                screenKind = vision.screenKind;
                if (vision.annotatedPngDataUrl) {
                  annotatedProbePngDataUrl = vision.annotatedPngDataUrl;
                }
              }
            } catch {
              // keep baseline snapshot
            }
          }
          lastProbe = {
            ts: snap.ts ?? Date.now(),
            screenKind,
            confidence: snap.confidence ?? 0.95,
            hudScale: snap.hudScale ?? 1,
            usedTemplate: Boolean(snap.usedTemplate),
            visualVariant: snap.visualVariant ?? 'BASE',
            width: snap.width ?? 0,
            height: snap.height ?? 0,
            diagnostics: snap.diagnostics ?? {
              rawBars: 0,
              alignedButtons: 0,
              cardDark: 0,
              sellOrange: 0,
              sellMatchedRows: 0,
              tplCardScore: 0,
              tplSellScore: 0,
              rejectReason: '',
            },
            annotatedProbePngDataUrl,
            rawFramePngDataUrl: snap.rawFramePngDataUrl,
          };
        }
      } catch {
        // ignore native snapshot timeout
      }
    }

    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      appInfo,
      settings: {
        captureEngine: state.captureEngine,
        selectedMonitor: state.selectedMonitor,
        streamFps: state.streamFps,
        autoScanEnabled: state.autoScanEnabled,
        inputTriggersEnabled: state.inputTriggersEnabled,
        autoApplyCardAdds: state.autoApplyCardAdds,
        autoApplyUpgrades: state.autoApplyUpgrades,
        autoRemoveSold: state.autoRemoveSold,
        visitingMode: state.visitingMode,
        hideFromCapture: Boolean(state.hideFromCapture),
        hudLayout: state.hudLayout ?? null,
        calibration: calibrationSummary,
      },
      streamMetrics,
      lastProbe,
      lastOcr: lastOcrDebugRef.current,
      lastCardOcr: lastCardOcrDebug,
      lastHudOcr: lastHudOcrDebug,
      recentFeed: state.detectionLog.slice(0, 40),
      diagnostics: diagLogger.getAll(),
    };
  }, [
    calibrationSummary,
    lastCardOcrDebug,
    lastHudOcrDebug,
    state.autoApplyCardAdds,
    state.autoApplyUpgrades,
    state.autoRemoveSold,
    state.autoScanEnabled,
    state.captureEngine,
    state.detectionLog,
    state.hideFromCapture,
    state.hudLayout,
    state.inputTriggersEnabled,
    state.selectedMonitor,
    state.streamFps,
    state.visitingMode,
    streamMetrics,
  ]);

  const handleExportBugReport = useCallback(async () => {
    setExportingBugReport(true);
    try {
      const bundle = await buildBugReportBundle();
      if (window.droidHud?.exportBugReport) {
        const res = await window.droidHud.exportBugReport(bundle);
        if (res.ok) {
          setBugReportNotice('Saved bug report bundle + frame snapshot & opened folder.');
          pushDetection({
            type: 'hud',
            summary: `Bug report saved (${res.filePath?.split(/[\\/]/).pop() ?? 'bundle.json'})`,
          });
        } else {
          setBugReportNotice(`Export failed: ${res.error || 'unknown error'}`);
        }
      } else {
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `droid-tycoon-bug-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setBugReportNotice('Downloaded bug report JSON.');
      }
    } finally {
      setExportingBugReport(false);
    }
  }, [buildBugReportBundle, pushDetection]);

  const handleCopyDebugLog = useCallback(async () => {
    setExportingBugReport(true);
    try {
      const bundle = await buildBugReportBundle();
      const text = formatDiagnosticSummaryText(bundle);
      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setBugReportNotice(
        copied
          ? 'Copied diagnostic summary to clipboard — paste into Discord.'
          : 'Could not copy to clipboard — try Save Bug Report instead.'
      );
    } catch {
      setBugReportNotice('Could not copy to clipboard — try Save Bug Report instead.');
    } finally {
      setExportingBugReport(false);
    }
  }, [buildBugReportBundle]);

  const handleOpenLogsFolder = useCallback(async () => {
    if (!window.droidHud?.openLogsFolder) {
      setBugReportNotice('Disk logs folder is only available in the desktop app.');
      return;
    }
    const res = await window.droidHud.openLogsFolder();
    if (!res.ok) {
      setBugReportNotice(`Could not open logs folder: ${res.error || 'unknown error'}`);
    }
  }, []);

  // Electron IPC listeners, monitor list, calibration status, & server-side Gemini env check
  useEffect(() => {
    const bridge = window.droidHud;
    if (!bridge) return;
    bridge.getMonitors?.().then((m) => setMonitors(m));
    bridge.hasGeminiKey?.().then((ok) => setHasGeminiKey(Boolean(ok)));
    bridge.getCalibration?.().then((cal) => setCalibrationSummary(cal || {}));
    bridge.getDiagInfo?.().then((info) => {
      if (info?.version) setAppVersion(info.version);
    }).catch(() => {});

    let paddleTimer: number | null = null;
    let disposed = false;
    let paddleAttempts = 0;
    const MAX_PADDLE_ATTEMPTS = 60;
    const pollPaddle = () => {
      bridge.getPaddleStatus?.().then((st) => {
        if (disposed || !st) return;
        setPaddleStatus(st);
        if (!st.ready && !st.error && paddleAttempts < MAX_PADDLE_ATTEMPTS) {
          paddleAttempts += 1;
          paddleTimer = window.setTimeout(pollPaddle, 1000);
        }
      }).catch(() => {
        if (disposed || paddleAttempts >= MAX_PADDLE_ATTEMPTS) return;
        paddleAttempts += 1;
        paddleTimer = window.setTimeout(pollPaddle, 1000);
      });
    };
    pollPaddle();

    const offClick = bridge.onClickThroughChanged((val) => setIsClickThrough(val));
    const offScan = bridge.onTriggerScan(() => runLiveScanRef.current(true));
    const offMode = bridge.onToggleMode(() => handleToggleMode());
    const offEvent = bridge.onScannerEvent?.((ev) => handleScannerPushEventRef.current(ev));
    const offUpd = bridge.onUpdaterStatus?.((ev) => setUpdateStatus(ev));

    return () => {
      disposed = true;
      if (paddleTimer) window.clearTimeout(paddleTimer);
      offClick?.();
      offScan?.();
      offMode?.();
      offEvent?.();
      offUpd?.();
    };
  }, [handleToggleMode]);

  // Sync optional capture protection (off by default so Discord streams are never blocked)
  useEffect(() => {
    void window.droidHud?.setCaptureProtection?.(Boolean(state.hideFromCapture));
  }, [state.hideFromCapture]);

  const streamDesiredRef = useRef(false);
  const streamStopTimerRef = useRef<number | null>(null);

  // Start / Stop live stream watcher (Primary: Electron GPU WGC + WH_MOUSE_LL/WH_KEYBOARD_LL hooks; Auto-Fallback: Native Rust stream)
  useEffect(() => {
    const bridge = window.droidHud;
    if (!bridge) return;

    if (streamStopTimerRef.current !== null) {
      window.clearTimeout(streamStopTimerRef.current);
      streamStopTimerRef.current = null;
    }

    const effectiveFps = state.autoScanEnabled ? state.streamFps : 0;
    const stopAll = () => {
      if (wgcWatcherRef.current) {
        wgcWatcherRef.current.stop();
        wgcWatcherRef.current = null;
      }
      void bridge.stopStream?.();
      void bridge.stopInputHooks?.();
    };

    if (effectiveFps <= 0) {
      streamDesiredRef.current = false;
      setStreamMetrics(null);
      stopAll();
      return;
    }

    streamDesiredRef.current = true;
    let cancelled = false;
    const includeCardImage = Boolean(state.geminiDecisionEnabled && hasGeminiKey);

    const startNativeFallback = async () => {
      if (cancelled || !bridge.startStream) return;
      const res = await bridge.startStream({
        monitorIndex: state.selectedMonitor,
        fps: Math.min(30, effectiveFps),
        inputTriggers: state.inputTriggersEnabled,
        includeCardImage,
      });
      if (!cancelled && res?.calibration) {
        setCalibrationSummary(res.calibration);
      }
    };

    const boot = async () => {
      if (state.captureEngine === 'wgc' && bridge.getDesktopSource && bridge.ocrBandSheet) {
        const watcher = new WgcLiveWatcher({
          monitorIndex: state.selectedMonitor,
          fps: effectiveFps,
          inputTriggers: state.inputTriggersEnabled,
          includeCardImage,
          hudLayout: state.hudLayout ?? null,
          onHudLayoutSynced: (layout) => {
            setScannerConfig({ hudLayout: layout });
            pushDetection({
              type: 'hud',
              summary: `Auto-Synced HUD Layout: ${layout.summary}`,
            });
          },
          onEvent: (ev) => handleScannerPushEventRef.current(ev),
          onFatalError: (err) => {
            if (cancelled) return;
            pushDetection({ type: 'error', summary: err });
            watcher.stop();
            if (wgcWatcherRef.current === watcher) {
              wgcWatcherRef.current = null;
            }
            void startNativeFallback();
          },
        });
        const wgcStart = await watcher.start();
        if (cancelled) {
          watcher.stop();
          return;
        }
        if (wgcStart.ok) {
          wgcWatcherRef.current = watcher;
          return;
        }
        watcher.stop();
      }
      await startNativeFallback();
    };

    void boot();

    return () => {
      cancelled = true;
      // Delay stop slightly so React StrictMode double-mounts / rapid dep updates never kill the active watcher
      streamDesiredRef.current = false;
      streamStopTimerRef.current = window.setTimeout(() => {
        streamStopTimerRef.current = null;
        if (!streamDesiredRef.current) {
          stopAll();
        }
      }, 200);
    };
  }, [
    hasGeminiKey,
    state.autoScanEnabled,
    state.captureEngine,
    state.geminiDecisionEnabled,
    state.inputTriggersEnabled,
    state.selectedMonitor,
    state.streamFps,
  ]);

  const handleSellAllSafe = useCallback(
    (uids: string[]) => {
      if (uids.length === 0) return;
      const uidSet = new Set(uids);
      const removedItems = state.inventory.filter((i) => uidSet.has(i.uid));
      for (const uid of uids) {
        removeDroid(uid);
      }
      if (removedItems.length > 0) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed_bulk',
          titleLabel: 'Cleared Safe-to-Sell',
          source: 'manual',
          message: `Removed ${removedItems.length} safe-to-sell droid${removedItems.length === 1 ? '' : 's'}`,
          removedItems,
          timestamp: Date.now(),
        });
      }
    },
    [removeDroid, state.inventory]
  );

  const handleClearInventoryWithUndo = useCallback(() => {
    if (state.inventory.length === 0) return;
    const removedItems = [...state.inventory];
    clearInventory();
    setUndoNotice({
      id: `${Date.now()}`,
      kind: 'removed_bulk',
      titleLabel: 'Cleared Base Log',
      source: 'manual',
      message: `Cleared all ${removedItems.length} droids from base log`,
      removedItems,
      timestamp: Date.now(),
    });
  }, [clearInventory, state.inventory]);

  const handleCompleteRebirth = useCallback(
    (nextRb: number) => {
      const prev = state.currentRebirth;
      setCurrentRebirth(nextRb);
      if (nextRb !== prev) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'rebirth',
          titleLabel: 'Rebirth Complete',
          source: 'manual',
          message: `Advanced RB ${prev} → RB ${nextRb}`,
          prevRebirth: prev,
          timestamp: Date.now(),
        });
      }
    },
    [setCurrentRebirth, state.currentRebirth]
  );

  const handlePerformSuperRebirth = useCallback(
    (nextCycleId?: CycleId) => {
      sellMachineRef.current = createInitialSellMachineState();
      lastCardKeyRef.current = null;
      lastRebirthKeyRef.current = null;
      lastSuperKeyRef.current = null;
      pendingUpgradeRef.current = null;
      performSuperRebirth(nextCycleId);
    },
    [performSuperRebirth]
  );

  const isElectron = typeof window !== 'undefined' && Boolean(window.droidHud?.isElectron);
  const useFloatingToast = isElectron && state.floatingCardToast !== false;

  // Auto-dismiss transient floating flash pills (auto-log / auto-sell / upgrade / rebirth ready)
  useEffect(() => {
    if (!flashToast) return;
    const ms = flashToast.kind === 'rebirth_ready' ? 3200 : 1400;
    const timer = setTimeout(() => setFlashToast((cur) => (cur?.id === flashToast.id ? null : cur)), ms);
    return () => clearTimeout(timer);
  }, [flashToast]);

  // Trigger compact floating confirmation pill whenever a live scan logs, removes, or upgrades a droid
  useEffect(() => {
    if (!isElectron || !undoNotice || undoNotice.source !== 'scan') return;
    if (lastFlashNoticeTsRef.current === undoNotice.timestamp) return;
    lastFlashNoticeTsRef.current = undoNotice.timestamp;
    const variantLabel = undoNotice.variant ? VARIANT_STYLES[undoNotice.variant]?.label ?? undoNotice.variant : '';
    if (undoNotice.kind === 'added') {
      setFlashToast({
        id: undoNotice.timestamp,
        kind: 'added',
        title: `Logged ${undoNotice.droidId ?? 'Droid'}`,
        subtitle: variantLabel || undefined,
      });
    } else if (undoNotice.kind === 'removed') {
      setFlashToast({
        id: undoNotice.timestamp,
        kind: 'removed',
        title: `Sold & removed ${undoNotice.droidId ?? 'Droid'}`,
        subtitle: variantLabel || undefined,
      });
    } else if (undoNotice.kind === 'upgraded') {
      const fromLabel = undoNotice.prevVariant ? VARIANT_STYLES[undoNotice.prevVariant]?.label : null;
      setFlashToast({
        id: undoNotice.timestamp,
        kind: 'upgraded',
        title: `Upgraded ${undoNotice.droidId ?? 'Droid'}`,
        subtitle: fromLabel && variantLabel ? `${fromLabel} → ${variantLabel}` : variantLabel || undefined,
      });
    } else if (undoNotice.kind === 'fusion' || undoNotice.kind === 'trade') {
      setFlashToast({
        id: undoNotice.timestamp,
        kind: 'added',
        title: undoNotice.titleLabel || (undoNotice.kind === 'fusion' ? 'Fusion Complete' : 'Trade Complete'),
        subtitle: undoNotice.message,
      });
    }
  }, [isElectron, undoNotice]);

  // Trigger Rebirth Ready pill on false -> true transition when all 3/3 droids and Credits are met
  const nextRbProgress = useMemo(
    () => getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth),
    [state.inventory, state.cycleId, state.currentRebirth]
  );

  // Detect forward rebirths (manual OR auto-synced) and pop up newly Safe-to-Sell droids!
  useEffect(() => {
    const timer = window.setTimeout(() => {
      prevRbTrackerRef.current.ready = true;
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const prev = prevRbTrackerRef.current;
    const nextRb = state.currentRebirth;
    const sameCycle = prev.cycleId === state.cycleId;
    const diff = nextRb - prev.rb;
    prevRbTrackerRef.current = { cycleId: state.cycleId, rb: nextRb, ready: prev.ready };

    if (!prev.ready || !sameCycle || diff < 1 || diff > 5) return;
    lastRbAdvanceAtRef.current = Date.now();

    const unlocked = getNewlySafeToSellAfterRebirth({
      inventory: state.inventory,
      cycleId: state.cycleId,
      prevRebirth: prev.rb,
      nextRebirth: nextRb,
      options: state.advisorOptions,
    });
    if (unlocked.length === 0) return;

    setRebirthSellNotice({ prevRb: prev.rb, nextRb, items: unlocked });
    if (isElectron) {
      setFlashToast({
        id: Date.now(),
        kind: 'rebirth_ready',
        title: `RB ${nextRb}: ${unlocked.length} Safe to Sell`,
        subtitle: unlocked
          .slice(0, 3)
          .map((i) => i.droidId)
          .join(', '),
      });
    }
  }, [isElectron, state.advisorOptions, state.currentRebirth, state.cycleId, state.inventory]);

  useEffect(() => {
    if (!isElectron || !nextRbProgress.step) return;
    const requiredCredits = parseCompactNumber(nextRbProgress.step.credits);
    const liveCredits = parseCompactNumber(state.telemetry.creditsText);
    const hasAllDroids =
      nextRbProgress.slots.length > 0 && nextRbProgress.metCount >= nextRbProgress.slots.length;
    const hasCredits = requiredCredits !== null && liveCredits !== null && liveCredits >= requiredCredits;
    if (hasAllDroids && hasCredits) {
      if (lastRebirthReadyRef.current !== nextRbProgress.step.to) {
        lastRebirthReadyRef.current = nextRbProgress.step.to;
        setFlashToast({
          id: Date.now(),
          kind: 'rebirth_ready',
          title: `Rebirth ${nextRbProgress.step.to} Ready`,
          subtitle: `${nextRbProgress.metCount}/${nextRbProgress.slots.length} droids & ${nextRbProgress.step.credits} met`,
        });
      }
    } else if (lastRebirthReadyRef.current === nextRbProgress.step.to && (!hasAllDroids || !hasCredits)) {
      lastRebirthReadyRef.current = null;
    }
  }, [isElectron, nextRbProgress, state.telemetry.creditsText]);

  const refreshFriendProfiles = useCallback(async () => {
    const codes = friendSyncCodesKey ? friendSyncCodesKey.split(',') : [];
    if (codes.length === 0) {
      setFriendProfiles({});
      return;
    }
    const res = await fetchFriendProfiles(codes);
    if (res.ok) {
      setFriendProfiles(res.profiles);
      setFriendSyncError(null);
    } else if (res.error) {
      setFriendSyncError(res.error);
    }
  }, [friendSyncCodesKey]);

  // Live Realtime + 30s fallback refresh for linked friends (strictly read-only; never mutates local state)
  useEffect(() => {
    const codes = friendSyncCodesKey ? friendSyncCodesKey.split(',') : [];
    if (codes.length === 0) {
      setFriendProfiles({});
      return;
    }
    void refreshFriendProfiles();
    const unsubscribe = subscribeFriendProfiles(codes, (profile) => {
      setFriendProfiles((prev) => ({
        ...prev,
        [profile.shareCode]: profile,
      }));
    });
    const timer = window.setInterval(() => {
      void refreshFriendProfiles();
    }, 30000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [friendSyncCodesKey, refreshFriendProfiles]);

  const buddyWindowPayload = useMemo(
    () => ({
      friends: state.friendSync.friends,
      friendProfiles,
      shareCode: state.friendSync.shareCode,
      syncStatus: friendSyncStatus,
      syncError: friendSyncError,
    }),
    [
      state.friendSync.friends,
      friendProfiles,
      state.friendSync.shareCode,
      friendSyncStatus,
      friendSyncError,
    ]
  );

  const buddyAutoOpenedRef = useRef(false);

  const handleOpenBuddyWindow = useCallback(() => {
    if (!window.droidHud?.openBuddyWindow) return;
    setBuddyWindowOpen(true);
    try {
      localStorage.setItem('droid_hud_buddy_popup_v1', '1');
    } catch {
      // ignore storage errors
    }
    void window.droidHud.openBuddyWindow(buddyWindowPayload);
  }, [buddyWindowPayload]);

  const handleCloseBuddyWindow = useCallback(() => {
    setBuddyWindowOpen(false);
    try {
      localStorage.setItem('droid_hud_buddy_popup_v1', '0');
    } catch {
      // ignore storage errors
    }
    void window.droidHud?.closeBuddyWindow?.();
  }, []);

  useEffect(() => {
    const off = window.droidHud?.onBuddyWindowClosed?.(() => {
      setBuddyWindowOpen(false);
      try {
        localStorage.setItem('droid_hud_buddy_popup_v1', '0');
      } catch {
        // ignore storage errors
      }
    });
    return () => off?.();
  }, []);

  useEffect(() => {
    if (buddyAutoOpenedRef.current || !isElectron || state.friendSync.friends.length === 0) return;
    let shouldReopen = false;
    try {
      shouldReopen = localStorage.getItem('droid_hud_buddy_popup_v1') === '1';
    } catch {
      shouldReopen = false;
    }
    if (!shouldReopen || !window.droidHud?.openBuddyWindow) {
      buddyAutoOpenedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      if (buddyAutoOpenedRef.current) return;
      buddyAutoOpenedRef.current = true;
      setBuddyWindowOpen(true);
      void window.droidHud?.openBuddyWindow?.(buddyWindowPayload);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isElectron, state.friendSync.friends.length, buddyWindowPayload]);

  useEffect(() => {
    if (!buddyWindowOpen || !window.droidHud?.updateBuddyData) return;
    void window.droidHud.updateBuddyData(buddyWindowPayload);
  }, [buddyWindowOpen, buddyWindowPayload]);

  // Debounced live publish of my own progress snapshot when Live Share is enabled
  useEffect(() => {
    if (!hydratedFromElectron) return;
    if (!state.friendSync.enabled) {
      setFriendSyncStatus('idle');
      return;
    }
    const snapshot = buildMyFriendSnapshot(state, nextRbProgress, upcomingNeeds);
    const dedupeKey = JSON.stringify({
      share_code: snapshot.share_code,
      display_name: snapshot.display_name,
      cycle_id: snapshot.cycle_id,
      current_rebirth: snapshot.current_rebirth,
      lookahead_scope: snapshot.lookahead_scope,
      target_rebirth: snapshot.target_rebirth,
      next_rebirth: snapshot.next_rebirth,
      upcoming_needs: snapshot.upcoming_needs,
      inventory_count: snapshot.inventory_count,
    });
    if (dedupeKey === lastFriendPushRef.current) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setFriendSyncStatus('syncing');
      void pushMyFriendSnapshot(state.friendSync.writeSecret, snapshot).then((res) => {
        if (cancelled) return;
        if (res.ok) {
          lastFriendPushRef.current = dedupeKey;
          setFriendSyncStatus('synced');
          setFriendSyncError(null);
        } else {
          setFriendSyncStatus('error');
          setFriendSyncError(res.error ?? 'Friend sync failed');
        }
      });
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    hydratedFromElectron,
    state.friendSync.enabled,
    state.friendSync.shareCode,
    state.friendSync.writeSecret,
    state.friendSync.displayName,
    state.cycleId,
    state.currentRebirth,
    state.advisorOptions,
    state.inventory,
    nextRbProgress,
    upcomingNeeds,
  ]);

  // Sync live Droid Info Panel verdict banner + transient flash pills to the floating top-right overlay window in Electron.
  // Guarded with a semantic key so unrelated inventory/verdict ticks never spam IPC or DWM during a toast.
  useEffect(() => {
    if (!isElectron || !window.droidHud?.showCardToast || !window.droidHud?.hideCardToast) return;
    if (!useFloatingToast || (!activeCardToast && !flashToast)) {
      if (toastVisibleRef.current) {
        toastVisibleRef.current = false;
        lastToastKeyRef.current = '';
        void window.droidHud.hideCardToast();
      }
      return;
    }
    const cardPayload = activeCardToast
      ? (() => {
          const verdict = evaluateScannedCardVerdict({
            inventory: state.inventory,
            verdicts,
            cycleId: state.cycleId,
            currentRebirth: state.currentRebirth,
            options: state.advisorOptions,
            droidId: activeCardToast.droidId,
            variant: activeCardToast.variant,
            kyberColor: activeCardToast.kyberColor,
            isIconic: activeCardToast.isIconic,
          });
          const timeline = getDroidNeedTimeline(
            activeCardToast.droidId,
            state.cycleId,
            state.currentRebirth,
            state.advisorOptions
          );
          const friendMatches = findFriendsNeedingDroid(
            activeCardToast.droidId,
            activeCardToast.variant,
            state.friendSync.friends,
            friendProfiles
          );
          return {
            droidId: activeCardToast.droidId,
            variant: activeCardToast.variant,
            ...(activeCardToast.kyberColor ? { kyberColor: activeCardToast.kyberColor } : {}),
            verdict,
            timeline,
            isIconic: Boolean(activeCardToast.isIconic),
            friendMatches,
          };
        })()
      : null;

    const nextKey = [
      cardPayload?.droidId ?? '',
      cardPayload?.variant ?? '',
      cardPayload?.kyberColor ?? '',
      cardPayload?.verdict?.kind ?? '',
      cardPayload?.friendMatches?.map((m) => `${m.shareCode}:${m.firstNeededRb}:${m.viaShortcutFor ?? ''}`).join(',') ?? '',
      flashToast?.id ?? '',
      state.selectedMonitor,
      state.currentRebirth,
      state.cycleId,
    ].join('|');
    if (toastVisibleRef.current && lastToastKeyRef.current === nextKey) return;
    toastVisibleRef.current = true;
    lastToastKeyRef.current = nextKey;

    void window.droidHud.showCardToast(
      {
        card: cardPayload,
        flash: flashToast,
        monitorIndex: state.selectedMonitor,
      },
      state.selectedMonitor
    );
  }, [
    isElectron,
    useFloatingToast,
    activeCardToast,
    flashToast,
    state.inventory,
    state.cycleId,
    state.currentRebirth,
    state.advisorOptions,
    state.selectedMonitor,
    verdicts,
    state.friendSync.friends,
    friendProfiles,
  ]);

  if (mode === 'deck') {
    return (
      <div
        className={`h-screen w-screen ${
          isElectron
            ? ''
            : 'bg-[radial-gradient(ellipse_at_top,#1B2332_0%,#0B0D13_55%,#07080C_100%)] p-2.5'
        }`}
      >
        <CommandDeck
          state={state}
          appVersion={appVersion}
          verdicts={verdicts}
          activeTab={deckTab}
          isScanning={isScanning}
          monitors={monitors}
          hasGeminiKey={hasGeminiKey}
          lastScanInfo={lastScanInfo}
          streamMetrics={streamMetrics}
          calibrationSummary={calibrationSummary}
          calibratingAnchor={calibratingAnchor}
          undoNotice={undoNotice}
          onUndoNotice={handleUndoNotice}
          onDismissUndo={() => setUndoNotice(null)}
          onDismissAlert={dismissAlert}
          onTabChange={setDeckTab}
          onToggleMode={handleToggleMode}
          onMinimize={() => window.droidHud?.minimize()}
          onClose={() => window.droidHud?.close()}
          onChangeCycle={setCycleId}
          onChangeRebirth={setCurrentRebirth}
          onCompleteRebirth={handleCompleteRebirth}
          onUpdateSuperRebirth={updateSuperRebirth}
          onPerformSuperRebirth={handlePerformSuperRebirth}
          onAddDroid={handleAddDroidWithNotice}
          onFulfillRebirthReq={handleFulfillRebirthReq}
          onUpdateVariant={handleUpdateVariantWithNotice}
          onUpdateLocation={updateDroidLocation}
          onUpgradeDroid={handleUpgradeDroidWithNotice}
          onRemoveDroid={handleRemoveWithUndo}
          onSellAllSafe={handleSellAllSafe}
          onToggleDroidex={toggleDroidexVariant}
          onUpdateAdvisorOptions={updateAdvisorOptions}
          onScanNow={() => runLiveScan(true)}
          onTestScreenshot={handleTestScreenshot}
          onCalibrateAnchor={handleCalibrateAnchor}
          onResetCalibration={handleResetCalibration}
          syncingHudLayout={syncingHudLayout}
          updateStatus={updateStatus}
          onAutoSyncHudLayout={handleAutoSyncHudLayout}
          onResetHudLayout={handleResetHudLayout}
          onCheckUpdates={handleCheckUpdates}
          onInstallUpdate={handleInstallUpdate}
          lastCardOcrDebug={lastCardOcrDebug}
          lastHudOcrDebug={lastHudOcrDebug}
          paddleStatus={paddleStatus}
          visionInspection={visionInspection}
          inspectingVision={inspectingVision}
          onInspectVision={handleInspectVision}
          exportingBugReport={exportingBugReport}
          bugReportNotice={bugReportNotice}
          onExportBugReport={handleExportBugReport}
          onCopyDebugLog={handleCopyDebugLog}
          onOpenLogsFolder={handleOpenLogsFolder}
          onToggleAutoScan={() =>
            setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
          }
          onToggleVisitingMode={() =>
            setScannerConfig({ visitingMode: !state.visitingMode })
          }
          onSetScannerConfig={setScannerConfig}
          onLoadDemo={loadDemoBase}
          onClearInventory={handleClearInventoryWithUndo}
          onOpenTutorial={() => setShowTutorialModal(true)}
          onOpenTip={() => setShowTipModal(true)}
          onOpenFeedback={() => setShowFeedbackModal(true)}
          friendProfiles={friendProfiles}
          friendSyncStatus={friendSyncStatus}
          friendSyncError={friendSyncError}
          onUpdateFriendSync={updateFriendSync}
          onAddFriend={addFriendLink}
          onRemoveFriend={removeFriendLink}
          onRefreshFriends={() => {
            void refreshFriendProfiles();
          }}
          buddyWindowOpen={buddyWindowOpen}
          onOpenBuddyWindow={handleOpenBuddyWindow}
          onCloseBuddyWindow={handleCloseBuddyWindow}
        />
        {showTutorialModal && (
          <TutorialModal
            onClose={handleCloseTutorial}
            onOpenTip={() => setShowTipModal(true)}
          />
        )}
        {!showTutorialModal && showChangelogModal && (
          <ChangelogModal onClose={handleCloseChangelog} />
        )}
        {showTipModal && <TipCreatorModal onClose={() => setShowTipModal(false)} />}
        {showFeedbackModal && (
          <FeedbackModal
            appVersion={appVersion}
            onClose={() => setShowFeedbackModal(false)}
            onExportLogs={handleExportBugReport}
          />
        )}
        {rebirthSellNotice && (
          <RebirthSellModal
            notice={rebirthSellNotice}
            onSellAll={handleSellAllSafe}
            onDismiss={() => setRebirthSellNotice(null)}
          />
        )}
      </div>
    );
  }

  if (mode === 'bar') {
    return (
      <div
        className={`h-screen w-screen ${
          isElectron
            ? ''
            : 'flex items-start justify-center bg-[radial-gradient(ellipse_at_top,#1B2332_0%,#0B0D13_55%,#07080C_100%)] p-3'
        }`}
      >
        <div className={isElectron ? 'h-full w-full' : 'h-[68px] w-full max-w-[1400px]'}>
          <TopBarHud
            state={state}
            isClickThrough={isClickThrough}
            onToggleMode={handleToggleMode}
            onToggleClickThrough={handleToggleClickThrough}
            onChangeRebirth={setCurrentRebirth}
            onFulfillRebirthReq={handleFulfillRebirthReq}
            onMinimize={() => window.droidHud?.minimize()}
            onClose={() => window.droidHud?.close()}
          />
          {rebirthSellNotice && (
            <RebirthSellModal
              notice={rebirthSellNotice}
              onSellAll={handleSellAllSafe}
              onDismiss={() => setRebirthSellNotice(null)}
            />
          )}
        </div>
      </div>
    );
  }

  if (mode === 'mini') {
    return (
      <div
        className={`h-screen w-screen ${
          isElectron
            ? ''
            : 'flex items-center justify-center bg-[radial-gradient(ellipse_at_top,#1B2332_0%,#0B0D13_55%,#07080C_100%)] p-3'
        }`}
      >
        <div className={isElectron ? 'h-full w-full' : 'h-[360px] w-[236px]'}>
          <MiniHud
            state={state}
            isClickThrough={isClickThrough}
            onToggleMode={handleToggleMode}
            onToggleClickThrough={handleToggleClickThrough}
            onFulfillRebirthReq={handleFulfillRebirthReq}
            onMinimize={() => window.droidHud?.minimize()}
            onClose={() => window.droidHud?.close()}
          />
          {rebirthSellNotice && (
            <RebirthSellModal
              notice={rebirthSellNotice}
              onSellAll={handleSellAllSafe}
              onDismiss={() => setRebirthSellNotice(null)}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`h-screen w-screen ${
        isElectron
          ? ''
          : 'flex items-center justify-center bg-[radial-gradient(ellipse_at_top,#1B2332_0%,#0B0D13_55%,#07080C_100%)] p-3'
      }`}
    >
      <div className={isElectron ? 'h-full w-full' : 'h-full w-full max-w-[420px]'}>
      <CompactHud
        state={state}
        verdicts={verdicts}
        isClickThrough={isClickThrough}
        isScanning={isScanning}
        lastScanInfo={lastScanInfo}
        streamMetrics={streamMetrics}
        updateStatus={updateStatus}
        onInstallUpdate={handleInstallUpdate}
        undoNotice={undoNotice}
        activeCardToast={useFloatingToast ? null : activeCardToast}
        onUndoNotice={handleUndoNotice}
        onDismissUndo={() => setUndoNotice(null)}
        onDismissAlert={dismissAlert}
        onToggleMode={handleToggleMode}
        onToggleClickThrough={handleToggleClickThrough}
        onScanNow={() => runLiveScan(true)}
        onToggleAutoScan={() =>
          setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
        }
        onToggleVisitingMode={() =>
          setScannerConfig({ visitingMode: !state.visitingMode })
        }
        onChangeCycle={setCycleId}
        onChangeRebirth={setCurrentRebirth}
        onCompleteRebirth={handleCompleteRebirth}
        onUpdateAdvisorOptions={updateAdvisorOptions}
        onAddDroid={(d, v) => handleAddDroidWithNotice(d, v, 'work')}
        onFulfillRebirthReq={handleFulfillRebirthReq}
        onUpgradeDroid={handleUpgradeDroidWithNotice}
        onRemoveDroid={handleRemoveWithUndo}
        onSellAllSafe={handleSellAllSafe}
        onMinimize={() => window.droidHud?.minimize()}
        onClose={() => window.droidHud?.close()}
        onOpenTutorial={() => setShowTutorialModal(true)}
        onOpenTip={() => setShowTipModal(true)}
        onOpenFeedback={() => setShowFeedbackModal(true)}
        friendProfiles={friendProfiles}
        onAddFriend={addFriendLink}
        onRemoveFriend={removeFriendLink}
        buddyWindowOpen={buddyWindowOpen}
        onOpenBuddyWindow={handleOpenBuddyWindow}
        onCloseBuddyWindow={handleCloseBuddyWindow}
      />
      {showTutorialModal && (
        <TutorialModal
          onClose={handleCloseTutorial}
          onOpenTip={() => setShowTipModal(true)}
        />
      )}
      {!showTutorialModal && showChangelogModal && (
        <ChangelogModal onClose={handleCloseChangelog} />
      )}
      {showTipModal && <TipCreatorModal onClose={() => setShowTipModal(false)} />}
      {showFeedbackModal && (
        <FeedbackModal
          appVersion={appVersion}
          onClose={() => setShowFeedbackModal(false)}
          onExportLogs={handleExportBugReport}
        />
      )}
      {rebirthSellNotice && (
        <RebirthSellModal
          notice={rebirthSellNotice}
          onSellAll={handleSellAllSafe}
          onDismiss={() => setRebirthSellNotice(null)}
        />
      )}
      </div>
    </div>
  );
}

export default App;
