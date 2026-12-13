import React, { useMemo, useState } from 'react';
import { Check, Compass, Search, X } from 'lucide-react';
import { GAME_DATA } from '../../data';
import type { CycleId } from '../../types/game';
import { VariantBadge } from '../Badges';

interface CycleFinderModalProps {
  currentCycleId: CycleId;
  currentRebirth: number;
  onSelectCycle: (cycleId: CycleId, targetRb?: number) => void;
  onClose: () => void;
}

const ALL_DROID_IDS = Object.keys(GAME_DATA.droids).sort((a, b) => a.localeCompare(b));

export const CycleFinderModal: React.FC<CycleFinderModalProps> = ({
  currentCycleId,
  currentRebirth,
  onSelectCycle,
  onClose,
}) => {
  const [targetRb, setTargetRb] = useState(Math.min(50, Math.max(1, currentRebirth + 1)));
  const [query, setQuery] = useState('');
  const [selectedDroids, setSelectedDroids] = useState<string[]>([]);

  const matchingDroids = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    return ALL_DROID_IDS.filter((id) => id.includes(q) && !selectedDroids.includes(id)).slice(0, 8);
  }, [query, selectedDroids]);

  const cycleMatches = useMemo(() => {
    return GAME_DATA.cycles
      .map((cycle) => {
        const step = cycle.steps.find((s) => s.to === targetRb);
        const reqIds = step ? step.reqs.map((r) => r.droid) : [];
        const matchedCount = selectedDroids.filter((d) => reqIds.includes(d)).length;
        const exactMatch = selectedDroids.length > 0 && matchedCount === selectedDroids.length;
        return { cycle, step, matchedCount, exactMatch };
      })
      .sort((a, b) => b.matchedCount - a.matchedCount || a.cycle.number - b.cycle.number);
  }, [selectedDroids, targetRb]);

  const toggleDroid = (id: string) => {
    setSelectedDroids((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev
    );
    setQuery('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-white/[0.12] bg-[#13161D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Compass className="h-4 w-4 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold text-white">Discover My Rebirth Path</h2>
              <p className="text-xs text-zinc-400">
                Enter your next Rebirth # and 1–3 required droids from your in-game Rebirth screen.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Step & Droid Picker */}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <span>Next Rebirth #</span>
              <input
                type="number"
                min={1}
                max={50}
                value={targetRb}
                onChange={(e) => setTargetRb(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="font-mono-tabular w-16 rounded-lg border border-white/[0.12] bg-[#090A0D] px-2.5 py-1.5 text-xs font-bold text-amber-300 outline-none focus:border-amber-400/70"
              />
            </label>

            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Type a required droid (e.g. GONK, R9, IG)..."
                className="w-full rounded-lg border border-white/[0.12] bg-[#090A0D] py-1.5 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
              />
            </div>
          </div>

          {/* Live Search Suggestions */}
          {matchingDroids.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {matchingDroids.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleDroid(id)}
                  className="rounded-md border border-white/[0.12] bg-[#191D26] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:border-amber-400/60 hover:text-amber-300"
                >
                  + {id}
                </button>
              ))}
            </div>
          )}

          {/* Selected Droids */}
          {selectedDroids.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-zinc-500">Matching:</span>
              {selectedDroids.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleDroid(id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <span>{id}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedDroids([])}
                className="text-zinc-400 hover:text-white"
              >
                Clear
              </button>
            </div>
          )}

          {/* Ranked Paths P1-P6 */}
          <div className="max-h-[320px] divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/[0.08] bg-[#0E1015] hud-scroll">
            {cycleMatches.map(({ cycle, step, matchedCount, exactMatch }) => {
              const isCurrent = cycle.id === currentCycleId;
              return (
                <div
                  key={cycle.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
                    exactMatch ? 'bg-emerald-500/[0.08]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-white">
                        Path {cycle.number} ({cycle.id})
                      </span>
                      {isCurrent && (
                        <span className="text-[11px] font-medium text-zinc-400">· Active</span>
                      )}
                      {exactMatch && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400">
                          <Check className="h-3.5 w-3.5" />
                          Matches all {matchedCount}
                        </span>
                      )}
                    </div>
                    {step && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                        {step.reqs.map((r) => {
                          const hit = selectedDroids.includes(r.droid);
                          return (
                            <span
                              key={r.droid}
                              className={`inline-flex items-center gap-1.5 ${
                                hit ? 'font-bold text-emerald-300' : 'text-zinc-300'
                              }`}
                            >
                              <span>{r.droid}</span>
                              <VariantBadge variant={r.tier} compact />
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectCycle(cycle.id, Math.max(0, targetRb - 1));
                      onClose();
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                      exactMatch
                        ? 'bg-emerald-500 text-[#090A0D] hover:bg-emerald-400'
                        : 'border border-white/[0.12] bg-[#161A23] text-zinc-200 hover:border-amber-400/60 hover:text-amber-300'
                    }`}
                  >
                    Use Path {cycle.number}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
