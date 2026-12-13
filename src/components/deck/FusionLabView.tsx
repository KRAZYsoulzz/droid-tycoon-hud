import React, { useMemo, useState } from 'react';
import { Check, FlaskConical } from 'lucide-react';
import {
  GAME_DATA,
  UPGRADEABLE_VARIANTS,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatCompactNumber,
} from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type { VariantId } from '../../types/game';
import { RarityBadge, VariantBadge } from '../Badges';

interface FusionLabViewProps {
  state: TrackerState;
}

export const FusionLabView: React.FC<FusionLabViewProps> = ({ state }) => {
  const [targetVariant, setTargetVariant] = useState<VariantId>('BASE');
  const [onlyReady, setOnlyReady] = useState(false);

  const evaluated = useMemo(() => {
    const targetRank = VARIANT_RANK[targetVariant];
    return Object.entries(GAME_DATA.fusionRecipes).map(([resultId, ingredients]) => {
      const meta = GAME_DATA.droids[resultId];
      const shortcut = GAME_DATA.fusionShortcuts[resultId];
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
      const metCount = ingStatus.filter((s) => s.met).length;
      const income = meta?.income?.[targetVariant];

      return { resultId, meta, shortcut, ingStatus, allReady, metCount, income };
    });
  }, [state.inventory, targetVariant]);

  const readyCount = evaluated.filter((e) => e.allReady).length;
  const visible = onlyReady ? evaluated.filter((e) => e.allReady) : evaluated;
  const vStyle = VARIANT_STYLES[targetVariant];

  return (
    <div className="space-y-4">
      {/* Header & Target Variant Selector */}
      <section className="carbon-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-fuchsia-400" />
            <h2 className="font-display text-base font-bold text-white">
              {evaluated.length} Recipes
            </h2>
            {readyCount > 0 && (
              <span className="font-mono-tabular text-xs font-bold text-emerald-400">
                · {readyCount} ready
              </span>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-300">
            <input
              type="checkbox"
              checked={onlyReady}
              onChange={(e) => setOnlyReady(e.target.checked)}
              className="accent-emerald-500"
            />
            Ready only
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.06] pt-3">
          {UPGRADEABLE_VARIANTS.map((v) => {
            const active = targetVariant === v;
            const st = VARIANT_STYLES[v];
            return (
              <button
                key={v}
                type="button"
                onClick={() => setTargetVariant(v)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-white/[0.14] text-white'
                    : 'text-zinc-400 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <span className={`h-2 w-2 rounded-[2px] ${st.swatch}`} aria-hidden="true" />
                {st.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2-Column Recipe Grid */}
      {visible.length === 0 ? (
        <div className="carbon-panel rounded-xl py-12 text-center">
          <p className="font-display text-sm font-bold text-zinc-300">
            No {vStyle.label} recipes ready
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visible.map(({ resultId, meta, shortcut, ingStatus, allReady, metCount, income }) => (
            <div
              key={resultId}
              className={`carbon-panel relative overflow-hidden rounded-xl ${
                allReady ? 'border-emerald-500/40 bg-emerald-500/[0.05]' : ''
              }`}
            >
              <div className={`h-[2.5px] w-full ${vStyle.bar}`} aria-hidden="true" />
              <div className="p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-display truncate text-[15px] font-bold text-white">
                      {resultId}
                    </span>
                    {meta && <RarityBadge rarity={meta.rarity} />}
                    <VariantBadge variant={targetVariant} compact />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {typeof income === 'number' && (
                      <span className="font-mono-tabular text-xs font-semibold text-amber-300">
                        {formatCompactNumber(income)}/s
                      </span>
                    )}
                    <span
                      className={`font-mono-tabular text-xs font-bold ${
                        allReady ? 'text-emerald-400' : 'text-zinc-500'
                      }`}
                    >
                      {allReady ? (
                        <span className="inline-flex items-center gap-1">
                          <Check className="h-3.5 w-3.5" />
                          Ready
                        </span>
                      ) : (
                        `${metCount}/3`
                      )}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 divide-x divide-white/[0.06] rounded-lg border border-white/[0.075] bg-[#0E1015]">
                  {ingStatus.map((s, idx) => (
                    <div key={`${s.ing}-${idx}`} className="px-3 py-2">
                      <div className="font-display truncate text-xs font-bold text-white">
                        {s.ing}
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] font-medium ${
                          s.met
                            ? 'text-emerald-400'
                            : s.ownedVariant
                            ? 'text-amber-300'
                            : 'text-zinc-500'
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
                  <div className="text-xs text-zinc-400">
                    Covers:{' '}
                    <span className="font-semibold text-amber-300">{shortcut.join(', ')}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
