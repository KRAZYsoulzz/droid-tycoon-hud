import React, { useMemo, useState } from 'react';
import { Check, RotateCcw, Search, Skull, Sparkles, X } from 'lucide-react';
import { GAME_DATA, RARITY_STYLES } from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type { DroidTypeId, RarityId } from '../../types/game';
import { ProgressRing, RarityBadge } from '../Badges';

const SCOURGE_DROIDS = Object.values(GAME_DATA.droids)
  .filter((d) => d.rarity !== 'ICONIC')
  .sort((a, b) => a.name.localeCompare(b.name));

interface ScourgedexViewProps {
  state: TrackerState;
  onToggleScourgedex?: (droidId: string) => void;
  onResetScourgedexPrestige?: () => void;
}

export const ScourgedexView: React.FC<ScourgedexViewProps> = ({
  state,
  onToggleScourgedex,
  onResetScourgedexPrestige,
}) => {
  const [search, setSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<RarityId | 'ALL'>('ALL');
  const [typeFilter, setTypeFilter] = useState<DroidTypeId | 'ALL'>('ALL');
  const [mode, setMode] = useState<'all' | 'missing' | 'done' | 'ready'>('all');
  const [showPrestigeModal, setShowPrestigeModal] = useState(false);

  const turnedInSet = useMemo(() => new Set(state.scourgedex), [state.scourgedex]);

  const inBaseScourgeSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of state.inventory) {
      if (item.variant === 'SCOURGE') set.add(item.droidId);
    }
    return set;
  }, [state.inventory]);

  const inDroidexScourgeSet = useMemo(() => {
    const set = new Set<string>();
    for (const [id, variants] of Object.entries(state.droidex)) {
      if (variants.includes('SCOURGE')) set.add(id);
    }
    return set;
  }, [state.droidex]);

  const totalCount = SCOURGE_DROIDS.length;
  const doneCount = useMemo(
    () => SCOURGE_DROIDS.reduce((acc, d) => acc + (turnedInSet.has(d.id) ? 1 : 0), 0),
    [turnedInSet]
  );
  const readyCount = useMemo(
    () =>
      SCOURGE_DROIDS.reduce(
        (acc, d) => acc + (!turnedInSet.has(d.id) && inBaseScourgeSet.has(d.id) ? 1 : 0),
        0
      ),
    [turnedInSet, inBaseScourgeSet]
  );
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const prestige = state.scourgePrestige ?? 0;

  const filteredDroids = useMemo(() => {
    const q = search.trim().toUpperCase();
    return SCOURGE_DROIDS.filter((d) => {
      if (q && !d.name.includes(q)) return false;
      if (rarityFilter !== 'ALL' && d.rarity !== rarityFilter) return false;
      if (typeFilter !== 'ALL' && d.type !== typeFilter) return false;
      const done = turnedInSet.has(d.id);
      if (mode === 'missing' && done) return false;
      if (mode === 'done' && !done) return false;
      if (mode === 'ready' && (done || !inBaseScourgeSet.has(d.id))) return false;
      return true;
    });
  }, [inBaseScourgeSet, mode, rarityFilter, search, turnedInSet, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <section className="glass-panel rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <ProgressRing
              percent={pct}
              size={44}
              strokeWidth={4}
              colorClass={doneCount === totalCount ? 'text-emerald-300' : 'text-rose-400'}
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-white">Scourgedex</h2>
                <span className="font-mono-tabular text-xs font-bold text-rose-300">
                  {doneCount}/{totalCount}
                </span>
                <span className="font-mono-tabular inline-flex items-center gap-1 rounded-full border border-violet-300/30 bg-violet-500/15 px-2 py-0.5 text-[10.5px] font-bold text-violet-200">
                  <Sparkles className="h-3 w-3 text-violet-300" />
                  Hive Mind +{prestige}
                </span>
              </div>
              <div className="text-xs text-slate-400">
                Separate turn-in tracker · independent from Droidex Scourge column
                {readyCount > 0 && (
                  <span className="ml-1.5 font-semibold text-emerald-300">
                    · {readyCount} ready in base
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search droid..."
                className="glass-input w-44 rounded-xl py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-400 outline-none"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as DroidTypeId | 'ALL')}
              aria-label="Filter by Droid Type"
              className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-200 outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-slate-900">All Types</option>
              {GAME_DATA.types.map((t) => (
                <option key={t} value={t} className="bg-slate-900">
                  {t}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowPrestigeModal(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                doneCount === totalCount
                  ? 'border-amber-300/60 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35'
                  : 'border-rose-300/30 bg-rose-500/12 text-rose-200 hover:border-rose-300/50 hover:bg-rose-500/20'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Prestige Reset
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.08] pt-3">
          <div className="glass-track flex flex-wrap items-center gap-0.5 rounded-xl p-0.5">
            {(
              [
                ['all', `All (${totalCount})`],
                ['missing', `Missing (${totalCount - doneCount})`],
                ['done', `Turned In (${doneCount})`],
                ['ready', `Ready (${readyCount})`],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  mode === m ? 'glass-thumb-active' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="hud-scroll flex items-center gap-1 overflow-x-auto">
            {(['ALL', 'COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC'] as const).map((r) => {
              const active = rarityFilter === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRarityFilter(r)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-300/40'
                      : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.09] hover:text-slate-200'
                  }`}
                >
                  {r === 'ALL' ? 'All Rarities' : RARITY_STYLES[r].label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 101-Droid Scourgedex Checklist Grid */}
      {filteredDroids.length === 0 ? (
        <div className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-400">
          No Scourgedex droids match your filters.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filteredDroids.map((d) => {
            const done = turnedInSet.has(d.id);
            const inBase = inBaseScourgeSet.has(d.id);
            const inDex = inDroidexScourgeSet.has(d.id);
            const isFusion = Boolean(d.fusionIngredients && d.fusionIngredients.length > 0);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => onToggleScourgedex?.(d.id)}
                className={`group flex flex-col justify-between gap-2 rounded-xl p-2.5 text-left transition-all cursor-pointer ${
                  done
                    ? 'border border-rose-400/45 bg-rose-500/18 hover:brightness-110'
                    : inBase
                    ? 'glass-tile-emerald hover:brightness-110'
                    : 'glass-tile hover:border-white/25'
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <div
                      className={`font-display truncate text-xs font-bold ${
                        done ? 'text-rose-100' : 'text-white'
                      }`}
                    >
                      {d.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1">
                      <RarityBadge rarity={d.rarity} compact />
                      {isFusion && (
                        <span
                          title={`Fusion: ${d.fusionIngredients?.join(' + ')}`}
                          className="rounded bg-fuchsia-500/20 px-1 py-0 text-[9px] font-bold text-fuchsia-200"
                        >
                          F
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      done
                        ? 'border-rose-300/60 bg-rose-400/30 text-rose-100'
                        : 'border-white/[0.14] bg-white/[0.04] text-transparent group-hover:border-white/30'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-slate-400 truncate">{d.type}</span>
                  {done ? (
                    <span className="font-semibold text-rose-200 shrink-0">Turned in</span>
                  ) : inBase ? (
                    <span className="font-semibold text-emerald-300 shrink-0">In base</span>
                  ) : inDex ? (
                    <span className="font-medium text-sky-300/80 shrink-0">In Droidex</span>
                  ) : (
                    <span className="text-slate-500 shrink-0">Missing</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Scourge Prime Prestige Confirmation Modal */}
      {showPrestigeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="scourge-prestige-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={() => setShowPrestigeModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-rose-300/35 bg-slate-950/95 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-300/35 bg-rose-500/15 text-rose-300">
                  <Skull className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 id="scourge-prestige-title" className="font-display text-base font-bold text-white">
                    Reset Scourgedex (Prestige)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Matches turning in at Scourge Prime for 500 Nova Crystals.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowPrestigeModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-slate-300 space-y-1.5">
              <div className="font-semibold text-white">This will:</div>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  Clear your Scourgedex turn-ins ({doneCount}/{totalCount}) back to 0/{totalCount}
                </li>
                <li>Increase your Hive Mind Bonus from +{prestige} to +{prestige + 1}</li>
                <li>Keep your regular Droidex, inventory, and RB progress untouched</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPrestigeModal(false)}
                className="rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.1] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetScourgedexPrestige?.();
                  setShowPrestigeModal(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300/50 bg-rose-500/25 px-4 py-2 text-xs font-bold text-rose-100 hover:bg-rose-500/35 hover:text-white transition-all cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset &amp; +1 Hive Mind
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
