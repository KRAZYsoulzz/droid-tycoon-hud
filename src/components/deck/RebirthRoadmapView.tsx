import React, { useMemo, useState } from 'react';
import { Check, Compass, Search, Sparkles } from 'lucide-react';
import {
  GAME_DATA,
  RARITY_STYLES,
  UPGRADEABLE_VARIANTS,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatChipCost,
  getUpgradeChipsNeeded,
} from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type { CycleId, RarityId, SuperRebirthGoal, UpcomingNeed, VariantId } from '../../types/game';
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
  onUpdateSuperRebirth,
  onPerformSuperRebirth,
  onOpenCycleFinder,
}) => {
  const [rbSearch, setRbSearch] = useState('');
  const [onlyRemainingRb, setOnlyRemainingRb] = useState(true);
  const [onlyMissingRb, setOnlyMissingRb] = useState(false);
  const [confirmSuperReset, setConfirmSuperReset] = useState(false);
  const [nextSuperCycle, setNextSuperCycle] = useState<CycleId>('RBC1');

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
          const covers = GAME_DATA.fusionShortcuts[i.droidId];
          return Boolean(covers?.includes(req.droid) && (VARIANT_RANK[i.variant] ?? 1) >= reqRank);
        });
      });
    }).length;
  }, [currentCycle.steps, state.currentRebirth, state.inventory]);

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

  const visibleSteps = useMemo(() => {
    const q = rbSearch.trim().toUpperCase();
    return currentCycle.steps.filter((s) => {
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
      {/* 4-Metric Flat Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="carbon-panel rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-zinc-500">Rank</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-amber-300">
            RB {state.currentRebirth}
          </div>
        </div>
        <div className="carbon-panel rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-zinc-500">Left</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-white">
            {Math.max(0, 50 - state.currentRebirth)}
          </div>
        </div>
        <div className="carbon-panel rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-zinc-500">Ready</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-400">
            {cycleReadyStepsCount}
          </div>
        </div>
        <div className="carbon-panel rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-zinc-500">Missing</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-rose-400">
            {remainingNeeds.length}
          </div>
        </div>
      </div>

      {/* Super Rebirth Goal Bar */}
      <section className="carbon-panel flex flex-wrap items-center justify-between gap-4 rounded-xl border-violet-500/25 p-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <h2 className="font-display text-sm font-bold text-white">
              Super Rebirth #{state.superRebirth.superRebirthRank + 1}
            </h2>
            <span
              className={`font-mono-tabular text-xs font-bold ${
                superRbRankMet ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              RB {state.currentRebirth}/{state.superRebirth.requiredRebirthRank}
            </span>
            {state.superRebirth.requiredVariant && state.superRebirth.requiredRarity && (
              <>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span
                  className={`text-xs font-semibold ${
                    superRbDroidMet ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {VARIANT_STYLES[state.superRebirth.requiredVariant].label}{' '}
                  {RARITY_STYLES[state.superRebirth.requiredRarity].label}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-zinc-400">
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
                className="font-mono-tabular w-14 rounded-md border border-white/[0.10] bg-[#090A0D] px-2 py-1 text-xs font-semibold text-white outline-none focus:border-amber-400/70"
              />
            </label>
            <select
              value={state.superRebirth.requiredVariant ?? 'RAINBOW'}
              onChange={(e) =>
                onUpdateSuperRebirth({ requiredVariant: e.target.value as VariantId })
              }
              aria-label="Super Rebirth Required Variant"
              className="rounded-md border border-white/[0.10] bg-[#090A0D] px-2 py-1 text-xs text-zinc-100 outline-none"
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
              className="rounded-md border border-white/[0.10] bg-[#090A0D] px-2 py-1 text-xs text-zinc-100 outline-none"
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
              type="button"
              onClick={() => {
                const idx = GAME_DATA.cycles.findIndex((c) => c.id === state.cycleId);
                const nextCycle = GAME_DATA.cycles[(idx + 1) % GAME_DATA.cycles.length]?.id ?? 'RBC1';
                setNextSuperCycle(nextCycle);
                setConfirmSuperReset(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3.5 py-2 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Super Rebirth
            </button>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <select
                value={nextSuperCycle}
                onChange={(e) => setNextSuperCycle(e.target.value as CycleId)}
                aria-label="Next Path Cycle"
                className="rounded-lg border border-white/[0.12] bg-[#090A0D] px-2.5 py-1.5 text-xs font-semibold text-white outline-none"
              >
                {GAME_DATA.cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    Next: {c.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  onPerformSuperRebirth(nextSuperCycle);
                  setConfirmSuperReset(false);
                }}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-[#090A0D] hover:bg-emerald-400"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmSuperReset(false)}
                className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-3 py-1.5 text-xs text-zinc-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 50-Step Roadmap Table */}
      <section className="carbon-panel overflow-hidden rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.075] bg-[#10131A] px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.06] bg-[#090A0D] p-0.5">
              {GAME_DATA.cycles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onChangeCycle(c.id)}
                  className={`font-mono-tabular rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                    state.cycleId === c.id
                      ? 'bg-amber-500 text-[#090A0D]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  P{c.number}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onOpenCycleFinder}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.10] bg-[#161A23] px-2.5 py-1.5 text-xs font-semibold text-amber-300 transition-colors hover:border-amber-400/50 hover:text-amber-200 whitespace-nowrap"
            >
              <Compass className="h-3.5 w-3.5" />
              Discover Path
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={rbSearch}
                onChange={(e) => setRbSearch(e.target.value)}
                placeholder="Search droid or RB #..."
                className="w-44 rounded-lg border border-white/[0.09] bg-[#090A0D] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-300 whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyRemainingRb}
                onChange={(e) => setOnlyRemainingRb(e.target.checked)}
                className="accent-amber-500"
              />
              Hide ≤ RB {state.currentRebirth}
            </label>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-300 whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyMissingRb}
                onChange={(e) => setOnlyMissingRb(e.target.checked)}
                className="accent-amber-500"
              />
              Only missing
            </label>
          </div>
        </div>

        <div className="divide-y divide-white/[0.055]">
          {visibleSteps.map((step) => {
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
                className={`grid grid-cols-12 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.025] ${
                  isNext ? 'bg-amber-500/[0.06]' : isDone ? 'opacity-45' : ''
                }`}
              >
                <div className="col-span-12 sm:col-span-2 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono-tabular text-sm font-bold text-white">
                      RB {step.to}
                    </span>
                    {isNext && (
                      <span className="text-[11px] font-bold text-amber-400">Next</span>
                    )}
                    {metCount === step.reqs.length && !isDone && (
                      <Check className="h-4 w-4 text-emerald-400" />
                    )}
                  </div>
                  <div className="font-mono-tabular text-[11px] text-zinc-500 truncate">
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
                        GAME_DATA.fusionShortcuts[i.droidId]?.includes(req.droid) &&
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
                        className={`relative min-w-0 overflow-hidden rounded-lg border text-left cursor-pointer transition-colors ${
                          met
                            ? 'border-emerald-500/35 bg-emerald-500/[0.08] hover:border-emerald-400/55 hover:bg-emerald-500/[0.15]'
                            : needsUpgrade
                            ? 'border-amber-400/35 bg-amber-500/[0.07] hover:bg-amber-500/[0.13]'
                            : 'border-white/[0.08] bg-[#161A23] hover:border-amber-400/50 hover:bg-[#1B202B]'
                        }`}
                      >
                        <div className={`h-[2px] w-full ${vStyle.bar}`} aria-hidden="true" />
                        <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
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
                              <div className="flex flex-wrap items-center gap-x-1 text-[10px] font-semibold">
                                <span className="text-zinc-500">Have</span>
                                <span className={VARIANT_STYLES[owned.variant].text}>
                                  {VARIANT_STYLES[owned.variant].label}
                                </span>
                                <span className="text-zinc-500" aria-hidden="true">→</span>
                                {typeof upgradeChips === 'number' && (
                                  <span
                                    className="font-mono-tabular text-sky-300"
                                    title={`${upgradeChips.toLocaleString()} upgrade chips needed`}
                                  >
                                    {formatChipCost(upgradeChips)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <VariantBadge variant={req.tier} compact />
                            {met && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="col-span-12 sm:col-span-2 flex items-center justify-end gap-2 text-right min-w-0">
                  <div className="text-[11px] min-w-0">
                    {step.unlocks && (
                      <div className="truncate font-medium text-zinc-300">{step.unlocks}</div>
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
                    className="shrink-0 rounded-lg border border-white/[0.10] bg-[#090A0D] px-2 py-1 text-[11px] font-semibold text-zinc-300 whitespace-nowrap transition-colors hover:border-amber-400/60 hover:text-amber-300"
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
