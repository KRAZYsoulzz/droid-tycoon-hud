import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  GAME_DATA,
  RARITY_STYLES,
  VARIANT_ORDER,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatChipCost,
  formatCompactNumber,
  getNextVariant,
} from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type {
  AdvisorOptions,
  DroidLocation,
  OwnedDroid,
  RebirthSlotStatus,
  RebirthStep,
  SellVerdict,
  UpcomingNeed,
  VariantId,
} from '../../types/game';
import { RarityBadge, ToggleSwitch, VariantBadge, VerdictBadge } from '../Badges';

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

function getPrevVariant(v: VariantId): VariantId | null {
  const idx = VARIANT_ORDER.indexOf(v);
  if (idx <= 0) return null;
  return VARIANT_ORDER[idx - 1];
}

interface OverviewWorkspaceProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  nextRb: {
    step: RebirthStep | null;
    slots: RebirthSlotStatus[];
    metCount: number;
  };
  remainingNeeds: UpcomingNeed[];
  safeToSell: OwnedDroid[];
  safeSellChips: number;
  onCompleteRebirth: (nextRb: number) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId) => void;
  onAddDroid: (droidId: string, variant: VariantId, location: DroidLocation) => void;
  onUpdateVariant: (uid: string, variant: VariantId) => void;
  onUpdateLocation: (uid: string, location: DroidLocation) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onLoadDemo: () => void;
  onClearInventory: () => void;
}

export const OverviewWorkspace: React.FC<OverviewWorkspaceProps> = ({
  state,
  verdicts,
  nextRb,
  remainingNeeds,
  safeToSell,
  safeSellChips: _safeSellChips,
  onCompleteRebirth,
  onFulfillRebirthReq,
  onAddDroid,
  onUpdateVariant,
  onUpdateLocation,
  onUpgradeDroid,
  onRemoveDroid,
  onSellAllSafe,
  onUpdateAdvisorOptions,
  onLoadDemo,
  onClearInventory,
}) => {
  const [quickQuery, setQuickQuery] = useState('');
  const [selectedDroidId, setSelectedDroidId] = useState<string>('GONK');
  const [selectedVariant, setSelectedVariant] = useState<VariantId>('BASE');
  const [selectedLocation, setSelectedLocation] = useState<DroidLocation>('work');

  const [invFilter, setInvFilter] = useState<'all' | 'sell' | 'upgrade' | 'keep'>('all');
  const [invQuery, setInvQuery] = useState('');
  const [invSort, setInvSort] = useState<'recent' | 'sell_first' | 'tier_desc' | 'income_desc' | 'name_asc'>(
    'sell_first'
  );
  const [invView, setInvView] = useState<'table' | 'grid'>('table');

  const upgradeNeededCount = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind === 'KEEP_UPGRADE').length,
    [state.inventory, verdicts]
  );

  const protectedCount = useMemo(
    () => state.inventory.filter((i) => verdicts[i.uid]?.kind !== 'SAFE_TO_SELL').length,
    [state.inventory, verdicts]
  );

  const mostRecentScanned = useMemo(() => {
    if (state.inventory.length === 0) return null;
    const sorted = [...state.inventory].sort((a, b) => b.updatedAt - a.updatedAt);
    return sorted[0];
  }, [state.inventory]);

  const superRbRankMet = state.currentRebirth >= state.superRebirth.requiredRebirthRank;
  const superRbDroidMet = useMemo(() => {
    if (!state.superRebirth.requiredVariant || !state.superRebirth.requiredRarity) return false;
    const reqRank = VARIANT_RANK[state.superRebirth.requiredVariant] ?? 1;
    return state.inventory.some(
      (item) =>
        GAME_DATA.droids[item.droidId]?.rarity === state.superRebirth.requiredRarity &&
        (VARIANT_RANK[item.variant] ?? 1) >= reqRank
    );
  }, [state.inventory, state.superRebirth.requiredRarity, state.superRebirth.requiredVariant]);

  const quickMatchDroids = useMemo(() => {
    const q = quickQuery.trim().toUpperCase();
    if (!q) return ALL_DROIDS;
    return ALL_DROIDS.filter((d) => d.name.includes(q));
  }, [quickQuery]);

  const quickTargetId =
    quickQuery.trim() && quickMatchDroids.length > 0 ? quickMatchDroids[0].id : selectedDroidId;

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

    const getIncome = (droidId: string, variant: VariantId): number => {
      const val = GAME_DATA.droids[droidId]?.income?.[variant];
      return typeof val === 'number' ? val : 0;
    };

    return [...filtered].sort((a, b) => {
      if (invSort === 'sell_first') {
        const rank = (uid: string) => {
          const k = verdicts[uid]?.kind;
          if (k === 'SAFE_TO_SELL') return 0;
          if (k === 'KEEP_UPGRADE') return 1;
          return 2;
        };
        const diff = rank(a.uid) - rank(b.uid);
        if (diff !== 0) return diff;
        return (verdicts[b.uid]?.estimatedChips ?? 0) - (verdicts[a.uid]?.estimatedChips ?? 0);
      }
      if (invSort === 'tier_desc') {
        const diff = (VARIANT_RANK[b.variant] ?? 1) - (VARIANT_RANK[a.variant] ?? 1);
        if (diff !== 0) return diff;
        return a.droidId.localeCompare(b.droidId);
      }
      if (invSort === 'income_desc') {
        return getIncome(b.droidId, b.variant) - getIncome(a.droidId, a.variant);
      }
      return a.droidId.localeCompare(b.droidId);
    });
  }, [invFilter, invQuery, invSort, state.inventory, verdicts]);

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTargetId) return;
    onAddDroid(quickTargetId, selectedVariant, selectedLocation);
    setQuickQuery('');
  };

  const recentVerdict = mostRecentScanned ? verdicts[mostRecentScanned.uid] : null;

  return (
    <div className="grid grid-cols-12 gap-5 items-start">
      {/* LEFT MAIN WORKSPACE (8 cols): Next Rebirth + Quick Add + Base Roster */}
      <div className="col-span-12 xl:col-span-8 space-y-4">
        {/* Next Rebirth Target Board */}
        <section className="carbon-panel flex flex-col justify-between rounded-xl p-4">
          {nextRb.step ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <h2 className="font-display text-base font-bold text-white whitespace-nowrap">
                    Next Rebirth · {nextRb.step.to}
                  </h2>
                  <span
                    className={`font-mono-tabular text-xs font-bold whitespace-nowrap ${
                      nextRb.metCount === nextRb.slots.length ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {nextRb.metCount}/{nextRb.slots.length} ready
                  </span>
                  <span className="font-mono-tabular text-xs text-zinc-500 whitespace-nowrap">
                    · {nextRb.step.credits} cr
                  </span>
                  {nextRb.step.unlocks && (
                    <span className="hidden sm:inline truncate text-xs text-zinc-400">
                      · {nextRb.step.unlocks}
                    </span>
                  )}
                </div>

                {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length ? (
                  <button
                    type="button"
                    onClick={() => onCompleteRebirth(nextRb.step!.to)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-[#090A0D] whitespace-nowrap transition-colors hover:bg-emerald-400"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Complete Rebirth {nextRb.step.to}
                  </button>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-zinc-400 whitespace-nowrap">
                    <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                    <span>SRB {state.superRebirth.superRebirthRank + 1}:</span>
                    <span className={`font-mono-tabular font-semibold ${superRbRankMet ? 'text-emerald-400' : 'text-zinc-200'}`}>
                      RB {state.currentRebirth}/{state.superRebirth.requiredRebirthRank}
                    </span>
                    {state.superRebirth.requiredVariant && state.superRebirth.requiredRarity && (
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <span>·</span>
                        <span className={superRbDroidMet ? 'text-emerald-400' : VARIANT_STYLES[state.superRebirth.requiredVariant].text}>
                          {VARIANT_STYLES[state.superRebirth.requiredVariant].label}
                        </span>
                        <span className={superRbDroidMet ? 'text-emerald-400' : RARITY_STYLES[state.superRebirth.requiredRarity].text}>
                          {RARITY_STYLES[state.superRebirth.requiredRarity].label}
                        </span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {nextRb.slots.map((slot) => {
                  const isMet = slot.status === 'MET';
                  const isUpgrade = slot.status === 'UPGRADE_OWNED';
                  const vStyle = VARIANT_STYLES[slot.requiredTier];
                  const meta = GAME_DATA.droids[slot.droid];
                  const ownedStyle = slot.matchedOwned ? VARIANT_STYLES[slot.matchedOwned.variant] : null;

                  return (
                    <button
                      key={slot.droid}
                      type="button"
                      title={
                        isMet
                          ? 'Click to unmark owned'
                          : isUpgrade && ownedStyle
                          ? `Have ${ownedStyle.label} → Upgrade to ${vStyle.label}${
                              typeof slot.upgradeChipsNeeded === 'number'
                                ? ` (${slot.upgradeChipsNeeded.toLocaleString()} chips)`
                                : ''
                            }`
                          : 'Click to mark owned'
                      }
                      onClick={() => onFulfillRebirthReq(slot.droid, slot.requiredTier)}
                      className={`group relative overflow-hidden rounded-lg border text-left cursor-pointer transition-colors ${
                        isMet
                          ? 'border-emerald-500/35 bg-emerald-500/[0.08] hover:border-emerald-400/55 hover:bg-emerald-500/[0.15]'
                          : isUpgrade
                          ? 'border-amber-400/40 bg-amber-500/[0.07] hover:bg-amber-500/[0.13]'
                          : 'border-white/[0.09] bg-[#161A23] hover:border-amber-400/50 hover:bg-[#1B202B]'
                      }`}
                    >
                      <div className={`h-[3px] w-full ${vStyle.bar}`} aria-hidden="true" />
                      <div className="p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <span className="font-display truncate text-[15px] font-bold text-white">
                              {slot.droid}
                            </span>
                            {meta && <RarityBadge rarity={meta.rarity} compact />}
                          </div>
                          {isMet ? (
                            <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : isUpgrade ? (
                            <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          ) : (
                            <Plus className="h-3.5 w-3.5 shrink-0 text-zinc-500 group-hover:text-amber-300" />
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1.5 text-xs">
                          {isUpgrade && ownedStyle ? (
                            <div className="flex w-full items-center justify-between gap-1.5 min-w-0">
                              <div className="flex items-center gap-1 min-w-0 truncate">
                                <span className={`text-[11px] font-semibold ${ownedStyle.text}`}>
                                  {ownedStyle.label}
                                </span>
                                <span className="text-[10px] text-zinc-500" aria-hidden="true">→</span>
                                <VariantBadge variant={slot.requiredTier} compact />
                              </div>
                              {typeof slot.upgradeChipsNeeded === 'number' && (
                                <span
                                  className="font-mono-tabular shrink-0 text-[11px] font-semibold text-sky-300"
                                  title={`${slot.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                                >
                                  {formatChipCost(slot.upgradeChipsNeeded)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <>
                              <VariantBadge variant={slot.requiredTier} compact />
                              <span
                                className={`text-[11px] font-semibold shrink-0 ${
                                  isMet ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {isMet
                                  ? slot.fulfilledViaShortcut
                                    ? `Via ${slot.fulfilledViaShortcut}`
                                    : 'Ready'
                                  : '+ Add'}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between py-4">
              <div>
                <h2 className="font-display text-base font-bold text-emerald-300">
                  Path Complete · RB 50 Reached
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  All 50 steps on {state.cycleId} are done. Ready for Super Rebirth!
                </p>
              </div>
            </div>
          )}
        </section>

          {/* Quick-Add Strip */}
          <section className="carbon-panel rounded-xl p-3.5 space-y-2.5">
            <form onSubmit={handleQuickAddSubmit} className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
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
                  placeholder="Add droid (GONK, R9, IG)..."
                  className="w-full rounded-lg border border-white/[0.10] bg-[#090A0D] py-1.5 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
                />
              </div>

              <select
                value={selectedDroidId}
                onChange={(e) => setSelectedDroidId(e.target.value)}
                aria-label="Choose Droid"
                className="w-36 rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs font-medium text-zinc-100 outline-none focus:border-amber-400/70"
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
                className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-amber-400/70"
              >
                <option value="work">Work</option>
                <option value="lounge">Lounge</option>
                <option value="companion">Companion</option>
                <option value="storage">Storage</option>
              </select>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-[#090A0D] whitespace-nowrap transition-colors hover:bg-amber-400"
              >
                <Plus className="h-3.5 w-3.5" />
                {quickQuery.trim() ? quickTargetId : 'Add'}
              </button>
            </form>

            {quickQuery.trim() && quickMatchDroids.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {quickMatchDroids.slice(0, 7).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      onAddDroid(d.id, selectedVariant, selectedLocation);
                      setQuickQuery('');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-[#191D26] px-2 py-0.5 text-xs font-semibold text-white transition-colors hover:bg-amber-500 hover:text-[#090A0D]"
                  >
                    <Plus className="h-3 w-3" />
                    {d.name}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1">
                {VARIANT_ORDER.map((v) => {
                  const active = selectedVariant === v;
                  const st = VARIANT_STYLES[v];
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setSelectedVariant(v)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-white/[0.13] text-white'
                          : 'text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200'
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-[2px] ${st.swatch}`} aria-hidden="true" />
                      {st.short}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2.5 text-[11px]">
                <button
                  type="button"
                  onClick={onLoadDemo}
                  className="inline-flex items-center gap-1 font-medium text-zinc-400 transition-colors hover:text-white whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  Demo Base
                </button>
                <span className="text-zinc-700" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onClearInventory}
                  className="font-medium text-rose-400 transition-colors hover:text-rose-300 whitespace-nowrap"
                >
                  Clear All
                </button>
              </div>
            </div>
          </section>

          {/* Base Roster Container */}
          <section className="carbon-panel overflow-hidden rounded-xl">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.075] bg-[#10131A] px-4 py-2.5">
              <div className="flex items-center gap-1 rounded-lg bg-[#090A0D] p-0.5 border border-white/[0.06]">
                {(
                  [
                    ['all', `All ${state.inventory.length}`],
                    ['sell', `Sell ${safeToSell.length}`],
                    ['upgrade', `Upgrade ${upgradeNeededCount}`],
                    ['keep', `Keep ${protectedCount}`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setInvFilter(id)}
                    className={`font-mono-tabular rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      invFilter === id
                        ? id === 'sell'
                          ? 'bg-emerald-500 text-[#090A0D]'
                          : id === 'upgrade'
                          ? 'bg-amber-400 text-[#090A0D]'
                          : 'bg-white/[0.14] text-white'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={invQuery}
                    onChange={(e) => setInvQuery(e.target.value)}
                    placeholder="Filter base..."
                    className="w-36 rounded-lg border border-white/[0.09] bg-[#090A0D] py-1 pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
                  />
                </div>

                <select
                  value={invSort}
                  onChange={(e) => setInvSort(e.target.value as typeof invSort)}
                  aria-label="Sort Base"
                  className="rounded-lg border border-white/[0.09] bg-[#090A0D] px-2.5 py-1 text-xs font-medium text-zinc-200 outline-none focus:border-amber-400/70"
                >
                  <option value="sell_first">Sell First</option>
                  <option value="recent">Recent First</option>
                  <option value="tier_desc">Tier High→Low</option>
                  <option value="income_desc">Income High→Low</option>
                  <option value="name_asc">Name A→Z</option>
                </select>

                <div className="flex items-center rounded-lg border border-white/[0.09] bg-[#090A0D] p-0.5">
                  <button
                    type="button"
                    onClick={() => setInvView('table')}
                    title="Precision Table View"
                    className={`rounded p-1 transition-colors ${
                      invView === 'table' ? 'bg-white/[0.14] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvView('grid')}
                    title="Card Grid View"
                    className={`rounded p-1 transition-colors ${
                      invView === 'grid' ? 'bg-white/[0.14] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {filteredInventory.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <p className="font-display text-sm font-bold text-zinc-300">
                  No droids in view
                </p>
              </div>
            ) : invView === 'table' ? (
              <table className="w-full table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-[25%]" />
                  <col className="w-[23%]" />
                  <col className="w-[30%]" />
                  <col className="w-[15%]" />
                  <col className="w-[7%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-white/[0.075] bg-[#0E1015] text-[11px] font-medium text-zinc-500">
                    <th className="py-2 pl-4 pr-2 font-medium">Droid</th>
                    <th className="px-2 py-2 font-medium">Tier</th>
                    <th className="px-2 py-2 font-medium">Verdict</th>
                    <th className="px-2 py-2 font-medium">Slot</th>
                    <th className="py-2 pl-1 pr-3 text-right font-medium"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.055]">
                  {filteredInventory.map((item) => {
                    const meta = GAME_DATA.droids[item.droidId];
                    const verdict = verdicts[item.uid];
                    const prevVar = getPrevVariant(item.variant);
                    const nextVar = getNextVariant(item.variant);
                    const isSell = verdict?.kind === 'SAFE_TO_SELL';
                    const isUpgrade = verdict?.kind === 'KEEP_UPGRADE';
                    const needsHigher = Boolean(
                      verdict?.targetVariant &&
                        (VARIANT_RANK[verdict.targetVariant] ?? 1) > (VARIANT_RANK[item.variant] ?? 1)
                    );
                    const incomeVal = meta?.income?.[item.variant];
                    const incomeLabel =
                      typeof incomeVal === 'number'
                        ? `${formatCompactNumber(incomeVal)}/s`
                        : incomeVal && typeof incomeVal === 'object' && 'pct' in incomeVal
                        ? `+${incomeVal.pct}%`
                        : null;

                    return (
                      <tr
                        key={item.uid}
                        className={`transition-colors ${
                          isSell
                            ? 'bg-emerald-500/[0.05] hover:bg-emerald-500/[0.09]'
                            : isUpgrade
                            ? 'bg-amber-500/[0.03] hover:bg-amber-500/[0.07]'
                            : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-2 pl-4 pr-2">
                          <div className="font-display truncate text-[13px] font-bold text-white">
                            {item.droidId}
                          </div>
                          {meta && (
                            <div className="flex items-center gap-1.5 truncate text-[11px] text-zinc-500">
                              <RarityBadge rarity={meta.rarity} compact />
                              {incomeLabel && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular text-zinc-400">{incomeLabel}</span>
                                </>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-2">
                          <div className="inline-flex max-w-full items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => prevVar && onUpdateVariant(item.uid, prevVar)}
                              disabled={!prevVar}
                              title="Step down tier"
                              className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-white disabled:opacity-20"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                            </button>
                            <VariantBadge variant={item.variant} compact />
                            <button
                              type="button"
                              onClick={() => nextVar && onUpgradeDroid(item.uid)}
                              disabled={!nextVar}
                              title="Upgrade tier"
                              className="rounded p-0.5 text-zinc-400 hover:bg-amber-500/20 hover:text-amber-300 disabled:opacity-20"
                            >
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>

                        <td className="px-2 py-2">
                          {verdict && <VerdictBadge verdict={verdict} />}
                          {needsHigher && verdict?.targetVariant && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]">
                              <span className="text-zinc-500">Have</span>
                              <span className={`font-semibold ${VARIANT_STYLES[item.variant].text}`}>
                                {VARIANT_STYLES[item.variant].label}
                              </span>
                              <span className="text-zinc-600" aria-hidden="true">→</span>
                              <span className="text-zinc-500">Need</span>
                              <span className={`font-semibold ${VARIANT_STYLES[verdict.targetVariant].text}`}>
                                {VARIANT_STYLES[verdict.targetVariant].label}
                              </span>
                              {typeof verdict.upgradeChipsNeeded === 'number' && (
                                <>
                                  <span className="text-zinc-600" aria-hidden="true">·</span>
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
                        </td>

                        <td className="px-2 py-2">
                          <select
                            value={item.location}
                            onChange={(e) =>
                              onUpdateLocation(item.uid, e.target.value as DroidLocation)
                            }
                            aria-label={`Slot for ${item.droidId}`}
                            className="w-full rounded-md border border-white/[0.08] bg-[#090A0D] px-1.5 py-1 text-[11px] capitalize text-zinc-300 outline-none focus:border-amber-400/60"
                          >
                            <option value="work">Work</option>
                            <option value="lounge">Lounge</option>
                            <option value="companion">Comp</option>
                            <option value="storage">Store</option>
                          </select>
                        </td>

                        <td className="py-2 pl-1 pr-3 text-right">
                          <button
                            type="button"
                            onClick={() => onRemoveDroid(item.uid)}
                            title={isSell ? 'Mark sold & remove' : 'Remove from base'}
                            className={`inline-flex items-center justify-center rounded-md p-1.5 transition-colors ${
                              isSell
                                ? 'bg-emerald-500/18 text-emerald-300 hover:bg-emerald-500/30'
                                : 'text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300'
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
            ) : (
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                {filteredInventory.map((item) => {
                  const meta = GAME_DATA.droids[item.droidId];
                  const verdict = verdicts[item.uid];
                  const nextVar = getNextVariant(item.variant);
                  const vStyle = VARIANT_STYLES[item.variant];
                  const isSell = verdict?.kind === 'SAFE_TO_SELL';
                  const needsHigher = Boolean(
                    verdict?.targetVariant &&
                      (VARIANT_RANK[verdict.targetVariant] ?? 1) > (VARIANT_RANK[item.variant] ?? 1)
                  );

                  return (
                    <div
                      key={item.uid}
                      className={`carbon-card overflow-hidden rounded-lg ${
                        isSell ? 'border-emerald-500/35 bg-emerald-500/[0.06]' : ''
                      }`}
                    >
                      <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />
                      <div className="p-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-display truncate text-sm font-bold text-white">
                                {item.droidId}
                              </span>
                              <VariantBadge variant={item.variant} compact />
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                              {meta && <RarityBadge rarity={meta.rarity} compact />}
                              <span aria-hidden="true">·</span>
                              <span className="capitalize">{item.location}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {nextVar && (
                              <button
                                type="button"
                                onClick={() => onUpgradeDroid(item.uid)}
                                title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                                className="rounded-md p-1.5 text-zinc-400 hover:bg-amber-500/20 hover:text-amber-300"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onRemoveDroid(item.uid)}
                              title={isSell ? 'Mark sold' : 'Remove'}
                              className={`rounded-md p-1.5 ${
                                isSell
                                  ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35'
                                  : 'text-zinc-500 hover:bg-rose-500/18 hover:text-rose-300'
                              }`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {verdict && (
                          <div className="border-t border-white/[0.06] pt-2 space-y-1">
                            <VerdictBadge verdict={verdict} />
                            {needsHigher && verdict.targetVariant && (
                              <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]">
                                <span className="text-zinc-500">Have</span>
                                <span className={`font-semibold ${vStyle.text}`}>{vStyle.label}</span>
                                <span className="text-zinc-600" aria-hidden="true">→</span>
                                <span className="text-zinc-500">Need</span>
                                <span className={`font-semibold ${VARIANT_STYLES[verdict.targetVariant].text}`}>
                                  {VARIANT_STYLES[verdict.targetVariant].label}
                                </span>
                                {typeof verdict.upgradeChipsNeeded === 'number' && (
                                  <>
                                    <span className="text-zinc-600" aria-hidden="true">·</span>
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
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT STICKY RAIL: Compact Safe-to-Sell Bar + Needed Queue + Sell Guard Rules */}
        <div className="col-span-12 xl:col-span-4 space-y-4">
          {/* Compact Safe-to-Sell & Last Activity Strip */}
          <section className="carbon-panel rounded-xl px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-medium text-zinc-400">Safe to Sell</span>
                <span
                  className={`font-mono-tabular text-lg font-bold leading-none ${
                    safeToSell.length > 0 ? 'text-emerald-400' : 'text-zinc-500'
                  }`}
                >
                  {safeToSell.length}
                </span>
              </div>

              {safeToSell.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onSellAllSafe(safeToSell.map((i) => i.uid))}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-[#090A0D] whitespace-nowrap transition-colors hover:bg-emerald-400"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear Sold
                </button>
              ) : (
                <span className="text-[11px] text-zinc-500">None</span>
              )}
            </div>

            {mostRecentScanned && recentVerdict && (
              <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] text-zinc-500 shrink-0">Latest:</span>
                  <span className="font-display truncate text-xs font-bold text-white">
                    {mostRecentScanned.droidId}
                  </span>
                  <VariantBadge variant={mostRecentScanned.variant} compact />
                </div>
                <VerdictBadge verdict={recentVerdict} compact />
              </div>
            )}
          </section>

          {/* Upcoming Path Needs */}
          <section className="carbon-panel overflow-hidden rounded-xl">
            <div className="flex items-baseline justify-between border-b border-white/[0.075] bg-[#10131A] px-4 py-2.5">
              <h2 className="font-display text-sm font-bold text-white">Upcoming Needs</h2>
              <span className="font-mono-tabular text-xs font-semibold text-amber-300">
                {remainingNeeds.length} left
              </span>
            </div>

            <div className="hud-scroll max-h-[360px] divide-y divide-white/[0.055] overflow-y-auto">
              {remainingNeeds.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs font-medium text-emerald-400">
                  All needed droids ready
                </div>
              ) : (
                remainingNeeds.slice(0, 35).map((need) => {
                  const meta = GAME_DATA.droids[need.droidId];
                  const isUpgradeNeed = need.status === 'NEEDS_UPGRADE' && Boolean(need.bestOwnedVariant);
                  return (
                    <div
                      key={need.droidId}
                      className="flex items-center justify-between gap-2.5 px-4 py-2.5 transition-colors hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-display truncate text-[13px] font-bold text-white">
                            {need.droidId}
                          </span>
                          {meta && <RarityBadge rarity={meta.rarity} compact />}
                          <span className="font-mono-tabular text-[11px] font-semibold text-amber-300">
                            RB {need.firstNeededRb}
                          </span>
                        </div>

                        {isUpgradeNeed && need.bestOwnedVariant ? (
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
                            <span className="text-zinc-500">Have</span>
                            <VariantBadge variant={need.bestOwnedVariant} compact />
                            <span className="text-zinc-500" aria-hidden="true">→</span>
                            <span className="text-zinc-500">Need</span>
                            <VariantBadge variant={need.maxRequiredVariant} compact />
                            {typeof need.upgradeChipsNeeded === 'number' && (
                              <>
                                <span className="text-zinc-600" aria-hidden="true">·</span>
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
                            <div className="truncate text-[11px] text-fuchsia-300">
                              Fuse {need.forFusionOf.join(', ')}
                            </div>
                          )
                        )}

                        {isUpgradeNeed && need.forFusionOf.length > 0 && (
                          <div className="truncate text-[11px] text-fuchsia-300">
                            Fuse {need.forFusionOf.join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isUpgradeNeed && (
                          <VariantBadge variant={need.maxRequiredVariant} compact />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)
                          }
                          title={
                            isUpgradeNeed && need.bestOwnedVariant
                              ? `Upgrade ${VARIANT_STYLES[need.bestOwnedVariant].label} → ${VARIANT_STYLES[need.maxRequiredVariant].label}${
                                  typeof need.upgradeChipsNeeded === 'number'
                                    ? ` (${need.upgradeChipsNeeded.toLocaleString()} chips)`
                                    : ''
                                }`
                              : 'Mark owned'
                          }
                          className={`rounded-md border p-1.5 transition-colors ${
                            isUpgradeNeed
                              ? 'border-amber-400/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                              : 'border-white/[0.10] bg-[#191D26] text-zinc-300 hover:border-amber-400/60 hover:text-amber-300'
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
                  );
                })
              )}
            </div>
          </section>

          {/* Sell Guard Rules */}
          <section className="carbon-panel rounded-xl p-4 space-y-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-white">Sell Guard</h2>
              <span className="font-mono-tabular text-[11px] text-zinc-500">{state.cycleId}</span>
            </div>

            <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#090A0D] p-1 border border-white/[0.06]">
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
                  type="button"
                  onClick={() => onUpdateAdvisorOptions({ lookaheadScope: scope })}
                  className={`rounded-md py-1 text-xs font-semibold transition-colors ${
                    state.advisorOptions.lookaheadScope === scope
                      ? 'bg-amber-500 text-[#090A0D]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {state.advisorOptions.lookaheadScope === 'target' && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.075] bg-[#0E1015] px-3 py-2 text-xs">
                <span className="text-zinc-400">Protect up to</span>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-md border border-white/[0.10] bg-[#161A23]">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                        })
                      }
                      className="px-2 py-0.5 text-zinc-300 hover:text-white"
                    >
                      −
                    </button>
                    <span className="font-mono-tabular px-2 font-bold text-amber-300">
                      RB {state.advisorOptions.targetRebirth}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                        })
                      }
                      className="px-2 py-0.5 text-zinc-300 hover:text-white"
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateAdvisorOptions({
                        targetRebirth: state.superRebirth.requiredRebirthRank,
                      })
                    }
                    className="rounded-md bg-violet-500/15 px-2 py-1 text-[11px] font-semibold text-violet-300 hover:bg-violet-500/25 whitespace-nowrap"
                  >
                    Sync SRB
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] pt-1">
              <ToggleSwitch
                checked={state.advisorOptions.protectCompanions}
                onChange={(v) => onUpdateAdvisorOptions({ protectCompanions: v })}
                label="Protect Companions"
              />
              <ToggleSwitch
                checked={state.advisorOptions.protectIconics}
                onChange={(v) => onUpdateAdvisorOptions({ protectIconics: v })}
                label="Protect Iconic Droids"
              />
              <ToggleSwitch
                checked={state.advisorOptions.protectScourge}
                onChange={(v) => onUpdateAdvisorOptions({ protectScourge: v })}
                label="Protect Scourge Variants"
              />
            </div>
          </section>
        </div>
    </div>
  );
};
