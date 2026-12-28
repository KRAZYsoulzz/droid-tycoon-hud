import { useMemo } from 'react';
import { getVariantLabel, getVariantTextClass } from '../data';
import {
  getNextRebirthProgress,
  getUpcomingNeeds,
  type NextRebirthProgress,
} from './sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type { AdvisorOptions, RebirthSlotStatus, UpcomingNeed } from '../types/game';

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
  state: Pick<TrackerState, 'inventory' | 'cycleId' | 'currentRebirth' | 'advisorOptions'>,
  precomputed?: {
    nextRbProgress?: NextRebirthProgress;
    upcomingNeeds?: UpcomingNeed[];
  }
) {
  const precomputedNextRb = precomputed?.nextRbProgress;
  const precomputedUpcomingNeeds = precomputed?.upcomingNeeds;

  const nextRb = useMemo(
    () =>
      precomputedNextRb ??
      getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth),
    [precomputedNextRb, state.inventory, state.cycleId, state.currentRebirth]
  );

  const upcomingNeeds = useMemo(
    () =>
      precomputedUpcomingNeeds ??
      getUpcomingNeeds(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions.lookaheadScope,
        state.advisorOptions.targetRebirth
      ),
    [
      precomputedUpcomingNeeds,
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
