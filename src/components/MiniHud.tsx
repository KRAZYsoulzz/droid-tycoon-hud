import React, { useMemo } from 'react';
import { Check, Lock, Maximize2, Minus, Plus, Unlock, X } from 'lucide-react';
import { formatChipCost, getVariantLabel, getVariantTextClass } from '../data';
import {
  getNextRebirthProgress,
  getUpcomingNeeds,
  type NextRebirthProgress,
} from '../lib/sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type { UpcomingNeed, VariantId } from '../types/game';
import { WindowResizeHandles } from './WindowResizeHandles';

interface MiniHudProps {
  state: TrackerState;
  nextRbProgress?: NextRebirthProgress;
  upcomingNeeds?: UpcomingNeed[];
  isClickThrough: boolean;
  onToggleMode: () => void;
  onToggleClickThrough: () => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => void;
  onMinimize: () => void;
  onClose: () => void;
}

export const MiniHud: React.FC<MiniHudProps> = ({
  state,
  nextRbProgress,
  upcomingNeeds: upcomingNeedsProp,
  isClickThrough,
  onToggleMode,
  onToggleClickThrough,
  onFulfillRebirthReq,
  onMinimize,
  onClose,
}) => {
  const isElectron = typeof window !== 'undefined' && Boolean(window.droidHud?.isElectron);

  const nextRb =
    nextRbProgress ?? getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth);

  const upcomingNeeds = useMemo(
    () =>
      (
        upcomingNeedsProp ??
        getUpcomingNeeds(
          state.inventory,
          state.cycleId,
          state.currentRebirth,
          state.advisorOptions.lookaheadScope,
          state.advisorOptions.targetRebirth
        )
      ).filter((n) => n.status !== 'READY'),
    [
      upcomingNeedsProp,
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth,
    ]
  );

  const goalRbLabel = useMemo(() => {
    const scope = state.advisorOptions.lookaheadScope;
    if (scope === 'all') return 'RB 50';
    if (scope === 'next5') return `RB ${Math.min(50, state.currentRebirth + 5)}`;
    if (scope === 'next10') return `RB ${Math.min(50, state.currentRebirth + 10)}`;
    return `RB ${Math.max(state.currentRebirth + 1, Math.min(50, state.advisorOptions.targetRebirth))}`;
  }, [
    state.advisorOptions.lookaheadScope,
    state.advisorOptions.targetRebirth,
    state.currentRebirth,
  ]);

  return (
    <div
      className="glass-shell-solid relative flex h-full w-full flex-col overflow-hidden rounded-[18px] border border-white/[0.15] text-slate-100"
      style={isElectron ? undefined : { opacity: state.overlayOpacity }}
    >
      {/* Ultra-compact Drag Header */}
      <header className="app-drag flex shrink-0 items-center justify-between gap-1 border-b border-white/[0.08] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              state.autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
            }`}
            aria-hidden="true"
          />
          <span className="font-display truncate text-[12px] font-bold text-white">
            RB {state.currentRebirth}
          </span>
          {nextRb.step && (
            <span className="font-mono-tabular text-[10px] text-slate-400">
              {nextRb.metCount}/{nextRb.slots.length}
            </span>
          )}
        </div>

        <div className="app-no-drag flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onToggleClickThrough}
            title="Click-through lock (F8)"
            className={`rounded p-0.5 transition-colors ${
              isClickThrough ? 'bg-sky-400/20 text-sky-200' : 'text-slate-400 hover:bg-white/[0.09] hover:text-white'
            }`}
          >
            {isClickThrough ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={onToggleMode}
            title="Cycle Mode: HUD → Mini → Bar → Deck (F10)"
            className="rounded p-0.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-sky-200"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize"
            className="rounded p-0.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="rounded p-0.5 text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </header>

      {/* Current RB Requirements */}
      {nextRb.step && (
        <section className="shrink-0 border-b border-white/[0.08] px-2 py-1.5">
          <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-400">
            <span>Next: RB {nextRb.step.to}</span>
            <span className="font-mono-tabular text-amber-300/90">{nextRb.step.credits}</span>
          </div>
          <div className="space-y-1">
            {nextRb.slots.map((slot) => {
              const needLabel = getVariantLabel(slot.requiredTier, slot.requiredColour);
              const needText = getVariantTextClass(slot.requiredTier, slot.requiredColour);
              const isReady = slot.status === 'MET';
              const isUpgrade = slot.status === 'UPGRADE_OWNED';
              const fulfillTargetId =
                isUpgrade && slot.fulfilledViaShortcut ? slot.fulfilledViaShortcut : slot.droid;
              return (
                <button
                  key={slot.droid}
                  type="button"
                  onDoubleClick={() =>
                    onFulfillRebirthReq(fulfillTargetId, slot.requiredTier, slot.requiredColour)
                  }
                  title={
                    isReady
                      ? 'Double-click to unmark'
                      : `Double-click to mark ${fulfillTargetId} (${needLabel}) owned`
                  }
                  className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-left transition-colors ${
                    isReady
                      ? 'border-emerald-400/35 bg-emerald-500/10'
                      : isUpgrade
                      ? 'border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/15'
                      : 'border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-bold text-white leading-tight">
                      {slot.droid}
                    </div>
                    <div className="flex items-center gap-1 text-[9.5px] leading-tight">
                      <span className={`font-semibold ${needText}`}>{needLabel}</span>
                      {isUpgrade && typeof slot.upgradeChipsNeeded === 'number' && (
                        <span className="font-mono-tabular text-sky-300">
                          · {formatChipCost(slot.upgradeChipsNeeded)}
                        </span>
                      )}
                    </div>
                  </div>
                  {isReady ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  ) : (
                    <Plus className="h-3 w-3 shrink-0 text-slate-400" />
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Needed List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="mb-1 flex items-center justify-between text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
          <span>Needed ({upcomingNeeds.length})</span>
          <span>{goalRbLabel}</span>
        </div>
        {upcomingNeeds.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-emerald-300/90">
            All set through {goalRbLabel}!
          </div>
        ) : (
          <div className="space-y-1 pb-4">
            {upcomingNeeds.map((need) => {
              const needLabel = getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour);
              const needText = getVariantTextClass(need.nextRequiredVariant, need.nextRequiredColour);
              const isPrimaryFusion =
                need.status === 'NEEDS_UPGRADE' &&
                Boolean(need.bestOwnedDroidId) &&
                need.bestOwnedDroidId !== need.droidId;
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2 py-1"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-[10.5px] leading-tight">
                      <span className="truncate font-semibold text-slate-100">{need.droidId}</span>
                      <span className="font-mono-tabular shrink-0 text-[9px] text-slate-400">
                        RB{need.firstNeededRb}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-[9.5px] leading-tight">
                      <span className={`font-semibold ${needText}`}>{needLabel}</span>
                      {isPrimaryFusion && (
                        <span className="truncate text-fuchsia-300">· {need.bestOwnedDroidId}</span>
                      )}
                      {typeof need.upgradeChipsNeeded === 'number' && (
                        <span className="font-mono-tabular text-sky-300">
                          · {formatChipCost(need.upgradeChipsNeeded)}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onFulfillRebirthReq(
                        isPrimaryFusion && need.bestOwnedDroidId
                          ? need.bestOwnedDroidId
                          : need.droidId,
                        need.nextRequiredVariant,
                        need.nextRequiredColour
                      )
                    }
                    title={`Mark ${isPrimaryFusion && need.bestOwnedDroidId ? need.bestOwnedDroidId : need.droidId} (${needLabel}) owned`}
                    className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-white/[0.09] hover:text-white"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* All-edge + corner resize handles (horizontal + vertical) */}
      {isElectron && (
        <WindowResizeHandles
          minWidth={200}
          maxWidth={520}
          minHeight={220}
          maxHeight={2000}
          label="Mini HUD"
          onResize={(w, h, finalize, x, y) => void window.droidHud?.resizeHud?.(w, h, finalize, x, y)}
        />
      )}
    </div>
  );
};
