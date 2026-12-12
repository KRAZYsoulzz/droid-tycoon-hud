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
import gonkEmblemUrl from '../assets/images/gonk_emblem_icon_1797089852819.jpg';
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

  // Gonk-style Quick Add & Base Tracker state (Card Grid default for instant quick-glance scanning!)
  const [quickQuery, setQuickQuery] = useState('');
  const [selectedDroidId, setSelectedDroidId] = useState('J09-4MN');
  const [selectedVariant, setSelectedVariant] = useState<VariantId>('BASE');
  const [selectedLocation, setSelectedLocation] = useState<DroidLocation>('work');
  const [invFilter, setInvFilter] = useState<'all' | 'sell' | 'upgrade' | 'keep'>('all');
  const [invSort, setInvSort] = useState<'recent' | 'sell_first' | 'tier_desc' | 'income_desc' | 'name_asc'>('recent');
  const [invView, setInvView] = useState<'grid' | 'table'>('grid');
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
        const aSell =
          verdicts[a.uid]?.kind === 'SAFE_TO_SELL'
            ? 0
            : verdicts[a.uid]?.kind === 'KEEP_UPGRADE'
            ? 1
            : 2;
        const bSell =
          verdicts[b.uid]?.kind === 'SAFE_TO_SELL'
            ? 0
            : verdicts[b.uid]?.kind === 'KEEP_UPGRADE'
            ? 1
            : 2;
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

  const cycleReadyStepsCount = useMemo(() => {
    return currentCycle.steps.filter((s) => {
      if (s.to <= state.currentRebirth) return false;
      return s.reqs.every((req) => {
        const reqRank = VARIANT_RANK[req.tier] ?? 1;
        return state.inventory.some((i) => {
          if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
          const covers = GAME_DATA.fusionShortcuts[i.droidId];
          return Boolean(covers?.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank);
        });
      });
    }).length;
  }, [currentCycle.steps, state.currentRebirth, state.inventory]);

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
    <div className="datapad-shell flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/[0.12] text-slate-100">
      {/* Strict 3-Zone Top Bar */}
      <header className="app-drag flex items-center justify-between gap-8 border-b border-white/[0.09] bg-[#080A0F]/95 px-6 py-3">
        {/* Zone 1: Brand mark */}
        <div className="flex items-center gap-2.5 shrink-0">
          {!emblemError ? (
            <img
              src={gonkEmblemUrl}
              alt="Droid Tycoon"
              referrerPolicy="no-referrer"
              onError={() => setEmblemError(true)}
              className="h-7 w-7 rounded-md border border-[#F5A623]/35 object-cover shrink-0"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#F5A623]/40 bg-[#161C28] text-xs font-bold text-[#FFD166]">
              DT
            </div>
          )}
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Droid Tycoon
          </span>
        </div>

        {/* Zone 2: 5 single-line navigation links */}
        <nav className="app-no-drag flex items-center gap-7" aria-label="Main navigation">
          {navItems.map(([id, label]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => onTabChange(id)}
                className={`relative py-1 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-100'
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

        {/* Zone 3: 1 primary CTA + quiet window controls */}
        <div className="app-no-drag flex items-center gap-2 shrink-0">
          <button
            onClick={onToggleMode}
            title="Switch to Compact Overlay HUD (F10)"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 py-1.5 text-xs font-bold text-[#080A0F] whitespace-nowrap shrink-0 transition-colors hover:bg-[#FFD166]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            Overlay HUD
          </button>
          <button
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-white/[0.07] hover:text-slate-200"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            title="Close"
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Undo Bar */}
      {undoNotice && (
        <div className="flex items-center justify-between gap-4 border-b border-[#F5A623]/25 bg-[#171E2D] px-6 py-2 text-xs">
          <span className="font-medium text-slate-100">{undoNotice.message}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={onUndoNotice}
              className="inline-flex items-center gap-1.5 font-bold text-[#FFD166] hover:underline whitespace-nowrap"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo Change
            </button>
            <button
              onClick={onDismissUndo}
              className="text-slate-400 hover:text-white"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Viewport */}
      <main className="hud-scroll flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-[1440px] space-y-5">
          {/* Architectural Run Command Hero (Always visible on Tracker, compact strip on sub-tabs) */}
          <section className="datapad-hero overflow-hidden rounded-xl border border-white/[0.10] p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              {/* Left: Path P1-P6 + Prominent RB Stepper + Progress */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.10] bg-[#080A0F]/90 p-1">
                  {GAME_DATA.cycles.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => onChangeCycle(c.id)}
                      title={c.subtitle}
                      className={`font-mono-tabular rounded-md px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-colors ${
                        state.cycleId === c.id
                          ? 'bg-[#F5A623] text-[#080A0F]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      P{c.number}
                    </button>
                  ))}
                </div>

                <div className="flex items-center rounded-lg border border-[#F5A623]/35 bg-[#0C1018]/95">
                  <button
                    onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                    className="px-3 py-1.5 text-sm font-bold text-slate-300 transition-colors hover:text-white"
                    aria-label="Decrease Rebirth"
                  >
                    −
                  </button>
                  <span className="font-mono-tabular px-2.5 text-base font-bold text-[#FFD166] whitespace-nowrap">
                    RB {state.currentRebirth}
                  </span>
                  <button
                    onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                    className="px-3 py-1.5 text-sm font-bold text-slate-300 transition-colors hover:text-white"
                    aria-label="Increase Rebirth"
                  >
                    +
                  </button>
                </div>

                <div className="hidden md:flex items-center gap-2.5 pl-1">
                  <div className="h-2 w-28 overflow-hidden rounded-full bg-white/[0.10]">
                    <div
                      className="h-full bg-gradient-to-r from-[#D97706] to-[#FFD166] transition-all duration-200"
                      style={{ width: `${rbProgressPct}%` }}
                    />
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-slate-300 whitespace-nowrap">
                    {state.currentRebirth}/{goalCap} · SRB {state.superRebirth.superRebirthRank}
                  </span>
                </div>
              </div>

              {/* Right: Watcher Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={onToggleAutoScan}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                    state.autoScanEnabled
                      ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-300 hover:bg-emerald-500/25'
                      : 'border-white/[0.12] bg-[#131926] text-slate-300 hover:text-white'
                  }`}
                >
                  {state.autoScanEnabled ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  {state.autoScanEnabled ? 'Watcher Active' : 'Watcher Off'}
                </button>

                <button
                  onClick={onToggleVisitingMode}
                  title="Pause auto-logging while visiting a friend's base"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    state.visitingMode
                      ? 'border-[#F5A623]/55 bg-[#F5A623]/20 text-[#FFD166]'
                      : 'border-white/[0.12] bg-[#131926] text-slate-300 hover:text-white'
                  }`}
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {state.visitingMode ? 'Visiting On' : 'Visiting Mode'}
                </button>

                <button
                  onClick={onScanNow}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#131926] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:border-[#F5A623]/60 hover:text-[#FFD166]"
                >
                  <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                  Scan (F9)
                </button>
              </div>
            </div>

            {/* 4-Column High-Legibility Currency Bar */}
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Credits
                </div>
                <div className="font-mono-tabular mt-0.5 text-lg font-bold text-[#FFD166]">
                  {state.telemetry.creditsText || '0'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Upgrade Chips
                </div>
                <div className="font-mono-tabular mt-0.5 text-lg font-bold text-white">
                  {state.telemetry.upgradeChipsText || '0'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Nova Crystals
                </div>
                <div className="font-mono-tabular mt-0.5 text-lg font-bold text-violet-300">
                  {state.telemetry.novaCrystalsText || '0'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Kyber Crystals
                </div>
                <div className="font-mono-tabular mt-0.5 text-lg font-bold text-emerald-300">
                  {state.telemetry.kyberCrystalsText || '0'}
                </div>
              </div>
            </div>

            {/* Next Rebirth 3-Column Gonk Strip (Featured inside Hero on Tracker tab) */}
            {activeTab === 'inventory' && nextRb.step && (
              <div className="mt-4 border-t border-white/[0.08] pt-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-display text-sm font-bold tracking-wide text-white">
                      NEXT REBIRTH · RB {nextRb.step.to}
                    </h2>
                    <span
                      className={`font-mono-tabular text-xs font-bold ${
                        nextRb.metCount === nextRb.slots.length
                          ? 'text-emerald-300'
                          : 'text-[#FFD166]'
                      }`}
                    >
                      {nextRb.metCount}/3 Ready
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-xs font-semibold text-slate-200">
                      {nextRb.step.credits} cr
                    </span>
                    {nextRb.step.unlocks && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="text-xs font-medium text-slate-300">
                          Unlocks {nextRb.step.unlocks}
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    onClick={() => onCompleteRebirth(nextRb.step!.to)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                      nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length
                        ? 'bg-emerald-500 text-[#080A0F] hover:bg-emerald-400'
                        : 'border border-white/[0.15] bg-[#131926] text-slate-100 hover:border-[#F5A623]/60 hover:text-[#FFD166]'
                    }`}
                  >
                    Complete RB {nextRb.step.to}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {nextRb.slots.map((slot) => {
                    const meta = GAME_DATA.droids[slot.droid];
                    const isMet = slot.status === 'MET';
                    const isUpgrade = slot.status === 'UPGRADE_OWNED';
                    const vStyle = VARIANT_STYLES[slot.requiredTier];

                    return (
                      <button
                        key={slot.droid}
                        type="button"
                        disabled={isMet}
                        onClick={() => {
                          if (!isMet) onFulfillRebirthReq(slot.droid, slot.requiredTier);
                        }}
                        className={`group relative overflow-hidden rounded-xl border text-left transition-colors ${
                          isMet
                            ? 'border-emerald-500/40 bg-emerald-500/[0.10] cursor-default'
                            : isUpgrade
                            ? 'border-amber-400/45 bg-amber-500/[0.09] hover:bg-amber-500/[0.15] cursor-pointer'
                            : 'border-white/[0.11] bg-[#121824]/95 hover:border-[#F5A623]/60 hover:bg-[#192233] cursor-pointer'
                        }`}
                      >
                        <div className={`h-[3px] w-full ${vStyle.bar}`} aria-hidden="true" />
                        <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-display truncate text-sm font-bold text-white">
                                {slot.droid}
                              </span>
                              {meta && <RarityBadge rarity={meta.rarity} />}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-xs">
                              <VariantBadge variant={slot.requiredTier} size="md" />
                              <span className="text-slate-600" aria-hidden="true">·</span>
                              <span
                                className={
                                  isMet
                                    ? 'font-semibold text-emerald-300'
                                    : isUpgrade
                                    ? 'font-semibold text-amber-200'
                                    : 'font-medium text-slate-300 group-hover:text-white'
                                }
                              >
                                {isMet
                                  ? slot.fulfilledViaShortcut
                                    ? `Via ${slot.fulfilledViaShortcut}`
                                    : 'Ready in base'
                                  : isUpgrade
                                  ? `Own ${VARIANT_STYLES[slot.matchedOwned!.variant].short} · Click to upgrade`
                                  : 'Missing · Click to add'}
                              </span>
                            </div>
                          </div>

                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                              isMet
                                ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                                : isUpgrade
                                ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                                : 'border-white/[0.12] bg-[#1A2232] text-slate-300 group-hover:border-[#F5A623]/60 group-hover:text-[#FFD166]'
                            }`}
                          >
                            {isMet ? (
                              <Check className="h-4 w-4" />
                            ) : isUpgrade ? (
                              <ArrowUp className="h-4 w-4" />
                            ) : (
                              <Plus className="h-4 w-4" />
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* ==================== TRACKER TAB ==================== */}
          {activeTab === 'inventory' && (
            <div className="grid grid-cols-12 gap-6 items-start">
              {/* Left 8 Columns: Instant Gonk Quick-Add + Base Roster */}
              <div className="col-span-12 lg:col-span-8 space-y-5">
                {/* Gonk-Style Instant Search + 1-Click Matches + Variant Color Bar */}
                <section className="datapad-plate rounded-xl border border-white/[0.09] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-white">Quick Add Droid</h2>
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        onClick={onLoadDemo}
                        className="inline-flex items-center gap-1 font-medium text-slate-400 transition-colors hover:text-white whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Sample Base
                      </button>
                      <span className="text-slate-700" aria-hidden="true">·</span>
                      <button
                        onClick={onClearInventory}
                        className="font-medium text-rose-400 transition-colors hover:text-rose-300 whitespace-nowrap"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleQuickAddSubmit} className="grid grid-cols-12 gap-2">
                    <div className="relative col-span-12 sm:col-span-5">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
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
                        placeholder="Type droid name (e.g. R9, IG, Gonk) & Enter..."
                        className="w-full rounded-lg border border-white/[0.11] bg-[#0B0F17] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#F5A623]/70"
                      />
                    </div>
                    <select
                      value={selectedDroidId}
                      onChange={(e) => setSelectedDroidId(e.target.value)}
                      aria-label="Choose Droid"
                      className="col-span-6 sm:col-span-3 rounded-lg border border-white/[0.11] bg-[#0B0F17] px-2.5 py-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#F5A623]/70"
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
                      aria-label="Droid Location"
                      className="col-span-3 sm:col-span-2 rounded-lg border border-white/[0.11] bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-slate-200 outline-none focus:border-[#F5A623]/70"
                    >
                      <option value="work">Work</option>
                      <option value="lounge">Lounge</option>
                      <option value="companion">Companion</option>
                      <option value="storage">Storage</option>
                    </select>
                    <button
                      type="submit"
                      title={`Add ${quickTargetId} (${VARIANT_STYLES[selectedVariant].label})`}
                      className="col-span-3 sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5A623] px-3 py-2 text-xs font-bold text-[#080A0F] whitespace-nowrap transition-colors hover:bg-[#FFD166] overflow-hidden"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {quickQuery.trim() ? quickTargetId : 'Add'}
                      </span>
                    </button>
                  </form>

                  {/* Live 1-Click Search Picks */}
                  {quickQuery.trim() && quickMatchDroids.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-slate-400">Matches:</span>
                      {quickMatchDroids.slice(0, 6).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => {
                            onAddDroid(d.id, selectedVariant, selectedLocation);
                            setQuickQuery('');
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#F5A623]/35 bg-[#161D2C] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#F5A623] hover:text-[#080A0F]"
                        >
                          <Plus className="h-3 w-3" />
                          {d.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* 1-Click Variant Color Strip */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {VARIANT_ORDER.map((v) => {
                      const active = selectedVariant === v;
                      const st = VARIANT_STYLES[v];
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setSelectedVariant(v)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                            active
                              ? `${st.badgeBg} ${st.border} text-white`
                              : 'border-white/[0.08] bg-[#0B0F17] text-slate-400 hover:border-white/25 hover:text-slate-100'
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

                {/* Base Inventory: Visual Gonk Card Grid (Default) + Dense Table Toggle */}
                <section className="datapad-plate overflow-hidden rounded-xl border border-white/[0.09]">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0D111A] px-4 py-3">
                    <div className="flex items-center gap-1 rounded-lg bg-[#080A0F] p-1">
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
                          className={`font-mono-tabular rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                            invFilter === id
                              ? id === 'sell'
                                ? 'bg-emerald-500 text-[#080A0F]'
                                : id === 'upgrade'
                                ? 'bg-amber-400 text-[#080A0F]'
                                : 'bg-white/[0.14] text-white'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={invQuery}
                          onChange={(e) => setInvQuery(e.target.value)}
                          placeholder="Filter base..."
                          className="w-36 rounded-lg border border-white/[0.10] bg-[#0B0F17] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#F5A623]/70"
                        />
                      </div>

                      <select
                        value={invSort}
                        onChange={(e) => setInvSort(e.target.value as typeof invSort)}
                        aria-label="Sort Base Roster"
                        className="rounded-lg border border-white/[0.10] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-slate-200 outline-none focus:border-[#F5A623]/70"
                      >
                        <option value="recent">Recent First</option>
                        <option value="sell_first">Sell First</option>
                        <option value="tier_desc">Tier High→Low</option>
                        <option value="income_desc">Income High→Low</option>
                        <option value="name_asc">Name A→Z</option>
                      </select>

                      <div className="flex items-center rounded-lg border border-white/[0.10] bg-[#0B0F17] p-0.5">
                        <button
                          onClick={() => setInvView('grid')}
                          title="Visual Card Grid"
                          className={`rounded-md p-1.5 transition-colors ${
                            invView === 'grid'
                              ? 'bg-white/[0.14] text-white'
                              : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <LayoutGrid className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setInvView('table')}
                          title="Dense Table View"
                          className={`rounded-md p-1.5 transition-colors ${
                            invView === 'table'
                              ? 'bg-white/[0.14] text-white'
                              : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <List className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {safeToSell.length > 0 && (
                        <button
                          onClick={() => onSellAllSafe(safeToSell.map((i) => i.uid))}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-[#080A0F] whitespace-nowrap transition-colors hover:bg-emerald-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Sell Safe ({safeToSell.length}) · +{safeSellChips} chips
                        </button>
                      )}
                    </div>
                  </div>

                  {filteredInventory.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                      <p className="font-display text-base font-bold text-slate-200">
                        No matching droids in your base log
                      </p>
                      <p className="mt-1.5 max-w-md text-xs text-slate-400">
                        Open any Droid Card in-game with Watcher Active, click a requirement tile
                        above, or quick-add a droid by name.
                      </p>
                    </div>
                  ) : invView === 'grid' ? (
                    <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                      {filteredInventory.map((item) => {
                        const meta = GAME_DATA.droids[item.droidId];
                        const verdict = verdicts[item.uid];
                        const prevVar = getPrevVariant(item.variant);
                        const nextVar = getNextVariant(item.variant);
                        const vStyle = VARIANT_STYLES[item.variant];
                        const isSell = verdict?.kind === 'SAFE_TO_SELL';
                        const isUpgrade = verdict?.kind === 'KEEP_UPGRADE';
                        const incomeVal = meta?.income?.[item.variant];
                        const incomeLabel =
                          typeof incomeVal === 'number'
                            ? `${formatCompactNumber(incomeVal)}/s`
                            : incomeVal && typeof incomeVal === 'object' && 'pct' in incomeVal
                            ? `+${incomeVal.pct}%`
                            : null;

                        return (
                          <div
                            key={item.uid}
                            className={`gonk-tile relative overflow-hidden rounded-xl border transition-colors ${
                              isSell
                                ? 'border-emerald-500/35 bg-emerald-500/[0.07]'
                                : isUpgrade
                                ? 'border-amber-400/35'
                                : 'border-white/[0.09]'
                            }`}
                          >
                            {/* 2.5px Variant Top Bar for instant visual tier identification */}
                            <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />

                            <div className="p-3.5 space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-display truncate text-[15px] font-bold text-white">
                                      {item.droidId}
                                    </span>
                                    <VariantBadge variant={item.variant} size="md" />
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                                    {meta && <RarityBadge rarity={meta.rarity} />}
                                    {meta && (
                                      <>
                                        <span className="text-slate-600" aria-hidden="true">·</span>
                                        <span className="capitalize">{meta.type.toLowerCase()}</span>
                                      </>
                                    )}
                                    {incomeLabel && (
                                      <>
                                        <span className="text-slate-600" aria-hidden="true">·</span>
                                        <span className="font-mono-tabular font-semibold text-slate-200">
                                          {incomeLabel}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <select
                                  value={item.location}
                                  onChange={(e) =>
                                    onUpdateLocation(item.uid, e.target.value as DroidLocation)
                                  }
                                  aria-label={`Location for ${item.droidId}`}
                                  className="rounded-md border border-white/[0.10] bg-[#0B0F17] px-2 py-1 text-[11px] font-medium capitalize text-slate-300 outline-none focus:border-[#F5A623]/60"
                                >
                                  <option value="work">Work</option>
                                  <option value="lounge">Lounge</option>
                                  <option value="companion">Companion</option>
                                  <option value="storage">Storage</option>
                                </select>
                              </div>

                              {/* Verdict & Controls Footer */}
                              <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5">
                                <div className="min-w-0 flex-1">
                                  {verdict && <VerdictBadge verdict={verdict} />}
                                  {verdict?.detail && (
                                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                      {verdict.detail}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    onClick={() => prevVar && onUpdateVariant(item.uid, prevVar)}
                                    disabled={!prevVar}
                                    title="Step down tier"
                                    className="rounded-md border border-white/[0.08] bg-[#0D111A] p-1.5 text-slate-400 transition-colors hover:text-white disabled:opacity-25"
                                  >
                                    <ChevronLeft className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    onClick={() => nextVar && onUpgradeDroid(item.uid)}
                                    disabled={!nextVar}
                                    title={
                                      nextVar
                                        ? `Upgrade to ${VARIANT_STYLES[nextVar].label}`
                                        : 'Max tier'
                                    }
                                    className={`rounded-md border p-1.5 transition-colors disabled:opacity-25 ${
                                      isUpgrade
                                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                                        : 'border-white/[0.08] bg-[#0D111A] text-slate-300 hover:border-[#F5A623]/55 hover:text-[#FFD166]'
                                    }`}
                                  >
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    onClick={() => onRemoveDroid(item.uid)}
                                    title={isSell ? 'Mark sold & remove' : 'Remove from log'}
                                    className={`ml-0.5 rounded-md border p-1.5 transition-colors ${
                                      isSell
                                        ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35'
                                        : 'border-white/[0.08] bg-[#0D111A] text-slate-400 hover:border-rose-500/45 hover:bg-rose-500/20 hover:text-rose-300'
                                    }`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-white/[0.08] bg-[#0A0D14] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            <th className="px-4 py-2.5">Droid</th>
                            <th className="px-3 py-2.5">Variant</th>
                            <th className="px-3 py-2.5">Slot</th>
                            <th className="px-3 py-2.5 text-right">Income</th>
                            <th className="px-3 py-2.5">Advisor Verdict</th>
                            <th className="px-4 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {filteredInventory.map((item) => {
                            const meta = GAME_DATA.droids[item.droidId];
                            const verdict = verdicts[item.uid];
                            const prevVar = getPrevVariant(item.variant);
                            const nextVar = getNextVariant(item.variant);
                            const isSell = verdict?.kind === 'SAFE_TO_SELL';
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
                                className={`transition-colors ${
                                  isSell
                                    ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.11]'
                                    : 'hover:bg-white/[0.03]'
                                }`}
                              >
                                <td className="px-4 py-2.5">
                                  <div className="font-display text-sm font-bold text-white whitespace-nowrap">
                                    {item.droidId}
                                  </div>
                                  {meta && (
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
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
                                      className="rounded p-1 text-slate-500 hover:bg-white/[0.08] hover:text-white disabled:opacity-25"
                                      title="Previous tier"
                                    >
                                      <ChevronLeft className="h-3.5 w-3.5" />
                                    </button>
                                    <VariantBadge variant={item.variant} size="md" />
                                    <button
                                      onClick={() => nextVar && onUpgradeDroid(item.uid)}
                                      disabled={!nextVar}
                                      className="rounded p-1 text-slate-400 hover:bg-[#F5A623]/18 hover:text-[#FFD166] disabled:opacity-25"
                                      title="Upgrade tier"
                                    >
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <select
                                    value={item.location}
                                    onChange={(e) =>
                                      onUpdateLocation(item.uid, e.target.value as DroidLocation)
                                    }
                                    className="rounded border border-white/[0.10] bg-[#0B0F17] px-2 py-1 text-[11px] capitalize text-slate-200 outline-none"
                                  >
                                    <option value="work">Work</option>
                                    <option value="lounge">Lounge</option>
                                    <option value="companion">Companion</option>
                                    <option value="storage">Storage</option>
                                  </select>
                                </td>
                                <td className="font-mono-tabular px-3 py-2.5 text-right font-semibold text-slate-200 whitespace-nowrap">
                                  {incomeLabel}
                                </td>
                                <td className="px-3 py-2.5">
                                  {verdict && <VerdictBadge verdict={verdict} />}
                                  {verdict?.detail && (
                                    <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-slate-400">
                                      {verdict.detail}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <button
                                    onClick={() => onRemoveDroid(item.uid)}
                                    title={isSell ? 'Mark sold & remove' : 'Remove'}
                                    className={`rounded-md p-1.5 transition-colors ${
                                      isSell
                                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35'
                                        : 'text-slate-400 hover:bg-rose-500/20 hover:text-rose-300'
                                    }`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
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

              {/* Right 4 Columns: Needed Checklist + Sell Advisor Protection */}
              <div className="col-span-12 lg:col-span-4 space-y-5">
                {/* Needed Droids Checklist */}
                <section className="datapad-plate overflow-hidden rounded-xl border border-white/[0.09]">
                  <div className="flex items-baseline justify-between border-b border-white/[0.08] bg-[#0D111A] px-4 py-3">
                    <h2 className="font-display text-sm font-bold text-white">
                      Needed for Path
                    </h2>
                    <span className="font-mono-tabular text-xs font-semibold text-[#FFD166]">
                      {remainingNeeds.length} missing
                    </span>
                  </div>

                  <div className="hud-scroll max-h-[380px] divide-y divide-white/[0.06] overflow-y-auto">
                    {remainingNeeds.length === 0 ? (
                      <div className="px-4 py-10 text-center text-xs text-emerald-300 font-semibold">
                        All droids in your current Sell Guard scope are ready!
                      </div>
                    ) : (
                      remainingNeeds.slice(0, 35).map((need) => {
                        const meta = GAME_DATA.droids[need.droidId];
                        return (
                          <div
                            key={need.droidId}
                            className="flex items-center justify-between gap-2.5 px-4 py-2.5 transition-colors hover:bg-white/[0.04]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-display truncate text-[13px] font-bold text-white">
                                  {need.droidId}
                                </span>
                                {meta && <RarityBadge rarity={meta.rarity} compact />}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                                <span className="font-mono-tabular font-semibold text-[#FFD166]">
                                  RB {need.firstNeededRb}
                                </span>
                                {need.status === 'NEEDS_UPGRADE' && need.bestOwnedVariant && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-amber-300 font-medium">
                                      Own {VARIANT_STYLES[need.bestOwnedVariant].short}
                                    </span>
                                  </>
                                )}
                                {need.forFusionOf.length > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate text-fuchsia-300">
                                      Fuse {need.forFusionOf.join(', ')}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <VariantBadge variant={need.maxRequiredVariant} compact />
                              <button
                                onClick={() =>
                                  onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)
                                }
                                title="Mark owned / upgrade to required tier"
                                className="rounded-md border border-white/[0.12] bg-[#161D2C] p-1.5 text-slate-200 transition-colors hover:border-[#F5A623]/60 hover:text-[#FFD166]"
                              >
                                {need.status === 'NEEDS_UPGRADE' ? (
                                  <ArrowUp className="h-3.5 w-3.5" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* Sell Guard & Protection Rules */}
                <section className="datapad-plate rounded-xl border border-white/[0.09] p-4 space-y-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-white">Sell Guard Rules</h2>
                    <span className="text-xs font-medium text-slate-400">
                      {state.cycleId} Protection
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#080A0F] p-1">
                    {(
                      [
                        ['all', 'All'],
                        ['target', 'Goal RB'],
                        ['next10', '+10'],
                        ['next5', '+5'],
                      ] as const
                    ).map(([scope, label]) => (
                      <button
                        key={scope}
                        onClick={() => onUpdateAdvisorOptions({ lookaheadScope: scope })}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          state.advisorOptions.lookaheadScope === scope
                            ? 'bg-[#F5A623] text-[#080A0F]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {state.advisorOptions.lookaheadScope === 'target' && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.09] bg-[#0B0F17] px-3 py-2 text-xs">
                      <span className="font-medium text-slate-300">Protect up to</span>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center rounded-md border border-white/[0.12] bg-[#141B29]">
                          <button
                            onClick={() =>
                              onUpdateAdvisorOptions({
                                targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                              })
                            }
                            className="px-2 py-1 text-slate-300 hover:text-white"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular px-2 font-bold text-[#FFD166]">
                            RB {state.advisorOptions.targetRebirth}
                          </span>
                          <button
                            onClick={() =>
                              onUpdateAdvisorOptions({
                                targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                              })
                            }
                            className="px-2 py-1 text-slate-300 hover:text-white"
                          >
                            +
                          </button>
                        </div>
                        <button
                          onClick={() =>
                            onUpdateAdvisorOptions({
                              targetRebirth: state.superRebirth.requiredRebirthRank,
                            })
                          }
                          title="Match Super Rebirth target rank"
                          className="rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 whitespace-nowrap"
                        >
                          Sync SRB
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 border-t border-white/[0.07] pt-3 text-xs">
                    {(
                      [
                        ['protectCompanions', 'Protect equipped Companions'],
                        ['protectIconics', 'Protect Iconic droids'],
                        ['protectScourge', 'Protect Scourge variants'],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center justify-between gap-3 text-slate-200"
                      >
                        <span>{label}</span>
                        <input
                          type="checkbox"
                          checked={state.advisorOptions[key]}
                          onChange={(e) =>
                            onUpdateAdvisorOptions({ [key]: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#F5A623]"
                        />
                      </label>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* ==================== REBIRTHS TAB ==================== */}
          {activeTab === 'rebirths' && (
            <div className="space-y-5">
              {/* Cycle KPI Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="datapad-plate rounded-xl border border-white/[0.09] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Current Rank
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold text-[#FFD166]">
                    RB {state.currentRebirth}
                  </div>
                </div>
                <div className="datapad-plate rounded-xl border border-white/[0.09] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Steps Remaining
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold text-white">
                    {Math.max(0, 50 - state.currentRebirth)}
                  </div>
                </div>
                <div className="datapad-plate rounded-xl border border-white/[0.09] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Steps Ready Now
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-300">
                    {cycleReadyStepsCount}
                  </div>
                </div>
                <div className="datapad-plate rounded-xl border border-white/[0.09] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Missing in Guard Scope
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold text-rose-300">
                    {remainingNeeds.length}
                  </div>
                </div>
              </div>

              {/* Super Rebirth Console */}
              <section className="datapad-plate flex flex-wrap items-center justify-between gap-4 rounded-xl border border-violet-400/30 p-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Sparkles className="h-4 w-4 text-violet-300" />
                    <h2 className="font-display text-sm font-bold text-white">
                      Super Rebirth #{state.superRebirth.superRebirthRank + 1}
                    </h2>
                    <span
                      className={`font-mono-tabular text-xs font-bold ${
                        superRbRankMet ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      RB {state.currentRebirth}/{state.superRebirth.requiredRebirthRank}
                    </span>
                    {state.superRebirth.requiredVariant && state.superRebirth.requiredRarity && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span
                          className={`text-xs font-bold ${
                            superRbDroidMet ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {VARIANT_STYLES[state.superRebirth.requiredVariant].label}{' '}
                          {RARITY_STYLES[state.superRebirth.requiredRarity].label}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1.5 text-slate-400">
                      <span>Req RB</span>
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
                        className="font-mono-tabular w-14 rounded-md border border-white/[0.12] bg-[#0B0F17] px-2 py-1 text-xs font-semibold text-white outline-none"
                      />
                    </label>
                    <select
                      value={state.superRebirth.requiredVariant ?? 'RAINBOW'}
                      onChange={(e) =>
                        onUpdateSuperRebirth({ requiredVariant: e.target.value as VariantId })
                      }
                      aria-label="Super Rebirth Required Variant"
                      className="rounded-md border border-white/[0.12] bg-[#0B0F17] px-2 py-1 text-xs text-slate-100 outline-none"
                    >
                      {UPGRADEABLE_VARIANTS.map((v) => (
                        <option key={v} value={v}>
                          {VARIANT_STYLES[v].label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={state.superRebirth.requiredRarity ?? 'LEGENDARY'}
                      onChange={(e) =>
                        onUpdateSuperRebirth({ requiredRarity: e.target.value as RarityId })
                      }
                      aria-label="Super Rebirth Required Rarity"
                      className="rounded-md border border-white/[0.12] bg-[#0B0F17] px-2 py-1 text-xs text-slate-100 outline-none"
                    >
                      {GAME_DATA.rarities.map((r) => (
                        <option key={r} value={r}>
                          {RARITY_STYLES[r].label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5">
                  {!confirmSuperReset ? (
                    <button
                      onClick={() => {
                        const idx = GAME_DATA.cycles.findIndex((c) => c.id === state.cycleId);
                        const nextCycle =
                          GAME_DATA.cycles[(idx + 1) % GAME_DATA.cycles.length]?.id ?? 'RBC1';
                        setNextSuperCycle(nextCycle);
                        setConfirmSuperReset(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/20 px-4 py-2 text-xs font-bold text-violet-100 transition-colors hover:bg-violet-500/30"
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
                        className="rounded-lg border border-white/[0.14] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-semibold text-white outline-none"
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
                        className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-[#080A0F] hover:bg-emerald-400"
                      >
                        Confirm Reset
                      </button>
                      <button
                        onClick={() => setConfirmSuperReset(false)}
                        className="rounded-lg border border-white/[0.12] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <span className="text-[11px] text-slate-400">
                    Resets Base & RB to 0 · Keeps Droidex, Scourgedex & Iconic unlocks
                  </span>
                </div>
              </section>

              {/* 50-Step Gonk Interactive Roadmap */}
              <section className="datapad-plate overflow-hidden rounded-xl border border-white/[0.09]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0D111A] px-4 py-3">
                  <div className="flex items-center gap-1 rounded-lg bg-[#080A0F] p-1">
                    {GAME_DATA.cycles.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => onChangeCycle(c.id)}
                        className={`font-mono-tabular rounded-md px-3 py-1 text-xs font-bold transition-colors ${
                          state.cycleId === c.id
                            ? 'bg-[#F5A623] text-[#080A0F]'
                            : 'text-slate-400 hover:text-white'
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
                      className="rounded-lg border border-white/[0.11] bg-[#0B0F17] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#F5A623]/70"
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-200 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={onlyRemainingRb}
                        onChange={(e) => setOnlyRemainingRb(e.target.checked)}
                        className="accent-[#F5A623]"
                      />
                      Hide ≤ RB {state.currentRebirth}
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-200 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={onlyMissingRb}
                        onChange={(e) => setOnlyMissingRb(e.target.checked)}
                        className="accent-[#F5A623]"
                      />
                      Only missing
                    </label>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {currentCycle.steps
                    .filter((s) => {
                      if (onlyRemainingRb && s.to <= state.currentRebirth) return false;
                      if (onlyMissingRb) {
                        const allMet = s.reqs.every((req) => {
                          const reqRank = VARIANT_RANK[req.tier] ?? 1;
                          return state.inventory.some((i) => {
                            if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank)
                              return true;
                            const covers = GAME_DATA.fusionShortcuts[i.droidId];
                            return Boolean(
                              covers?.includes(req.droid) &&
                                (VARIANT_RANK[i.variant] ?? 1) >= reqRank
                            );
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
                          if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank)
                            return true;
                          const covers = GAME_DATA.fusionShortcuts[i.droidId];
                          return Boolean(
                            covers?.includes(req.droid) &&
                              (VARIANT_RANK[i.variant] ?? 1) >= reqRank
                          );
                        });
                      }).length;

                      return (
                        <div
                          key={step.to}
                          className={`grid grid-cols-12 items-center gap-4 px-4 py-3 transition-colors hover:bg-white/[0.03] ${
                            isNext ? 'bg-[#F5A623]/[0.08]' : isDone ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="col-span-12 sm:col-span-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-tabular text-sm font-bold text-white">
                                RB {step.to}
                              </span>
                              {isNext && (
                                <span className="text-[11px] font-bold uppercase tracking-wide text-[#FFD166]">
                                  Next
                                </span>
                              )}
                              {metCount === step.reqs.length && !isDone && (
                                <Check className="h-4 w-4 text-emerald-300" />
                              )}
                            </div>
                            <div className="font-mono-tabular text-xs text-slate-400">
                              {step.credits} cr · {metCount}/{step.reqs.length}
                            </div>
                          </div>

                          <div className="col-span-12 sm:col-span-7 grid grid-cols-3 gap-2.5">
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
                              const vStyle = VARIANT_STYLES[req.tier];

                              return (
                                <button
                                  key={req.droid}
                                  type="button"
                                  disabled={met}
                                  onClick={() => onFulfillRebirthReq(req.droid, req.tier)}
                                  className={`relative overflow-hidden rounded-lg border text-left transition-colors ${
                                    met
                                      ? 'border-emerald-500/35 bg-emerald-500/[0.10] cursor-default'
                                      : needsUpgrade
                                      ? 'border-amber-400/40 bg-amber-500/[0.09] hover:bg-amber-500/[0.16]'
                                      : 'border-white/[0.09] bg-[#121825] hover:border-[#F5A623]/55 hover:bg-[#192234]'
                                  }`}
                                >
                                  <div className={`h-[2px] w-full ${vStyle.bar}`} aria-hidden="true" />
                                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                                    <div className="min-w-0">
                                      <div
                                        className={`font-display truncate text-xs font-bold ${
                                          met
                                            ? 'text-emerald-200'
                                            : needsUpgrade
                                            ? 'text-amber-200'
                                            : 'text-white'
                                        }`}
                                      >
                                        {req.droid}
                                      </div>
                                      {needsUpgrade && owned && (
                                        <div className="text-[10px] font-semibold text-amber-300">
                                          {VARIANT_STYLES[owned.variant].short} → {vStyle.short}
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <VariantBadge variant={req.tier} compact />
                                      {met && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          <div className="col-span-12 sm:col-span-3 flex items-center justify-end gap-3 text-right">
                            <div className="text-xs">
                              {step.unlocks && (
                                <div className="font-semibold text-slate-200">{step.unlocks}</div>
                              )}
                              {step.nova && (
                                <div className="font-mono-tabular text-[11px] font-semibold text-violet-300">
                                  +{step.nova} Nova
                                </div>
                              )}
                            </div>
                            <button
                              onClick={() => onChangeRebirth(step.to)}
                              className="rounded-lg border border-white/[0.12] bg-[#0B0F17] px-2.5 py-1 text-xs font-semibold text-slate-200 whitespace-nowrap transition-colors hover:border-[#F5A623]/60 hover:text-[#FFD166]"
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

          {/* ==================== DROIDEX TAB ==================== */}
          {activeTab === 'droidex' && (
            <div className="space-y-5">
              <section className="datapad-plate rounded-xl border border-white/[0.09] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-base font-bold text-white">
                      Droidex & Scourgedex
                    </h2>
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-40 overflow-hidden rounded-full bg-white/[0.10]">
                        <div
                          className="h-full bg-gradient-to-r from-[#F5A623] to-[#FFD166]"
                          style={{ width: `${droidexStats.pct}%` }}
                        />
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-slate-300">
                        {droidexStats.collectedSlots}/{droidexStats.totalSlots} ({droidexStats.pct}%) ·
                        Scourgedex {droidexStats.scourgeCount}/{droidexStats.scourgeTotal}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={dexSearch}
                      onChange={(e) => setDexSearch(e.target.value)}
                      placeholder="Search droid..."
                      className="rounded-lg border border-white/[0.11] bg-[#0B0F17] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#F5A623]/70"
                    />
                    <select
                      value={dexTypeFilter}
                      onChange={(e) => setDexTypeFilter(e.target.value as DroidTypeId | 'ALL')}
                      className="rounded-lg border border-white/[0.11] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-100 outline-none"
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

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#080A0F] p-1">
                    <button
                      onClick={() => setDexRarity('ALL')}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        dexRarity === 'ALL'
                          ? 'bg-white/[0.14] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      All Rarities
                    </button>
                    {GAME_DATA.rarities.map((r) => (
                      <button
                        key={r}
                        onClick={() => setDexRarity(r)}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          dexRarity === r
                            ? 'bg-white/[0.14] text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {RARITY_STYLES[r].label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 rounded-lg bg-[#080A0F] p-1">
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
                        className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                          dexMode === m
                            ? 'bg-[#F5A623] text-[#080A0F]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.07] pt-3">
                  <span className="mr-1 text-xs font-medium text-slate-400">Variant:</span>
                  <button
                    onClick={() => setDexVariantFilter('ALL')}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      dexVariantFilter === 'ALL'
                        ? 'bg-white/[0.14] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  {VARIANT_ORDER.map((v) => (
                    <button
                      key={v}
                      onClick={() => setDexVariantFilter(v)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        dexVariantFilter === v
                          ? 'bg-white/[0.14] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {VARIANT_STYLES[v].label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="datapad-plate overflow-hidden rounded-xl border border-white/[0.09] divide-y divide-white/[0.06]">
                {filteredDexDroids.map((d) => {
                  const collected = state.droidex[d.id] ?? [];
                  const hasScourge = state.scourgedex.includes(d.id);
                  const visibleVariants =
                    dexVariantFilter === 'ALL' ? VARIANT_ORDER : [dexVariantFilter];

                  return (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2 min-w-[250px]">
                        <span className="font-display text-sm font-bold text-white">{d.name}</span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <RarityBadge rarity={d.rarity} />
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="text-xs capitalize text-slate-400">
                          {d.type.toLowerCase()}
                        </span>
                        {d.acquisition === 'fusion' && (
                          <>
                            <span className="text-slate-600" aria-hidden="true">·</span>
                            <span className="text-xs font-semibold text-fuchsia-300">Fusion</span>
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
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
                                active
                                  ? `${VARIANT_STYLES[v].badgeBg} ${VARIANT_STYLES[v].border} ${VARIANT_STYLES[v].text}`
                                  : 'border-white/[0.08] bg-[#0B0F17] text-slate-500 hover:border-white/25 hover:text-slate-200'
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

          {/* ==================== FUSION TAB ==================== */}
          {activeTab === 'fusion' && (
            <div className="space-y-5">
              <section className="datapad-plate flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.09] p-4">
                <div>
                  <h2 className="font-display text-base font-bold text-white">
                    Fusion Terminal · {Object.keys(GAME_DATA.fusionRecipes).length} Recipes
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Lowest-variant rule: fused output inherits the lowest tier among its three
                    ingredients.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-300">Target Variant</span>
                  <select
                    value={fusionTargetVariant}
                    onChange={(e) => setFusionTargetVariant(e.target.value as VariantId)}
                    className="rounded-lg border border-white/[0.12] bg-[#0B0F17] px-3 py-1.5 text-xs font-semibold text-white outline-none focus:border-[#F5A623]/70"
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
                  const vStyle = VARIANT_STYLES[fusionTargetVariant];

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
                      className={`datapad-plate relative overflow-hidden rounded-xl border ${
                        allReady
                          ? 'border-emerald-500/45 bg-emerald-500/[0.06]'
                          : 'border-white/[0.09]'
                      }`}
                    >
                      <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />
                      <div className="p-4">
                        <div className="mb-3 flex items-baseline justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-display text-sm font-bold text-white">
                              {resultId}
                            </span>
                            {meta && <RarityBadge rarity={meta.rarity} />}
                            <VariantBadge variant={fusionTargetVariant} compact />
                          </div>
                          <span className="font-mono-tabular text-xs font-bold text-[#FFD166]">
                            {typeof income === 'number' ? `${formatCompactNumber(income)}/s` : ''}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 divide-x divide-white/[0.07] rounded-lg border border-white/[0.08] bg-[#0B0F17]">
                          {ingStatus.map((s, idx) => (
                            <div key={`${s.ing}-${idx}`} className="px-3 py-2">
                              <div className="font-display truncate text-xs font-bold text-white">
                                {s.ing}
                              </div>
                              <div
                                className={`mt-0.5 text-[11px] font-semibold ${
                                  s.met
                                    ? 'text-emerald-300'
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
                          <div className="mt-2.5 text-xs text-slate-300">
                            Rebirth shortcut: also satisfies{' '}
                            <span className="font-bold text-[#FFD166]">{shortcut.join(', ')}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ==================== SCANNER TAB ==================== */}
          {activeTab === 'scanner' && (
            <div className="grid grid-cols-12 gap-6 items-start">
              <div className="col-span-12 lg:col-span-5 space-y-5">
                <section className="datapad-plate rounded-xl border border-white/[0.09] p-4 space-y-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-white">
                      Native Screen Watcher
                    </h2>
                    <span
                      className={`text-xs font-bold ${
                        window.droidHud?.isElectron ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {window.droidHud?.isElectron ? 'Electron OCR Ready' : 'Browser Preview'}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-300">
                    DPI-aware native Windows capture with 1-call composite OCR (~80ms) for Droid
                    Cards and zero-OCR instant pixel detection (~12ms) for Sell Confirmations so
                    you never have to slow down gameplay.
                  </p>

                  {lastScanInfo && (
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.09] bg-[#0B0F17] px-3 py-2 text-xs text-slate-200">
                      <span className="truncate">
                        Watching <strong className="text-white">{lastScanInfo.monitorLabel}</strong>
                      </span>
                      <span className="font-mono-tabular shrink-0 font-semibold text-[#FFD166]">
                        {lastScanInfo.screenKind} · {lastScanInfo.elapsedMs}ms
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={onScanNow}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5A623] px-3 py-2 text-xs font-bold text-[#080A0F] transition-colors hover:bg-[#FFD166]"
                    >
                      <ScanSearch className="h-4 w-4" />
                      Scan Screen (F9)
                    </button>
                    <button
                      onClick={onTestScreenshot}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#0B0F17] px-3 py-2 text-xs font-semibold text-white transition-colors hover:border-[#F5A623]/60 hover:text-[#FFD166]"
                    >
                      <FileImage className="h-4 w-4" />
                      Test Screenshot
                    </button>
                  </div>

                  <div className="space-y-3 border-t border-white/[0.07] pt-3.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-slate-200">Target Monitor</span>
                      <select
                        value={state.selectedMonitor}
                        onChange={(e) =>
                          onSetScannerConfig({ selectedMonitor: Number(e.target.value) })
                        }
                        className="rounded-lg border border-white/[0.12] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white outline-none"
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
                      <span className="font-medium text-slate-200">Poll Cadence</span>
                      <select
                        value={state.scanIntervalMs}
                        onChange={(e) =>
                          onSetScannerConfig({ scanIntervalMs: Number(e.target.value) })
                        }
                        className="rounded-lg border border-white/[0.12] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white outline-none"
                      >
                        <option value={50}>Ultra (50ms)</option>
                        <option value={70}>Turbo (70ms · Default)</option>
                        <option value={100}>Instant (100ms)</option>
                        <option value={160}>Fast (160ms)</option>
                        <option value={300}>Balanced (300ms)</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-slate-200">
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

                  <div className="space-y-2.5 border-t border-white/[0.07] pt-3.5 text-xs">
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
                        className="flex cursor-pointer items-center justify-between gap-3 text-slate-200"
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

                    <div className="border-t border-white/[0.07] pt-3 space-y-1">
                      <label className="flex cursor-pointer items-center justify-between gap-3 text-white font-medium">
                        <span>Non-blocking Gemini Decision 1 fallback</span>
                        <input
                          type="checkbox"
                          checked={state.geminiDecisionEnabled}
                          onChange={(e) =>
                            onSetScannerConfig({ geminiDecisionEnabled: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#F5A623]"
                        />
                      </label>
                      <p className="text-[11px] text-slate-400">
                        {hasGeminiKey
                          ? 'GEMINI_API_KEY detected — runs asynchronously in the background only if local OCR cannot read a glowing variant (never slows down watching).'
                          : 'Running 100% locally via 1-call WinRT OCR (set GEMINI_API_KEY in your environment to enable async AI fallback).'}
                      </p>
                    </div>
                  </div>
                </section>

                <section className="datapad-plate rounded-xl border border-white/[0.09] p-4 text-xs">
                  <h3 className="font-display mb-2.5 text-sm font-bold text-white">
                    Global Hotkeys
                  </h3>
                  <div className="divide-y divide-white/[0.07]">
                    <div className="flex items-center justify-between py-2 text-slate-300">
                      <span>Lock / Click-Through Overlay</span>
                      <kbd className="font-mono-tabular rounded border border-white/[0.12] bg-[#0B0F17] px-2 py-0.5 font-bold text-[#FFD166]">
                        F8
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-2 text-slate-300">
                      <span>Force Instant Screen Scan</span>
                      <kbd className="font-mono-tabular rounded border border-white/[0.12] bg-[#0B0F17] px-2 py-0.5 font-bold text-[#FFD166]">
                        F9
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-2 text-slate-300">
                      <span>Toggle Compact HUD / Command Deck</span>
                      <kbd className="font-mono-tabular rounded border border-white/[0.12] bg-[#0B0F17] px-2 py-0.5 font-bold text-[#FFD166]">
                        F10
                      </kbd>
                    </div>
                  </div>
                </section>
              </div>

              <section className="datapad-plate col-span-12 lg:col-span-7 overflow-hidden rounded-xl border border-white/[0.09]">
                <div className="flex items-baseline justify-between border-b border-white/[0.08] bg-[#0D111A] px-4 py-3">
                  <h2 className="font-display text-sm font-bold text-white">Detection History</h2>
                  <span className="font-mono-tabular text-xs font-semibold text-slate-400">
                    {state.detectionLog.length} recent events
                  </span>
                </div>

                <div className="hud-scroll max-h-[540px] divide-y divide-white/[0.06] overflow-y-auto">
                  {state.detectionLog.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                      <p className="font-display text-sm font-bold text-slate-200">
                        No scan events recorded yet
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Turn on Watcher Active, press F9 over a game screen, or choose Test
                        Screenshot.
                      </p>
                    </div>
                  ) : (
                    state.detectionLog.map((ev) => (
                      <div key={ev.id} className="px-4 py-2.5 text-xs">
                        <div className="flex items-baseline justify-between gap-3">
                          <span
                            className={`font-semibold ${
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
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
