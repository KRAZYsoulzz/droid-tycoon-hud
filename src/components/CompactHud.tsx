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
  ShieldAlert,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type { LastScanInfo } from '../App';
import droidEmblemUrl from '../assets/images/droid_emblem_mark_1797062006742.jpg';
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
import { RarityBadge, VariantBadge, VerdictBadge } from './Badges';

interface CompactHudProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  isClickThrough: boolean;
  isScanning: boolean;
  lastScanInfo: LastScanInfo | null;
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

type FilterTab = 'all' | 'sell' | 'keep' | 'needed';

const ALL_DROID_NAMES = Object.keys(GAME_DATA.droids).sort();

export const CompactHud: React.FC<CompactHudProps> = ({
  state,
  verdicts,
  isClickThrough,
  isScanning,
  lastScanInfo,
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
  const [quickDroid, setQuickDroid] = useState('J09-4MN');
  const [quickVariant, setQuickVariant] = useState<VariantId>('BASE');
  const [emblemError, setEmblemError] = useState(false);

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

  return (
    <div
      className="beskar-shell flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/[0.11] text-[#ECEEF2]"
      style={{ opacity: state.overlayOpacity }}
    >
      {/* Top Frameless Drag Bar */}
      <div className="app-drag flex items-center justify-between border-b border-white/[0.08] bg-[#0B0D11]/90 px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {!emblemError ? (
            <img
              src={droidEmblemUrl}
              alt="Droid Tycoon"
              referrerPolicy="no-referrer"
              onError={() => setEmblemError(true)}
              className="h-6 w-6 rounded-md border border-white/10 object-cover shrink-0"
            />
          ) : (
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#F5A623]/30 bg-[#191F29] text-[10px] font-bold text-[#F6C453]">
              DT
            </div>
          )}
          <span className="font-display text-sm font-semibold tracking-tight text-white whitespace-nowrap">
            Droid Tycoon
          </span>
        </div>

        <div className="app-no-drag flex items-center gap-1 shrink-0">
          <button
            onClick={onToggleAutoScan}
            title={
              state.autoScanEnabled
                ? `Watcher Active${lastScanInfo ? ` (${lastScanInfo.monitorLabel} · ${lastScanInfo.elapsedMs}ms)` : ''} — click to pause`
                : 'Watcher Paused — click to start'
            }
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors duration-150 ${
              state.autoScanEnabled
                ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
          >
            {state.autoScanEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span>{state.autoScanEnabled ? 'Watch' : 'Off'}</span>
          </button>

          <button
            onClick={onToggleVisitingMode}
            title={
              state.visitingMode
                ? "Visiting Mode ON (buddy's base) — auto-logging paused"
                : "Enable Visiting Mode when visiting a friend's base"
            }
            className={`rounded-md p-1.5 transition-colors duration-150 ${
              state.visitingMode
                ? 'bg-amber-500/20 text-[#F6C453]'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onScanNow}
            title="Scan screen now (F9)"
            className="rounded-md p-1.5 text-[#F6C453] transition-colors duration-150 hover:bg-[#F5A623]/15"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={onToggleClickThrough}
            title="Toggle click-through lock (F8)"
            className={`rounded-md p-1.5 transition-colors duration-150 ${
              isClickThrough
                ? 'bg-amber-500/20 text-[#F6C453]'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
          >
            {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>

          <button
            onClick={onToggleMode}
            title="Expand to Command Deck (F10)"
            className="rounded-md p-1.5 text-slate-300 transition-colors duration-150 hover:bg-white/[0.08] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1.5 text-slate-500 transition-colors duration-150 hover:bg-white/[0.06] hover:text-slate-200"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onClose}
            title="Close"
            className="rounded-md p-1.5 text-slate-500 transition-colors duration-150 hover:bg-rose-500/15 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Contextual Status Banners (only shown when active) */}
      {isClickThrough && (
        <div className="border-b border-[#F5A623]/25 bg-[#F5A623]/12 px-3.5 py-1.5 text-center text-[11px] font-medium text-[#F6C453]">
          Overlay locked (click-through) · Press F8 to unlock
        </div>
      )}

      {state.visitingMode && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5 text-[11px] text-amber-200">
          <span className="truncate font-medium">Visiting Mode — Auto-logging paused</span>
          <button
            onClick={onToggleVisitingMode}
            className="shrink-0 font-semibold text-[#F6C453] hover:underline whitespace-nowrap"
          >
            Resume
          </button>
        </div>
      )}

      {undoNotice && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#191F29] px-3.5 py-1.5 text-[11px]">
          <span className="truncate text-slate-200">{undoNotice.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onUndoNotice}
              className="inline-flex items-center gap-1 font-semibold text-[#F6C453] hover:underline whitespace-nowrap"
            >
              <Undo2 className="h-3 w-3" />
              Undo
            </button>
            <button
              onClick={onDismissUndo}
              className="text-slate-500 hover:text-slate-300"
              aria-label="Dismiss"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {latestAlert && Date.now() - latestAlert.timestamp < 120_000 && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/20 bg-[#181511] px-3.5 py-1.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-[#F5A623]" />
            <span className="truncate">
              Sandcrawler: {VARIANT_STYLES[latestAlert.variant].label}
              {latestAlert.rarity ? ` · ${RARITY_STYLES[latestAlert.rarity].label}` : ''}
            </span>
          </div>
          {latestAlert.isNeeded && (
            <span className="shrink-0 text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
              Needed
            </span>
          )}
        </div>
      )}

      {/* Run Context & 4-Column Tabular Telemetry */}
      <div className="border-b border-white/[0.08] bg-[#10131A]/85 px-3.5 py-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <select
            value={state.cycleId}
            onChange={(e) => onChangeCycle(e.target.value as CycleId)}
            aria-label="Rebirth Path"
            className="rounded-md border border-white/[0.10] bg-[#161B24] px-2.5 py-1 text-xs font-medium text-slate-100 outline-none transition-colors focus:border-[#F5A623]/60"
          >
            {GAME_DATA.cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-3">
            <span className="font-mono-tabular text-[11px] text-slate-400 whitespace-nowrap">
              SRB <strong className="font-semibold text-violet-300">{superRbGoal.superRebirthRank}</strong>
            </span>

            <div className="flex items-center rounded-md border border-white/[0.10] bg-[#161B24]">
              <button
                onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                className="px-2 py-0.5 text-xs font-medium text-slate-400 transition-colors hover:text-white"
                aria-label="Decrease Rebirth"
              >
                -
              </button>
              <span className="font-mono-tabular px-1.5 text-xs font-semibold text-[#F6C453] whitespace-nowrap">
                RB {state.currentRebirth}
              </span>
              <button
                onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                className="px-2 py-0.5 text-xs font-medium text-slate-400 transition-colors hover:text-white"
                aria-label="Increase Rebirth"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Hairline-divided Currency Readout (no 4 nested boxes) */}
        <div className="grid grid-cols-4 divide-x divide-white/[0.08] border-t border-white/[0.06] pt-2">
          <div className="pr-2">
            <div className="text-[10px] text-slate-500">Credits</div>
            <div className="font-mono-tabular truncate text-xs font-semibold text-[#F6C453]">
              {state.telemetry.creditsText || '0'}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] text-slate-500">Chips</div>
            <div className="font-mono-tabular truncate text-xs font-semibold text-slate-100">
              {state.telemetry.upgradeChipsText || '0'}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] text-slate-500">Nova</div>
            <div className="font-mono-tabular truncate text-xs font-semibold text-violet-300">
              {state.telemetry.novaCrystalsText || '0'}
            </div>
          </div>
          <div className="pl-2">
            <div className="text-[10px] text-slate-500">Kyber</div>
            <div className="font-mono-tabular truncate text-xs font-semibold text-emerald-300">
              {state.telemetry.kyberCrystalsText || '0'}
            </div>
          </div>
        </div>
      </div>

      {/* Next Rebirth Target Strip */}
      {nextRb.step && (
        <div className="border-b border-white/[0.08] bg-[#0D1016]/75 px-3.5 py-2.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-semibold text-white whitespace-nowrap">
                Next · RB {nextRb.step.to}
              </span>
              <span className="font-mono-tabular text-[11px] text-slate-400 whitespace-nowrap">
                {nextRb.metCount}/3
              </span>
              <span className="font-mono-tabular truncate text-[11px] text-slate-500">
                · {nextRb.step.credits} cr
              </span>
            </div>
            {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length ? (
              <button
                onClick={() => onCompleteRebirth(nextRb.step!.to)}
                className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-semibold text-[#0B0D11] whitespace-nowrap shrink-0 transition-colors hover:bg-emerald-400"
              >
                <Check className="h-3 w-3" />
                Complete RB {nextRb.step.to}
              </button>
            ) : (
              nextRb.step.unlocks && (
                <span className="truncate text-[10px] text-slate-400">
                  {nextRb.step.unlocks}
                </span>
              )
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/[0.08] rounded-lg border border-white/[0.07] bg-[#141820]/90">
            {nextRb.slots.map((slot) => {
              const statusText =
                slot.status === 'MET'
                  ? slot.fulfilledViaShortcut
                    ? `Via ${slot.fulfilledViaShortcut}`
                    : 'Ready'
                  : slot.status === 'UPGRADE_OWNED'
                  ? `Own ${VARIANT_STYLES[slot.matchedOwned!.variant].short}`
                  : 'Missing';
              const statusColor =
                slot.status === 'MET'
                  ? 'text-emerald-400'
                  : slot.status === 'UPGRADE_OWNED'
                  ? 'text-amber-300'
                  : 'text-rose-400';

              return (
                <button
                  key={slot.droid}
                  type="button"
                  disabled={slot.status === 'MET'}
                  onClick={() => onFulfillRebirthReq(slot.droid, slot.requiredTier)}
                  title={
                    slot.status === 'MET'
                      ? 'Ready in base'
                      : slot.status === 'UPGRADE_OWNED'
                      ? `Click to upgrade ${slot.droid} to ${VARIANT_STYLES[slot.requiredTier].label}`
                      : `Click to add ${slot.droid} (${VARIANT_STYLES[slot.requiredTier].label})`
                  }
                  className={`px-2 py-1.5 min-w-0 text-left transition-colors ${
                    slot.status === 'MET'
                      ? 'cursor-default'
                      : 'hover:bg-white/[0.05] cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-semibold text-slate-100">
                      {slot.droid}
                    </span>
                    {slot.status === 'MET' && (
                      <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <VariantBadge variant={slot.requiredTier} compact />
                    <span className={`truncate text-[10px] font-medium ${statusColor}`}>
                      {statusText}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Slim Super Rebirth + Sell Guard Summary Row */}
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex items-center gap-1.5 min-w-0 truncate">
              <span className="font-medium text-violet-300 whitespace-nowrap">
                SRB {superRbGoal.superRebirthRank + 1}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-mono-tabular whitespace-nowrap ${
                  superRbRankMet ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                RB {state.currentRebirth}/{superRbGoal.requiredRebirthRank}
              </span>
              {superRbGoal.requiredVariant && superRbGoal.requiredRarity && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`truncate ${
                      superRbDroidMet ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {VARIANT_STYLES[superRbGoal.requiredVariant].short}{' '}
                    {RARITY_STYLES[superRbGoal.requiredRarity].label}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() =>
                  onUpdateAdvisorOptions({
                    lookaheadScope:
                      state.advisorOptions.lookaheadScope === 'target' ? 'all' : 'target',
                  })
                }
                title="Toggle Sell Guard lookahead scope"
                className="font-mono-tabular rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white whitespace-nowrap"
              >
                {state.advisorOptions.lookaheadScope === 'target'
                  ? `Guard ≤RB ${state.advisorOptions.targetRebirth}`
                  : state.advisorOptions.lookaheadScope === 'next10'
                  ? 'Guard +10'
                  : state.advisorOptions.lookaheadScope === 'next5'
                  ? 'Guard +5'
                  : 'Guard All'}
              </button>
              {state.advisorOptions.lookaheadScope === 'target' && (
                <div className="flex items-center rounded border border-white/[0.08] bg-[#141820]">
                  <button
                    onClick={() =>
                      onUpdateAdvisorOptions({
                        targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                      })
                    }
                    className="px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
                  >
                    -
                  </button>
                  <button
                    onClick={() =>
                      onUpdateAdvisorOptions({
                        targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                      })
                    }
                    className="px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Segmented Filter Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0B0D11]/70 px-3.5 py-2">
        <div className="flex items-center gap-1 rounded-lg bg-[#141820] p-0.5">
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
              onClick={() => setTab(id)}
              className={`font-mono-tabular rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors duration-150 ${
                tab === id
                  ? id === 'sell'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-white/[0.10] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {safeToSellItems.length > 0 &&
          (tab === 'sell' ? (
            <button
              onClick={() => onSellAllSafe(safeToSellItems.map((i) => i.uid))}
              title={`Mark all ${safeToSellItems.length} safe droids sold (+${totalSellChips} chips)`}
              className="font-mono-tabular inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-300 whitespace-nowrap transition-colors hover:bg-emerald-500/25"
            >
              <Trash2 className="h-3 w-3" />
              Sell All (+{totalSellChips})
            </button>
          ) : (
            <span className="font-mono-tabular text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
              +{totalSellChips} chips
            </span>
          ))}
      </div>

      {/* Hairline-Divided Scrollable Roster */}
      <div className="hud-scroll flex-1 overflow-y-auto divide-y divide-white/[0.06]">
        {tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 30)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-display truncate text-xs font-semibold text-white">
                        {need.droidId}
                      </span>
                      {meta && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <RarityBadge rarity={meta.rarity} />
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span className="font-mono-tabular">RB {need.firstNeededRb}</span>
                      {need.forFusionOf.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">Fuse for {need.forFusionOf.join(', ')}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <VariantBadge variant={need.maxRequiredVariant} compact />
                    <button
                      onClick={() => onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)}
                      title="Mark owned / upgrade to required tier"
                      className="rounded-md border border-white/[0.10] bg-[#161B24] p-1 text-slate-300 transition-colors hover:border-[#F5A623]/50 hover:text-[#F6C453]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-44 flex-col items-center justify-center px-6 text-center">
            <p className="font-display text-xs font-semibold text-slate-200">
              No droids in this view
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Open a Droid Card in-game, press F9 to scan, or add a droid below.
            </p>
          </div>
        ) : (
          filteredInventory.map((item: OwnedDroid) => {
            const meta = GAME_DATA.droids[item.droidId];
            const verdict = verdicts[item.uid];
            const nextVar = getNextVariant(item.variant);
            const isSell = verdict?.kind === 'SAFE_TO_SELL';

            return (
              <div
                key={item.uid}
                className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-white/[0.03]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-display truncate text-xs font-semibold text-white">
                      {item.droidId}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <VariantBadge variant={item.variant} compact />
                    {meta && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <RarityBadge rarity={meta.rarity} compact />
                      </>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 min-w-0">
                    {verdict && <VerdictBadge verdict={verdict} compact />}
                    <span className="text-[10px] capitalize text-slate-500 shrink-0">
                      {item.location}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-[#F5A623]/15 hover:text-[#F6C453]"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => onRemoveDroid(item.uid)}
                    title={isSell ? 'Mark sold & remove' : 'Remove from log'}
                    className={`rounded-md p-1.5 transition-colors ${
                      isSell
                        ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                        : 'text-slate-500 hover:bg-rose-500/15 hover:text-rose-300'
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

      {/* Slim Quick-Add Footer */}
      <div className="border-t border-white/[0.08] bg-[#0B0D11]/95 px-3.5 py-2.5">
        <div className="flex items-center gap-1.5">
          <select
            value={quickDroid}
            onChange={(e) => setQuickDroid(e.target.value)}
            aria-label="Select Droid"
            className="min-w-0 flex-1 rounded-md border border-white/[0.10] bg-[#141820] px-2 py-1.5 text-[11px] font-medium text-slate-100 outline-none focus:border-[#F5A623]/60"
          >
            {ALL_DROID_NAMES.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            aria-label="Select Variant"
            className="rounded-md border border-white/[0.10] bg-[#141820] px-2 py-1.5 text-[11px] font-medium text-slate-100 outline-none focus:border-[#F5A623]/60"
          >
            {VARIANT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VARIANT_STYLES[v].label}
              </option>
            ))}
          </select>
          <button
            onClick={() => onAddDroid(quickDroid, quickVariant)}
            className="inline-flex items-center gap-1 rounded-md bg-[#F5A623] px-3 py-1.5 text-[11px] font-semibold text-[#0B0D11] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F7B84B]"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
          <span className="font-mono-tabular">F8 Lock · F9 Scan · F10 Deck</span>
          <button
            onClick={onToggleMode}
            className="font-medium text-slate-300 transition-colors hover:text-[#F6C453] whitespace-nowrap"
          >
            Command Deck →
          </button>
        </div>
      </div>
    </div>
  );
};
