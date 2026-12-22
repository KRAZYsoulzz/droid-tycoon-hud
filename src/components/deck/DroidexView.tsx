import React, { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import {
  GAME_DATA,
  RARITY_STYLES,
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
    // Match exact in-game 923 denominator: 101 normal droids * 9 tabs (incl. Scourge) + 14 Iconics (Default only)
    let totalSlots = 0;
    let collectedSlots = 0;
    for (const d of ALL_DROIDS) {
      const isIconic = d.rarity === 'ICONIC';
      totalSlots += isIconic ? 1 : VARIANT_ORDER.length;
      const owned = state.droidex[d.id] ?? [];
      collectedSlots += isIconic
        ? (owned.includes('BASE') ? 1 : 0)
        : owned.filter((v) => VARIANT_ORDER.includes(v)).length;
    }
    const scourgeTotal = ALL_DROIDS.filter((d) => d.rarity !== 'ICONIC').length;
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
        const expected = d.rarity === 'ICONIC' ? 1 : VARIANT_ORDER.length;
        return (state.droidex[d.id] ?? []).filter((v) => VARIANT_ORDER.includes(v)).length < expected;
      }
      return true;
    });
  }, [mode, rarityFilter, search, state.droidex, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <section className="glass-panel rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <ProgressRing percent={stats.pct} size={42} strokeWidth={4} colorClass="text-sky-300" />
            <div>
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-base font-bold text-white">Droidex</h2>
                <span className="font-mono-tabular text-xs font-bold text-sky-300">
                  {stats.pct}%
                </span>
              </div>
              <div className="font-mono-tabular text-xs text-slate-400">
                {stats.collectedSlots}/{stats.totalSlots} · Scourgedex{' '}
                <span className="text-rose-300">
                  {stats.scourgeCount}/{stats.scourgeTotal}
                </span>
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
              className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="ALL">All Types</option>
              {GAME_DATA.types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <div className="glass-track flex items-center gap-0.5 rounded-xl p-0.5">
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
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                    mode === m
                      ? 'glass-thumb-active'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={() => setRarityFilter('ALL')}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              rarityFilter === 'ALL'
                ? 'glass-thumb-active'
                : 'border border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
            }`}
          >
            All Rarities
          </button>
          {GAME_DATA.rarities.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRarityFilter(r)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                rarityFilter === r
                  ? 'glass-thumb-active'
                  : `border border-transparent ${RARITY_STYLES[r].text} opacity-80 hover:opacity-100 hover:bg-white/[0.05]`
              }`}
            >
              {RARITY_STYLES[r].label}
            </button>
          ))}
        </div>
      </section>

      {/* Aligned 9-Column Variant Matrix Table */}
      <section className="glass-panel overflow-hidden rounded-2xl">
        <table className="w-full table-fixed text-left text-xs">
          <colgroup>
            <col className="w-[28%]" />
            {VARIANT_ORDER.map((v) => (
              <col key={v} className="w-[8%]" />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-white/[0.09] bg-white/[0.025] text-[11px] font-semibold text-slate-400">
              <th className="py-2.5 pl-4 pr-2 font-medium">Droid ({filteredDroids.length})</th>
              {VARIANT_ORDER.map((v) => (
                <th key={v} className="px-0.5 py-2.5 text-center font-mono-tabular font-semibold">
                  <span className={VARIANT_STYLES[v].text}>{VARIANT_STYLES[v].short}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.065]">
            {filteredDroids.map((d) => {
              const collected = state.droidex[d.id] ?? [];

              return (
                <tr key={d.id} className="transition-colors hover:bg-white/[0.03]">
                  <td className="py-2 pl-4 pr-2">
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
                    if (d.rarity === 'ICONIC' && v !== 'BASE') {
                      return (
                        <td key={v} className="px-0.5 py-2 text-center text-slate-600">
                          —
                        </td>
                      );
                    }
                    const active = collected.includes(v);
                    const st = VARIANT_STYLES[v];
                    return (
                      <td key={v} className="px-0.5 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => onToggleDroidex(d.id, v)}
                          title={`${d.name} · ${st.label}`}
                          className={`mx-auto flex h-6 w-full max-w-[34px] items-center justify-center rounded-lg border transition-all ${
                            active
                              ? `${st.badgeBg} ${st.border} ${st.text} shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]`
                              : 'border-white/[0.08] bg-white/[0.025] text-slate-600 hover:border-white/25 hover:text-slate-200'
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
