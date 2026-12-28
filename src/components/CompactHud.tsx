import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Heart,
  HelpCircle,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Radar,
  ScanSearch,
  Search,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { LastScanInfo } from '../App';
import {
  GAME_DATA,
  KYBER_COLOR_STYLES,
  RARITY_STYLES,
  VARIANT_ORDER,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatChipCost,
  getNextVariant,
  getVariantLabel,
  getVariantTextClass,
} from '../data';
import { findFriendsNeedingDroid, isValidShareCode, normalizeShareCode } from '../lib/friendSync';
import {
  evaluateScannedCardVerdict,
  getDroidNeedTimeline,
  getNextRebirthProgress,
  getUpcomingNeeds,
} from '../lib/sellAdvisor';
import { useStreamMetrics } from '../store/telemetryStore';
import type { TrackerState } from '../store/useTrackerStore';
import type {
  AdvisorOptions,
  CycleId,
  FriendProfileSnapshot,
  KyberColor,
  OwnedDroid,
  SellVerdict,
  UndoableNotice,
  VariantId,
} from '../types/game';
import type { StreamMetricsEvent, UpdateStatusEvent } from '../types/global';
import { ActionAlertBanner } from './ActionAlertBanner';
import { BrandMark, RarityBadge, VariantBadge, VerdictBadge } from './Badges';
import { LiveCardToast } from './LiveCardToast';
import { WindowResizeHandles } from './WindowResizeHandles';

interface CompactHudProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  isClickThrough: boolean;
  isScanning: boolean;
  lastScanInfo: LastScanInfo | null;
  streamMetrics?: StreamMetricsEvent | null;
  updateStatus?: UpdateStatusEvent | null;
  onInstallUpdate?: () => void;
  undoNotice: UndoableNotice | null;
  activeCardToast?: {
    droidId: string;
    variant: VariantId;
    kyberColor?: KyberColor;
    isIconic?: boolean;
  } | null;
  onUndoNotice: () => void;
  onDismissUndo: () => void;
  onDismissAlert?: (id?: string) => void;
  onToggleMode: () => void;
  onToggleClickThrough: () => void;
  onScanNow: () => void;
  onToggleAutoScan: () => void;
  onToggleVisitingMode: () => void;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onCompleteRebirth: (nextRb: number) => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onAddDroid: (droidId: string, variant: VariantId) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onMinimize: () => void;
  onClose: () => void;
  onOpenTutorial: () => void;
  onOpenTip: () => void;
  onOpenFeedback: () => void;
  friendProfiles: Record<string, FriendProfileSnapshot>;
  onAddFriend: (code: string, nickname?: string) => boolean;
  onRemoveFriend: (code: string) => void;
  buddyWindowOpen?: boolean;
  onOpenBuddyWindow?: () => void;
  onCloseBuddyWindow?: () => void;
}

type FilterTab = 'sell' | 'all' | 'keep' | 'needed' | 'friends';

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

interface CompactHudLivePillProps {
  autoScanEnabled: boolean;
  lastScanInfo: LastScanInfo | null;
  onToggleAutoScan: () => void;
  streamMetricsOverride?: StreamMetricsEvent | null;
}

const CompactHudLivePill: React.FC<CompactHudLivePillProps> = React.memo(
  ({ autoScanEnabled, lastScanInfo, onToggleAutoScan, streamMetricsOverride }) => {
    const streamMetrics = useStreamMetrics(streamMetricsOverride);
    return (
      <button
        type="button"
        onClick={onToggleAutoScan}
        title={
          autoScanEnabled
            ? streamMetrics
              ? `${streamMetrics.engine || 'Live'} · ${streamMetrics.fps.toFixed(0)} FPS (${streamMetrics.captureMs.toFixed(1)}ms)`
              : `Watcher Active${lastScanInfo ? ` · ${lastScanInfo.elapsedMs}ms` : ''}`
            : 'Watcher Paused — click to start'
        }
        className={`mr-0.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
          autoScanEnabled
            ? 'border-white/[0.16] bg-white/[0.08] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:bg-white/[0.14]'
            : 'border-white/[0.09] bg-white/[0.03] text-slate-400 hover:text-slate-200'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
          }`}
          aria-hidden="true"
        />
        <span>
          {autoScanEnabled
            ? streamMetrics
              ? `Live · ${streamMetrics.fps.toFixed(0)}`
              : 'Live'
            : 'Paused'}
        </span>
      </button>
    );
  }
);

export const CompactHud: React.FC<CompactHudProps> = ({
  state,
  verdicts,
  isClickThrough,
  isScanning,
  lastScanInfo,
  streamMetrics,
  updateStatus,
  onInstallUpdate,
  undoNotice,
  activeCardToast,
  onUndoNotice,
  onDismissUndo,
  onDismissAlert,
  onToggleMode,
  onToggleClickThrough,
  onScanNow,
  onToggleAutoScan,
  onToggleVisitingMode: _onToggleVisitingMode,
  onChangeCycle: _onChangeCycle,
  onChangeRebirth,
  onCompleteRebirth,
  onUpdateAdvisorOptions,
  onAddDroid,
  onFulfillRebirthReq,
  onUpgradeDroid,
  onRemoveDroid,
  onSellAllSafe: _onSellAllSafe,
  onMinimize,
  onClose,
  onOpenTutorial,
  onOpenTip,
  onOpenFeedback,
  friendProfiles,
  onAddFriend,
  onRemoveFriend,
  buddyWindowOpen = false,
  onOpenBuddyWindow,
  onCloseBuddyWindow,
}) => {
  const [tab, setTab] = useState<FilterTab>('needed');
  const [quickQuery, setQuickQuery] = useState('');
  const [quickVariant, setQuickVariant] = useState<VariantId>('BASE');
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [friendNickInput, setFriendNickInput] = useState('');
  const [copiedShareCode, setCopiedShareCode] = useState(false);
  const [slotHint, setSlotHint] = useState(false);
  const slotHintTimerRef = useRef<number | null>(null);

  const handleSlotHint = () => {
    setSlotHint(true);
    if (slotHintTimerRef.current !== null) window.clearTimeout(slotHintTimerRef.current);
    slotHintTimerRef.current = window.setTimeout(() => {
      slotHintTimerRef.current = null;
      setSlotHint(false);
    }, 1800);
  };

  const nextRb = useMemo(
    () => getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth),
    [state.inventory, state.cycleId, state.currentRebirth]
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

  const safeToSellItems = useMemo(
    () => state.inventory.filter((item) => verdicts[item.uid]?.kind === 'SAFE_TO_SELL'),
    [state.inventory, verdicts]
  );

  const filteredInventory = useMemo(() => {
    if (tab === 'sell') return safeToSellItems;
    if (tab === 'keep') {
      return state.inventory.filter((item) => verdicts[item.uid]?.kind !== 'SAFE_TO_SELL');
    }
    return state.inventory;
  }, [tab, state.inventory, safeToSellItems, verdicts]);

  const quickMatches = useMemo(() => {
    const q = quickQuery.trim().toUpperCase();
    if (!q) return [];
    return ALL_DROIDS.filter((d) => d.name.includes(q)).slice(0, 5);
  }, [quickQuery]);

  const latestAlert = state.alerts[0];

  const missingNeedCount = useMemo(
    () => upcomingNeeds.filter((n) => n.status !== 'READY').length,
    [upcomingNeeds]
  );

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const match = quickMatches[0];
    if (!match) return;
    onAddDroid(match.id, quickVariant);
    setQuickQuery('');
  };

  const activeCardVerdict = useMemo(() => {
    if (!activeCardToast) return null;
    return evaluateScannedCardVerdict({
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
  }, [
    activeCardToast,
    state.advisorOptions,
    state.currentRebirth,
    state.cycleId,
    state.inventory,
    verdicts,
  ]);

  const activeCardTimeline = useMemo(() => {
    if (!activeCardToast) return null;
    return getDroidNeedTimeline(
      activeCardToast.droidId,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions
    );
  }, [activeCardToast, state.cycleId, state.currentRebirth, state.advisorOptions]);

  const activeCardFriendMatches = useMemo(() => {
    if (!activeCardToast) return [];
    return findFriendsNeedingDroid(
      activeCardToast.droidId,
      activeCardToast.variant,
      state.friendSync.friends,
      friendProfiles
    );
  }, [activeCardToast, friendProfiles, state.friendSync.friends]);

  const renderFriendCard = (link: (typeof state.friendSync.friends)[number], showUnlink: boolean) => {
    const prof = friendProfiles[link.code];
    const label = link.nickname || prof?.displayName || link.code;
    return (
      <div key={link.code} className="glass-tile rounded-xl p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-display truncate text-[12px] font-bold text-white">
                {label}
              </span>
              {prof && (
                <span className="font-mono-tabular rounded bg-white/[0.08] px-1.5 py-0 text-[10px] font-semibold text-sky-300">
                  RB {prof.currentRebirth}
                </span>
              )}
            </div>
            <div className="text-[9.5px] text-slate-400">
              {prof
                ? `${prof.upcomingNeeds.length} needed · ${prof.inventoryCount} logged`
                : `Waiting on ${link.code}…`}
            </div>
          </div>
          {showUnlink && (
            <button
              type="button"
              onClick={() => onRemoveFriend(link.code)}
              title={`Unlink ${label}`}
              className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>

        {prof?.nextRebirth?.to && prof.nextRebirth.slots.length > 0 && (
          <div className="grid grid-cols-3 gap-1">
            {prof.nextRebirth.slots.map((slot) => {
              const isMet = slot.status === 'MET';
              const vStyle = VARIANT_STYLES[slot.requiredTier];
              return (
                <div
                  key={slot.droid}
                  className={`rounded-lg px-1.5 py-1 text-[9.5px] ${
                    isMet
                      ? 'glass-tile-emerald'
                      : slot.status === 'UPGRADE_OWNED'
                      ? 'glass-tile-ice'
                      : 'bg-white/[0.04]'
                  }`}
                >
                  <div className="truncate font-bold text-white">{slot.droid}</div>
                  <div className={`truncate font-semibold ${vStyle.text}`}>{vStyle.label}</div>
                </div>
              );
            })}
          </div>
        )}

        {prof && prof.upcomingNeeds.length > 0 && (
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.08] pt-1">
            {prof.upcomingNeeds.slice(0, 12).map((n) => (
              <div key={n.droidId} className="flex items-center justify-between gap-1.5 py-1 text-[10.5px]">
                <span className="truncate font-semibold text-slate-100">
                  {n.droidId}{' '}
                  <span className="font-mono-tabular text-[9.5px] text-sky-300">
                    RB{n.firstNeededRb}
                  </span>
                </span>
                <span className={`shrink-0 font-semibold ${VARIANT_STYLES[n.nextRequiredVariant].text}`}>
                  {VARIANT_STYLES[n.nextRequiredVariant].label}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const activeCycle = GAME_DATA.cycles.find((c) => c.id === state.cycleId);

  const isElectron = typeof window !== 'undefined' && Boolean(window.droidHud?.isElectron);

  return (
    <div
      className="glass-shell-solid relative flex h-full w-full flex-col overflow-hidden rounded-[18px] border border-white/[0.15] text-slate-100"
      style={isElectron ? undefined : { opacity: state.overlayOpacity }}
    >
      {/* Top Frosted Glass Header + 4-Tile Telemetry */}
      <div className="relative shrink-0 px-3 pt-2.5 pb-2">
        {/* Drag Bar */}
        <header className="app-drag flex h-10 items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            <BrandMark size={22} />
            <div className="min-w-0 leading-tight">
              <div className="font-display whitespace-nowrap text-[13.5px] font-bold text-white">
                Droid Tycoon
              </div>
              <div className="text-[10px] font-medium text-slate-400 whitespace-nowrap">
                {activeCycle ? `Path ${activeCycle.number}` : 'Workshop HUD'}
              </div>
            </div>
          </div>

          <div className="app-no-drag flex items-center gap-0 shrink-0">
            <CompactHudLivePill
              autoScanEnabled={state.autoScanEnabled}
              lastScanInfo={lastScanInfo}
              onToggleAutoScan={onToggleAutoScan}
              streamMetricsOverride={streamMetrics}
            />

            <button
              type="button"
              onClick={onScanNow}
              title="Scan screen now (F9)"
              className="rounded-lg p-1 text-sky-300 transition-colors hover:bg-sky-400/15 hover:text-sky-200"
            >
              <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onToggleClickThrough}
              title={isClickThrough ? 'Locked (click-through) · F8 to Unlock' : 'Unlocked — press F8 to lock click-through'}
              className={`rounded-lg p-1 transition-colors ${
                isClickThrough
                  ? 'bg-sky-400/20 text-sky-200'
                  : 'border border-amber-400/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
              }`}
            >
              {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onToggleMode}
              title="Cycle Mode: HUD → Mini → Bar → Deck (F10)"
              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onMinimize}
              title="Minimize"
              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* 4-Tile Liquid Glass Telemetry Bar (Chips highlighted in signature Glacial Ice Glass) */}
        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          {[
            {
              label: 'Credits',
              val: state.telemetry.creditsText || '—',
              tileClass: 'glass-tile',
              labelClass: 'text-slate-400',
              valClass: 'text-amber-300',
            },
            {
              label: 'Chips',
              val: state.telemetry.upgradeChipsText || '—',
              tileClass: 'glass-tile-ice',
              labelClass: 'text-sky-100/85',
              valClass: 'text-sky-200',
            },
            {
              label: 'Nova',
              val: state.telemetry.novaCrystalsText || '—',
              tileClass: 'glass-tile',
              labelClass: 'text-slate-400',
              valClass: 'text-violet-300',
            },
            {
              label: 'Kyber',
              val: state.telemetry.kyberCrystalsText || '—',
              tileClass: 'glass-tile',
              labelClass: 'text-slate-400',
              valClass: 'text-emerald-300',
            },
          ].map((m) => (
            <div
              key={m.label}
              className={`${m.tileClass} rounded-xl px-2 py-1`}
            >
              <div className={`text-[9.5px] font-medium leading-tight ${m.labelClass}`}>
                {m.label}
              </div>
              <div className={`font-mono-tabular truncate text-[11.5px] font-bold leading-tight ${m.valClass}`}>
                {m.val}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Contextual Banners */}
      {updateStatus?.state === 'downloaded' && (
        <div className="mx-3.5 mt-1 flex items-center justify-between gap-2 rounded-xl glass-tile-emerald px-3 py-1.5 text-[11px] text-emerald-100">
          <span className="truncate font-semibold">
            Update v{updateStatus.version} ready
          </span>
          <button
            type="button"
            onClick={onInstallUpdate}
            className="glass-btn-emerald shrink-0 rounded-lg px-2.5 py-0.5 text-[10px] font-bold"
          >
            Restart & Update
          </button>
        </div>
      )}

      {isClickThrough && (
        <div className="mx-3.5 mt-1 rounded-xl glass-tile-ice px-3 py-1 text-center text-[11px] font-semibold text-sky-100">
          Click-Through Locked · Press F8 to Unlock
        </div>
      )}

      {state.visitingMode && (
        <div className="mx-3.5 mt-1 flex items-center justify-between gap-2 rounded-xl glass-tile-amber px-3 py-1.5 text-[11px] text-amber-100">
          <span className="truncate font-medium">Visiting Mode — Auto-logging paused</span>
          <button
            type="button"
            onClick={_onToggleVisitingMode}
            className="shrink-0 font-semibold text-amber-200 hover:underline"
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
          compact
        />
      )}

      {state.sandcrawlerAlerts !== false &&
        latestAlert &&
        Date.now() - latestAlert.timestamp < 30_000 && (
        <div className="mx-3.5 mt-2 flex items-center justify-between gap-2 rounded-xl glass-tile-amber px-3 py-1.5 text-[11px] text-amber-100">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span className="truncate font-medium">
              Sandcrawler Spawn:{' '}
              <span className={VARIANT_STYLES[latestAlert.variant].text}>
                {VARIANT_STYLES[latestAlert.variant].label}
              </span>
              {latestAlert.rarity && (
                <>
                  {' · '}
                  <span className={RARITY_STYLES[latestAlert.rarity].text}>
                    {RARITY_STYLES[latestAlert.rarity].label}
                  </span>
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {latestAlert.isNeeded && (
              <span className="font-bold text-emerald-300">Needed</span>
            )}
            {onDismissAlert && (
              <button
                type="button"
                onClick={() => onDismissAlert(latestAlert.id)}
                aria-label="Dismiss Sandcrawler alert"
                className="rounded p-0.5 text-amber-200/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Big Live Droid-Card Toast (auto-hides when Info Panel closes) */}
      {activeCardToast && activeCardTimeline && (
        <LiveCardToast
          droidId={activeCardToast.droidId}
          variant={activeCardToast.variant}
          kyberColor={activeCardToast.kyberColor}
          verdict={activeCardVerdict}
          timeline={activeCardTimeline}
          friendMatches={activeCardFriendMatches}
          isIconic={Boolean(activeCardToast.isIconic)}
        />
      )}

      {/* Next Rebirth Cards & Inline Stepper */}
      <section className="px-3.5 pt-2 pb-2 space-y-2">
        {/* Next Rebirth Requirement Cards */}
        {nextRb.step && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-display font-semibold text-slate-200 whitespace-nowrap">
                  Next: RB {nextRb.step.to}
                </span>
                <span
                  className={`font-mono-tabular font-semibold ${
                    nextRb.metCount === nextRb.slots.length ? 'text-emerald-300' : 'text-slate-400'
                  }`}
                >
                  ({nextRb.metCount}/3)
                </span>
                <span className="font-mono-tabular truncate text-slate-500">
                  {slotHint ? (
                    <span className="text-amber-300">· 2× click</span>
                  ) : (
                    `· ${nextRb.step.credits}`
                  )}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length && (
                  <button
                    type="button"
                    onClick={() => onCompleteRebirth(nextRb.step!.to)}
                    className="glass-btn-emerald inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
                  >
                    <Check className="h-3 w-3" />
                    RB {nextRb.step.to}
                  </button>
                )}
                <div className="glass-track flex shrink-0 items-center rounded-full px-0.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                    aria-label="Decrease Rebirth"
                    className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-slate-400 transition-colors hover:bg-white/[0.1] hover:text-white"
                  >
                    −
                  </button>
                  <span className="font-mono-tabular px-1 text-[10.5px] font-semibold text-white whitespace-nowrap">
                    <span className="text-slate-400 font-sans font-medium mr-0.5">RB</span>
                    {state.currentRebirth}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                    aria-label="Increase Rebirth"
                    className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-slate-400 transition-colors hover:bg-white/[0.1] hover:text-white"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {nextRb.slots.map((slot) => {
                const isMet = slot.status === 'MET';
                const isUpgrade = slot.status === 'UPGRADE_OWNED';
                const needLabel = getVariantLabel(slot.requiredTier, slot.requiredColour);
                const needText = getVariantTextClass(slot.requiredTier, slot.requiredColour);
                const ownedLabel = slot.matchedOwned
                  ? getVariantLabel(slot.matchedOwned.variant, slot.matchedOwned.kyberColor)
                  : null;
                const ownedText = slot.matchedOwned
                  ? getVariantTextClass(slot.matchedOwned.variant, slot.matchedOwned.kyberColor)
                  : null;
                const hint = isMet
                  ? slot.fulfilledViaShortcut
                    ? `Via ${slot.fulfilledViaShortcut}`
                    : 'Ready'
                  : 'Needed';

                const upgradeTargetId =
                  isUpgrade && slot.matchedOwned ? slot.matchedOwned.droidId : slot.droid;
                const secondaryOptions =
                  isUpgrade && slot.upgradeOptions ? slot.upgradeOptions.slice(1) : [];

                return (
                  <button
                    key={slot.droid}
                    type="button"
                    title={
                      `${isMet
                        ? 'Double-click to unmark owned'
                        : isUpgrade && ownedLabel
                        ? `${
                            slot.fulfilledViaShortcut ? `Via ${slot.fulfilledViaShortcut} · ` : ''
                          }Have ${ownedLabel} → Double-click to mark ${needLabel}${
                            typeof slot.upgradeChipsNeeded === 'number'
                              ? ` (${slot.upgradeChipsNeeded.toLocaleString()} chips)`
                              : ''
                          }`
                        : 'Double-click to mark owned'}`
                    }
                    onClick={handleSlotHint}
                    onDoubleClick={() => {
                      if (slotHintTimerRef.current !== null) {
                        window.clearTimeout(slotHintTimerRef.current);
                        slotHintTimerRef.current = null;
                      }
                      setSlotHint(false);
                      onFulfillRebirthReq(upgradeTargetId, slot.requiredTier, slot.requiredColour);
                    }}
                    className={`relative flex flex-col justify-between overflow-hidden rounded-xl text-left cursor-pointer transition-all px-2 py-1.5 ${
                      isMet
                        ? 'glass-tile-emerald hover:brightness-110'
                        : isUpgrade
                        ? 'glass-tile-ice hover:brightness-110'
                        : 'glass-tile hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display truncate text-[11.5px] font-bold text-white">
                        {slot.droid}
                      </span>
                      {isMet ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      ) : isUpgrade ? (
                        <ArrowUp className="h-3.5 w-3.5 shrink-0 text-sky-200" />
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-1 text-[9.5px]">
                      {isUpgrade && ownedLabel && ownedText ? (
                        <div className="min-w-0 w-full space-y-0.5 leading-tight">
                          {slot.fulfilledViaShortcut && (
                            <div className="truncate text-[9.5px] font-semibold text-fuchsia-300">
                              Via {slot.fulfilledViaShortcut}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-1 text-[9.5px]">
                            <span className={`font-semibold ${ownedText}`}>{ownedLabel}</span>
                            <span className="text-sky-200/75" aria-hidden="true">→</span>
                            <span className={`font-semibold ${needText}`}>{needLabel}</span>
                          </div>
                          {typeof slot.upgradeChipsNeeded === 'number' && (
                            <div
                              className="font-mono-tabular text-[9.5px] font-semibold text-sky-200"
                              title={`${slot.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                            >
                              {formatChipCost(slot.upgradeChipsNeeded)}
                            </div>
                          )}
                          {secondaryOptions.length > 0 && (
                            <div className="mt-1 ml-1 border-l border-white/20 pl-1.5 space-y-0.5 text-[9px] text-slate-400">
                              {secondaryOptions.map((opt) => (
                                <div key={opt.ownedUid} className="truncate font-mono-tabular">
                                  or {opt.isFusion ? `Via ${opt.droidId}` : opt.droidId}
                                  {typeof opt.upgradeChipsNeeded === 'number'
                                    ? ` · ${formatChipCost(opt.upgradeChipsNeeded)}`
                                    : ''}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <span className={`truncate font-semibold ${needText}`}>{needLabel}</span>
                          <span
                            className={`truncate font-semibold ${
                              isMet ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {hint}
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Sell Guard Protection Scope + Quick Buddy Pop-Out */}
            <div className="flex items-center justify-between gap-1.5 pt-0.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[10.5px] font-medium text-slate-400 whitespace-nowrap">
                  Sell Guard
                </span>
                {onOpenBuddyWindow && state.friendSync.friends.length > 0 && (
                  <button
                    type="button"
                    onClick={() => (buddyWindowOpen ? onCloseBuddyWindow?.() : onOpenBuddyWindow())}
                    title={buddyWindowOpen ? 'Hide separate Buddy window' : 'Pop out resizable Buddy window'}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold whitespace-nowrap transition-colors ${
                      buddyWindowOpen
                        ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
                        : 'border-sky-300/30 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25'
                    }`}
                  >
                    <ExternalLink className="h-2.5 w-2.5" />
                    Buddy
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvisorOptions({
                      lookaheadScope:
                        state.advisorOptions.lookaheadScope === 'target' ? 'all' : 'target',
                    })
                  }
                  className="font-mono-tabular rounded-full border border-white/[0.12] bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-white/[0.12] hover:text-white whitespace-nowrap transition-colors"
                >
                  {state.advisorOptions.lookaheadScope === 'target'
                    ? `Target: RB ${state.advisorOptions.targetRebirth}`
                    : state.advisorOptions.lookaheadScope === 'next10'
                    ? 'Guard +10'
                    : state.advisorOptions.lookaheadScope === 'next5'
                    ? 'Guard +5'
                    : 'Protect All'}
                </button>
                {state.advisorOptions.lookaheadScope === 'target' && (
                  <div className="glass-track flex items-center rounded-full">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-white"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.min(55, state.advisorOptions.targetRebirth + 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-white"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Segmented Glass Filter Pill Bar */}
      <div className="px-3.5 pb-2">
        <div className="glass-track grid grid-cols-5 gap-1 rounded-xl p-1">
          {(
            [
              ['needed', `Need ${missingNeedCount}`],
              ['sell', `Sell ${safeToSellItems.length}`],
              ['keep', 'Keep'],
              ['all', `Base ${state.inventory.length}`],
              [
                'friends',
                state.friendSync.friends.length > 0
                  ? `Buddy ${state.friendSync.friends.length}`
                  : 'Buddy',
              ],
            ] as Array<[FilterTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`font-mono-tabular w-full truncate rounded-lg px-1 py-1 text-center text-[10px] font-semibold whitespace-nowrap transition-all ${
                tab === id
                  ? id === 'sell'
                    ? 'glass-btn-emerald'
                    : 'glass-thumb-active'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Airy Glass Inventory List */}
      <div className="hud-scroll flex-1 divide-y divide-white/[0.08] overflow-y-auto px-3.5">
        {tab === 'friends' ? (
          <div className="space-y-2.5 py-2">
            {/* Compact Share Code Bar */}
            <div className="glass-tile flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                  My Code (Read-Only)
                </div>
                <div className="font-mono-tabular truncate text-[12px] font-bold text-sky-200">
                  {state.friendSync.shareCode}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {onOpenBuddyWindow && (
                  <button
                    type="button"
                    onClick={() => (buddyWindowOpen ? onCloseBuddyWindow?.() : onOpenBuddyWindow())}
                    title={buddyWindowOpen ? 'Hide Buddy Window' : 'Open resizable Buddy popup window'}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                      buddyWindowOpen
                        ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
                        : 'border-white/[0.15] bg-white/[0.07] text-slate-100 hover:bg-white/[0.14]'
                    }`}
                  >
                    <ExternalLink className="h-3 w-3" />
                    {buddyWindowOpen ? 'Shown' : 'Pop Out'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText?.(state.friendSync.shareCode);
                    setCopiedShareCode(true);
                    setTimeout(() => setCopiedShareCode(false), 1500);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-300/30 bg-sky-400/15 px-2 py-1 text-[10px] font-semibold text-sky-100 hover:bg-sky-400/25"
                >
                  {copiedShareCode ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                  {copiedShareCode ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {/* Quick Link Friend Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = normalizeShareCode(friendCodeInput);
                if (!isValidShareCode(clean) || clean === state.friendSync.shareCode) return;
                if (onAddFriend(clean, friendNickInput)) {
                  setFriendCodeInput('');
                  setFriendNickInput('');
                }
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                value={friendCodeInput}
                onChange={(e) => setFriendCodeInput(e.target.value.toUpperCase())}
                placeholder="Friend code"
                className="glass-input font-mono-tabular min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] text-white placeholder:text-slate-500 outline-none"
              />
              <input
                type="text"
                maxLength={18}
                value={friendNickInput}
                onChange={(e) => setFriendNickInput(e.target.value)}
                placeholder="Name"
                className="glass-input w-16 rounded-lg px-2 py-1 text-[11px] text-white placeholder:text-slate-500 outline-none"
              />
              <button
                type="submit"
                className="glass-btn-emerald inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold"
              >
                <UserPlus className="h-3 w-3" />
              </button>
            </form>

            {state.friendSync.friends.length === 0 ? (
              <div className="py-5 text-center text-[11px] text-slate-400 space-y-1">
                <Users className="mx-auto h-5 w-5 text-slate-500" />
                <p>Share your code with Dak and paste his above to see his live Needed list here.</p>
              </div>
            ) : (
              state.friendSync.friends.map((link) => renderFriendCard(link, true))
            )}
          </div>
        ) : tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 35)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              const isUpgradeNeed = need.status === 'NEEDS_UPGRADE' && Boolean(need.bestOwnedVariant);
              const primaryDroidId =
                isUpgradeNeed && need.bestOwnedDroidId ? need.bestOwnedDroidId : need.droidId;
              const isPrimaryFusion = Boolean(
                isUpgradeNeed && need.bestOwnedDroidId && need.bestOwnedDroidId !== need.droidId
              );
              const secondaryOptions =
                isUpgradeNeed && need.upgradeOptions ? need.upgradeOptions.slice(1) : [];
              return (
                <div
                  key={need.droidId}
                  className="py-1.5 transition-colors hover:bg-white/[0.03] rounded-lg px-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 leading-tight">
                        <span className="font-display truncate text-[12px] font-bold text-white">
                          {need.droidId}
                        </span>
                        {meta && <RarityBadge rarity={meta.rarity} />}
                        <span className="font-mono-tabular text-[10.5px] font-semibold text-sky-300">
                          RB {need.firstNeededRb}
                        </span>
                      </div>
                      {isUpgradeNeed && need.bestOwnedVariant ? (
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[10.5px] leading-tight">
                          {isPrimaryFusion && (
                            <span className="rounded bg-fuchsia-500/20 px-1 py-0 text-[9.5px] font-semibold text-fuchsia-300">
                              Via {need.bestOwnedDroidId}
                            </span>
                          )}
                          <span
                            className={`font-semibold ${getVariantTextClass(
                              need.bestOwnedVariant,
                              need.bestOwnedKyberColor
                            )}`}
                          >
                            {getVariantLabel(need.bestOwnedVariant, need.bestOwnedKyberColor)}
                          </span>
                          <span className="text-slate-500" aria-hidden="true">→</span>
                          <span
                            className={`font-semibold ${getVariantTextClass(
                              need.nextRequiredVariant,
                              need.nextRequiredColour
                            )}`}
                          >
                            {getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour)}
                          </span>
                          {typeof need.upgradeChipsNeeded === 'number' && (
                            <>
                              <span className="text-white/25" aria-hidden="true">·</span>
                              <span
                                className="font-mono-tabular font-semibold text-sky-300"
                                title={`${need.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                              >
                                {formatChipCost(need.upgradeChipsNeeded)}
                              </span>
                            </>
                          )}
                        </div>
                      ) : (
                        need.forFusionOf.length > 0 && (
                          <div className="mt-1 truncate text-[11px] text-fuchsia-300">
                            Fuse to {need.forFusionOf.join(', ')}
                          </div>
                        )
                      )}
                      {isUpgradeNeed && need.forFusionOf.length > 0 && (
                        <div className="mt-0.5 truncate text-[11px] text-fuchsia-300">
                          Fuse to {need.forFusionOf.join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!isUpgradeNeed && (
                        <VariantBadge
                          variant={need.nextRequiredVariant}
                          kyberColor={need.nextRequiredColour}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onFulfillRebirthReq(
                            primaryDroidId,
                            need.nextRequiredVariant,
                            need.nextRequiredColour
                          )
                        }
                        title={
                          isUpgradeNeed && need.bestOwnedVariant
                            ? `${isPrimaryFusion ? `Upgrade ${need.bestOwnedDroidId}: ` : 'Upgrade '}${getVariantLabel(need.bestOwnedVariant, need.bestOwnedKyberColor)} → ${getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour)}${
                                typeof need.upgradeChipsNeeded === 'number'
                                  ? ` (${need.upgradeChipsNeeded.toLocaleString()} chips)`
                                  : ''
                              }`
                            : 'Mark owned'
                        }
                        className={`rounded-lg border p-1.5 transition-colors ${
                          isUpgradeNeed
                            ? 'border-sky-300/40 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
                            : 'border-white/[0.12] bg-white/[0.05] text-slate-300 hover:border-sky-300/50 hover:text-sky-200'
                        }`}
                      >
                        {need.status === 'NEEDS_UPGRADE' ? (
                          <ArrowUp className="h-3.5 w-3.5" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  {secondaryOptions.length > 0 && (
                    <div className="mt-1.5 ml-2.5 border-l-2 border-white/[0.14] pl-2.5 space-y-1">
                      {secondaryOptions.map((opt) => (
                        <div
                          key={opt.ownedUid}
                          className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400"
                        >
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            <span className="text-slate-500">or</span>
                            <span className="font-semibold text-slate-300">
                              {opt.isFusion ? `Via ${opt.droidId}` : opt.droidId}
                            </span>
                            <VariantBadge
                              variant={opt.currentVariant}
                              kyberColor={opt.currentKyberColor}
                            />
                            <span className="text-slate-500" aria-hidden="true">→</span>
                            <VariantBadge
                              variant={opt.targetVariant}
                              kyberColor={opt.targetKyberColor}
                            />
                            {typeof opt.upgradeChipsNeeded === 'number' && (
                              <span className="font-mono-tabular text-slate-300">
                                · {formatChipCost(opt.upgradeChipsNeeded)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onFulfillRebirthReq(opt.droidId, opt.targetVariant, opt.targetKyberColor)
                            }
                            title={`Upgrade ${opt.droidId}: ${getVariantLabel(opt.currentVariant, opt.currentKyberColor)} → ${getVariantLabel(opt.targetVariant, opt.targetKyberColor)}`}
                            className="shrink-0 rounded border border-white/[0.12] bg-white/[0.04] p-1 text-slate-300 hover:border-sky-300/40 hover:text-sky-200 transition-colors"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center px-5 text-center">
            <p className="font-display text-xs font-bold text-slate-300">No droids tracked yet</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Open any Droid Card in-game or add one below
            </p>
          </div>
        ) : (
          filteredInventory.map((item: OwnedDroid) => {
            const meta = GAME_DATA.droids[item.droidId];
            const verdict = verdicts[item.uid];
            const nextVar = getNextVariant(item.variant);
            const isSell = verdict?.kind === 'SAFE_TO_SELL';
            const isUpgrade = verdict?.kind === 'KEEP_UPGRADE';
            const needsHigher = Boolean(
              verdict?.targetVariant &&
                ((VARIANT_RANK[verdict.targetVariant] ?? 1) > (VARIANT_RANK[item.variant] ?? 1) ||
                  (verdict.kind === 'KEEP_UPGRADE' &&
                    verdict.targetVariant === 'KYBER' &&
                    Boolean(verdict.targetKyberColor)))
            );
            const friendNeeds = isSell
              ? findFriendsNeedingDroid(
                  item.droidId,
                  item.variant,
                  state.friendSync.friends,
                  friendProfiles
                )
              : [];

            return (
              <div
                key={item.uid}
                className="flex items-center justify-between gap-2 py-2.5 px-1 transition-colors hover:bg-white/[0.03] rounded-lg"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="font-display truncate text-[13px] font-bold text-white">
                      {item.droidId}
                    </span>
                    <VariantBadge variant={item.variant} kyberColor={item.kyberColor} />
                    {meta && <RarityBadge rarity={meta.rarity} />}
                  </div>
                  <div className="mt-1 flex items-center gap-2 min-w-0">
                    {verdict && <VerdictBadge verdict={verdict} />}
                    <span className="text-[10px] capitalize text-slate-500 shrink-0">
                      {item.location}
                    </span>
                  </div>
                  {friendNeeds.length > 0 && (
                    <div className="mt-1 inline-flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                      {friendNeeds.map((m) => m.name).join(', ')} needs (RB {friendNeeds[0].firstNeededRb})
                    </div>
                  )}
                  {needsHigher && verdict?.targetVariant && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]">
                      <span className="text-slate-500">Have</span>
                      <span
                        className={`font-semibold ${
                          item.variant === 'KYBER' && item.kyberColor
                            ? KYBER_COLOR_STYLES[item.kyberColor].text
                            : VARIANT_STYLES[item.variant].text
                        }`}
                      >
                        {getVariantLabel(item.variant, item.kyberColor)}
                      </span>
                      <span className="text-slate-500" aria-hidden="true">→</span>
                      <span className="text-slate-500">Need</span>
                      <span
                        className={`font-semibold ${getVariantTextClass(
                          verdict.targetVariant,
                          verdict.targetKyberColor
                        )}`}
                      >
                        {getVariantLabel(verdict.targetVariant, verdict.targetKyberColor)}
                      </span>
                      {typeof verdict.upgradeChipsNeeded === 'number' && (
                        <>
                          <span className="text-white/25" aria-hidden="true">·</span>
                          <span
                            className="font-mono-tabular font-semibold text-sky-300"
                            title={`${verdict.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                          >
                            {formatChipCost(verdict.upgradeChipsNeeded)}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      type="button"
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className={`rounded-lg p-1.5 transition-colors ${
                        isUpgrade
                          ? 'bg-sky-400/20 text-sky-200 hover:bg-sky-400/30'
                          : 'text-slate-400 hover:bg-white/[0.09] hover:text-sky-200'
                      }`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveDroid(item.uid)}
                    title={isSell ? 'Mark sold & remove' : 'Remove'}
                    className={`rounded-lg p-1.5 transition-colors ${
                      isSell
                        ? 'bg-emerald-400/20 text-emerald-300 hover:bg-emerald-400/35'
                        : 'text-slate-400 hover:bg-rose-500/20 hover:text-rose-200'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Frosted Glass Quick-Add Footer */}
      <footer className="border-t border-white/[0.1] bg-white/[0.025] px-3.5 py-2.5 space-y-2">
        {quickMatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {quickMatches.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  onAddDroid(d.id, quickVariant);
                  setQuickQuery('');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-300/35 bg-sky-400/12 px-2 py-0.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-300 hover:text-[#061422] transition-colors"
              >
                <Plus className="h-3 w-3" />
                {d.name}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleQuickAddSubmit} className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick-add droid..."
              className="glass-input w-full rounded-xl py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-400 outline-none"
            />
          </div>

          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            aria-label="Variant"
            className="glass-input rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-200 outline-none"
          >
            {VARIANT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VARIANT_STYLES[v].label}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={quickMatches.length === 0}
            className="glass-btn-ice inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 transition-all disabled:opacity-35"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </form>

        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
          <span className="font-mono-tabular truncate">F8 Lock · F9 Scan · F10 Mode</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenTutorial}
              title="Open interactive tutorial"
              className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-sky-200 transition-colors"
            >
              <HelpCircle className="h-3 w-3" />
              Guide
            </button>
            <button
              type="button"
              onClick={onOpenFeedback}
              title="Send feedback or report a bug"
              className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-sky-200 transition-colors"
            >
              Feedback
            </button>
            <button
              type="button"
              onClick={onOpenTip}
              title="Tip the creator"
              className="inline-flex items-center gap-1 font-semibold text-rose-300/90 hover:text-rose-200 transition-colors"
            >
              <Heart className="h-3 w-3 fill-rose-400/35" />
              Tip
            </button>
            <button
              type="button"
              onClick={onToggleMode}
              title="Cycle to Mini HUD (F10)"
              className="font-semibold text-sky-300 hover:text-sky-200 whitespace-nowrap transition-colors"
            >
              Mini →
            </button>
          </div>
        </div>
      </footer>
      {isElectron && (
        <WindowResizeHandles
          minWidth={280}
          maxWidth={720}
          minHeight={360}
          maxHeight={2000}
          label="HUD"
          onResize={(w, h, finalize, x, y) => void window.droidHud?.resizeHud?.(w, h, finalize, x, y)}
        />
      )}
    </div>
  );
};
