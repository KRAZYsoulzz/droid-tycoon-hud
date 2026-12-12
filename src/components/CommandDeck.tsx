import React, { useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  BookOpenCheck,
  Check,
  Cpu,
  Eye,
  EyeOff,
  FileImage,
  FlaskConical,
  GitBranch,
  Layers,
  Minimize2,
  Minus,
  Plus,
  Radar,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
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
  onTabChange: (tab: DeckTab) => void;
  onToggleMode: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onUpdateSuperRebirth: (patch: Partial<SuperRebirthGoal>) => void;
  onPerformSuperRebirth: (nextCycleId?: CycleId) => void;
  onAddDroid: (droidId: string, variant: VariantId, location: DroidLocation) => void;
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
  onSetScannerConfig: (
    patch: Partial<
      Pick<
        TrackerState,
        | 'overlayOpacity'
        | 'scanIntervalMs'
        | 'autoApplyCardAdds'
        | 'autoApplyUpgrades'
        | 'autoSyncRebirthScreen'
        | 'selectedMonitor'
      >
    >
  ) => void;
  onLoadDemo: () => void;
  onClearInventory: () => void;
}

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

export const CommandDeck: React.FC<CommandDeckProps> = ({
  state,
  verdicts,
  activeTab,
  isScanning,
  monitors,
  onTabChange,
  onToggleMode,
  onMinimize,
  onClose,
  onChangeCycle,
  onChangeRebirth,
  onUpdateSuperRebirth,
  onPerformSuperRebirth,
  onAddDroid,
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
  onSetScannerConfig,
  onLoadDemo,
  onClearInventory,
}) => {
  // Inventory Add form
  const [addSearch, setAddSearch] = useState('');
  const [selectedDroidId, setSelectedDroidId] = useState('J09-4MN');
  const [selectedVariant, setSelectedVariant] = useState<VariantId>('BASE');
  const [selectedLocation, setSelectedLocation] = useState<DroidLocation>('work');
  const [invFilter, setInvFilter] = useState<'all' | 'sell' | 'upgrade' | 'keep'>('all');

  // Rebirths tab state
  const [rbSearch, setRbSearch] = useState('');
  const [onlyRemainingRb, setOnlyRemainingRb] = useState(true);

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

  const superRbRankMet = state.currentRebirth >= state.superRebirth.requiredRebirthRank;
  const superRbDroidMet = useMemo(() => {
    const { requiredVariant, requiredRarity } = state.superRebirth;
    if (!requiredVariant || !requiredRarity) return false;
    const reqRank = VARIANT_RANK[requiredVariant] ?? 1;
    return state.inventory.some(
      (i) => GAME_DATA.droids[i.droidId]?.rarity === requiredRarity && (VARIANT_RANK[i.variant] ?? 1) >= reqRank
    );
  }, [state.inventory, state.superRebirth]);

  const safeToSell = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind === 'SAFE_TO_SELL'),
    [state.inventory, verdicts]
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

  const currentCycle = useMemo(
    () => GAME_DATA.cycles.find((c) => c.id === state.cycleId) ?? GAME_DATA.cycles[0],
    [state.cycleId]
  );

  const filteredDropdownDroids = useMemo(() => {
    const q = addSearch.trim().toUpperCase();
    if (!q) return ALL_DROIDS;
    return ALL_DROIDS.filter((d) => d.name.includes(q));
  }, [addSearch]);

  const filteredInventory = useMemo(() => {
    if (invFilter === 'sell') return safeToSell;
    if (invFilter === 'upgrade') return state.inventory.filter((i) => verdicts[i.uid]?.kind === 'KEEP_UPGRADE');
    if (invFilter === 'keep') return state.inventory.filter((i) => verdicts[i.uid]?.kind !== 'SAFE_TO_SELL');
    return state.inventory;
  }, [invFilter, state.inventory, safeToSell, verdicts]);

  const droidexStats = useMemo(() => {
    const totalSlots = ALL_DROIDS.length * UPGRADEABLE_VARIANTS.length;
    let collectedSlots = 0;
    for (const d of ALL_DROIDS) {
      collectedSlots += (state.droidex[d.id] ?? []).length;
    }
    return {
      collectedSlots,
      totalSlots,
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

  return (
    <div className="beskar-shell flex h-full w-full flex-col overflow-hidden rounded-2xl border border-cyan-400/35 shadow-[0_0_48px_rgba(6,182,212,0.2)]">
      {/* Header */}
      <div className="app-drag flex items-center justify-between border-b border-cyan-500/20 bg-slate-950/80 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <img
            src="./art/datapad-emblem.png"
            alt="Droid Tycoon HUD"
            className="h-8 w-8 rounded-lg border border-cyan-400/45 object-cover"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-extrabold tracking-wider text-cyan-100 uppercase whitespace-nowrap">
                Droid Tycoon Command Deck
              </h1>
              <span className="rounded border border-cyan-400/30 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 whitespace-nowrap">
                {`v2026.12 \u2022 ${ALL_DROIDS.length} Droids`}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {'Live Base Catalog \u2022 Higher-Variant Safe-Sell Advisor \u2022 Paths RBC1\u2013RBC6'}
            </p>
          </div>
        </div>

        <div className="app-no-drag flex items-center gap-1.5 shrink-0">
          <select
            value={state.cycleId}
            onChange={(e) => onChangeCycle(e.target.value as CycleId)}
            className="rounded-lg border border-cyan-500/40 bg-slate-900 px-2 py-1.5 text-xs font-bold text-cyan-200 outline-none focus:border-cyan-400 shrink-0"
          >
            {GAME_DATA.cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-1 shrink-0 whitespace-nowrap">
            <button
              onClick={() => onChangeRebirth(state.currentRebirth - 1)}
              className="rounded px-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
            >
              -
            </button>
            <span className="px-1 text-xs font-bold text-amber-300 whitespace-nowrap">
              RB {state.currentRebirth}
            </span>
            <button
              onClick={() => onChangeRebirth(state.currentRebirth + 1)}
              className="rounded px-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
            >
              +
            </button>
          </div>

          <button
            onClick={onToggleAutoScan}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 transition ${
              state.autoScanEnabled
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {state.autoScanEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {state.autoScanEnabled ? 'Watcher ON' : 'Watcher OFF'}
          </button>

          <button
            onClick={onScanNow}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 py-1.5 text-xs font-bold text-cyan-100 whitespace-nowrap shrink-0 hover:bg-cyan-500/35"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            Scan (F9)
          </button>

          <button
            onClick={onToggleMode}
            title="Switch to Compact Overlay HUD (F10)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-bold text-amber-200 whitespace-nowrap shrink-0 hover:bg-amber-500/30"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            Overlay HUD
          </button>

          <button
            onClick={onMinimize}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/60 px-4">
        <div className="flex items-center gap-1">
          {(
            [
              ['inventory', 'Base & Sell Advisor', Layers],
              ['rebirths', `Rebirth Paths (${state.cycleId})`, GitBranch],
              ['droidex', `Droidex (${droidexStats.collectedSlots}/${droidexStats.totalSlots})`, BookOpenCheck],
              ['fusion', 'Fusion Terminal', FlaskConical],
              ['scanner', 'Live Scanner', Radar],
            ] as Array<[DeckTab, string, React.ElementType]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => onTabChange(id)}
              className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-bold transition ${
                activeTab === id
                  ? 'border-cyan-400 text-cyan-200 bg-cyan-500/10'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-400 whitespace-nowrap">
          <span>
            Credits: <strong className="text-amber-200">{state.telemetry.creditsText}</strong>
          </span>
          <span>
            Chips: <strong className="text-orange-200">{state.telemetry.upgradeChipsText}</strong>
          </span>
          <span>
            Nova: <strong className="text-purple-200">{state.telemetry.novaCrystalsText}</strong>
          </span>
          <span>
            Kyber: <strong className="text-emerald-200">{state.telemetry.kyberCrystalsText}</strong>
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="hud-scroll flex-1 overflow-y-auto p-4">
        {activeTab === 'inventory' && (
          <div className="grid grid-cols-12 gap-4">
            {/* Left 8 cols: Quick Add + Base Catalog */}
            <div className="col-span-8 space-y-3">
              {/* Quick Add Card */}
              <div className="rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-cyan-200">
                    Add Droid to Base Catalog
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={onLoadDemo}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Load Sample RB9 Base
                    </button>
                    <button
                      onClick={onClearInventory}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      Clear Base
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={addSearch}
                    onChange={(e) => {
                      setAddSearch(e.target.value);
                      const first = ALL_DROIDS.find((d) =>
                        d.name.includes(e.target.value.trim().toUpperCase())
                      );
                      if (first) setSelectedDroidId(first.id);
                    }}
                    placeholder="Filter droid name..."
                    className="col-span-3 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <select
                    value={selectedDroidId}
                    onChange={(e) => setSelectedDroidId(e.target.value)}
                    className="col-span-3 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-100 outline-none focus:border-cyan-400"
                  >
                    {filteredDropdownDroids.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.rarity})
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedVariant}
                    onChange={(e) => setSelectedVariant(e.target.value as VariantId)}
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-100 outline-none focus:border-cyan-400"
                  >
                    {VARIANT_ORDER.map((v) => (
                      <option key={v} value={v}>
                        {VARIANT_STYLES[v].label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedLocation}
                    onChange={(e) => setSelectedLocation(e.target.value as DroidLocation)}
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-400"
                  >
                    <option value="work">Work Slot</option>
                    <option value="lounge">Lounge</option>
                    <option value="companion">Companion</option>
                    <option value="storage">Storage</option>
                  </select>
                  <button
                    onClick={() => onAddDroid(selectedDroidId, selectedVariant, selectedLocation)}
                    className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-3 py-1.5 text-xs font-bold text-cyan-100 hover:bg-cyan-500/40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>

              {/* Filter & Sell-All Bar */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['all', `All (${state.inventory.length})`],
                      ['sell', `Safe to Sell (${safeToSell.length})`],
                      ['upgrade', 'Need Upgrade'],
                      ['keep', 'Protected / Needed'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setInvFilter(id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        invFilter === id
                          ? id === 'sell'
                            ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                            : 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/50'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {safeToSell.length > 0 && (
                  <button
                    onClick={() => onSellAllSafe(safeToSell.map((i) => i.uid))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1 text-xs font-bold text-emerald-200 hover:bg-emerald-500/35"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear {safeToSell.length} Safe-to-Sell (+{safeSellChips} chips)
                  </button>
                )}
              </div>

              {/* Inventory Table */}
              <div className="space-y-2">
                {filteredInventory.map((item) => {
                  const meta = GAME_DATA.droids[item.droidId];
                  const verdict = verdicts[item.uid];
                  const nextVar = getNextVariant(item.variant);
                  const incomeVal = meta?.income?.[item.variant];
                  const incomeLabel =
                    typeof incomeVal === 'number'
                      ? `${formatCompactNumber(incomeVal)}/s`
                      : incomeVal && typeof incomeVal === 'object' && 'pct' in incomeVal
                      ? `+${incomeVal.pct}%`
                      : '—';

                  return (
                    <div
                      key={item.uid}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                        verdict?.kind === 'SAFE_TO_SELL'
                          ? 'border-emerald-500/40 bg-emerald-950/20'
                          : verdict?.kind === 'KEEP_UPGRADE'
                          ? 'border-amber-500/35 bg-amber-950/15'
                          : 'border-slate-800 bg-slate-900/75'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-100">{item.droidId}</span>
                          {meta && <RarityBadge rarity={meta.rarity} />}
                          <select
                            value={item.variant}
                            onChange={(e) => onUpdateVariant(item.uid, e.target.value as VariantId)}
                            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] font-bold text-cyan-200 outline-none"
                          >
                            {VARIANT_ORDER.map((v) => (
                              <option key={v} value={v}>
                                {VARIANT_STYLES[v].label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={item.location}
                            onChange={(e) =>
                              onUpdateLocation(item.uid, e.target.value as DroidLocation)
                            }
                            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300 outline-none"
                          >
                            <option value="work">Work</option>
                            <option value="lounge">Lounge</option>
                            <option value="companion">Companion</option>
                            <option value="storage">Storage</option>
                          </select>
                          <span className="text-[11px] text-slate-400">{incomeLabel}</span>
                        </div>
                        {verdict && (
                          <div className="mt-1.5 flex items-center gap-2">
                            <VerdictBadge verdict={verdict} />
                            <span className="text-[11px] text-slate-400">{verdict.detail}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {nextVar && (
                          <button
                            onClick={() => onUpgradeDroid(item.uid)}
                            title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/30"
                          >
                            <ArrowUpCircle className="h-3.5 w-3.5" />
                            {VARIANT_STYLES[nextVar].short}
                          </button>
                        )}
                        <button
                          onClick={() => onRemoveDroid(item.uid)}
                          title="Sold / Remove"
                          className="rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-200"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right 4 cols: Advisor Settings + Next RB + Upcoming Shopping List */}
            <div className="col-span-4 space-y-3">
              {/* Next Rebirth Card */}
              {nextRb.step && (
                <div className="rounded-xl border border-cyan-500/30 bg-slate-950/80 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                      Next Target: RB {nextRb.step.to}
                    </span>
                    <span className="text-xs font-bold text-amber-300">{nextRb.step.credits} cr</span>
                  </div>
                  <div className="space-y-1.5">
                    {nextRb.slots.map((slot) => (
                      <div
                        key={slot.droid}
                        className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-100">{slot.droid}</span>
                          <VariantBadge variant={slot.requiredTier} compact />
                        </div>
                        <span
                          className={`text-[10px] font-bold ${
                            slot.status === 'MET'
                              ? 'text-emerald-300'
                              : slot.status === 'UPGRADE_OWNED'
                              ? 'text-amber-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {slot.status === 'MET'
                            ? 'READY'
                            : slot.status === 'UPGRADE_OWNED'
                            ? `UPGRADE (${VARIANT_STYLES[slot.matchedOwned!.variant].short})`
                            : 'MISSING'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Safety Rules Card */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-200">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  Sell Advisor Protection
                </div>
                <div className="text-[11px] text-slate-400">
                  Automatically holds any droid needed at a <strong>higher rarity/variant</strong> later in your selected Rebirth Path ({state.cycleId}), plus fusion ingredients.
                </div>
                <div className="space-y-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Future Rebirth Lookahead
                    </label>
                    <select
                      value={state.advisorOptions.lookaheadScope}
                      onChange={(e) =>
                        onUpdateAdvisorOptions({
                          lookaheadScope: e.target.value as AdvisorOptions['lookaheadScope'],
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-100"
                    >
                      <option value="all">All Remaining Rebirths (to RB 50)</option>
                      <option value="target">Up to Target Rebirth (Goal RB)</option>
                      <option value="next10">Next 10 Rebirths</option>
                      <option value="next5">Next 5 Rebirths</option>
                    </select>
                  </div>

                  {state.advisorOptions.lookaheadScope === 'target' && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-500/30 bg-cyan-950/20 px-2.5 py-1.5">
                      <span className="text-[11px] font-bold text-cyan-200">Goal RB:</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() =>
                            onUpdateAdvisorOptions({
                              targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                            })
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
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
                          className="w-11 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-center text-xs font-bold text-amber-300 outline-none"
                        />
                        <button
                          onClick={() =>
                            onUpdateAdvisorOptions({
                              targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                            })
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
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
                        className="rounded border border-purple-400/40 bg-purple-500/20 px-2 py-0.5 text-[10px] font-bold text-purple-200 hover:bg-purple-500/35"
                      >
                        Use SRB Req (RB {state.superRebirth.requiredRebirthRank})
                      </button>
                    </div>
                  )}
                </div>
                {(
                  [
                    ['protectCompanions', 'Protect equipped Companions'],
                    ['protectIconics', 'Protect Iconic droids'],
                    ['protectScourge', 'Protect Scourge variants'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={state.advisorOptions[key]}
                      onChange={(e) => onUpdateAdvisorOptions({ [key]: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>
                ))}
              </div>

              {/* Upcoming Highest-Variant Shopping List */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-200">
                  Upcoming Path Needs ({upcomingNeeds.filter((n) => n.status !== 'READY').length})
                </div>
                <div className="hud-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {upcomingNeeds
                    .filter((n) => n.status !== 'READY')
                    .slice(0, 25)
                    .map((need) => (
                      <div
                        key={need.droidId}
                        className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-100">{need.droidId}</div>
                          <div className="text-[10px] text-slate-400">
                            RB {need.firstNeededRb}
                            {need.rebirthsNeededIn.length > 1
                              ? ` (+${need.rebirthsNeededIn.length - 1} more)`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <VariantBadge variant={need.maxRequiredVariant} compact />
                          <button
                            onClick={() => onAddDroid(need.droidId, need.maxRequiredVariant, 'work')}
                            className="rounded bg-cyan-500/20 p-1 text-cyan-300 hover:bg-cyan-500/35"
                            title="Add to base"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'rebirths' && (
          <div className="space-y-3">
            {/* Super Rebirth Console */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-500/35 bg-purple-950/20 p-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-purple-200">
                    <Sparkles className="h-3.5 w-3.5 text-purple-300" />
                    Super Rebirth Console
                  </span>
                  <div className="flex items-center gap-1 rounded-lg border border-purple-400/35 bg-slate-950/80 px-1.5 py-0.5">
                    <button
                      onClick={() =>
                        onUpdateSuperRebirth({
                          superRebirthRank: Math.max(0, state.superRebirth.superRebirthRank - 1),
                        })
                      }
                      className="rounded px-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
                    >
                      -
                    </button>
                    <span className="px-1 text-xs font-bold text-purple-200">
                      SRB {state.superRebirth.superRebirthRank}
                    </span>
                    <button
                      onClick={() =>
                        onUpdateSuperRebirth({
                          superRebirthRank: state.superRebirth.superRebirthRank + 1,
                        })
                      }
                      className="rounded px-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
                    >
                      +
                    </button>
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                      superRbRankMet && superRbDroidMet
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {superRbRankMet && superRbDroidMet ? 'SUPER REBIRTH READY' : 'IN PROGRESS'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[11px] font-semibold text-slate-400">Requirements:</span>
                  <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1">
                    <span className="text-[11px] text-slate-400">RB</span>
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
                      className="w-10 bg-transparent text-xs font-bold text-slate-100 outline-none"
                    />
                    <span
                      className={`text-[10px] font-bold ${
                        superRbRankMet ? 'text-emerald-300' : 'text-rose-300'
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
                    className="rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs font-semibold text-slate-100"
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
                    className="rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs font-semibold text-slate-100"
                  >
                    <option value="">Any Rarity</option>
                    {GAME_DATA.rarities.map((r) => (
                      <option key={r} value={r}>
                        {RARITY_STYLES[r].label}
                      </option>
                    ))}
                  </select>

                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                      superRbDroidMet
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {superRbDroidMet ? 'Droid Ready' : 'Droid Needed'}
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1">
                {!confirmSuperReset ? (
                  <button
                    onClick={() => setConfirmSuperReset(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-400/50 bg-purple-500/20 px-3 py-1.5 text-xs font-bold text-purple-100 transition hover:bg-purple-500/35"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Complete Super Rebirth
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        onPerformSuperRebirth();
                        setConfirmSuperReset(false);
                      }}
                      className="rounded-lg border border-emerald-400/60 bg-emerald-500/25 px-3 py-1.5 text-xs font-bold text-emerald-100 hover:bg-emerald-500/40"
                    >
                      Confirm Reset?
                    </button>
                    <button
                      onClick={() => setConfirmSuperReset(false)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <span className="text-[10px] text-slate-400">
                  {'Resets Base Droids & RB \u2192 0 \u2022 Keeps Droidex, Scourgedex & Iconic Unlocks'}
                </span>
              </div>
            </div>

            {/* Path Selector Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/25 bg-slate-950/80 p-3">
              <div className="flex items-center gap-2">
                {GAME_DATA.cycles.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => onChangeCycle(c.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                      state.cycleId === c.id
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {c.id}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={rbSearch}
                  onChange={(e) => setRbSearch(e.target.value)}
                  placeholder="Search droid or RB #..."
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                />
                <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyRemainingRb}
                    onChange={(e) => setOnlyRemainingRb(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Hide completed (&le; RB {state.currentRebirth})
                </label>
              </div>
            </div>

            <div className="text-xs text-slate-400 px-1">{currentCycle.subtitle}</div>

            <div className="space-y-2">
              {currentCycle.steps
                .filter((s) => {
                  if (onlyRemainingRb && s.to <= state.currentRebirth) return false;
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
                  return (
                    <div
                      key={step.to}
                      className={`grid grid-cols-12 items-center gap-3 rounded-xl border px-3.5 py-2.5 ${
                        isNext
                          ? 'border-cyan-400/70 bg-cyan-950/25 shadow-[0_0_20px_rgba(6,182,212,0.12)]'
                          : isDone
                          ? 'border-slate-800/60 bg-slate-950/40 opacity-60'
                          : 'border-slate-800 bg-slate-900/70'
                      }`}
                    >
                      <div className="col-span-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-extrabold text-amber-300">RB {step.to}</span>
                          {isNext && (
                            <span className="rounded bg-cyan-500/25 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200">
                              NEXT
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-300">{step.credits} cr</div>
                      </div>

                      <div className="col-span-7 grid grid-cols-3 gap-2">
                        {step.reqs.map((req) => {
                          const reqRank = VARIANT_RANK[req.tier] ?? 1;
                          const owned = state.inventory
                            .filter((i) => i.droidId === req.droid)
                            .sort((a, b) => VARIANT_RANK[b.variant] - VARIANT_RANK[a.variant])[0];
                          const met = owned && VARIANT_RANK[owned.variant] >= reqRank;
                          return (
                            <div
                              key={req.droid}
                              className={`flex items-center justify-between gap-1 rounded-lg border px-2 py-1.5 ${
                                met
                                  ? 'border-emerald-400/50 bg-emerald-500/10'
                                  : owned
                                  ? 'border-amber-400/50 bg-amber-500/10'
                                  : 'border-slate-800 bg-slate-950/70'
                              }`}
                            >
                              <span className="truncate text-[11px] font-bold text-slate-100">
                                {req.droid}
                              </span>
                              <VariantBadge variant={req.tier} compact />
                            </div>
                          );
                        })}
                      </div>

                      <div className="col-span-3 flex items-center justify-end gap-2 text-right">
                        <div className="text-[11px]">
                          {step.unlocks && <div className="font-bold text-cyan-200">{step.unlocks}</div>}
                          {step.nova && <div className="text-emerald-300">+{step.nova} Nova</div>}
                        </div>
                        <button
                          onClick={() => onChangeRebirth(step.to)}
                          className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:bg-slate-700"
                        >
                          Set RB
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {activeTab === 'droidex' && (
          <div className="space-y-3">
            {/* Rarity & Variant & Search Controls */}
            <div className="rounded-xl border border-cyan-500/25 bg-slate-950/80 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => setDexRarity('ALL')}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                      dexRarity === 'ALL'
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-slate-800 bg-slate-900 text-slate-400'
                    }`}
                  >
                    All Rarities
                  </button>
                  {GAME_DATA.rarities.map((r) => (
                    <button
                      key={r}
                      onClick={() => setDexRarity(r)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                        dexRarity === r
                          ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {RARITY_STYLES[r].label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dexSearch}
                    onChange={(e) => setDexSearch(e.target.value)}
                    placeholder="Search droid..."
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <select
                    value={dexTypeFilter}
                    onChange={(e) => setDexTypeFilter(e.target.value as DroidTypeId | 'ALL')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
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

              {/* Variant Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
                    Variant Selector:
                  </span>
                  <button
                    onClick={() => setDexVariantFilter('ALL')}
                    className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                      dexVariantFilter === 'ALL'
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-slate-800 bg-slate-900 text-slate-400'
                    }`}
                  >
                    All Variants
                  </button>
                  {VARIANT_ORDER.map((v) => (
                    <button
                      key={v}
                      onClick={() => setDexVariantFilter(v)}
                      className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                        dexVariantFilter === v
                          ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {VARIANT_STYLES[v].label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['all', 'Show All'],
                      ['missing', 'Missing Only'],
                      ['scourge', `Scourgedex (${droidexStats.scourgeCount}/${droidexStats.scourgeTotal})`],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      onClick={() => setDexMode(m)}
                      className={`rounded px-2 py-1 text-[11px] font-bold ${
                        dexMode === m
                          ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                          : 'bg-slate-900 text-slate-400 border border-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Checklist Grid */}
            <div className="space-y-1.5">
              {filteredDexDroids.map((d) => {
                const collected = state.droidex[d.id] ?? [];
                const hasScourge = state.scourgedex.includes(d.id);
                const visibleVariants =
                  dexVariantFilter === 'ALL' ? VARIANT_ORDER : [dexVariantFilter];

                return (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-[220px]">
                      <span className="text-xs font-extrabold text-slate-100">{d.name}</span>
                      <RarityBadge rarity={d.rarity} compact />
                      <span className="text-[10px] text-slate-400">{d.type}</span>
                      {d.acquisition === 'fusion' && (
                        <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[9px] font-bold text-fuchsia-300">
                          FUSION
                        </span>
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
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold transition ${
                              active
                                ? `${VARIANT_STYLES[v].badgeBg} ${VARIANT_STYLES[v].border} ${VARIANT_STYLES[v].text}`
                                : 'border-slate-800 bg-slate-950/70 text-slate-500 hover:border-slate-600 hover:text-slate-300'
                            }`}
                          >
                            {active && <Check className="h-2.5 w-2.5" />}
                            {VARIANT_STYLES[v].short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'fusion' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-fuchsia-500/30 bg-slate-950/80 p-3">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-fuchsia-200">
                  Droid Fusion Terminal ({Object.keys(GAME_DATA.fusionRecipes).length} Recipes)
                </h2>
                <p className="text-[11px] text-slate-400">
                  Lowest-variant rule: fused output inherits the lowest variant among its 3 ingredients.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Target Variant:</span>
                <select
                  value={fusionTargetVariant}
                  onChange={(e) => setFusionTargetVariant(e.target.value as VariantId)}
                  className="rounded-lg border border-fuchsia-400/40 bg-slate-900 px-2.5 py-1 text-xs font-bold text-fuchsia-200"
                >
                  {UPGRADEABLE_VARIANTS.map((v) => (
                    <option key={v} value={v}>
                      {VARIANT_STYLES[v].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {Object.entries(GAME_DATA.fusionRecipes).map(([resultId, ingredients]) => {
                const meta = GAME_DATA.droids[resultId];
                const shortcut = GAME_DATA.fusionShortcuts[resultId];
                const targetRank = VARIANT_RANK[fusionTargetVariant];

                // Count available copies matching >= targetRank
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
                    className={`rounded-xl border p-3 ${
                      allReady
                        ? 'border-emerald-400/50 bg-emerald-950/15'
                        : 'border-slate-800 bg-slate-900/75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-100">{resultId}</span>
                        {meta && <RarityBadge rarity={meta.rarity} compact />}
                        <VariantBadge variant={fusionTargetVariant} compact />
                      </div>
                      <div className="text-xs font-bold text-amber-300">
                        {typeof income === 'number' ? `${formatCompactNumber(income)}/s` : ''}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {ingStatus.map((s, idx) => (
                        <div
                          key={`${s.ing}-${idx}`}
                          className={`rounded-lg border px-2 py-1 text-[11px] ${
                            s.met
                              ? 'border-emerald-400/45 bg-emerald-500/10 text-emerald-200'
                              : s.ownedVariant
                              ? 'border-amber-400/45 bg-amber-500/10 text-amber-200'
                              : 'border-slate-800 bg-slate-950/70 text-slate-400'
                          }`}
                        >
                          <div className="truncate font-bold">{s.ing}</div>
                          <div className="text-[9px]">
                            {s.met
                              ? `OWN ${VARIANT_STYLES[s.ownedVariant!].short}`
                              : s.ownedVariant
                              ? `NEED ${VARIANT_STYLES[fusionTargetVariant].short} (have ${VARIANT_STYLES[s.ownedVariant].short})`
                              : 'MISSING'}
                          </div>
                        </div>
                      ))}
                    </div>

                    {shortcut && (
                      <div className="mt-2 flex items-center gap-1 text-[10px] font-semibold text-cyan-300">
                        <Sparkles className="h-3 w-3" />
                        Rebirth Shortcut: covers {shortcut.join(', ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'scanner' && (
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-5 space-y-3">
              <div className="rounded-xl border border-cyan-500/30 bg-slate-950/80 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-cyan-200">
                    Windows Live Screen Watcher
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                      window.droidHud?.isElectron
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {window.droidHud?.isElectron ? 'Electron Native OCR Ready' : 'Browser Preview Mode'}
                  </span>
                </div>

                <p className="text-[11px] text-slate-400">
                  Uses native Windows Graphics Capture & WinRT OCR externally over borderless Fortnite — reads Droid Cards, Upgrades, Rebirth & Super Rebirth screens with zero game memory hooks.
                </p>

                <div className="flex items-center gap-2">
                  <button
                    onClick={onScanNow}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-3 py-2 text-xs font-bold text-cyan-100 hover:bg-cyan-500/40"
                  >
                    <ScanSearch className="h-4 w-4" />
                    Scan Screen Now (F9)
                  </button>
                  <button
                    onClick={onTestScreenshot}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/30"
                  >
                    <FileImage className="h-4 w-4" />
                    Test on Screenshot
                  </button>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Monitor</span>
                    <select
                      value={state.selectedMonitor}
                      onChange={(e) =>
                        onSetScannerConfig({ selectedMonitor: Number(e.target.value) })
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                    >
                      {(monitors.length > 0
                        ? monitors
                        : [{ index: -1, label: 'Auto (Follow HUD Window)' }]
                      ).map((m) => (
                        <option key={m.index} value={m.index}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Poll Interval</span>
                    <select
                      value={state.scanIntervalMs}
                      onChange={(e) =>
                        onSetScannerConfig({ scanIntervalMs: Number(e.target.value) })
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                    >
                      <option value={300}>Turbo (0.3s)</option>
                      <option value={500}>Fast (0.5s)</option>
                      <option value={800}>Balanced (0.8s)</option>
                      <option value={1500}>Eco (1.5s)</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">
                      Overlay Opacity ({Math.round(state.overlayOpacity * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={1}
                      step={0.02}
                      value={state.overlayOpacity}
                      onChange={(e) =>
                        onSetScannerConfig({ overlayOpacity: Number(e.target.value) })
                      }
                      className="w-32 accent-cyan-400"
                    />
                  </div>

                  <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>Auto-add when opening a Droid Card</span>
                    <input
                      type="checkbox"
                      checked={state.autoApplyCardAdds}
                      onChange={(e) =>
                        onSetScannerConfig({ autoApplyCardAdds: e.target.checked })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>

                  <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>Auto-promote on Upgrade confirmation</span>
                    <input
                      type="checkbox"
                      checked={state.autoApplyUpgrades}
                      onChange={(e) =>
                        onSetScannerConfig({ autoApplyUpgrades: e.target.checked })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>

                  <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>Auto-sync Path, Rebirth & Super Rebirth screens</span>
                    <input
                      type="checkbox"
                      checked={state.autoSyncRebirthScreen}
                      onChange={(e) =>
                        onSetScannerConfig({ autoSyncRebirthScreen: e.target.checked })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 text-xs space-y-1.5">
                <div className="font-bold text-slate-200 uppercase tracking-wider">Global Hotkeys</div>
                <div className="flex justify-between text-slate-400">
                  <span>Lock / Click-Through Overlay</span>
                  <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-cyan-300">F8</kbd>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Force Instant Screen Scan</span>
                  <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-cyan-300">F9</kbd>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Toggle Compact HUD / Full Deck</span>
                  <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-cyan-300">F10</kbd>
                </div>
              </div>
            </div>

            <div className="col-span-7 rounded-xl border border-slate-800 bg-slate-950/80 p-3 flex flex-col">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Live OCR Detection Log
                </span>
                <span className="text-[11px] text-slate-400">
                  {state.detectionLog.length} recent events
                </span>
              </div>
              <div className="hud-scroll flex-1 max-h-[460px] overflow-y-auto space-y-1.5">
                {state.detectionLog.length === 0 ? (
                  <div className="flex h-48 flex-col items-center justify-center text-xs text-slate-500">
                    <Cpu className="h-6 w-6 mb-2 opacity-60" />
                    <p>No detections yet. Press F9 or click "Test on Screenshot".</p>
                  </div>
                ) : (
                  state.detectionLog.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-cyan-200">{ev.summary}</span>
                        <span className="text-[10px] text-slate-500">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      {ev.rawLines && ev.rawLines.length > 0 && (
                        <div className="mt-0.5 truncate text-[10px] font-mono text-slate-400">
                          {ev.rawLines.join(' | ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
