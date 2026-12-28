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

interface TopBarHudProps {
  state: TrackerState;
  nextRbProgress?: NextRebirthProgress;
  upcomingNeeds?: UpcomingNeed[];
  isClickThrough: boolean;
  onToggleMode: () => void;
  onToggleClickThrough: () => void;
  onChangeRebirth: (rb: number) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => void;
  onMinimize: () => void;
  onClose: () => void;
}

export const TopBarHud: React.FC<TopBarHudProps> = ({
  state,
  nextRbProgress,
  upcomingNeeds: upcomingNeedsProp,
  isClickThrough,
  onToggleMode,
  onToggleClickThrough,
  onChangeRebirth,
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

  const handleWheelHorizontal = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  };

  return (
    <div
      className="glass-shell-solid relative flex h-full w-full items-stretch gap-2.5 overflow-hidden rounded-[18px] border border-white/[0.16] px-3 py-1.5 text-slate-100"
      style={isElectron ? undefined : { opacity: state.overlayOpacity }}
    >
      {/* Left: Live Status + RB Stepper */}
      <div className="app-drag flex shrink-0 items-center gap-2 pr-2 border-r border-white/[0.1]">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            state.autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
          }`}
          aria-hidden="true"
        />
        <div className="app-no-drag flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5">
          <button
            type="button"
            onClick={() => onChangeRebirth(Math.max(0, state.currentRebirth - 1))}
            className="px-1 text-[11px] font-bold text-slate-400 hover:text-white"
            title="Previous Rebirth"
          >
            −
          </button>
          <span className="font-mono-tabular whitespace-nowrap text-[11.5px] font-bold text-white">
            RB {state.currentRebirth}
          </span>
          <button
            type="button"
            onClick={() => onChangeRebirth(state.currentRebirth + 1)}
            className="px-1 text-[11px] font-bold text-slate-400 hover:text-white"
            title="Next Rebirth"
          >
            +
          </button>
        </div>
        {nextRb.step && (
          <div className="hidden sm:flex flex-col leading-tight">
            <span className="font-mono-tabular text-[10px] font-semibold text-amber-300">
              {nextRb.step.credits}
            </span>
            <span className="font-mono-tabular text-[9.5px] text-slate-400">
              {nextRb.metCount}/{nextRb.slots.length} ready
            </span>
          </div>
        )}
      </div>

      {/* Center-Left: Current RB Requirement Slots (full bar height) */}
      {nextRb.step && (
        <div className="app-no-drag flex shrink-0 items-stretch gap-1.5 pr-2 border-r border-white/[0.1]">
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
                    ? `${slot.droid} Ready (double-click to unmark)`
                    : `Double-click to mark ${fulfillTargetId} (${needLabel}) owned`
                }
                className={`flex h-full items-center gap-2 rounded-xl border px-3 py-1 text-left transition-colors ${
                  isReady
                    ? 'border-emerald-400/40 bg-emerald-500/12'
                    : isUpgrade
                    ? 'border-sky-400/35 bg-sky-500/10 hover:bg-sky-500/15'
                    : 'border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08]'
                }`}
              >
                <div className="flex flex-col justify-center leading-tight">
                  <div className="whitespace-nowrap text-[12px] font-bold text-white">
                    {slot.droid}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap">
                    <span className={needText}>{needLabel}</span>
                    {isUpgrade && typeof slot.upgradeChipsNeeded === 'number' && (
                      <span className="font-mono-tabular text-sky-300">
                        · {formatChipCost(slot.upgradeChipsNeeded)}
                      </span>
                    )}
                  </div>
                </div>
                {isReady ? (
                  <Check className="h-4 w-4 shrink-0 text-emerald-300" />
                ) : (
                  <Plus className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Center-Right: Horizontally Scrollable Needed List (No Scrollbar, full bar height) */}
      <div
        onWheel={handleWheelHorizontal}
        className="app-no-drag flex min-w-0 flex-1 items-stretch gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <span className="flex shrink-0 items-center text-[9.5px] font-bold uppercase tracking-wider text-slate-400 pr-0.5">
          Need ({upcomingNeeds.length})
        </span>
        {upcomingNeeds.length === 0 ? (
          <span className="flex items-center whitespace-nowrap text-[11px] font-semibold text-emerald-300">
            All set through {goalRbLabel}!
          </span>
        ) : (
          upcomingNeeds.map((need) => {
            const needLabel = getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour);
            const needText = getVariantTextClass(need.nextRequiredVariant, need.nextRequiredColour);
            const targetId =
              need.status === 'NEEDS_UPGRADE' &&
              need.bestOwnedDroidId &&
              need.bestOwnedDroidId !== need.droidId
                ? need.bestOwnedDroidId
                : need.droidId;
            return (
              <button
                key={need.droidId}
                type="button"
                onDoubleClick={() =>
                  onFulfillRebirthReq(targetId, need.nextRequiredVariant, need.nextRequiredColour)
                }
                title={`Double-click to mark ${targetId} (${needLabel}) owned · RB ${need.firstNeededRb}`}
                className="flex h-full shrink-0 flex-col justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-left leading-tight transition-colors hover:bg-white/[0.08]"
              >
                <div className="flex items-center gap-1.5 text-[11px] whitespace-nowrap">
                  <span className="font-bold text-slate-100">{need.droidId}</span>
                  <span className="font-mono-tabular text-[9.5px] text-slate-400">
                    RB{need.firstNeededRb}
                  </span>
                </div>
                <div className="flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap">
                  <span className={needText}>{needLabel}</span>
                  {typeof need.upgradeChipsNeeded === 'number' && (
                    <span className="font-mono-tabular text-[9.5px] text-sky-300">
                      · {formatChipCost(need.upgradeChipsNeeded)}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Right: Window Controls */}
      <div className="app-no-drag flex shrink-0 items-center gap-1 pl-2 border-l border-white/[0.1]">
        <button
          type="button"
          onClick={onToggleClickThrough}
          title="Click-through lock (F8)"
          className={`rounded-lg p-1 transition-colors ${
            isClickThrough ? 'bg-sky-400/20 text-sky-200' : 'text-slate-400 hover:bg-white/[0.09] hover:text-white'
          }`}
        >
          {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={onToggleMode}
          title="Cycle Mode: HUD → Mini → Bar → Deck (F10)"
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-sky-200"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onMinimize}
          title="Minimize"
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {isElectron && (
        <WindowResizeHandles
          minWidth={560}
          maxWidth={3840}
          minHeight={52}
          maxHeight={220}
          label="Top Bar"
          onResize={(w, h, finalize, x, y) => void window.droidHud?.resizeHud?.(w, h, finalize, x, y)}
        />
      )}
    </div>
  );
};
