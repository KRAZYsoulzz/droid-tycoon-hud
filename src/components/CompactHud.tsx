import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Radar,
  ScanSearch,
  Search,
  ShieldAlert,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type { LastScanInfo } from '../App';
import {
  GAME_DATA,
  RARITY_STYLES,
  VARIANT_ORDER,
  VARIANT_RANK,
  VARIANT_STYLES,
  getNextVariant,
} from '../data';
import { getNextRebirthProgress, getUpcomingNeeds } from '../lib/sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type {
  AdvisorOptions,
  CycleId,
  OwnedDroid,
  SellVerdict,
  UndoableNotice,
  VariantId,
} from '../types/game';
import type { StreamMetricsEvent } from '../types/global';
import { BrandMark, RarityBadge, VariantBadge, VerdictBadge } from './Badges';

interface CompactHudProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  isClickThrough: boolean;
  isScanning: boolean;
  lastScanInfo: LastScanInfo | null;
  streamMetrics: StreamMetricsEvent | null;
  undoNotice: UndoableNotice | null;
  onUndoNotice: () => void;
  onDismissUndo: () => void;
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
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onMinimize: () => void;
  onClose: () => void;
}

type FilterTab = 'sell' | 'all' | 'keep' | 'needed';

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

export const CompactHud: React.FC<CompactHudProps> = ({
  state,
  verdicts,
  isClickThrough,
  isScanning,
  lastScanInfo,
  streamMetrics,
  undoNotice,
  onUndoNotice,
  onDismissUndo,
  onToggleMode,
  onToggleClickThrough,
  onScanNow,
  onToggleAutoScan,
  onToggleVisitingMode,
  onChangeCycle,
  onChangeRebirth,
  onCompleteRebirth,
  onUpdateAdvisorOptions,
  onAddDroid,
  onFulfillRebirthReq,
  onUpgradeDroid,
  onRemoveDroid,
  onSellAllSafe,
  onMinimize,
  onClose,
}) => {
  const [tab, setTab] = useState<FilterTab>('all');
  const [quickQuery, setQuickQuery] = useState('');
  const [quickVariant, setQuickVariant] = useState<VariantId>('BASE');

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

  const totalSellChips = useMemo(
    () => safeToSellItems.reduce((sum, item) => sum + (verdicts[item.uid]?.estimatedChips ?? 0), 0),
    [safeToSellItems, verdicts]
  );

  const filteredInventory = useMemo(() => {
    if (tab === 'sell') return safeToSellItems;
    if (tab === 'keep') {
      return state.inventory.filter((item) => verdicts[item.uid]?.kind !== 'SAFE_TO_SELL');
    }
    return state.inventory;
  }, [tab, state.inventory, safeToSellItems, verdicts]);

  const latestDroid = useMemo(() => {
    if (state.inventory.length === 0) return null;
    return [...state.inventory].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }, [state.inventory]);

  const quickMatches = useMemo(() => {
    const q = quickQuery.trim().toUpperCase();
    if (!q) return [];
    return ALL_DROIDS.filter((d) => d.name.includes(q)).slice(0, 5);
  }, [quickQuery]);

  const latestAlert = state.alerts[0];
  const superRbGoal = state.superRebirth;
  const superRbRankMet = state.currentRebirth >= superRbGoal.requiredRebirthRank;
  const superRbDroidMet = useMemo(() => {
    if (!superRbGoal.requiredVariant || !superRbGoal.requiredRarity) return false;
    const reqRank = VARIANT_RANK[superRbGoal.requiredVariant] ?? 1;
    return state.inventory.some(
      (item) =>
        GAME_DATA.droids[item.droidId]?.rarity === superRbGoal.requiredRarity &&
        (VARIANT_RANK[item.variant] ?? 1) >= reqRank
    );
  }, [state.inventory, superRbGoal.requiredRarity, superRbGoal.requiredVariant]);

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

  const latestVerdict = latestDroid ? verdicts[latestDroid.uid] : null;
  const latestIsSell = latestVerdict?.kind === 'SAFE_TO_SELL';

  return (
    <div
      className="carbon-shell flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/[0.11] text-zinc-100"
      style={{ opacity: state.overlayOpacity }}
    >
      {/* Slim Drag Bar */}
      <header className="app-drag flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0E1015] px-3">
        <div className="flex items-center gap-2 min-w-0">
          <BrandMark size={18} />
          <span className="font-display text-[13px] font-bold tracking-tight text-white whitespace-nowrap">
            Droid Tycoon
          </span>
        </div>

        <div className="app-no-drag flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onToggleAutoScan}
            title={
              state.autoScanEnabled
                ? streamMetrics
                  ? `${streamMetrics.engine || 'Live'} · ${streamMetrics.fps.toFixed(0)} FPS (${streamMetrics.captureMs.toFixed(1)}ms)`
                  : `Watcher Active${lastScanInfo ? ` · ${lastScanInfo.elapsedMs}ms` : ''}`
                : 'Watcher Paused — click to start'
            }
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
              state.autoScanEnabled
                ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-white/[0.05] text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {state.autoScanEnabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>{state.autoScanEnabled ? 'Live' : 'Off'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleVisitingMode}
            title="Visiting Mode (pause auto-add on buddy's base)"
            className={`rounded-md p-1.5 transition-colors ${
              state.visitingMode
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onScanNow}
            title="Scan screen now (F9)"
            className="rounded-md p-1.5 text-amber-400 transition-colors hover:bg-amber-500/15"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onToggleClickThrough}
            title="Click-through lock (F8)"
            className={`rounded-md p-1.5 transition-colors ${
              isClickThrough
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
            }`}
          >
            {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onToggleMode}
            title="Open Full Command Deck (F10)"
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1.5 text-zinc-600 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="rounded-md p-1.5 text-zinc-600 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* High-Priority Contextual Banners */}
      {isClickThrough && (
        <div className="border-b border-amber-500/30 bg-amber-500/15 px-3 py-1 text-center text-[11px] font-semibold text-amber-300">
          Locked Click-Through · Press F8 to Unlock
        </div>
      )}

      {state.visitingMode && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          <span className="truncate font-medium">Visiting Mode — Auto-logging paused</span>
          <button
            type="button"
            onClick={onToggleVisitingMode}
            className="shrink-0 font-semibold text-amber-300 hover:underline"
          >
            Resume
          </button>
        </div>
      )}

      {undoNotice && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.09] bg-[#161B26] px-3 py-1.5 text-[11px]">
          <span className="truncate font-medium text-zinc-100">{undoNotice.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onUndoNotice}
              className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:underline"
            >
              <Undo2 className="h-3 w-3" />
              Undo
            </button>
            <button
              type="button"
              onClick={onDismissUndo}
              aria-label="Dismiss"
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {latestAlert && Date.now() - latestAlert.timestamp < 120_000 && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-[#16120B] px-3 py-1.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="truncate font-medium">
              Sandcrawler: {VARIANT_STYLES[latestAlert.variant].label}
              {latestAlert.rarity ? ` · ${RARITY_STYLES[latestAlert.rarity].label}` : ''}
            </span>
          </div>
          {latestAlert.isNeeded && (
            <span className="shrink-0 font-mono-tabular font-bold text-emerald-400">NEEDED</span>
          )}
        </div>
      )}

      {/* Peripheral Instant Verdict Bar (Latest Logged/Scanned Droid) */}
      {latestDroid && latestVerdict && (
        <div
          className={`flex items-center justify-between gap-2 border-b px-3 py-2 ${
            latestIsSell
              ? 'border-emerald-500/25 bg-emerald-500/[0.09]'
              : 'border-white/[0.075] bg-[#13161D]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display truncate text-xs font-bold text-white">
              {latestDroid.droidId}
            </span>
            <VariantBadge variant={latestDroid.variant} compact />
          </div>
          <VerdictBadge verdict={latestVerdict} compact />
        </div>
      )}

      {/* Run Strip: Path P1-P6 + RB Stepper + Next 3 Requirement Tiles */}
      <section className="border-b border-white/[0.08] bg-[#0E1015] px-3 py-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[#090A0D] p-0.5">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCycle(c.id)}
                title={c.label}
                className={`font-mono-tabular rounded-md px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  state.cycleId === c.id
                    ? 'bg-amber-500 text-[#090A0D]'
                    : 'text-zinc-500 hover:text-white'
                }`}
              >
                P{c.number}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-lg border border-white/[0.09] bg-[#13161D]">
            <button
              type="button"
              onClick={() => onChangeRebirth(state.currentRebirth - 1)}
              aria-label="Decrease Rebirth"
              className="px-2 py-0.5 text-xs font-bold text-zinc-400 hover:text-white"
            >
              −
            </button>
            <span className="font-mono-tabular px-1.5 text-xs font-bold text-amber-300 whitespace-nowrap">
              RB {state.currentRebirth}
            </span>
            <button
              type="button"
              onClick={() => onChangeRebirth(state.currentRebirth + 1)}
              aria-label="Increase Rebirth"
              className="px-2 py-0.5 text-xs font-bold text-zinc-400 hover:text-white"
            >
              +
            </button>
          </div>
        </div>

        {/* Next Rebirth 3-Slot Action Strip */}
        {nextRb.step && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-display font-bold text-white whitespace-nowrap">
                  Next · RB {nextRb.step.to}
                </span>
                <span
                  className={`font-mono-tabular font-bold ${
                    nextRb.metCount === nextRb.slots.length ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {nextRb.metCount}/3
                </span>
                <span className="font-mono-tabular truncate text-zinc-500">
                  · {nextRb.step.credits} cr
                </span>
              </div>

              {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length ? (
                <button
                  type="button"
                  onClick={() => onCompleteRebirth(nextRb.step!.to)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-[#090A0D] whitespace-nowrap hover:bg-emerald-400"
                >
                  <Check className="h-3 w-3" />
                  Complete RB {nextRb.step.to}
                </button>
              ) : (
                nextRb.step.unlocks && (
                  <span className="truncate text-zinc-400">{nextRb.step.unlocks}</span>
                )
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {nextRb.slots.map((slot) => {
                const isMet = slot.status === 'MET';
                const isUpgrade = slot.status === 'UPGRADE_OWNED';
                const vStyle = VARIANT_STYLES[slot.requiredTier];
                const hint = isMet
                  ? slot.fulfilledViaShortcut
                    ? `Via ${slot.fulfilledViaShortcut}`
                    : 'Ready'
                  : isUpgrade && slot.matchedOwned
                  ? `↑ ${VARIANT_STYLES[slot.matchedOwned.variant].short}`
                  : '+ Add';

                return (
                  <button
                    key={slot.droid}
                    type="button"
                    title={
                      isMet
                        ? 'Click to unmark owned'
                        : isUpgrade
                        ? 'Click to mark upgraded'
                        : 'Click to mark owned'
                    }
                    onClick={() => onFulfillRebirthReq(slot.droid, slot.requiredTier)}
                    className={`relative overflow-hidden rounded-lg border text-left cursor-pointer transition-colors ${
                      isMet
                        ? 'border-emerald-500/35 bg-emerald-500/[0.09] hover:border-emerald-400/55 hover:bg-emerald-500/[0.16]'
                        : isUpgrade
                        ? 'border-amber-400/40 bg-amber-500/[0.08] hover:bg-amber-500/[0.15]'
                        : 'border-white/[0.08] bg-[#161A23] hover:border-amber-400/50 hover:bg-[#1B202B]'
                    }`}
                  >
                    <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />
                    <div className="px-2 py-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-display truncate text-xs font-bold text-white">
                          {slot.droid}
                        </span>
                        {isMet && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px]">
                        <span className={`font-bold ${vStyle.text}`}>{vStyle.short}</span>
                        <span
                          className={`truncate font-semibold ${
                            isMet ? 'text-emerald-300' : isUpgrade ? 'text-amber-200' : 'text-rose-300'
                          }`}
                        >
                          {hint}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Quiet SRB + Sell Guard Scope Line */}
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 truncate text-zinc-400">
                <span className="font-semibold text-violet-300 whitespace-nowrap">
                  SRB {superRbGoal.superRebirthRank + 1}
                </span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span className={`font-mono-tabular font-semibold ${superRbRankMet ? 'text-emerald-400' : 'text-zinc-300'}`}>
                  RB {state.currentRebirth}/{superRbGoal.requiredRebirthRank}
                </span>
                {superRbGoal.requiredVariant && superRbGoal.requiredRarity && (
                  <>
                    <span className="text-zinc-600" aria-hidden="true">·</span>
                    <span className={`truncate font-semibold ${superRbDroidMet ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {VARIANT_STYLES[superRbGoal.requiredVariant].short}{' '}
                      {RARITY_STYLES[superRbGoal.requiredRarity].label}
                    </span>
                  </>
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
                  className="font-mono-tabular rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300 hover:bg-white/[0.12] whitespace-nowrap"
                >
                  {state.advisorOptions.lookaheadScope === 'target'
                    ? `Guard ≤${state.advisorOptions.targetRebirth}`
                    : state.advisorOptions.lookaheadScope === 'next10'
                    ? 'Guard +10'
                    : state.advisorOptions.lookaheadScope === 'next5'
                    ? 'Guard +5'
                    : 'Guard All'}
                </button>
                {state.advisorOptions.lookaheadScope === 'target' && (
                  <div className="flex items-center rounded border border-white/[0.09] bg-[#13161D]">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-zinc-400 hover:text-white"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-zinc-400 hover:text-white"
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

      {/* Roster Segmented Filter + Bulk Sell */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.075] bg-[#10131A] px-3 py-1.5">
        <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.06] bg-[#090A0D] p-0.5">
          {(
            [
              ['all', `Base ${state.inventory.length}`],
              ['sell', `Sell ${safeToSellItems.length}`],
              ['keep', 'Keep'],
              ['needed', `Need ${missingNeedCount}`],
            ] as Array<[FilterTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                tab === id
                  ? id === 'sell'
                    ? 'bg-emerald-500 text-[#090A0D]'
                    : 'bg-white/[0.14] text-white'
                  : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {safeToSellItems.length > 0 &&
          (tab === 'sell' ? (
            <button
              type="button"
              onClick={() => onSellAllSafe(safeToSellItems.map((i) => i.uid))}
              className="font-mono-tabular inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2 py-1 text-[11px] font-bold text-[#090A0D] whitespace-nowrap hover:bg-emerald-400"
            >
              <Trash2 className="h-3 w-3" />
              Sell All (+{totalSellChips})
            </button>
          ) : (
            <span className="font-mono-tabular text-[11px] font-bold text-emerald-400 whitespace-nowrap">
              +{totalSellChips} chips
            </span>
          ))}
      </div>

      {/* Glanceable Scrollable Roster */}
      <div className="hud-scroll flex-1 divide-y divide-white/[0.055] overflow-y-auto bg-[#090A0D]">
        {tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 35)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-display truncate text-[13px] font-bold text-white">
                        {need.droidId}
                      </span>
                      {meta && <RarityBadge rarity={meta.rarity} compact />}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span className="font-mono-tabular font-semibold text-amber-300">
                        RB {need.firstNeededRb}
                      </span>
                      {need.forFusionOf.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate text-fuchsia-300">
                            Fuse → {need.forFusionOf.join(', ')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <VariantBadge variant={need.maxRequiredVariant} compact />
                    <button
                      type="button"
                      onClick={() => onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)}
                      title="Mark owned / upgrade"
                      className="rounded-md border border-white/[0.10] bg-[#161A23] p-1 text-zinc-300 hover:border-amber-400/60 hover:text-amber-300"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center px-5 text-center">
            <p className="font-display text-xs font-bold text-zinc-400">No droids</p>
          </div>
        ) : (
          filteredInventory.map((item: OwnedDroid) => {
            const meta = GAME_DATA.droids[item.droidId];
            const verdict = verdicts[item.uid];
            const nextVar = getNextVariant(item.variant);
            const isSell = verdict?.kind === 'SAFE_TO_SELL';
            const isUpgrade = verdict?.kind === 'KEEP_UPGRADE';

            return (
              <div
                key={item.uid}
                className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                  isSell
                    ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.10]'
                    : isUpgrade
                    ? 'bg-amber-500/[0.03] hover:bg-amber-500/[0.07]'
                    : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-display truncate text-[13px] font-bold text-white">
                      {item.droidId}
                    </span>
                    <VariantBadge variant={item.variant} compact />
                    {meta && (
                      <>
                        <span className="text-zinc-700" aria-hidden="true">·</span>
                        <RarityBadge rarity={meta.rarity} compact />
                      </>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 min-w-0">
                    {verdict && <VerdictBadge verdict={verdict} compact />}
                    <span className="text-[10px] capitalize text-zinc-600 shrink-0">
                      {item.location}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      type="button"
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className={`rounded-md p-1.5 transition-colors ${
                        isUpgrade
                          ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          : 'text-zinc-500 hover:bg-amber-500/15 hover:text-amber-300'
                      }`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveDroid(item.uid)}
                    title={isSell ? 'Mark sold & remove' : 'Remove'}
                    className={`rounded-md p-1.5 transition-colors ${
                      isSell
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35'
                        : 'text-zinc-600 hover:bg-rose-500/18 hover:text-rose-300'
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

      {/* Compact Quick-Add Footer */}
      <footer className="border-t border-white/[0.08] bg-[#0E1015] px-3 py-2 space-y-1.5">
        {quickMatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {quickMatches.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  onAddDroid(d.id, quickVariant);
                  setQuickQuery('');
                }}
                className="inline-flex items-center gap-1 rounded border border-amber-400/35 bg-[#161A23] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-500 hover:text-[#090A0D]"
              >
                <Plus className="h-3 w-3" />
                {d.name}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleQuickAddSubmit} className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick add droid..."
              className="w-full rounded-md border border-white/[0.10] bg-[#090A0D] py-1.5 pl-8 pr-2 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
            />
          </div>

          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            aria-label="Variant"
            className="rounded-md border border-white/[0.10] bg-[#090A0D] px-2 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-amber-400/70"
          >
            {VARIANT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VARIANT_STYLES[v].short}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={quickMatches.length === 0}
            className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-[#090A0D] whitespace-nowrap shrink-0 hover:bg-amber-400 disabled:opacity-35"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </form>

        <div className="flex items-center justify-between text-[10px] text-zinc-500">
          <span className="font-mono-tabular">F8 Lock · F9 Scan · F10 Deck</span>
          <button
            type="button"
            onClick={onToggleMode}
            className="font-semibold text-amber-400 hover:text-amber-300 whitespace-nowrap"
          >
            Open Deck →
          </button>
        </div>
      </footer>
    </div>
  );
};
