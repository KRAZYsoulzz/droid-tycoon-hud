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
import gonkEmblemUrl from '../assets/images/gonk_emblem_icon_1797089852819.jpg';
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

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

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
  const [quickQuery, setQuickQuery] = useState('');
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

  return (
    <div
      className="datapad-shell flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/[0.12] text-slate-100"
      style={{ opacity: state.overlayOpacity }}
    >
      {/* Top Drag Bar */}
      <header className="app-drag flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#080A0F]/95 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {!emblemError ? (
            <img
              src={gonkEmblemUrl}
              alt="Droid Tycoon"
              referrerPolicy="no-referrer"
              onError={() => setEmblemError(true)}
              className="h-6 w-6 rounded-md border border-[#F5A623]/30 object-cover shrink-0"
            />
          ) : (
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#F5A623]/40 bg-[#161C28] text-[10px] font-bold text-[#FFD166]">
              DT
            </div>
          )}
          <span className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap">
            Droid Tycoon
          </span>
        </div>

        <div className="app-no-drag flex items-center gap-1 shrink-0">
          <button
            onClick={onToggleAutoScan}
            title={
              state.autoScanEnabled
                ? `Watcher Active${lastScanInfo ? ` · ${lastScanInfo.monitorLabel} (${lastScanInfo.elapsedMs}ms)` : ''} — click to pause`
                : 'Watcher Paused — click to start'
            }
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              state.autoScanEnabled
                ? 'bg-emerald-500/18 text-emerald-300 hover:bg-emerald-500/28'
                : 'bg-white/[0.05] text-slate-400 hover:bg-white/[0.10] hover:text-slate-100'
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
            className={`rounded-md p-1.5 transition-colors ${
              state.visitingMode
                ? 'bg-[#F5A623]/22 text-[#FFD166]'
                : 'text-slate-400 hover:bg-white/[0.07] hover:text-slate-100'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onScanNow}
            title="Scan screen now (F9)"
            className="rounded-md p-1.5 text-[#FFD166] transition-colors hover:bg-[#F5A623]/18"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={onToggleClickThrough}
            title="Toggle click-through lock (F8)"
            className={`rounded-md p-1.5 transition-colors ${
              isClickThrough
                ? 'bg-[#F5A623]/22 text-[#FFD166]'
                : 'text-slate-400 hover:bg-white/[0.07] hover:text-slate-100'
            }`}
          >
            {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>

          <button
            onClick={onToggleMode}
            title="Open Full Command Deck (F10)"
            className="rounded-md p-1.5 text-slate-300 transition-colors hover:bg-white/[0.10] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-white/[0.07] hover:text-slate-200"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={onClose}
            title="Close"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Active Contextual Notices */}
      {isClickThrough && (
        <div className="border-b border-[#F5A623]/30 bg-[#F5A623]/15 px-3.5 py-1.5 text-center text-xs font-semibold text-[#FFD166]">
          Click-Through Locked · Press F8 to Unlock
        </div>
      )}

      {state.visitingMode && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/12 px-3.5 py-1.5 text-xs text-amber-200">
          <span className="truncate font-medium">Visiting Mode — Auto-logging paused</span>
          <button
            onClick={onToggleVisitingMode}
            className="shrink-0 font-semibold text-[#FFD166] hover:underline whitespace-nowrap"
          >
            Resume
          </button>
        </div>
      )}

      {undoNotice && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.10] bg-[#182030] px-3.5 py-1.5 text-xs">
          <span className="truncate font-medium text-slate-100">{undoNotice.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onUndoNotice}
              className="inline-flex items-center gap-1 font-semibold text-[#FFD166] hover:underline whitespace-nowrap"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
            <button
              onClick={onDismissUndo}
              className="text-slate-400 hover:text-white"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {latestAlert && Date.now() - latestAlert.timestamp < 120_000 && (
        <div className="flex items-center justify-between gap-2 border-b border-[#F5A623]/25 bg-[#19150F] px-3.5 py-1.5 text-xs text-amber-200">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-[#F5A623]" />
            <span className="truncate font-medium">
              Sandcrawler: {VARIANT_STYLES[latestAlert.variant].label}
              {latestAlert.rarity ? ` · ${RARITY_STYLES[latestAlert.rarity].label}` : ''}
            </span>
          </div>
          {latestAlert.isNeeded && (
            <span className="shrink-0 text-xs font-bold text-emerald-300 whitespace-nowrap">
              NEEDED
            </span>
          )}
        </div>
      )}

      {/* Hero Run Context: Direct P1-P6 Switcher + Prominent RB Stepper + Next Rebirth 3-Tile Strip */}
      <section className="datapad-hero border-b border-white/[0.09] px-3.5 py-3 space-y-3">
        {/* Path P1-P6 + Rebirth Stepper */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.09] bg-[#090C12]/90 p-0.5">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                onClick={() => onChangeCycle(c.id)}
                title={c.label}
                className={`font-mono-tabular rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  state.cycleId === c.id
                    ? 'bg-[#F5A623] text-[#080A0F]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                P{c.number}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-lg border border-[#F5A623]/30 bg-[#0D1119]/95">
            <button
              onClick={() => onChangeRebirth(state.currentRebirth - 1)}
              className="px-2.5 py-1 text-xs font-bold text-slate-300 transition-colors hover:text-white"
              aria-label="Decrease Rebirth"
            >
              −
            </button>
            <span className="font-mono-tabular px-1.5 text-sm font-bold text-[#FFD166] whitespace-nowrap">
              RB {state.currentRebirth}
            </span>
            <button
              onClick={() => onChangeRebirth(state.currentRebirth + 1)}
              className="px-2.5 py-1 text-xs font-bold text-slate-300 transition-colors hover:text-white"
              aria-label="Increase Rebirth"
            >
              +
            </button>
          </div>
        </div>

        {/* 4-Column High-Contrast Telemetry */}
        <div className="grid grid-cols-4 divide-x divide-white/[0.08] rounded-lg border border-white/[0.07] bg-[#0B0F17]/80 py-1.5">
          <div className="px-2">
            <div className="text-[10px] font-medium text-slate-400">Credits</div>
            <div className="font-mono-tabular truncate text-[13px] font-bold text-[#FFD166]">
              {state.telemetry.creditsText || '0'}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] font-medium text-slate-400">Chips</div>
            <div className="font-mono-tabular truncate text-[13px] font-bold text-white">
              {state.telemetry.upgradeChipsText || '0'}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] font-medium text-slate-400">Nova</div>
            <div className="font-mono-tabular truncate text-[13px] font-bold text-violet-300">
              {state.telemetry.novaCrystalsText || '0'}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] font-medium text-slate-400">Kyber</div>
            <div className="font-mono-tabular truncate text-[13px] font-bold text-emerald-300">
              {state.telemetry.kyberCrystalsText || '0'}
            </div>
          </div>
        </div>

        {/* Next Rebirth 3-Tile Quick-Glance Board */}
        {nextRb.step && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-display text-xs font-bold tracking-wide text-white whitespace-nowrap">
                  NEXT · RB {nextRb.step.to}
                </span>
                <span
                  className={`font-mono-tabular text-xs font-bold whitespace-nowrap ${
                    nextRb.metCount === nextRb.slots.length ? 'text-emerald-300' : 'text-[#FFD166]'
                  }`}
                >
                  {nextRb.metCount}/3
                </span>
                <span className="font-mono-tabular truncate text-[11px] text-slate-400">
                  · {nextRb.step.credits} cr
                </span>
              </div>

              {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length ? (
                <button
                  onClick={() => onCompleteRebirth(nextRb.step!.to)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-[#080A0F] whitespace-nowrap shrink-0 transition-colors hover:bg-emerald-400"
                >
                  <Check className="h-3.5 w-3.5" />
                  Complete RB {nextRb.step.to}
                </button>
              ) : (
                nextRb.step.unlocks && (
                  <span className="truncate text-[11px] font-medium text-slate-300">
                    {nextRb.step.unlocks}
                  </span>
                )
              )}
            </div>

            {/* 3 Variant-Topped Visual Requirement Tiles */}
            <div className="grid grid-cols-3 gap-2">
              {nextRb.slots.map((slot) => {
                const isMet = slot.status === 'MET';
                const isUpgrade = slot.status === 'UPGRADE_OWNED';
                const vStyle = VARIANT_STYLES[slot.requiredTier];
                const statusLabel = isMet
                  ? slot.fulfilledViaShortcut
                    ? `Via ${slot.fulfilledViaShortcut}`
                    : 'Ready'
                  : isUpgrade
                  ? `↑ ${VARIANT_STYLES[slot.matchedOwned!.variant].short}`
                  : '+ Missing';

                return (
                  <button
                    key={slot.droid}
                    type="button"
                    disabled={isMet}
                    onClick={() => onFulfillRebirthReq(slot.droid, slot.requiredTier)}
                    title={
                      isMet
                        ? 'Ready in base'
                        : isUpgrade
                        ? `Click to upgrade ${slot.droid} to ${vStyle.label}`
                        : `Click to add ${slot.droid} (${vStyle.label})`
                    }
                    className={`relative overflow-hidden rounded-lg border text-left transition-colors ${
                      isMet
                        ? 'border-emerald-500/40 bg-emerald-500/[0.11] cursor-default'
                        : isUpgrade
                        ? 'border-amber-400/45 bg-amber-500/[0.10] hover:bg-amber-500/[0.17] cursor-pointer'
                        : 'border-white/[0.10] bg-[#131926]/95 hover:border-[#F5A623]/55 hover:bg-[#1B2335] cursor-pointer'
                    }`}
                  >
                    <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />
                    <div className="px-2 py-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-display truncate text-xs font-bold text-white">
                          {slot.droid}
                        </span>
                        {isMet && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1">
                        <span className={`text-[10px] font-bold uppercase ${vStyle.text}`}>
                          {vStyle.short}
                        </span>
                        <span
                          className={`truncate text-[10px] font-semibold ${
                            isMet
                              ? 'text-emerald-300'
                              : isUpgrade
                              ? 'text-amber-200'
                              : 'text-rose-300'
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Compact SRB + Sell Guard Line */}
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 truncate text-slate-300">
                <span className="font-semibold text-violet-300 whitespace-nowrap">
                  SRB {superRbGoal.superRebirthRank + 1}
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span
                  className={`font-mono-tabular font-semibold whitespace-nowrap ${
                    superRbRankMet ? 'text-emerald-300' : 'text-slate-300'
                  }`}
                >
                  RB {state.currentRebirth}/{superRbGoal.requiredRebirthRank}
                </span>
                {superRbGoal.requiredVariant && superRbGoal.requiredRarity && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span
                      className={`truncate font-semibold ${
                        superRbDroidMet ? 'text-emerald-300' : 'text-amber-300'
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
                  className="font-mono-tabular rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap"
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
                  <div className="flex items-center rounded border border-white/[0.10] bg-[#101520]">
                    <button
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-slate-300 hover:text-white"
                    >
                      −
                    </button>
                    <button
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-slate-300 hover:text-white"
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

      {/* Roster Tabs + Quick Sell Action */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0B0F17] px-3.5 py-2">
        <div className="flex items-center gap-1 rounded-lg bg-[#131926] p-0.5">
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
              className={`font-mono-tabular rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                tab === id
                  ? id === 'sell'
                    ? 'bg-emerald-500 text-[#080A0F]'
                    : 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-100'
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
              className="font-mono-tabular inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-[#080A0F] whitespace-nowrap transition-colors hover:bg-emerald-400"
            >
              <Trash2 className="h-3 w-3" />
              Sell All (+{totalSellChips})
            </button>
          ) : (
            <span className="font-mono-tabular text-xs font-bold text-emerald-300 whitespace-nowrap">
              +{totalSellChips} chips
            </span>
          ))}
      </div>

      {/* Quick-Glance Scrollable Roster */}
      <div className="hud-scroll flex-1 overflow-y-auto divide-y divide-white/[0.06] bg-[#090C12]/70">
        {tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 35)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-white/[0.04]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-display truncate text-[13px] font-bold text-white">
                        {need.droidId}
                      </span>
                      {meta && <RarityBadge rarity={meta.rarity} />}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                      <span className="font-mono-tabular font-semibold text-[#FFD166]">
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
                    <VariantBadge variant={need.maxRequiredVariant} compact size="md" />
                    <button
                      onClick={() => onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)}
                      title="Mark owned / upgrade to required tier"
                      className="rounded-md border border-white/[0.12] bg-[#161C28] p-1.5 text-slate-200 transition-colors hover:border-[#F5A623]/60 hover:text-[#FFD166]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center px-6 text-center">
            <p className="font-display text-sm font-semibold text-slate-200">
              No droids in this view
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Open a Droid Card in-game, press F9 to scan, or type a name below to add.
            </p>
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
                className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors ${
                  isSell
                    ? 'bg-emerald-500/[0.07] hover:bg-emerald-500/[0.12]'
                    : isUpgrade
                    ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.08]'
                    : 'hover:bg-white/[0.04]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-display truncate text-[13px] font-bold text-white">
                      {item.droidId}
                    </span>
                    <VariantBadge variant={item.variant} compact />
                    {meta && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <RarityBadge rarity={meta.rarity} compact />
                      </>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 min-w-0">
                    {verdict && <VerdictBadge verdict={verdict} compact />}
                    <span className="text-[11px] capitalize text-slate-500 shrink-0">
                      {item.location}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className={`rounded-md p-1.5 transition-colors ${
                        isUpgrade
                          ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                          : 'text-slate-400 hover:bg-[#F5A623]/18 hover:text-[#FFD166]'
                      }`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => onRemoveDroid(item.uid)}
                    title={isSell ? 'Mark sold & remove' : 'Remove from log'}
                    className={`rounded-md p-1.5 transition-colors ${
                      isSell
                        ? 'bg-emerald-500/22 text-emerald-300 hover:bg-emerald-500/35'
                        : 'text-slate-500 hover:bg-rose-500/18 hover:text-rose-300'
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

      {/* Fast Type-to-Search Quick-Add Footer (No more scrolling a 111-item dropdown!) */}
      <footer className="border-t border-white/[0.09] bg-[#080A0F]/98 px-3.5 py-2.5 space-y-2">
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
                className="inline-flex items-center gap-1 rounded-md border border-[#F5A623]/35 bg-[#161C28] px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#F5A623] hover:text-[#080A0F]"
              >
                <Plus className="h-3 w-3" />
                {d.name}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleQuickAddSubmit} className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick add droid (e.g. R9, IG, Gonk)..."
              className="w-full rounded-md border border-white/[0.11] bg-[#121722] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#F5A623]/70"
            />
          </div>

          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            aria-label="Select Variant"
            className="rounded-md border border-white/[0.11] bg-[#121722] px-2 py-1.5 text-xs font-semibold text-slate-100 outline-none focus:border-[#F5A623]/70"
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
            className="inline-flex items-center gap-1 rounded-md bg-[#F5A623] px-3 py-1.5 text-xs font-bold text-[#080A0F] whitespace-nowrap shrink-0 transition-colors hover:bg-[#FFD166] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </form>

        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span className="font-mono-tabular">F8 Lock · F9 Scan · F10 Deck</span>
          <button
            onClick={onToggleMode}
            className="font-semibold text-[#FFD166] transition-colors hover:text-white whitespace-nowrap"
          >
            Command Deck →
          </button>
        </div>
      </footer>
    </div>
  );
};
