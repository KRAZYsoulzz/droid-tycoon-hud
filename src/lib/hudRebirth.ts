import { useMemo } from 'react';
import { getVariantLabel, getVariantTextClass } from '../data';
import { getNextRebirthProgress, getUpcomingNeeds } from './sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type { AdvisorOptions, RebirthSlotStatus } from '../types/game';

export interface RebirthSlotView {
  needLabel: string;
  needText: string;
  isReady: boolean;
  isUpgrade: boolean;
  fulfillTargetId: string;
}

export function formatGoalRbLabel(
  lookaheadScope: AdvisorOptions['lookaheadScope'],
  targetRebirth: number,
  currentRebirth: number
): string {
  if (lookaheadScope === 'all') return 'RB 50';
  if (lookaheadScope === 'next5') return `RB ${Math.min(50, currentRebirth + 5)}`;
  if (lookaheadScope === 'next10') return `RB ${Math.min(50, currentRebirth + 10)}`;
  return `RB ${Math.max(currentRebirth + 1, Math.min(50, targetRebirth))}`;
}

export function deriveRebirthSlotView(slot: RebirthSlotStatus): RebirthSlotView {
  const needLabel = getVariantLabel(slot.requiredTier, slot.requiredColour);
  const needText = getVariantTextClass(slot.requiredTier, slot.requiredColour);
  const isReady = slot.status === 'MET';
  const isUpgrade = slot.status === 'UPGRADE_OWNED';
  const fulfillTargetId =
    isUpgrade && slot.fulfilledViaShortcut ? slot.fulfilledViaShortcut : slot.droid;

  return {
    needLabel,
    needText,
    isReady,
    isUpgrade,
    fulfillTargetId,
  };
}

export function useRebirthDerivedState(
  state: Pick<TrackerState, 'inventory' | 'cycleId' | 'currentRebirth' | 'advisorOptions'>
) {
  const nextRb = useMemo(
    () => getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth),
    [state.inventory, state.cycleId, state.currentRebirth]
  );

  const upcomingNeeds = useMemo(
    () =>
      getUpcomingNeeds(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions.lookaheadScope,
        state.advisorOptions.targetRebirth
      ),
    [
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth,
    ]
  );

  const pendingNeeds = useMemo(
    () => upcomingNeeds.filter((n) => n.status !== 'READY'),
    [upcomingNeeds]
  );

  const goalRbLabel = useMemo(
    () =>
      formatGoalRbLabel(
        state.advisorOptions.lookaheadScope,
        state.advisorOptions.targetRebirth,
        state.currentRebirth
      ),
    [
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth,
      state.currentRebirth,
    ]
  );

  return {
    nextRb,
    upcomingNeeds,
    pendingNeeds,
    goalRbLabel,
  };
}
