import { createInitialSellMachineState, type SellMachineState } from './sellStateMachine';

export interface SuperRebirthTransientRefs {
  sellMachineRef: { current: SellMachineState };
  lastCardKeyRef: { current: string | null };
  lastRebirthKeyRef: { current: string | null };
  lastSuperKeyRef: { current: string | null };
  pendingUpgradeRef: { current: { fallbackTimerId?: number } | null };
  pendingCardAddRef: { current: unknown | null };
  pendingTurnInRef: { current: unknown | null };
  rbPeakCreditsRef: { current: unknown | null };
  openCardLockedVariantRef: { current: unknown | null };
  recentCardVariantRef: { current: unknown | null };
  lastUpgradeLogKeyRef: { current: string | null };
}

/**
 * Clears all transient scan/modal refs and cancels any pending upgrade fallback timer
 * when performing a Super Rebirth so stale pre-rebirth state cannot leak into the new cycle.
 */
export function resetSuperRebirthTransientRefs(
  refs: SuperRebirthTransientRefs,
  clearTimeoutFn: (id: number) => void = (id) => window.clearTimeout(id)
): void {
  const fallbackTimerId = refs.pendingUpgradeRef.current?.fallbackTimerId;
  if (fallbackTimerId !== undefined) {
    clearTimeoutFn(fallbackTimerId);
  }
  refs.sellMachineRef.current = createInitialSellMachineState();
  refs.lastCardKeyRef.current = null;
  refs.lastRebirthKeyRef.current = null;
  refs.lastSuperKeyRef.current = null;
  refs.pendingUpgradeRef.current = null;
  refs.pendingCardAddRef.current = null;
  refs.pendingTurnInRef.current = null;
  refs.rbPeakCreditsRef.current = null;
  refs.openCardLockedVariantRef.current = null;
  refs.recentCardVariantRef.current = null;
  refs.lastUpgradeLogKeyRef.current = null;
}
