import React, { useMemo, useState } from 'react';
import { Check, Compass, Search } from 'lucide-react';
import {
  GAME_DATA,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatChipCost,
  getUpgradeChipsNeeded,
} from '../../data';
import { getFusionCoveredBaseIds } from '../../lib/sellAdvisor';
import type { TrackerState } from '../../store/useTrackerStore';
import type { CycleId, SuperRebirthGoal, UpcomingNeed, VariantId } from '../../types/game';
import { VariantBadge } from '../Badges';

interface RebirthRoadmapViewProps {
  state: TrackerState;
  remainingNeeds: UpcomingNeed[];
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId) => void;
  onUpdateSuperRebirth: (patch: Partial<SuperRebirthGoal>) => void;
  onPerformSuperRebirth: (nextCycleId?: CycleId) => void;
  onOpenCycleFinder: () => void;
}

export const RebirthRoadmapView: React.FC<RebirthRoadmapViewProps> = ({
  state,
  remainingNeeds,
  onChangeCycle,
  onChangeRebirth,
  onFulfillRebirthReq,
  onUpdateSuperRebirth: _onUpdateSuperRebirth,
  onPerformSuperRebirth: _onPerformSuperRebirth,
  onOpenCycleFinder,
}) => {
  const [rbSearch, setRbSearch] = useState('');
  const [onlyRemainingRb, setOnlyRemainingRb] = useState(true);
  const [onlyMissingRb, setOnlyMissingRb] = useState(false);

  const currentCycle = useMemo(
    () => GAME_DATA.cycles.find((c) => c.id === state.cycleId) ?? GAME_DATA.cycles[0],
    [state.cycleId]
  );

  const cycleReadyStepsCount = useMemo(() => {
    return currentCycle.steps.filter((s) => {
      if (s.to <= state.currentRebirth) return false;
      return s.reqs.every((req) => {
        const reqRank = VARIANT_RANK[req.tier] ?? 1;
        return state.inventory.some((i) => {
          if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
          const covers = getFusionCoveredBaseIds(i.droidId);
          return covers.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank;
        });
      });
    }).length;
  }, [currentCycle.steps, state.currentRebirth, state.inventory]);

  const visibleSteps = useMemo(() => {
    const q = rbSearch.trim().toUpperCase();
    return currentCycle.steps.filter((s) => {
      if (onlyRemainingRb && s.to <= state.currentRebirth) return false;
      if (onlyMissingRb) {
        const allMet = s.reqs.every((req) => {
          const reqRank = VARIANT_RANK[req.tier] ?? 1;
          return state.inventory.some((i) => {
            if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
            const covers = getFusionCoveredBaseIds(i.droidId);
            return covers.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank;
          });
        });
        if (allMet) return false;
      }
      if (!q) return true;
      return (
        String(s.to).includes(q) ||
        s.reqs.some((r) => r.droid.includes(q) || r.tier.includes(q)) ||
        Boolean(s.unlocks && s.unlocks.toUpperCase().includes(q))
      );
    });
  }, [currentCycle.steps, onlyMissingRb, onlyRemainingRb, rbSearch, state.currentRebirth, state.inventory]);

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
          {visibleSteps.map((step) => {
            const isNext = step.to === state.currentRebirth + 1;
            const isDone = step.to <= state.currentRebirth;
            const metCount = step.reqs.filter((req) => {
              const reqRank = VARIANT_RANK[req.tier] ?? 1;
              return state.inventory.some((i) => {
                if (i.droidId === req.droid && (VARIANT_RANK[i.variant] ?? 1) >= reqRank) return true;
                const covers = getFusionCoveredBaseIds(i.droidId);
                return covers.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank;
              });
            }).length;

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
                  {step.reqs.map((req) => {
                    const reqRank = VARIANT_RANK[req.tier] ?? 1;
                    const owned = state.inventory
                      .filter((i) => i.droidId === req.droid)
                      .sort((a, b) => VARIANT_RANK[b.variant] - VARIANT_RANK[a.variant])[0];
                    const shortcutOwned = state.inventory.find(
                      (i) =>
                        getFusionCoveredBaseIds(i.droidId).includes(req.droid) &&
                        VARIANT_RANK[i.variant] >= reqRank
                    );
                    const met =
                      Boolean(shortcutOwned) ||
                      Boolean(owned && VARIANT_RANK[owned.variant] >= reqRank);
                    const needsUpgrade = Boolean(owned && !met);
                    const upgradeChips =
                      needsUpgrade && owned
                        ? getUpgradeChipsNeeded(req.droid, owned.variant, req.tier)
                        : null;
                    const vStyle = VARIANT_STYLES[req.tier];

                    return (
                      <button
                        key={req.droid}
                        type="button"
                        title={
                          met
                            ? 'Click to unmark owned'
                            : needsUpgrade && owned
                            ? `Have ${VARIANT_STYLES[owned.variant].label} → Upgrade to ${vStyle.label}${
                                typeof upgradeChips === 'number'
                                  ? ` (${upgradeChips.toLocaleString()} chips)`
                                  : ''
                              }`
                            : 'Click to mark owned'
                        }
                        onClick={() => onFulfillRebirthReq(req.droid, req.tier)}
                        className={`relative min-w-0 overflow-hidden rounded-xl text-left cursor-pointer transition-all px-2.5 py-2 ${
                          met
                            ? 'glass-tile-emerald hover:brightness-110'
                            : needsUpgrade
                            ? 'glass-tile-ice hover:brightness-110'
                            : 'glass-tile hover:border-white/25'
                        }`}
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
                                <span className={VARIANT_STYLES[owned.variant].text}>
                                  {VARIANT_STYLES[owned.variant].label}
                                </span>
                                <span className="text-sky-200/70" aria-hidden="true">→</span>
                                <span className="text-slate-300 font-normal">Need</span>
                                <span className={vStyle.text}>{vStyle.label}</span>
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
                            <VariantBadge variant={req.tier} compact />
                            {met && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                          </div>
                        </div>
                      </button>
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
    </div>
  );
};
