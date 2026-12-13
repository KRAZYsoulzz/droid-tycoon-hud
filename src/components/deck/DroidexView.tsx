import React, { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import {
  GAME_DATA,
  RARITY_STYLES,
  UPGRADEABLE_VARIANTS,
  VARIANT_ORDER,
  VARIANT_STYLES,
} from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type { DroidTypeId, RarityId, VariantId } from '../../types/game';
import { ProgressRing, RarityBadge } from '../Badges';

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

interface DroidexViewProps {
  state: TrackerState;
  onToggleDroidex: (droidId: string, variant: VariantId) => void;
}

export const DroidexView: React.FC<DroidexViewProps> = ({ state, onToggleDroidex }) => {
  const [search, setSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<RarityId | 'ALL'>('ALL');
  const [typeFilter, setTypeFilter] = useState<DroidTypeId | 'ALL'>('ALL');
  const [mode, setMode] = useState<'all' | 'missing' | 'scourge'>('all');

  const stats = useMemo(() => {
    const totalSlots = ALL_DROIDS.length * UPGRADEABLE_VARIANTS.length;
    let collectedSlots = 0;
    for (const d of ALL_DROIDS) {
      collectedSlots += (state.droidex[d.id] ?? []).length;
    }
    const scourgeTotal = ALL_DROIDS.filter((d) => d.hasScourge).length;
    return {
      collectedSlots,
      totalSlots,
      pct: totalSlots > 0 ? Math.round((collectedSlots / totalSlots) * 100) : 0,
      scourgeCount: state.scourgedex.length,
      scourgeTotal,
    };
  }, [state.droidex, state.scourgedex]);

  const filteredDroids = useMemo(() => {
    const q = search.trim().toUpperCase();
    return ALL_DROIDS.filter((d) => {
      if (q && !d.name.includes(q)) return false;
      if (rarityFilter !== 'ALL' && d.rarity !== rarityFilter) return false;
      if (typeFilter !== 'ALL' && d.type !== typeFilter) return false;
      if (mode === 'scourge') return d.hasScourge;
      if (mode === 'missing') {
        return (state.droidex[d.id] ?? []).length < UPGRADEABLE_VARIANTS.length;
      }
      return true;
    });
  }, [mode, rarityFilter, search, state.droidex, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <section className="carbon-panel rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <ProgressRing percent={stats.pct} size={42} strokeWidth={4} colorClass="text-amber-400" />
            <div>
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-base font-bold text-white">Droidex</h2>
                <span className="font-mono-tabular text-xs font-bold text-amber-300">
                  {stats.pct}%
                </span>
              </div>
              <div className="font-mono-tabular text-xs text-zinc-400">
                {stats.collectedSlots}/{stats.totalSlots} · Scourge{' '}
                <span className="text-rose-300">
                  {stats.scourgeCount}/{stats.scourgeTotal}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search droid..."
                className="w-44 rounded-lg border border-white/[0.10] bg-[#090A0D] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as DroidTypeId | 'ALL')}
              aria-label="Filter by Droid Type"
              className="rounded-lg border border-white/[0.10] bg-[#090A0D] px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
            >
              <option value="ALL">All Types</option>
              {GAME_DATA.types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.06] bg-[#090A0D] p-0.5">
              {(
                [
                  ['all', 'All'],
                  ['missing', 'Missing'],
                  ['scourge', 'Scourge'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    mode === m
                      ? 'bg-amber-500 text-[#090A0D]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={() => setRarityFilter('ALL')}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              rarityFilter === 'ALL'
                ? 'bg-white/[0.13] text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            All Rarities
          </button>
          {GAME_DATA.rarities.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRarityFilter(r)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                rarityFilter === r
                  ? 'bg-white/[0.13] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {RARITY_STYLES[r].label}
            </button>
          ))}
        </div>
      </section>

      {/* Aligned 9-Column Variant Matrix Table (fits cleanly without horizontal scroll) */}
      <section className="carbon-panel overflow-hidden rounded-xl">
        <table className="w-full table-fixed text-left text-xs">
          <colgroup>
            <col className="w-[28%]" />
            {VARIANT_ORDER.map((v) => (
              <col key={v} className="w-[8%]" />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-white/[0.075] bg-[#10131A] text-[11px] font-semibold text-zinc-400">
              <th className="py-2 pl-3.5 pr-2 font-medium">Droid ({filteredDroids.length})</th>
              {VARIANT_ORDER.map((v) => (
                <th key={v} className="px-0.5 py-2 text-center font-mono-tabular font-semibold">
                  <span className={VARIANT_STYLES[v].text}>{VARIANT_STYLES[v].short}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {filteredDroids.map((d) => {
              const collected = state.droidex[d.id] ?? [];
              const hasScourge = state.scourgedex.includes(d.id);

              return (
                <tr key={d.id} className="transition-colors hover:bg-white/[0.025]">
                  <td className="py-1.5 pl-3.5 pr-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-display truncate text-[13px] font-bold text-white">
                        {d.name}
                      </span>
                      <RarityBadge rarity={d.rarity} compact />
                      {d.acquisition === 'fusion' && (
                        <span className="shrink-0 text-[10px] font-semibold text-fuchsia-300" title="Fusion">
                          F
                        </span>
                      )}
                    </div>
                  </td>

                  {VARIANT_ORDER.map((v) => {
                    if (v === 'SCOURGE' && !d.hasScourge) {
                      return (
                        <td key={v} className="px-0.5 py-1.5 text-center text-zinc-700">
                          —
                        </td>
                      );
                    }
                    const active = v === 'SCOURGE' ? hasScourge : collected.includes(v);
                    const st = VARIANT_STYLES[v];
                    return (
                      <td key={v} className="px-0.5 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => onToggleDroidex(d.id, v)}
                          title={`${d.name} · ${st.label}`}
                          className={`mx-auto flex h-6 w-full max-w-[34px] items-center justify-center rounded-md border transition-colors ${
                            active
                              ? `${st.badgeBg} ${st.border} ${st.text}`
                              : 'border-white/[0.06] bg-[#090A0D] text-zinc-600 hover:border-white/25 hover:text-zinc-300'
                          }`}
                        >
                          {active ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <span className="h-1 w-1 rounded-full bg-current opacity-40" />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
};
