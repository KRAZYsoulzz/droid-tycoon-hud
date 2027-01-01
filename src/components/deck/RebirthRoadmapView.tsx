import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Compass, Search, Trash2 } from 'lucide-react';
import {
  GAME_DATA,
  VARIANT_ORDER,
  VARIANT_STYLES,
  formatChipCost,
  getVariantLabel,
  getVariantTextClass,
} from '../../data';
import { findBestMatchForReq } from '../../lib/sellAdvisor';
import type { TrackerState } from '../../store/useTrackerStore';
import type {
  CycleId,
  DroidLocation,
  SuperRebirthGoal,
  UpcomingNeed,
  VariantId,
} from '../../types/game';
import { VariantBadge } from '../Badges';

interface RebirthRoadmapViewProps {
  state: TrackerState;
  remainingNeeds: UpcomingNeed[];
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => void;
  onAddDroid?: (droidId: string, variant: VariantId, location: DroidLocation) => void;
  onUpdateVariant?: (uid: string, variant: VariantId) => void;
  onRemoveDroid?: (uid: string) => void;
  onUpdateSuperRebirth: (patch: Partial<SuperRebirthGoal>) => void;
  onPerformSuperRebirth: (nextCycleId?: CycleId) => void;
  onOpenCycleFinder: () => void;
}

interface TierMenuState {
  droidId: string;
  requiredTier: VariantId;
  ownedUid: string | null;
  ownedVariant: VariantId | null;
  left: number;
  top: number;
}

export const RebirthRoadmapView: React.FC<RebirthRoadmapViewProps> = ({
  state,
  remainingNeeds,
  onChangeCycle,
  onChangeRebirth,
  onFulfillRebirthReq,
  onAddDroid,
  onUpdateVariant,
  onRemoveDroid,
  onUpdateSuperRebirth: _onUpdateSuperRebirth,
  onPerformSuperRebirth: _onPerformSuperRebirth,
  onOpenCycleFinder,
}) => {
  const [rbSearch, setRbSearch] = useState('');
  const [onlyRemainingRb, setOnlyRemainingRb] = useState(true);
  const [onlyMissingRb, setOnlyMissingRb] = useState(false);
  const [tierMenu, setTierMenu] = useState<TierMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tierMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTierMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTierMenu(null);
    };
    const handleScroll = () => setTierMenu(null);
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [tierMenu]);

  const openTierMenu = (
    anchorEl: HTMLElement,
    droidId: string,
    requiredTier: VariantId,
    ownedUid: string | null,
    ownedVariant: VariantId | null
  ) => {
    const rect = anchorEl.getBoundingClientRect();
    const menuWidth = 212;
    const menuHeight = 330;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(8, rect.right - menuWidth), Math.max(8, vw - menuWidth - 8));
    const top =
      rect.bottom + menuHeight + 8 <= vh
        ? rect.bottom + 6
        : Math.max(8, rect.top - menuHeight - 6);
    setTierMenu({ droidId, requiredTier, ownedUid, ownedVariant, left, top });
  };

  const currentCycle = useMemo(
    () => GAME_DATA.cycles.find((c) => c.id === state.cycleId) ?? GAME_DATA.cycles[0],
    [state.cycleId]
  );

  const getStepMatches = useMemo(() => {
    const cache = new Map<
      number,
      { metCount: number; matches: ReturnType<typeof findBestMatchForReq>[] }
    >();
    return (step: (typeof currentCycle.steps)[number]) => {
      const cached = cache.get(step.to);
      if (cached) return cached;
      const matches = step.reqs.map((req) =>
        findBestMatchForReq(state.inventory, req.droid, req.tier, req.colour)
      );
      const metCount = matches.reduce((acc, m) => acc + (m.metBy ? 1 : 0), 0);
      const entry = { metCount, matches };
      cache.set(step.to, entry);
      return entry;
    };
  }, [currentCycle.steps, state.inventory]);

  const cycleReadyStepsCount = useMemo(() => {
    return currentCycle.steps.filter((s) => {
      if (s.to <= state.currentRebirth) return false;
      const entry = getStepMatches(s);
      return entry.metCount === s.reqs.length;
    }).length;
  }, [currentCycle.steps, state.currentRebirth, getStepMatches]);

  const visibleSteps = useMemo(() => {
    const q = rbSearch.trim().toUpperCase();
    return currentCycle.steps.filter((s) => {
      if (onlyRemainingRb && s.to <= state.currentRebirth) return false;
      if (onlyMissingRb) {
        const entry = getStepMatches(s);
        if (entry.metCount === s.reqs.length) return false;
      }
      if (!q) return true;
      return (
        String(s.to).includes(q) ||
        s.reqs.some(
          (r) =>
            r.droid.includes(q) ||
            r.tier.includes(q) ||
            Boolean(r.colour && r.colour.includes(q))
        ) ||
        Boolean(s.unlocks && s.unlocks.toUpperCase().includes(q))
      );
    });
  }, [currentCycle.steps, onlyMissingRb, onlyRemainingRb, rbSearch, state.currentRebirth, getStepMatches]);

  const visibleStepEntries = useMemo(() => {
    return visibleSteps.map((step) => {
      const entry = getStepMatches(step);
      return {
        step,
        metCount: entry.metCount,
        matches: entry.matches,
      };
    });
  }, [visibleSteps, state.inventory, getStepMatches]);

  return (
    <div className="space-y-5">
      {/* 4-Tile Liquid Glass Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="glass-tile-ice rounded-2xl px-4 py-3">
          <div className="text-xs font-medium text-sky-100/80">Rank</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-sky-100">
            RB {state.currentRebirth}
          </div>
        </div>
        <div className="glass-tile rounded-2xl px-4 py-3">
          <div className="text-xs font-medium text-slate-400">Left</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-white">
            {Math.max(0, 50 - state.currentRebirth)}
          </div>
        </div>
        <div className="glass-tile rounded-2xl px-4 py-3">
          <div className="text-xs font-medium text-slate-400">Ready</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-300">
            {cycleReadyStepsCount}
          </div>
        </div>
        <div className="glass-tile rounded-2xl px-4 py-3">
          <div className="text-xs font-medium text-slate-400">Missing</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-rose-300">
            {remainingNeeds.length}
          </div>
        </div>
      </div>


      {/* 50-Step Roadmap Table */}
      <section className="glass-panel overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.09] bg-white/[0.02] px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="glass-track flex items-center gap-0.5 rounded-full p-1">
              {GAME_DATA.cycles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onChangeCycle(c.id)}
                  className={`font-mono-tabular rounded-full px-2.5 py-1 text-xs font-semibold transition-all ${
                    state.cycleId === c.id
                      ? 'glass-thumb-active'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  P{c.number}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onOpenCycleFinder}
              className="glass-tile inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-sky-200 transition-all hover:border-sky-300/45 hover:text-white whitespace-nowrap"
            >
              <Compass className="h-3.5 w-3.5 text-sky-300" />
              Discover Path
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={rbSearch}
                onChange={(e) => setRbSearch(e.target.value)}
                placeholder="Search droid or RB #..."
                className="glass-input w-44 rounded-xl py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-400 outline-none"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-300 whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyRemainingRb}
                onChange={(e) => setOnlyRemainingRb(e.target.checked)}
                className="accent-sky-400"
              />
              Hide ≤ RB {state.currentRebirth}
            </label>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-300 whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyMissingRb}
                onChange={(e) => setOnlyMissingRb(e.target.checked)}
                className="accent-sky-400"
              />
              Only missing
            </label>
          </div>
        </div>

        <div className="divide-y divide-white/[0.07]">
          {visibleStepEntries.map(({ step, metCount, matches }) => {
            const isNext = step.to === state.currentRebirth + 1;
            const isDone = step.to <= state.currentRebirth;

            return (
              <div
                key={step.to}
                className={`grid grid-cols-12 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.03] ${
                  isNext ? 'bg-sky-400/[0.07]' : isDone ? 'opacity-45' : ''
                }`}
              >
                <div className="col-span-12 sm:col-span-2 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono-tabular text-sm font-bold text-white">
                      RB {step.to}
                    </span>
                    {isNext && (
                      <span className="text-[11px] font-bold text-sky-300">Next</span>
                    )}
                    {metCount === step.reqs.length && !isDone && (
                      <Check className="h-4 w-4 text-emerald-300" />
                    )}
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-400 truncate">
                    {step.credits} · {metCount}/{step.reqs.length}
                  </div>
                </div>

                <div className="col-span-12 sm:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-2 min-w-0">
                  {step.reqs.map((req, reqIdx) => {
                    const match = matches[reqIdx] ?? findBestMatchForReq(state.inventory, req.droid, req.tier, req.colour);
                    const met = Boolean(match.metBy);
                    const owned = match.upgradeCandidate;
                    const needsUpgrade = Boolean(owned && !met);
                    const upgradeChips = needsUpgrade ? match.upgradeChipsNeeded ?? null : null;
                    const needLabel = getVariantLabel(req.tier, req.colour);
                    const needTextClass = getVariantTextClass(req.tier, req.colour);
                    const targetDroidId = needsUpgrade && owned ? owned.droidId : req.droid;
                    const exactOwnedCopy =
                      match.metBy?.droidId === req.droid
                        ? match.metBy
                        : match.upgradeCandidate?.droidId === req.droid
                        ? match.upgradeCandidate
                        : null;

                    return (
                      <div
                        key={req.droid}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openTierMenu(
                            e.currentTarget,
                            req.droid,
                            req.tier,
                            exactOwnedCopy?.uid ?? null,
                            exactOwnedCopy?.variant ?? null
                          );
                        }}
                        className={`group relative flex items-center gap-1 min-w-0 overflow-hidden rounded-xl transition-all ${
                          met
                            ? 'glass-tile-emerald hover:brightness-110'
                            : needsUpgrade
                            ? 'glass-tile-ice hover:brightness-110'
                            : 'glass-tile hover:border-white/25'
                        }`}
                      >
                        <button
                          type="button"
                          title={
                            met
                              ? 'Click to unmark owned · Right-click to pick tier'
                              : needsUpgrade && owned
                              ? `${match.shortcutBy ? `Via ${match.shortcutBy} · ` : ''}Have ${getVariantLabel(owned.variant, owned.kyberColor)} → Upgrade to ${needLabel}${
                                  typeof upgradeChips === 'number'
                                    ? ` (${upgradeChips.toLocaleString()} chips)`
                                    : ''
                                } · Right-click to pick tier`
                              : 'Click to mark owned · Right-click to pick tier'
                          }
                          onClick={() => onFulfillRebirthReq(targetDroidId, req.tier, req.colour)}
                          className="flex-1 min-w-0 text-left cursor-pointer pl-2.5 pr-1 py-2"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="min-w-0">
                              <div
                                className={`font-display truncate text-xs font-bold ${
                                  met
                                    ? 'text-emerald-100'
                                    : needsUpgrade
                                    ? 'text-sky-100'
                                    : 'text-white'
                                }`}
                              >
                                {req.droid}
                              </div>
                              {needsUpgrade && owned && (
                                <div className="flex flex-wrap items-center gap-x-1 text-[10px] font-semibold">
                                  <span className="text-slate-300 font-normal">Have</span>
                                  <span className={getVariantTextClass(owned.variant, owned.kyberColor)}>
                                    {getVariantLabel(owned.variant, owned.kyberColor)}
                                  </span>
                                  <span className="text-sky-200/70" aria-hidden="true">→</span>
                                  <span className="text-slate-300 font-normal">Need</span>
                                  <span className={needTextClass}>{needLabel}</span>
                                  {typeof upgradeChips === 'number' && (
                                    <>
                                      <span className="text-white/25" aria-hidden="true">·</span>
                                      <span
                                        className="font-mono-tabular text-sky-200"
                                        title={`${upgradeChips.toLocaleString()} upgrade chips needed`}
                                      >
                                        {formatChipCost(upgradeChips)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <VariantBadge variant={req.tier} kyberColor={req.colour} compact />
                              {met && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          title="Choose owned tier"
                          aria-label={`Choose owned tier for ${req.droid}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openTierMenu(
                              e.currentTarget,
                              req.droid,
                              req.tier,
                              exactOwnedCopy?.uid ?? null,
                              exactOwnedCopy?.variant ?? null
                            );
                          }}
                          className="self-stretch shrink-0 flex items-center px-1.5 border-l border-white/[0.08] text-slate-400 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="col-span-12 sm:col-span-2 flex items-center justify-end gap-2 text-right min-w-0">
                  <div className="text-[11px] min-w-0">
                    {step.unlocks && (
                      <div className="truncate font-medium text-slate-300">{step.unlocks}</div>
                    )}
                    {step.nova && (
                      <div className="font-mono-tabular font-semibold text-violet-300">
                        +{step.nova} Nova
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeRebirth(step.to)}
                    className="glass-tile shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-slate-200 whitespace-nowrap transition-all hover:border-sky-300/45 hover:text-sky-200"
                  >
                    Set
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {tierMenu && (
        <div
          ref={menuRef}
          style={{ left: tierMenu.left, top: tierMenu.top }}
          className="fixed z-50 w-[212px] rounded-2xl border border-white/15 bg-slate-950/95 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-2.5 py-1.5">
            <div className="min-w-0">
              <div className="font-display truncate text-xs font-bold text-white">
                {tierMenu.droidId}
              </div>
              <div className="text-[10px] text-slate-400">Select owned tier</div>
            </div>
            {tierMenu.ownedUid && onRemoveDroid && (
              <button
                type="button"
                title="Remove owned copy"
                onClick={() => {
                  onRemoveDroid(tierMenu.ownedUid!);
                  setTierMenu(null);
                }}
                className="rounded-lg p-1 text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-200 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mt-1 space-y-0.5">
            {VARIANT_ORDER.map((variant) => {
              const style = VARIANT_STYLES[variant];
              const isOwned = tierMenu.ownedVariant === variant;
              const isRequired = tierMenu.requiredTier === variant;
              return (
                <button
                  key={variant}
                  type="button"
                  onClick={() => {
                    if (tierMenu.ownedUid) {
                      onUpdateVariant?.(tierMenu.ownedUid, variant);
                    } else {
                      onAddDroid?.(tierMenu.droidId, variant, 'work');
                    }
                    setTierMenu(null);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                    isOwned
                      ? 'bg-emerald-500/18 text-white ring-1 ring-emerald-400/40'
                      : 'hover:bg-white/[0.08] text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={`h-2 w-2 rounded-full shrink-0 ${style.swatch}`} />
                    <span className={`truncate font-semibold ${style.text}`}>{style.label}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {isRequired && (
                      <span className="text-[10px] font-medium text-sky-300/90">Need</span>
                    )}
                    {isOwned && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
