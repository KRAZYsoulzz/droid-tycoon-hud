import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  LayoutGrid,
  List,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { LastScanInfo } from '../App';
import droidEmblemUrl from '../assets/images/droid_emblem_mark_1797062006742.jpg';
import {
  GAME_DATA,
  RARITY_STYLES,
  UPGRADEABLE_VARIANTS,
  VARIANT_ORDER,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatCompactNumber,
  getNextVariant,
} from '../data';
import { getNextRebirthProgress, getUpcomingNeeds } from '../lib/sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type {
  AdvisorOptions,
  CycleId,
  DroidLocation,
  DroidTypeId,
  RarityId,
  SellVerdict,
  SuperRebirthGoal,
  UndoableNotice,
  VariantId,
} from '../types/game';
import { RarityBadge, VariantBadge, VerdictBadge } from './Badges';

export type DeckTab = 'inventory' | 'rebirths' | 'droidex' | 'fusion' | 'scanner';

interface CommandDeckProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  activeTab: DeckTab;
  isScanning: boolean;
  monitors: Array<{ index: number; label: string }>;
  hasGeminiKey: boolean;
  lastScanInfo: LastScanInfo | null;
  undoNotice: UndoableNotice | null;
  onUndoNotice: () => void;
  onDismissUndo: () => void;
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
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId) => void;
  onUpdateVariant: (uid: string, variant: VariantId) => void;
  onUpdateLocation: (uid: string, location: DroidLocation) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onToggleDroidex: (droidId: string, variant: VariantId) => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onScanNow: () => void;
  onTestScreenshot: () => void;
  onToggleAutoScan: () => void;
  onToggleVisitingMode: () => void;
  onSetScannerConfig: (
    patch: Partial<
      Pick<
        TrackerState,
        | 'overlayOpacity'
        | 'scanIntervalMs'
        | 'autoApplyCardAdds'
        | 'autoApplyUpgrades'
        | 'autoRemoveSold'
        | 'autoSyncRebirthScreen'
        | 'visitingMode'
        | 'selectedMonitor'
        | 'geminiDecisionEnabled'
      >
    >
  ) => void;
  onLoadDemo: () => void;
  onClearInventory: () => void;
}

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

function getPrevVariant(v: VariantId): VariantId | null {
  const idx = VARIANT_ORDER.indexOf(v);
  if (idx <= 0) return null;
  return VARIANT_ORDER[idx - 1];
}

export const CommandDeck: React.FC<CommandDeckProps> = ({
  state,
  verdicts,
  activeTab,
  isScanning,
  monitors,
  hasGeminiKey,
  lastScanInfo,
  undoNotice,
  onUndoNotice,
  onDismissUndo,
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
  onUpdateAdvisorOptions,
  onScanNow,
  onTestScreenshot,
  onToggleAutoScan,
  onToggleVisitingMode,
  onSetScannerConfig,
  onLoadDemo,
  onClearInventory,
}) => {
  const [emblemError, setEmblemError] = useState(false);

  // Gonk-style Quick Add & Base Tracker state
  const [quickQuery, setQuickQuery] = useState('');
  const [selectedDroidId, setSelectedDroidId] = useState('J09-4MN');
  const [selectedVariant, setSelectedVariant] = useState<VariantId>('BASE');
  const [selectedLocation, setSelectedLocation] = useState<DroidLocation>('work');
  const [invFilter, setInvFilter] = useState<'all' | 'sell' | 'upgrade' | 'keep'>('all');
  const [invSort, setInvSort] = useState<'recent' | 'sell_first' | 'tier_desc' | 'income_desc' | 'name_asc'>('recent');
  const [invView, setInvView] = useState<'table' | 'grid'>('table');
  const [invQuery, setInvQuery] = useState('');

  // Rebirths tab state
  const [rbSearch, setRbSearch] = useState('');
  const [onlyRemainingRb, setOnlyRemainingRb] = useState(true);
  const [onlyMissingRb, setOnlyMissingRb] = useState(false);

  // Droidex tab state
  const [dexSearch, setDexSearch] = useState('');
  const [dexRarity, setDexRarity] = useState<RarityId | 'ALL'>('ALL');
  const [dexVariantFilter, setDexVariantFilter] = useState<VariantId | 'ALL'>('ALL');
  const [dexTypeFilter, setDexTypeFilter] = useState<DroidTypeId | 'ALL'>('ALL');
  const [dexMode, setDexMode] = useState<'all' | 'missing' | 'scourge'>('all');

  // Fusion tab state
  const [fusionTargetVariant, setFusionTargetVariant] = useState<VariantId>('BASE');

  // Super Rebirth reset confirmation
  const [confirmSuperReset, setConfirmSuperReset] = useState(false);
  const [nextSuperCycle, setNextSuperCycle] = useState<CycleId>('RBC1');

  const superRbRankMet = state.currentRebirth >= state.superRebirth.requiredRebirthRank;
  const superRbDroidMet = useMemo(() => {
    const { requiredVariant, requiredRarity } = state.superRebirth;
    if (!requiredVariant || !requiredRarity) return false;
    const reqRank = VARIANT_RANK[requiredVariant] ?? 1;
    return state.inventory.some(
      (i) =>
        GAME_DATA.droids[i.droidId]?.rarity === requiredRarity &&
        (VARIANT_RANK[i.variant] ?? 1) >= reqRank
    );
  }, [state.inventory, state.superRebirth]);

  const safeToSell = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind === 'SAFE_TO_SELL'),
    [state.inventory, verdicts]
  );

  const upgradeNeededCount = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind === 'KEEP_UPGRADE').length,
    [state.inventory, verdicts]
  );

  const protectedCount = useMemo(
    () => state.inventory.length - safeToSell.length,
    [state.inventory.length, safeToSell.length]
  );

  const safeSellChips = useMemo(
    () => safeToSell.reduce((s, i) => s + (verdicts[i.uid]?.estimatedChips ?? 0), 0),
    [safeToSell, verdicts]
  );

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

  const remainingNeeds = useMemo(
    () => upcomingNeeds.filter((n) => n.status !== 'READY'),
    [upcomingNeeds]
  );

  const currentCycle = useMemo(
    () => GAME_DATA.cycles.find((c) => c.id === state.cycleId) ?? GAME_DATA.cycles[0],
    [state.cycleId]
  );

  const quickMatchDroids = useMemo(() => {
    const q = quickQuery.trim().toUpperCase();
    if (!q) return ALL_DROIDS;
    return ALL_DROIDS.filter((d) => d.name.includes(q));
  }, [quickQuery]);

  const filteredInventory = useMemo(() => {
    const q = invQuery.trim().toUpperCase();
    const filtered = state.inventory.filter((item) => {
      if (invFilter === 'sell' && verdicts[item.uid]?.kind !== 'SAFE_TO_SELL') return false;
      if (invFilter === 'upgrade' && verdicts[item.uid]?.kind !== 'KEEP_UPGRADE') return false;
      if (invFilter === 'keep' && verdicts[item.uid]?.kind === 'SAFE_TO_SELL') return false;
      if (q && !item.droidId.toUpperCase().includes(q) && !item.variant.includes(q)) return false;
      return true;
    });
    if (invSort === 'recent') return filtered;

    const getNumericIncome = (droidId: string, variant: VariantId): number => {
      const val = GAME_DATA.droids[droidId]?.income?.[variant];
      return typeof val === 'number' ? val : 0;
    };

    return [...filtered].sort((a, b) => {
      if (invSort === 'sell_first') {
        const aSell = verdicts[a.uid]?.kind === 'SAFE_TO_SELL' ? 0 : verdicts[a.uid]?.kind === 'KEEP_UPGRADE' ? 1 : 2;
        const bSell = verdicts[b.uid]?.kind === 'SAFE_TO_SELL' ? 0 : verdicts[b.uid]?.kind === 'KEEP_UPGRADE' ? 1 : 2;
        if (aSell !== bSell) return aSell - bSell;
        return (verdicts[b.uid]?.estimatedChips ?? 0) - (verdicts[a.uid]?.estimatedChips ?? 0);
      }
      if (invSort === 'tier_desc') {
        const diff = (VARIANT_RANK[b.variant] ?? 1) - (VARIANT_RANK[a.variant] ?? 1);
        if (diff !== 0) return diff;
        return a.droidId.localeCompare(b.droidId);
      }
      if (invSort === 'income_desc') {
        return getNumericIncome(b.droidId, b.variant) - getNumericIncome(a.droidId, a.variant);
      }
      return a.droidId.localeCompare(b.droidId);
    });
  }, [invFilter, invQuery, invSort, state.inventory, verdicts]);

  const droidexStats = useMemo(() => {
    const totalSlots = ALL_DROIDS.length * UPGRADEABLE_VARIANTS.length;
    let collectedSlots = 0;
    for (const d of ALL_DROIDS) {
      collectedSlots += (state.droidex[d.id] ?? []).length;
    }
    return {
      collectedSlots,
      totalSlots,
      pct: totalSlots > 0 ? Math.round((collectedSlots / totalSlots) * 100) : 0,
      scourgeCount: state.scourgedex.length,
      scourgeTotal: ALL_DROIDS.filter((d) => d.hasScourge).length,
    };
  }, [state.droidex, state.scourgedex]);

  const filteredDexDroids = useMemo(() => {
    const q = dexSearch.trim().toUpperCase();
    return ALL_DROIDS.filter((d) => {
      if (q && !d.name.includes(q)) return false;
      if (dexRarity !== 'ALL' && d.rarity !== dexRarity) return false;
      if (dexTypeFilter !== 'ALL' && d.type !== dexTypeFilter) return false;
      if (dexMode === 'scourge') return d.hasScourge;
      if (dexVariantFilter !== 'ALL') {
        const hasVar =
          dexVariantFilter === 'SCOURGE'
            ? state.scourgedex.includes(d.id)
            : (state.droidex[d.id] ?? []).includes(dexVariantFilter);
        if (dexMode === 'missing') return !hasVar;
      } else if (dexMode === 'missing') {
        return (state.droidex[d.id] ?? []).length < UPGRADEABLE_VARIANTS.length;
      }
      return true;
    });
  }, [dexSearch, dexRarity, dexTypeFilter, dexMode, dexVariantFilter, state.droidex, state.scourgedex]);

  const navItems: Array<[DeckTab, string]> = [
    ['inventory', 'Tracker'],
    ['rebirths', 'Rebirths'],
    ['droidex', 'Droidex'],
    ['fusion', 'Fusion'],
    ['scanner', 'Scanner'],
  ];

  const quickTargetId =
    quickQuery.trim() && quickMatchDroids.length > 0 ? quickMatchDroids[0].id : selectedDroidId;

  const handleQuickAddSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!quickTargetId) return;
    onAddDroid(quickTargetId, selectedVariant, selectedLocation);
    setQuickQuery('');
  };

  const goalCap =
    state.advisorOptions.lookaheadScope === 'target' ? state.advisorOptions.targetRebirth : 50;
  const rbProgressPct = Math.min(100, Math.round((state.currentRebirth / Math.max(1, goalCap)) * 100));

  return (
    <div className="beskar-shell flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/[0.11] text-[#ECEEF2]">
      {/* Strict 3-Zone Top Bar */}
      <header className="app-drag flex items-center justify-between gap-8 border-b border-white/[0.08] bg-[#0B0D11]/95 px-6 py-3">
        {/* Zone 1: Single-line brand mark */}
        <div className="flex items-center gap-2.5 shrink-0">
          {!emblemError ? (
            <img
              src={droidEmblemUrl}
              alt="Droid Tycoon"
              referrerPolicy="no-referrer"
              onError={() => setEmblemError(true)}
              className="h-7 w-7 rounded-md border border-white/10 object-cover shrink-0"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#F5A623]/30 bg-[#191F29] text-xs font-bold text-[#F6C453]">
              DT
            </div>
          )}
          <span className="font-display text-base font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            Droid Tycoon
          </span>
        </div>

        {/* Zone 2: 5 clean single-line navigation links */}
        <nav className="app-no-drag flex items-center gap-6" aria-label="Main navigation">
          {navItems.map(([id, label]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => onTabChange(id)}
                className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
                {active && (
                  <span
                    className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#F5A623]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action + quiet window controls */}
        <div className="app-no-drag flex items-center gap-2 shrink-0">
          <button
            onClick={onToggleMode}
            title="Switch to Compact Overlay HUD (F10)"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 py-1.5 text-xs font-semibold text-[#0B0D11] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#F7B84B]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            Overlay HUD
          </button>
          <button
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            title="Close"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Gonk-Style Path, Rebirth & Live Watcher Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#10131A]/95 px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Direct 1-click Path 1-6 Switcher */}
          <div className="flex items-center gap-0.5 rounded-lg bg-[#0B0D11] p-0.5 border border-white/[0.07]">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                onClick={() => onChangeCycle(c.id)}
                title={c.subtitle}
                className={`font-mono-tabular rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  state.cycleId === c.id
                    ? 'bg-[#F5A623] text-[#0B0D11] font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                P{c.number}
              </button>
            ))}
          </div>

          {/* Rebirth Stepper */}
          <div className="flex items-center rounded-md border border-white/[0.10] bg-[#161B24]">
            <button
              onClick={() => onChangeRebirth(state.currentRebirth - 1)}
              className="px-2 py-1 text-xs text-slate-400 transition-colors hover:text-white"
              aria-label="Decrease Rebirth"
            >
              -
            </button>
            <span className="font-mono-tabular px-2 text-xs font-semibold text-[#F6C453] whitespace-nowrap">
              RB {state.currentRebirth}
            </span>
            <button
              onClick={() => onChangeRebirth(state.currentRebirth + 1)}
              className="px-2 py-1 text-xs text-slate-400 transition-colors hover:text-white"
              aria-label="Increase Rebirth"
            >
              +
            </button>
          </div>

          <span className="h-4 w-px bg-white/[0.08]" aria-hidden="true" />

          {/* Watcher Toggle + Visiting Mode + Scan Now */}
          <button
            onClick={onToggleAutoScan}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              state.autoScanEnabled
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                : 'border-white/[0.10] bg-[#161B24] text-slate-300 hover:text-white'
            }`}
          >
            {state.autoScanEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {state.autoScanEnabled ? 'Watcher Active' : 'Watcher Off'}
          </button>

          <button
            onClick={onToggleVisitingMode}
            title="Pause auto-logging while visiting a friend's base"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              state.visitingMode
                ? 'border-[#F5A623]/45 bg-[#F5A623]/15 text-[#F6C453]'
                : 'border-white/[0.10] bg-[#161B24] text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {state.visitingMode ? 'Visiting On' : 'Visiting Mode'}
          </button>

          <button
            onClick={onScanNow}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.10] bg-[#161B24] px-2.5 py-1.5 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors hover:border-[#F5A623]/50 hover:text-[#F6C453]"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            Scan (F9)
          </button>
        </div>

        {/* Right-aligned tabular currency metrics */}
        <div className="flex items-center divide-x divide-white/[0.08] text-xs">
          <div className="pr-3">
            <span className="text-slate-500 mr-1.5">Credits</span>
            <span className="font-mono-tabular font-semibold text-[#F6C453]">
              {state.telemetry.creditsText || '0'}
            </span>
          </div>
          <div className="px-3">
            <span className="text-slate-500 mr-1.5">Chips</span>
            <span className="font-mono-tabular font-semibold text-slate-100">
              {state.telemetry.upgradeChipsText || '0'}
            </span>
          </div>
          <div className="px-3">
            <span className="text-slate-500 mr-1.5">Nova</span>
            <span className="font-mono-tabular font-semibold text-violet-300">
              {state.telemetry.novaCrystalsText || '0'}
            </span>
          </div>
          <div className="pl-3">
            <span className="text-slate-500 mr-1.5">Kyber</span>
            <span className="font-mono-tabular font-semibold text-emerald-300">
              {state.telemetry.kyberCrystalsText || '0'}
            </span>
          </div>
        </div>
      </div>

      {/* Undo Confirmation Bar */}
      {undoNotice && (
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#171C26] px-6 py-2 text-xs">
          <span className="text-slate-200">{undoNotice.message}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={onUndoNotice}
              className="inline-flex items-center gap-1.5 font-semibold text-[#F6C453] hover:underline whitespace-nowrap"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo Change
            </button>
            <button
              onClick={onDismissUndo}
              className="text-slate-500 hover:text-slate-200"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Viewport */}
      <main className="hud-scroll flex-1 overflow-y-auto px-6 py-5">
        {activeTab === 'inventory' && (
          <div className="space-y-5">
            {/* Gonk-Style Hero Next Rebirth Strip + 1-Click Requirement Cards */}
            {nextRb.step && (
              <section className="rounded-lg border border-white/[0.09] bg-[#141820]/95 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Next Rebirth · RB {nextRb.step.to}
                    </h2>
                    <span className="font-mono-tabular text-xs text-slate-400">
                      {nextRb.metCount}/3 droids ready
                    </span>
                    <span className="text-slate-700" aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-xs font-semibold text-[#F6C453]">
                      {nextRb.step.credits} cr
                    </span>
                    {nextRb.step.unlocks && (
                      <>
                        <span className="text-slate-700" aria-hidden="true">·</span>
                        <span className="text-xs text-slate-300">Unlocks {nextRb.step.unlocks}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-400">
                      <span className="font-mono-tabular">
                        {state.cycleId} · {state.currentRebirth}/{goalCap}
                      </span>
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full bg-[#F5A623] transition-all duration-200"
                          style={{ width: `${rbProgressPct}%` }}
                        />
                      </div>
                    </div>

                    <button
                      onClick={() => onCompleteRebirth(nextRb.step!.to)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                        nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length
                          ? 'bg-emerald-500 text-[#0B0D11] hover:bg-emerald-400'
                          : 'border border-white/[0.12] bg-[#0D1016] text-slate-200 hover:border-[#F5A623]/50 hover:text-[#F6C453]'
                      }`}
                    >
                      Complete RB {nextRb.step.to}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 3 Clickable Gonk Requirement Cards (Click to Add or Upgrade directly!) */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {nextRb.slots.map((slot) => {
                    const meta = GAME_DATA.droids[slot.droid];
                    const isMet = slot.status === 'MET';
                    const isUpgrade = slot.status === 'UPGRADE_OWNED';
                    return (
                      <button
                        key={slot.droid}
                        type="button"
                        onClick={() => {
                          if (!isMet) onFulfillRebirthReq(slot.droid, slot.requiredTier);
                        }}
                        disabled={isMet}
                        className={`group flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                          isMet
                            ? 'border-emerald-500/30 bg-emerald-500/[0.07] cursor-default'
                            : isUpgrade
                            ? 'border-amber-400/35 bg-amber-500/[0.06] hover:border-amber-400/60 hover:bg-amber-500/[0.11]'
                            : 'border-white/[0.08] bg-[#0D1016]/90 hover:border-[#F5A623]/50 hover:bg-[#171C26]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-display truncate text-xs font-semibold text-white">
                              {slot.droid}
                            </span>
                            {meta && <RarityBadge rarity={meta.rarity} compact />}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                            <VariantBadge variant={slot.requiredTier} compact />
                            <span className="text-slate-600" aria-hidden="true">·</span>
                            <span
                              className={
                                isMet
                                  ? 'font-medium text-emerald-400'
                                  : isUpgrade
                                  ? 'font-medium text-amber-300'
                                  : 'text-slate-400 group-hover:text-slate-200'
                              }
                            >
                              {isMet
                                ? slot.fulfilledViaShortcut
                                  ? `Covered by ${slot.fulfilledViaShortcut}`
                                  : 'Ready in base'
                                : isUpgrade
                                ? `Own ${VARIANT_STYLES[slot.matchedOwned!.variant].short} · Click to upgrade`
                                : 'Missing · Click to add'}
                            </span>
                          </div>
                        </div>

                        <div
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
                            isMet
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : isUpgrade
                              ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                              : 'border-white/[0.10] bg-[#141820] text-slate-400 group-hover:border-[#F5A623]/50 group-hover:text-[#F6C453]'
                          }`}
                        >
                          {isMet ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : isUpgrade ? (
                            <ArrowUp className="h-3.5 w-3.5" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="grid grid-cols-12 gap-6 items-start">
              {/* Left 8 Columns: Fast Gonk Quick-Add + Inventory Advisor */}
              <div className="col-span-12 lg:col-span-8 space-y-5">
                {/* Gonk-Style Instant Search + 1-Click Variant Quick-Add */}
                <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Quick Add Droid
                    </h2>
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        onClick={onLoadDemo}
                        className="inline-flex items-center gap-1 text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Sample Base
                      </button>
                      <span className="text-slate-700" aria-hidden="true">·</span>
                      <button
                        onClick={onClearInventory}
                        className="text-rose-400/90 transition-colors hover:text-rose-300 whitespace-nowrap"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleQuickAddSubmit} className="grid grid-cols-12 gap-2">
                    <div className="relative col-span-5">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        type="text"
                        value={quickQuery}
                        onChange={(e) => {
                          setQuickQuery(e.target.value);
                          const first = ALL_DROIDS.find((d) =>
                            d.name.includes(e.target.value.trim().toUpperCase())
                          );
                          if (first) setSelectedDroidId(first.id);
                        }}
                        placeholder="Type droid name & press Enter..."
                        className="w-full rounded-md border border-white/[0.10] bg-[#0D1016] py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#F5A623]/60"
                      />
                    </div>
                    <select
                      value={selectedDroidId}
                      onChange={(e) => setSelectedDroidId(e.target.value)}
                      className="col-span-3 rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-[#F5A623]/60"
                    >
                      {quickMatchDroids.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} · {RARITY_STYLES[d.rarity].label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedLocation}
                      onChange={(e) => setSelectedLocation(e.target.value as DroidLocation)}
                      className="col-span-2 rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-[#F5A623]/60"
                    >
                      <option value="work">Work</option>
                      <option value="lounge">Lounge</option>
                      <option value="companion">Companion</option>
                      <option value="storage">Storage</option>
                    </select>
                    <button
                      type="submit"
                      title={`Add ${quickTargetId} (${VARIANT_STYLES[selectedVariant].label})`}
                      className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#F5A623] px-3 py-2 text-xs font-semibold text-[#0B0D11] whitespace-nowrap transition-colors hover:bg-[#F7B84B] overflow-hidden"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {quickQuery.trim() ? quickTargetId : 'Add'}
                      </span>
                    </button>
                  </form>

                  {/* 1-Click Variant Selector Strip */}
                  <div className="flex flex-wrap items-center gap-1">
                    {VARIANT_ORDER.map((v) => {
                      const active = selectedVariant === v;
                      const st = VARIANT_STYLES[v];
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setSelectedVariant(v)}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                            active
                              ? 'border-[#F5A623]/60 bg-[#F5A623]/15 text-white'
                              : 'border-white/[0.07] bg-[#0D1016] text-slate-400 hover:border-white/20 hover:text-slate-200'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-[2px] shrink-0 ${st.swatch}`}
                            aria-hidden="true"
                          />
                          {st.label}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Inventory Roster: Table / Gonk Card Grid with Keep/Sell Verdicts */}
                <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#141820]/90">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
                    <div className="flex items-center gap-1 rounded-lg bg-[#0D1016] p-1">
                      {(
                        [
                          ['all', `All (${state.inventory.length})`],
                          ['sell', `Sell (${safeToSell.length})`],
                          ['upgrade', `Upgrade (${upgradeNeededCount})`],
                          ['keep', `Keep (${protectedCount})`],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setInvFilter(id)}
                          className={`font-mono-tabular rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                            invFilter === id
                              ? id === 'sell'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : id === 'upgrade'
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-white/[0.10] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                        <input
                          type="text"
                          value={invQuery}
                          onChange={(e) => setInvQuery(e.target.value)}
                          placeholder="Filter base..."
                          className="w-36 rounded-md border border-white/[0.08] bg-[#0D1016] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#F5A623]/60"
                        />
                      </div>

                      <select
                        value={invSort}
                        onChange={(e) => setInvSort(e.target.value as typeof invSort)}
                        aria-label="Sort Base Roster"
                        className="rounded-md border border-white/[0.08] bg-[#0D1016] px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-[#F5A623]/60"
                      >
                        <option value="recent">Recent</option>
                        <option value="sell_first">Sell First</option>
                        <option value="tier_desc">Tier High→Low</option>
                        <option value="income_desc">Income High→Low</option>
                        <option value="name_asc">Name A→Z</option>
                      </select>

                      <div className="flex items-center rounded-md border border-white/[0.08] bg-[#0D1016] p-0.5">
                        <button
                          onClick={() => setInvView('table')}
                          title="Compact table view"
                          className={`rounded p-1 transition-colors ${
                            invView === 'table' ? 'bg-white/[0.10] text-white' : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <List className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setInvView('grid')}
                          title="Card grid view"
                          className={`rounded p-1 transition-colors ${
                            invView === 'grid' ? 'bg-white/[0.10] text-white' : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <LayoutGrid className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {safeToSell.length > 0 && (
                        <button
                          onClick={() => onSellAllSafe(safeToSell.map((i) => i.uid))}
                          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 whitespace-nowrap transition-colors hover:bg-emerald-500/25"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Sell Safe ({safeToSell.length}) · +{safeSellChips} chips
                        </button>
                      )}
                    </div>
                  </div>

                  {filteredInventory.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                      <p className="font-display text-sm font-semibold text-slate-200">
                        No matching droids in your base catalog
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Open a Droid Card in-game with Watcher Active, click a requirement tile above, or quick-add a droid.
                      </p>
                    </div>
                  ) : invView === 'grid' ? (
                    <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                      {filteredInventory.map((item) => {
                        const meta = GAME_DATA.droids[item.droidId];
                        const verdict = verdicts[item.uid];
                        const prevVar = getPrevVariant(item.variant);
                        const nextVar = getNextVariant(item.variant);
                        const isSell = verdict?.kind === 'SAFE_TO_SELL';

                        return (
                          <div
                            key={item.uid}
                            className={`rounded-lg border p-3 transition-colors ${
                              isSell
                                ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
                                : 'border-white/[0.08] bg-[#0D1016]/85'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-display truncate text-xs font-semibold text-white">
                                  {item.droidId}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                                  {meta && <RarityBadge rarity={meta.rarity} />}
                                  <span aria-hidden="true">·</span>
                                  <span className="capitalize">{item.location}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  onClick={() => prevVar && onUpdateVariant(item.uid, prevVar)}
                                  disabled={!prevVar}
                                  title="Downgrade variant"
                                  className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-slate-200 disabled:opacity-25"
                                >
                                  <ChevronLeft className="h-3.5 w-3.5" />
                                </button>
                                <VariantBadge variant={item.variant} compact />
                                <button
                                  onClick={() => nextVar && onUpgradeDroid(item.uid)}
                                  disabled={!nextVar}
                                  title="Upgrade variant"
                                  className="rounded p-1 text-slate-400 hover:bg-[#F5A623]/15 hover:text-[#F6C453] disabled:opacity-25"
                                >
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  onClick={() => onRemoveDroid(item.uid)}
                                  title="Sold / Remove"
                                  className="ml-1 rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            {verdict && (
                              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                                <VerdictBadge verdict={verdict} compact />
                                <span className="truncate text-[11px] text-slate-500">
                                  {verdict.detail}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-white/[0.08] bg-[#0E1117]/70 text-[11px] font-medium text-slate-400">
                            <th className="px-4 py-2.5">Droid</th>
                            <th className="px-3 py-2.5">Variant</th>
                            <th className="px-3 py-2.5">Slot</th>
                            <th className="px-3 py-2.5 text-right">Income</th>
                            <th className="px-3 py-2.5">Keep / Sell Advisor</th>
                            <th className="px-4 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {filteredInventory.map((item) => {
                            const meta = GAME_DATA.droids[item.droidId];
                            const verdict = verdicts[item.uid];
                            const prevVar = getPrevVariant(item.variant);
                            const nextVar = getNextVariant(item.variant);
                            const incomeVal = meta?.income?.[item.variant];
                            const incomeLabel =
                              typeof incomeVal === 'number'
                                ? `${formatCompactNumber(incomeVal)}/s`
                                : incomeVal && typeof incomeVal === 'object' && 'pct' in incomeVal
                                ? `+${incomeVal.pct}%`
                                : '—';

                            return (
                              <tr
                                key={item.uid}
                                className="transition-colors hover:bg-white/[0.03]"
                              >
                                <td className="px-4 py-2.5">
                                  <div className="font-display font-semibold text-white whitespace-nowrap">
                                    {item.droidId}
                                  </div>
                                  {meta && (
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                                      <RarityBadge rarity={meta.rarity} />
                                      <span aria-hidden="true">·</span>
                                      <span className="capitalize">{meta.type.toLowerCase()}</span>
                                    </div>
                                  )}
                                </td>

                                <td className="px-3 py-2.5">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      onClick={() => prevVar && onUpdateVariant(item.uid, prevVar)}
                                      disabled={!prevVar}
                                      title="Previous tier"
                                      className="rounded p-0.5 text-slate-500 hover:bg-white/[0.06] hover:text-slate-200 disabled:opacity-20"
                                    >
                                      <ChevronLeft className="h-3 w-3" />
                                    </button>
                                    <select
                                      value={item.variant}
                                      onChange={(e) =>
                                        onUpdateVariant(item.uid, e.target.value as VariantId)
                                      }
                                      className="rounded border border-white/[0.08] bg-[#0D1016] px-2 py-1 text-[11px] font-medium text-slate-200 outline-none focus:border-[#F5A623]/60"
                                    >
                                      {VARIANT_ORDER.map((v) => (
                                        <option key={v} value={v}>
                                          {VARIANT_STYLES[v].label}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      onClick={() => nextVar && onUpgradeDroid(item.uid)}
                                      disabled={!nextVar}
                                      title="Next tier"
                                      className="rounded p-0.5 text-slate-400 hover:bg-[#F5A623]/15 hover:text-[#F6C453] disabled:opacity-20"
                                    >
                                      <ChevronRight className="h-3 w-3" />
                                    </button>
                                  </div>
                                </td>

                                <td className="px-3 py-2.5">
                                  <select
                                    value={item.location}
                                    onChange={(e) =>
                                      onUpdateLocation(item.uid, e.target.value as DroidLocation)
                                    }
                                    className="rounded border border-white/[0.08] bg-[#0D1016] px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-[#F5A623]/60"
                                  >
                                    <option value="work">Work</option>
                                    <option value="lounge">Lounge</option>
                                    <option value="companion">Companion</option>
                                    <option value="storage">Storage</option>
                                  </select>
                                </td>

                                <td className="font-mono-tabular px-3 py-2.5 text-right text-slate-300 whitespace-nowrap">
                                  {incomeLabel}
                                </td>

                                <td className="px-3 py-2.5 max-w-[260px]">
                                  {verdict && (
                                    <div>
                                      <VerdictBadge verdict={verdict} />
                                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                                        {verdict.detail}
                                      </div>
                                    </div>
                                  )}
                                </td>

                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    {nextVar && (
                                      <button
                                        onClick={() => onUpgradeDroid(item.uid)}
                                        title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0D1016] px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-[#F5A623]/50 hover:text-[#F6C453]"
                                      >
                                        <ArrowUp className="h-3 w-3" />
                                        {VARIANT_STYLES[nextVar].short}
                                      </button>
                                    )}
                                    <button
                                      onClick={() => onRemoveDroid(item.uid)}
                                      title="Sold / Remove"
                                      className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>

              {/* Right 4 Columns: Gonk Needed-For-Path Checklist + Sell Guard */}
              <aside className="col-span-12 lg:col-span-4 space-y-5">
                {/* Upcoming Path Needs Checklist (1-Click Check-off!) */}
                <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4">
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-white">
                        Needed for {state.cycleId}
                      </h2>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Click a droid to mark owned or upgrade to required tier
                      </p>
                    </div>
                    <span className="font-mono-tabular text-xs font-medium text-[#F6C453] shrink-0">
                      {remainingNeeds.length} left
                    </span>
                  </div>

                  {remainingNeeds.length === 0 ? (
                    <div className="rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-4 text-center text-xs text-emerald-300">
                      All droids in your lookahead scope are ready!
                    </div>
                  ) : (
                    <div className="hud-scroll max-h-80 divide-y divide-white/[0.06] overflow-y-auto pr-1">
                      {remainingNeeds.slice(0, 35).map((need) => {
                        const isUpgrade = need.status === 'NEEDS_UPGRADE';
                        return (
                          <div
                            key={need.droidId}
                            className="flex items-center justify-between gap-2 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-display truncate font-semibold text-slate-100">
                                  {need.droidId}
                                </span>
                                {isUpgrade && need.bestOwnedVariant && (
                                  <span className="text-[10px] text-amber-300 whitespace-nowrap">
                                    (own {VARIANT_STYLES[need.bestOwnedVariant].short})
                                  </span>
                                )}
                              </div>
                              <div className="font-mono-tabular text-[11px] text-slate-500">
                                RB {need.firstNeededRb}
                                {need.rebirthsNeededIn.length > 1
                                  ? ` (+${need.rebirthsNeededIn.length - 1} more)`
                                  : ''}
                                {need.forFusionOf.length > 0
                                  ? ` · Fuse ${need.forFusionOf[0]}`
                                  : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <VariantBadge variant={need.maxRequiredVariant} compact />
                              <button
                                onClick={() =>
                                  onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)
                                }
                                title={
                                  isUpgrade
                                    ? `Upgrade owned to ${VARIANT_STYLES[need.maxRequiredVariant].label}`
                                    : `Mark owned at ${VARIANT_STYLES[need.maxRequiredVariant].label}`
                                }
                                className={`rounded-md border p-1 transition-colors ${
                                  isUpgrade
                                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                    : 'border-white/[0.10] bg-[#0D1016] text-slate-300 hover:border-emerald-400/50 hover:text-emerald-300'
                                }`}
                              >
                                {isUpgrade ? (
                                  <ArrowUp className="h-3.5 w-3.5" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Sell Advisor Protection Rules */}
                <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4 space-y-3.5">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-white">
                      Sell Advisor Protection
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      Protects droids needed on {state.cycleId}, fusion ingredients, and Super Rebirth targets.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        Rebirth Lookahead Scope
                      </label>
                      <select
                        value={state.advisorOptions.lookaheadScope}
                        onChange={(e) =>
                          onUpdateAdvisorOptions({
                            lookaheadScope: e.target.value as AdvisorOptions['lookaheadScope'],
                          })
                        }
                        className="w-full rounded-md border border-white/[0.10] bg-[#0D1016] px-3 py-2 text-xs font-medium text-slate-100 outline-none focus:border-[#F5A623]/60"
                      >
                        <option value="all">All Remaining Rebirths (to RB 50)</option>
                        <option value="target">Up to Target Rebirth (Goal RB)</option>
                        <option value="next10">Next 10 Rebirths</option>
                        <option value="next5">Next 5 Rebirths</option>
                      </select>
                    </div>

                    {state.advisorOptions.lookaheadScope === 'target' && (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#0D1016] px-3 py-2">
                        <span className="text-xs font-medium text-slate-300">Goal RB</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() =>
                              onUpdateAdvisorOptions({
                                targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                              })
                            }
                            className="rounded border border-white/[0.08] px-2 py-0.5 text-xs text-slate-300 hover:text-white"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={state.advisorOptions.targetRebirth}
                            onChange={(e) =>
                              onUpdateAdvisorOptions({
                                targetRebirth: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                              })
                            }
                            className="font-mono-tabular w-12 rounded border border-white/[0.08] bg-[#141820] py-0.5 text-center text-xs font-semibold text-[#F6C453] outline-none"
                          />
                          <button
                            onClick={() =>
                              onUpdateAdvisorOptions({
                                targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                              })
                            }
                            className="rounded border border-white/[0.08] px-2 py-0.5 text-xs text-slate-300 hover:text-white"
                          >
                            +
                          </button>
                        </div>
                        <button
                          onClick={() =>
                            onUpdateAdvisorOptions({
                              lookaheadScope: 'target',
                              targetRebirth: state.superRebirth.requiredRebirthRank,
                            })
                          }
                          className="text-[11px] font-medium text-violet-300 hover:underline whitespace-nowrap"
                        >
                          Sync SRB ({state.superRebirth.requiredRebirthRank})
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-white/[0.06] pt-3">
                    {(
                      [
                        ['protectCompanions', 'Protect equipped Companions'],
                        ['protectIconics', 'Protect Iconic droids'],
                        ['protectScourge', 'Protect Scourge variants'],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center justify-between text-xs text-slate-300"
                      >
                        <span>{label}</span>
                        <input
                          type="checkbox"
                          checked={state.advisorOptions[key]}
                          onChange={(e) => onUpdateAdvisorOptions({ [key]: e.target.checked })}
                          className="h-4 w-4 accent-[#F5A623]"
                        />
                      </label>
                    ))}
                  </div>
                </section>
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'rebirths' && (
          <div className="space-y-5">
            {/* Super Rebirth Console */}
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-display flex items-center gap-1.5 text-sm font-semibold text-white">
                    <Sparkles className="h-4 w-4 text-violet-300" />
                    Super Rebirth Tracker
                  </h2>
                  <div className="flex items-center rounded-md border border-white/[0.10] bg-[#0D1016]">
                    <button
                      onClick={() =>
                        onUpdateSuperRebirth({
                          superRebirthRank: Math.max(0, state.superRebirth.superRebirthRank - 1),
                        })
                      }
                      className="px-2 py-0.5 text-xs text-slate-400 hover:text-white"
                    >
                      -
                    </button>
                    <span className="font-mono-tabular px-2 text-xs font-semibold text-violet-300">
                      SRB {state.superRebirth.superRebirthRank}
                    </span>
                    <button
                      onClick={() =>
                        onUpdateSuperRebirth({
                          superRebirthRank: state.superRebirth.superRebirthRank + 1,
                        })
                      }
                      className="px-2 py-0.5 text-xs text-slate-400 hover:text-white"
                    >
                      +
                    </button>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      superRbRankMet && superRbDroidMet ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {superRbRankMet && superRbDroidMet ? 'Ready to Super Rebirth' : 'In Progress'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span className="text-slate-400">Requirements:</span>
                  <div className="flex items-center gap-1.5 rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1">
                    <span className="text-slate-400">RB</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={state.superRebirth.requiredRebirthRank}
                      onChange={(e) =>
                        onUpdateSuperRebirth({
                          requiredRebirthRank: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                        })
                      }
                      className="font-mono-tabular w-10 bg-transparent font-semibold text-white outline-none"
                    />
                    <span
                      className={`font-mono-tabular text-[11px] font-medium ${
                        superRbRankMet ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      ({state.currentRebirth}/{state.superRebirth.requiredRebirthRank})
                    </span>
                  </div>

                  <select
                    value={state.superRebirth.requiredVariant ?? ''}
                    onChange={(e) =>
                      onUpdateSuperRebirth({
                        requiredVariant: (e.target.value || null) as VariantId | null,
                      })
                    }
                    className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1 text-xs text-slate-100 outline-none"
                  >
                    <option value="">Any Variant</option>
                    {UPGRADEABLE_VARIANTS.map((v) => (
                      <option key={v} value={v}>
                        {VARIANT_STYLES[v].label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={state.superRebirth.requiredRarity ?? ''}
                    onChange={(e) =>
                      onUpdateSuperRebirth({
                        requiredRarity: (e.target.value || null) as RarityId | null,
                      })
                    }
                    className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1 text-xs text-slate-100 outline-none"
                  >
                    <option value="">Any Rarity</option>
                    {GAME_DATA.rarities.map((r) => (
                      <option key={r} value={r}>
                        {RARITY_STYLES[r].label}
                      </option>
                    ))}
                  </select>

                  <span
                    className={`text-xs font-medium ${
                      superRbDroidMet ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {superRbDroidMet ? 'Droid Ready' : 'Droid Needed'}
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1.5">
                {!confirmSuperReset ? (
                  <button
                    onClick={() => {
                      const idx = GAME_DATA.cycles.findIndex((c) => c.id === state.cycleId);
                      const nextCycle = GAME_DATA.cycles[(idx + 1) % GAME_DATA.cycles.length]?.id ?? 'RBC1';
                      setNextSuperCycle(nextCycle);
                      setConfirmSuperReset(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-violet-400/35 bg-violet-500/15 px-3.5 py-1.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Complete Super Rebirth
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <select
                      value={nextSuperCycle}
                      onChange={(e) => setNextSuperCycle(e.target.value as CycleId)}
                      aria-label="Next Path Cycle"
                      className="rounded-md border border-white/[0.12] bg-[#0D1016] px-2 py-1.5 text-xs font-medium text-slate-100 outline-none"
                    >
                      {GAME_DATA.cycles.map((c) => (
                        <option key={c.id} value={c.id}>
                          Next: {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        onPerformSuperRebirth(nextSuperCycle);
                        setConfirmSuperReset(false);
                      }}
                      className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#0B0D11] hover:bg-emerald-400"
                    >
                      Confirm Reset
                    </button>
                    <button
                      onClick={() => setConfirmSuperReset(false)}
                      className="rounded-md border border-white/[0.10] bg-[#0D1016] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <span className="text-[11px] text-slate-500">
                  Resets Base & RB to 0 · Keeps Droidex, Scourgedex & Iconic unlocks
                </span>
              </div>
            </section>

            {/* Interactive Gonk Path Roadmap */}
            <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#141820]/90">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
                <div className="flex items-center gap-1 rounded-lg bg-[#0D1016] p-1">
                  {GAME_DATA.cycles.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => onChangeCycle(c.id)}
                      className={`font-mono-tabular rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        state.cycleId === c.id
                          ? 'bg-[#F5A623] text-[#0B0D11] font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {c.id}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={rbSearch}
                    onChange={(e) => setRbSearch(e.target.value)}
                    placeholder="Search droid or RB #..."
                    className="rounded-md border border-white/[0.10] bg-[#0D1016] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#F5A623]/60"
                  />
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={onlyRemainingRb}
                      onChange={(e) => setOnlyRemainingRb(e.target.checked)}
                      className="accent-[#F5A623]"
                    />
                    Hide completed (≤ RB {state.currentRebirth})
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={onlyMissingRb}
                      onChange={(e) => setOnlyMissingRb(e.target.checked)}
                      className="accent-[#F5A623]"
                    />
                    Only missing droids
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0E1117]/60 px-4 py-2 text-xs text-slate-400">
                <span>{currentCycle.subtitle}</span>
                <span className="text-[11px] text-slate-500">
                  Click any droid tile to add or upgrade it to the required tier
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {currentCycle.steps
                  .filter((s) => {
                    if (onlyRemainingRb && s.to <= state.currentRebirth) return false;
                    if (onlyMissingRb) {
                      const allMet = s.reqs.every((req) => {
                        const reqRank = VARIANT_RANK[req.tier] ?? 1;
                        return state.inventory.some((i) => {
                          if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
                          const covers = GAME_DATA.fusionShortcuts[i.droidId];
                          return Boolean(covers?.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank);
                        });
                      });
                      if (allMet) return false;
                    }
                    const q = rbSearch.trim().toUpperCase();
                    if (!q) return true;
                    return (
                      String(s.to).includes(q) ||
                      s.reqs.some((r) => r.droid.includes(q) || r.tier.includes(q))
                    );
                  })
                  .map((step) => {
                    const isNext = step.to === state.currentRebirth + 1;
                    const isDone = step.to <= state.currentRebirth;
                    const metCount = step.reqs.filter((req) => {
                      const reqRank = VARIANT_RANK[req.tier] ?? 1;
                      return state.inventory.some((i) => {
                        if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
                        const covers = GAME_DATA.fusionShortcuts[i.droidId];
                        return Boolean(covers?.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank);
                      });
                    }).length;

                    return (
                      <div
                        key={step.to}
                        className={`grid grid-cols-12 items-center gap-4 px-4 py-3 transition-colors hover:bg-white/[0.03] ${
                          isNext ? 'bg-[#F5A623]/[0.06]' : isDone ? 'opacity-50' : ''
                        }`}
                      >
                        <div className="col-span-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono-tabular text-sm font-semibold text-white">
                              RB {step.to}
                            </span>
                            {isNext && (
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#F6C453]">
                                Next
                              </span>
                            )}
                            {metCount === step.reqs.length && !isDone && (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            )}
                          </div>
                          <div className="font-mono-tabular text-[11px] text-slate-400">
                            {step.credits} cr · {metCount}/{step.reqs.length}
                          </div>
                        </div>

                        <div className="col-span-7 grid grid-cols-3 gap-2.5">
                          {step.reqs.map((req) => {
                            const reqRank = VARIANT_RANK[req.tier] ?? 1;
                            const owned = state.inventory
                              .filter((i) => i.droidId === req.droid)
                              .sort((a, b) => VARIANT_RANK[b.variant] - VARIANT_RANK[a.variant])[0];
                            const shortcutOwned = state.inventory.find(
                              (i) =>
                                GAME_DATA.fusionShortcuts[i.droidId]?.includes(req.droid) &&
                                VARIANT_RANK[i.variant] >= reqRank
                            );
                            const met =
                              Boolean(shortcutOwned) ||
                              Boolean(owned && VARIANT_RANK[owned.variant] >= reqRank);
                            const needsUpgrade = Boolean(owned && !met);

                            return (
                              <button
                                key={req.droid}
                                type="button"
                                disabled={met}
                                onClick={() => onFulfillRebirthReq(req.droid, req.tier)}
                                title={
                                  met
                                    ? 'Ready in base'
                                    : needsUpgrade
                                    ? `Click to upgrade ${req.droid} to ${VARIANT_STYLES[req.tier].label}`
                                    : `Click to add ${req.droid} (${VARIANT_STYLES[req.tier].label})`
                                }
                                className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                                  met
                                    ? 'border-emerald-500/30 bg-emerald-500/[0.08] cursor-default'
                                    : needsUpgrade
                                    ? 'border-amber-400/35 bg-amber-500/[0.07] hover:border-amber-400/60'
                                    : 'border-white/[0.07] bg-[#0D1016]/85 hover:border-[#F5A623]/50 hover:bg-[#171C26]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div
                                    className={`truncate text-xs font-medium ${
                                      met
                                        ? 'text-emerald-300'
                                        : needsUpgrade
                                        ? 'text-amber-200'
                                        : 'text-slate-200'
                                    }`}
                                  >
                                    {req.droid}
                                  </div>
                                  {needsUpgrade && owned && (
                                    <div className="text-[10px] text-amber-300/90">
                                      Own {VARIANT_STYLES[owned.variant].short} → {VARIANT_STYLES[req.tier].short}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <VariantBadge variant={req.tier} compact />
                                  {met && <Check className="h-3 w-3 text-emerald-400" />}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        <div className="col-span-3 flex items-center justify-end gap-3 text-right">
                          <div className="text-xs">
                            {step.unlocks && (
                              <div className="font-medium text-slate-200">{step.unlocks}</div>
                            )}
                            {step.nova && (
                              <div className="font-mono-tabular text-[11px] text-violet-300">
                                +{step.nova} Nova
                              </div>
                            )}
                          </div>
                          <button
                            onClick={() => onChangeRebirth(step.to)}
                            className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1 text-[11px] font-medium text-slate-300 whitespace-nowrap transition-colors hover:border-[#F5A623]/50 hover:text-[#F6C453]"
                          >
                            Set RB
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'droidex' && (
          <div className="space-y-5">
            {/* Droidex Summary & Filters */}
            <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    Droidex & Scourgedex
                  </h2>
                  <p className="font-mono-tabular mt-0.5 text-xs text-slate-400">
                    {droidexStats.collectedSlots} / {droidexStats.totalSlots} variants ({droidexStats.pct}%) · Scourgedex {droidexStats.scourgeCount}/{droidexStats.scourgeTotal}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dexSearch}
                    onChange={(e) => setDexSearch(e.target.value)}
                    placeholder="Search droid..."
                    className="rounded-md border border-white/[0.10] bg-[#0D1016] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#F5A623]/60"
                  />
                  <select
                    value={dexTypeFilter}
                    onChange={(e) => setDexTypeFilter(e.target.value as DroidTypeId | 'ALL')}
                    className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1.5 text-xs text-slate-200 outline-none"
                  >
                    <option value="ALL">All Types</option>
                    {GAME_DATA.types.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0D1016] p-1">
                  <button
                    onClick={() => setDexRarity('ALL')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      dexRarity === 'ALL'
                        ? 'bg-white/[0.12] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All Rarities
                  </button>
                  {GAME_DATA.rarities.map((r) => (
                    <button
                      key={r}
                      onClick={() => setDexRarity(r)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        dexRarity === r
                          ? 'bg-white/[0.12] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {RARITY_STYLES[r].label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 rounded-lg bg-[#0D1016] p-1">
                  {(
                    [
                      ['all', 'All'],
                      ['missing', 'Missing'],
                      ['scourge', 'Scourge'],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      onClick={() => setDexMode(m)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        dexMode === m
                          ? 'bg-[#F5A623] text-[#0B0D11] font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-3">
                <span className="mr-1 text-xs text-slate-500">Variant:</span>
                <button
                  onClick={() => setDexVariantFilter('ALL')}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    dexVariantFilter === 'ALL'
                      ? 'bg-white/[0.12] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All
                </button>
                {VARIANT_ORDER.map((v) => (
                  <button
                    key={v}
                    onClick={() => setDexVariantFilter(v)}
                    className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                      dexVariantFilter === v
                        ? 'bg-white/[0.12] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {VARIANT_STYLES[v].label}
                  </button>
                ))}
              </div>
            </section>

            {/* Checklist Table */}
            <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#141820]/90 divide-y divide-white/[0.06]">
              {filteredDexDroids.map((d) => {
                const collected = state.droidex[d.id] ?? [];
                const hasScourge = state.scourgedex.includes(d.id);
                const visibleVariants =
                  dexVariantFilter === 'ALL' ? VARIANT_ORDER : [dexVariantFilter];

                return (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.025]"
                  >
                    <div className="flex items-center gap-2 min-w-[240px]">
                      <span className="font-display text-xs font-semibold text-white">
                        {d.name}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <RarityBadge rarity={d.rarity} />
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-[11px] capitalize text-slate-500">
                        {d.type.toLowerCase()}
                      </span>
                      {d.acquisition === 'fusion' && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-[11px] font-medium text-fuchsia-300">Fusion</span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {visibleVariants.map((v) => {
                        if (v === 'SCOURGE' && !d.hasScourge) return null;
                        const active = v === 'SCOURGE' ? hasScourge : collected.includes(v);
                        return (
                          <button
                            key={v}
                            onClick={() => onToggleDroidex(d.id, v)}
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              active
                                ? `${VARIANT_STYLES[v].badgeBg} ${VARIANT_STYLES[v].border} ${VARIANT_STYLES[v].text}`
                                : 'border-white/[0.07] bg-[#0D1016] text-slate-500 hover:border-white/20 hover:text-slate-300'
                            }`}
                          >
                            {active && <Check className="h-3 w-3" />}
                            {VARIANT_STYLES[v].short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {activeTab === 'fusion' && (
          <div className="space-y-5">
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-white">
                  Fusion Terminal · {Object.keys(GAME_DATA.fusionRecipes).length} Recipes
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Lowest-variant rule: fused output inherits the lowest tier among its three ingredients.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Target Variant</span>
                <select
                  value={fusionTargetVariant}
                  onChange={(e) => setFusionTargetVariant(e.target.value as VariantId)}
                  className="rounded-md border border-white/[0.10] bg-[#0D1016] px-3 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-[#F5A623]/60"
                >
                  {UPGRADEABLE_VARIANTS.map((v) => (
                    <option key={v} value={v}>
                      {VARIANT_STYLES[v].label}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {Object.entries(GAME_DATA.fusionRecipes).map(([resultId, ingredients]) => {
                const meta = GAME_DATA.droids[resultId];
                const shortcut = GAME_DATA.fusionShortcuts[resultId];
                const targetRank = VARIANT_RANK[fusionTargetVariant];

                const tempPool = state.inventory.map((i) => ({ ...i }));
                const ingStatus = ingredients.map((ing) => {
                  const matchIdx = tempPool.findIndex(
                    (p) => p.droidId === ing && VARIANT_RANK[p.variant] >= targetRank
                  );
                  if (matchIdx !== -1) {
                    const matched = tempPool.splice(matchIdx, 1)[0];
                    return { ing, met: true, ownedVariant: matched.variant };
                  }
                  const anyOwned = tempPool.find((p) => p.droidId === ing);
                  return { ing, met: false, ownedVariant: anyOwned?.variant ?? null };
                });

                const allReady = ingStatus.every((s) => s.met);
                const income = meta?.income?.[fusionTargetVariant];

                return (
                  <div
                    key={resultId}
                    className={`rounded-lg border p-4 ${
                      allReady
                        ? 'border-emerald-500/35 bg-[#131C19]/90'
                        : 'border-white/[0.08] bg-[#141820]/90'
                    }`}
                  >
                    <div className="mb-3 flex items-baseline justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-semibold text-white">
                          {resultId}
                        </span>
                        {meta && (
                          <>
                            <span className="text-slate-600" aria-hidden="true">·</span>
                            <RarityBadge rarity={meta.rarity} />
                          </>
                        )}
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <VariantBadge variant={fusionTargetVariant} compact />
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-[#F6C453]">
                        {typeof income === 'number' ? `${formatCompactNumber(income)}/s` : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 divide-x divide-white/[0.06] rounded-md border border-white/[0.07] bg-[#0D1016]/85">
                      {ingStatus.map((s, idx) => (
                        <div key={`${s.ing}-${idx}`} className="px-2.5 py-2">
                          <div className="truncate text-xs font-semibold text-slate-100">
                            {s.ing}
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] font-medium ${
                              s.met
                                ? 'text-emerald-400'
                                : s.ownedVariant
                                ? 'text-amber-300'
                                : 'text-slate-500'
                            }`}
                          >
                            {s.met
                              ? `Ready (${VARIANT_STYLES[s.ownedVariant!].short})`
                              : s.ownedVariant
                              ? `Own ${VARIANT_STYLES[s.ownedVariant].short}`
                              : 'Missing'}
                          </div>
                        </div>
                      ))}
                    </div>

                    {shortcut && (
                      <div className="mt-2.5 text-[11px] text-slate-400">
                        Rebirth shortcut: also satisfies{' '}
                        <span className="font-medium text-slate-200">{shortcut.join(', ')}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'scanner' && (
          <div className="grid grid-cols-12 gap-6 items-start">
            <div className="col-span-12 lg:col-span-5 space-y-5">
              <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4 space-y-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-white">
                    High-Speed Screen Watcher
                  </h2>
                  <span
                    className={`text-xs font-medium ${
                      window.droidHud?.isElectron ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {window.droidHud?.isElectron ? 'Electron OCR Ready' : 'Browser Preview'}
                  </span>
                </div>

                <p className="text-xs leading-relaxed text-slate-400">
                  Uses sub-20ms frame fingerprinting plus 3-ROI fast-pass OCR (~150ms) so Droid Cards and Sell Confirmations log immediately without slowing down gameplay.
                </p>

                {lastScanInfo && (
                  <div className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#0D1016] px-3 py-2 text-[11px] text-slate-300">
                    <span className="truncate">
                      Watching <strong className="text-white">{lastScanInfo.monitorLabel}</strong>
                    </span>
                    <span className="font-mono-tabular shrink-0 text-slate-400">
                      {lastScanInfo.screenKind} · {lastScanInfo.elapsedMs}ms
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    onClick={onScanNow}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#F5A623] px-3 py-2 text-xs font-semibold text-[#0B0D11] transition-colors hover:bg-[#F7B84B]"
                  >
                    <ScanSearch className="h-4 w-4" />
                    Scan Screen (F9)
                  </button>
                  <button
                    onClick={onTestScreenshot}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] bg-[#0D1016] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 hover:text-white"
                  >
                    <FileImage className="h-4 w-4" />
                    Test Screenshot
                  </button>
                </div>

                <div className="space-y-3 border-t border-white/[0.06] pt-3.5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-300">Target Monitor</span>
                    <select
                      value={state.selectedMonitor}
                      onChange={(e) =>
                        onSetScannerConfig({ selectedMonitor: Number(e.target.value) })
                      }
                      className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1.5 text-xs text-slate-100 outline-none"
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
                    <span className="text-slate-300">Poll Cadence</span>
                    <select
                      value={state.scanIntervalMs}
                      onChange={(e) =>
                        onSetScannerConfig({ scanIntervalMs: Number(e.target.value) })
                      }
                      className="rounded-md border border-white/[0.10] bg-[#0D1016] px-2.5 py-1.5 text-xs text-slate-100 outline-none"
                    >
                      <option value={80}>Instant (80ms)</option>
                      <option value={100}>Hyper (100ms · Default)</option>
                      <option value={160}>Fast (160ms)</option>
                      <option value={300}>Balanced (300ms)</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-300">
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
                      className="w-36 accent-[#F5A623]"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 border-t border-white/[0.06] pt-3.5 text-xs">
                  {(
                    [
                      ['autoApplyCardAdds', 'Auto-add verified owned Droid Cards'],
                      ['autoRemoveSold', 'Auto-remove droid after Sell Confirmation'],
                      ['autoApplyUpgrades', 'Auto-promote after Upgrade Confirmation'],
                      ['autoSyncRebirthScreen', 'Auto-sync Path, Rebirth & Super Rebirth screens'],
                      ['visitingMode', "Visiting Mode (pause auto-add on buddies' bases)"],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between gap-3 text-slate-300"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={state[key]}
                        onChange={(e) => onSetScannerConfig({ [key]: e.target.checked })}
                        className="h-4 w-4 accent-[#F5A623]"
                      />
                    </label>
                  ))}

                  <div className="border-t border-white/[0.06] pt-2.5 space-y-1">
                    <label className="flex cursor-pointer items-center justify-between gap-3 text-slate-200">
                      <span>Gemini Decision 1 fallback (unclear cards only)</span>
                      <input
                        type="checkbox"
                        checked={state.geminiDecisionEnabled}
                        onChange={(e) =>
                          onSetScannerConfig({ geminiDecisionEnabled: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#F5A623]"
                      />
                    </label>
                    <p className="text-[11px] text-slate-500">
                      {hasGeminiKey
                        ? 'GEMINI_API_KEY detected in environment — only runs if local OCR cannot read a glowing tier.'
                        : 'Running 100% locally via fast WinRT OCR (set GEMINI_API_KEY in your environment to enable AI fallback).'}
                    </p>
                  </div>
                </div>
              </section>

              <section className="rounded-lg border border-white/[0.08] bg-[#141820]/90 p-4 text-xs">
                <h3 className="font-display mb-2.5 text-sm font-semibold text-white">
                  Global Hotkeys
                </h3>
                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between py-2 text-slate-400">
                    <span>Lock / Click-Through Overlay</span>
                    <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#0D1016] px-2 py-0.5 text-slate-200">
                      F8
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-2 text-slate-400">
                    <span>Force Instant Screen Scan</span>
                    <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#0D1016] px-2 py-0.5 text-slate-200">
                      F9
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-2 text-slate-400">
                    <span>Toggle Compact HUD / Command Deck</span>
                    <kbd className="font-mono-tabular rounded border border-white/[0.10] bg-[#0D1016] px-2 py-0.5 text-slate-200">
                      F10
                    </kbd>
                  </div>
                </div>
              </section>
            </div>

            <section className="col-span-12 lg:col-span-7 overflow-hidden rounded-lg border border-white/[0.08] bg-[#141820]/90">
              <div className="flex items-baseline justify-between border-b border-white/[0.08] px-4 py-3">
                <h2 className="font-display text-sm font-semibold text-white">
                  Detection History
                </h2>
                <span className="font-mono-tabular text-xs text-slate-400">
                  {state.detectionLog.length} recent events
                </span>
              </div>

              <div className="hud-scroll max-h-[500px] divide-y divide-white/[0.06] overflow-y-auto">
                {state.detectionLog.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                    <p className="font-display text-sm font-semibold text-slate-300">
                      No scan events recorded yet
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Turn on Watcher Active, press F9 over a game screen, or choose Test Screenshot.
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
                        <span className="font-mono-tabular shrink-0 text-[11px] text-slate-500">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      {ev.rawLines && ev.rawLines.length > 0 && (
                        <div className="font-mono-tabular mt-1 truncate text-[11px] text-slate-500">
                          {ev.rawLines.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
};
