import { VARIANT_RANK, getNextVariant, getPreviousVariant } from '../data';
import type { VariantId } from '../types/game';
import { verifyUpgradeOutcome } from './sellStateMachine';

export { verifyUpgradeOutcome };

export const UPGRADE_VERIFICATION_WINDOW_MS = 2_400;

export interface PendingUpgradeSnapshot {
  droidId: string;
  fromVariant: VariantId;
  toVariant: VariantId;
  chipCost: number | null;
  preChips: number | null;
  openedAt: number;
  closedAt: number | null;
  verificationDeadlineAt: number | null;
}

export interface UpgradeMachineState {
  pending: PendingUpgradeSnapshot | null;
  latestRawChips: number | null;
  currentScreenKind: string;
}

export type UpgradeCommitSource =
  | 'chips_verified'
  | 'modal_step_advance'
  | 'card_verified';

export type UpgradeMachineAction =
  | { type: 'none' }
  | { type: 'request_hud_refresh'; droidId: string }
  | {
      type: 'commit_upgrade';
      droidId: string;
      fromVariant: VariantId;
      toVariant: VariantId;
      source: UpgradeCommitSource;
    }
  | {
      type: 'cancelled';
      droidId: string;
      reason: 'chips_unchanged' | 'returned_to_unupgraded_card';
    }
  | {
      type: 'expired';
      droidId: string;
      reason: 'verification_timeout' | 'switched_droid';
    };

export interface UpgradeModalObservation {
  droidId: string;
  fromVariant: VariantId | null;
  toVariant: VariantId | null;
  chipCost: number | null;
  viewedVariant?: VariantId | null;
  ownedFallbackVariant?: VariantId | null;
  fallbackChips?: number | null;
}

export interface UpgradeTransitionOptions {
  canRefreshHud?: boolean;
  cardInfo?: { droidId: string; variant: VariantId | null } | null;
}

export function createInitialUpgradeMachineState(): UpgradeMachineState {
  return {
    pending: null,
    latestRawChips: null,
    currentScreenKind: 'hud',
  };
}

export function canVerifyUpgradeChips(
  preChips: number | null,
  chipCost: number | null
): boolean {
  return (
    preChips != null &&
    chipCost != null &&
    Number.isFinite(preChips) &&
    Number.isFinite(chipCost) &&
    preChips > 0 &&
    chipCost >= Math.max(20, preChips * 0.015)
  );
}

function isExpiredPending(pending: PendingUpgradeSnapshot, now: number): boolean {
  return (
    pending.closedAt !== null &&
    pending.verificationDeadlineAt !== null &&
    now >= pending.verificationDeadlineAt
  );
}

/**
 * Records the latest raw parsed Upgrade Chips count (unblocked by guardCurrency)
 * and, if a closed pending upgrade is awaiting chip verification, evaluates it.
 */
export function onHudChipsObserved(
  state: UpgradeMachineState,
  rawChips: number | null,
  now: number
): { next: UpgradeMachineState; action: UpgradeMachineAction } {
  const nextLatestRawChips =
    rawChips !== null && Number.isFinite(rawChips) && rawChips >= 0
      ? rawChips
      : state.latestRawChips;

  const pending = state.pending;
  if (!pending || pending.closedAt === null) {
    return {
      next: { ...state, latestRawChips: nextLatestRawChips },
      action: { type: 'none' },
    };
  }

  if (isExpiredPending(pending, now)) {
    return {
      next: {
        ...state,
        latestRawChips: nextLatestRawChips,
        pending: null,
      },
      action: {
        type: 'expired',
        droidId: pending.droidId,
        reason: 'verification_timeout',
      },
    };
  }

  if (rawChips === null || !Number.isFinite(rawChips)) {
    return {
      next: { ...state, latestRawChips: nextLatestRawChips },
      action: { type: 'none' },
    };
  }

  const outcome = verifyUpgradeOutcome(pending.preChips, pending.chipCost, rawChips);
  if (outcome === 'confirmed') {
    return {
      next: {
        ...state,
        latestRawChips: nextLatestRawChips,
        pending: null,
      },
      action: {
        type: 'commit_upgrade',
        droidId: pending.droidId,
        fromVariant: pending.fromVariant,
        toVariant: pending.toVariant,
        source: 'chips_verified',
      },
    };
  }

  if (outcome === 'cancelled') {
    return {
      next: {
        ...state,
        latestRawChips: nextLatestRawChips,
        pending: null,
      },
      action: {
        type: 'cancelled',
        droidId: pending.droidId,
        reason: 'chips_unchanged',
      },
    };
  }

  // 'unverifiable': keep pending until verificationDeadlineAt (fail closed on timeout)
  return {
    next: { ...state, latestRawChips: nextLatestRawChips },
    action: { type: 'none' },
  };
}

/**
 * Called whenever OCR observes an open Upgrade Modal.
 * - Switching to a different droid drops/expires any previous pending upgrade without promoting.
 * - In-modal tier or chip-cost step increases immediately commit the completed step.
 */
export function onUpgradeModalSeen(
  state: UpgradeMachineState,
  modal: UpgradeModalObservation,
  now: number
): { next: UpgradeMachineState; action: UpgradeMachineAction } {
  const { droidId, fromVariant, toVariant, chipCost } = modal;
  const prevPending = state.pending;
  const inferredFromTo = toVariant ? getPreviousVariant(toVariant) : null;
  const parsedFrom = fromVariant ?? inferredFromTo ?? null;
  const parsedTo = toVariant ?? (parsedFrom ? getNextVariant(parsedFrom) : null);

  let action: UpgradeMachineAction = { type: 'none' };

  // Switching to another droid's upgrade modal must NEVER force-promote an unverified prior droid.
  const switchedDroid = Boolean(prevPending && prevPending.droidId !== droidId);
  if (switchedDroid && prevPending) {
    action = {
      type: 'expired',
      droidId: prevPending.droidId,
      reason: 'switched_droid',
    };
  }

  const sameDroidPending =
    prevPending && prevPending.droidId === droidId && !isExpiredPending(prevPending, now)
      ? prevPending
      : null;

  const chipAdvanced =
    Boolean(sameDroidPending) &&
    chipCost != null &&
    sameDroidPending!.chipCost != null &&
    chipCost > sameDroidPending!.chipCost;
  const tierAdvanced =
    Boolean(sameDroidPending) &&
    ((parsedFrom != null &&
      VARIANT_RANK[parsedFrom] > VARIANT_RANK[sameDroidPending!.fromVariant]) ||
      (parsedTo != null &&
        VARIANT_RANK[parsedTo] > VARIANT_RANK[sameDroidPending!.toVariant]));
  const advancedStep = chipAdvanced || tierAdvanced;

  const liveChips = state.latestRawChips ?? modal.fallbackChips ?? null;

  let resolvedFrom: VariantId =
    parsedFrom ?? modal.viewedVariant ?? modal.ownedFallbackVariant ?? 'BASE';
  let resolvedTo: VariantId | null = parsedTo ?? getNextVariant(resolvedFrom);

  if (advancedStep && sameDroidPending) {
    // If OCR skipped an intermediate tier (e.g. BASE -> GOLD straight to DIAMOND -> RAINBOW),
    // promote directly to the new visible `from` tier so inventory stays synced.
    const promotedTo =
      parsedFrom && VARIANT_RANK[parsedFrom] > VARIANT_RANK[sameDroidPending.toVariant]
        ? parsedFrom
        : sameDroidPending.toVariant;

    action = {
      type: 'commit_upgrade',
      droidId: sameDroidPending.droidId,
      fromVariant: sameDroidPending.fromVariant,
      toVariant: promotedTo,
      source: 'modal_step_advance',
    };

    resolvedFrom =
      parsedFrom && VARIANT_RANK[parsedFrom] >= VARIANT_RANK[promotedTo]
        ? parsedFrom
        : promotedTo;
    resolvedTo =
      parsedTo && VARIANT_RANK[parsedTo] > VARIANT_RANK[resolvedFrom]
        ? parsedTo
        : getNextVariant(resolvedFrom);

    // If the droid reached max upgradeable tier, do not arm a self-promotion.
    if (!resolvedTo || resolvedTo === resolvedFrom) {
      return {
        next: {
          ...state,
          currentScreenKind: 'upgrade_modal',
          pending: null,
        },
        action,
      };
    }

    // Estimate updated preChips if HUD chips haven't refreshed yet after one or more in-modal clicks.
    let nextPreChips = liveChips;
    if (
      sameDroidPending.preChips != null &&
      sameDroidPending.chipCost != null &&
      (liveChips == null || liveChips >= sameDroidPending.preChips)
    ) {
      nextPreChips = Math.max(0, sameDroidPending.preChips - sameDroidPending.chipCost);
    }

    return {
      next: {
        ...state,
        currentScreenKind: 'upgrade_modal',
        pending: {
          droidId,
          fromVariant: resolvedFrom,
          toVariant: resolvedTo,
          chipCost: chipCost ?? null,
          preChips: nextPreChips,
          openedAt: now,
          closedAt: null,
          verificationDeadlineAt: null,
        },
      },
      action,
    };
  }

  if (sameDroidPending && !parsedFrom && !parsedTo) {
    // Keep previous tier if a mid-animation frame only read the droid name.
    resolvedFrom = sameDroidPending.fromVariant;
    resolvedTo = sameDroidPending.toVariant;
  }

  if (!resolvedTo || resolvedTo === resolvedFrom) {
    return {
      next: {
        ...state,
        currentScreenKind: 'upgrade_modal',
        pending: null,
      },
      action,
    };
  }

  const preChips =
    sameDroidPending && sameDroidPending.closedAt === null && sameDroidPending.preChips != null
      ? sameDroidPending.preChips
      : liveChips ?? sameDroidPending?.preChips ?? null;

  return {
    next: {
      ...state,
      currentScreenKind: 'upgrade_modal',
      pending: {
        droidId,
        fromVariant: resolvedFrom,
        toVariant: resolvedTo,
        chipCost: chipCost ?? sameDroidPending?.chipCost ?? null,
        preChips,
        openedAt: sameDroidPending?.openedAt ?? now,
        closedAt: null,
        verificationDeadlineAt: null,
      },
    },
    action,
  };
}

/**
 * Unified modal transition handler for both the frame-scan path and the push-stream
 * `modal_transition` path. Never auto-promotes on close.
 */
export function onUpgradeModalTransition(
  state: UpgradeMachineState,
  nextKind: string,
  now: number,
  options?: UpgradeTransitionOptions
): { next: UpgradeMachineState; action: UpgradeMachineAction } {
  const pending = state.pending;

  if (!pending) {
    return {
      next: { ...state, currentScreenKind: nextKind },
      action: { type: 'none' },
    };
  }

  if (nextKind === 'upgrade_modal') {
    return {
      next: { ...state, currentScreenKind: 'upgrade_modal' },
      action: { type: 'none' },
    };
  }

  if (isExpiredPending(pending, now)) {
    return {
      next: {
        ...state,
        currentScreenKind: nextKind,
        pending: null,
      },
      action: {
        type: 'expired',
        droidId: pending.droidId,
        reason: 'verification_timeout',
      },
    };
  }

  // Returning directly to the unupgraded Droid Card proves the upgrade was cancelled.
  if (
    nextKind === 'droid_card' &&
    options?.cardInfo &&
    options.cardInfo.droidId === pending.droidId &&
    options.cardInfo.variant === pending.fromVariant
  ) {
    return {
      next: {
        ...state,
        currentScreenKind: 'droid_card',
        pending: null,
      },
      action: {
        type: 'cancelled',
        droidId: pending.droidId,
        reason: 'returned_to_unupgraded_card',
      },
    };
  }

  // Already closed and awaiting verification -> keep existing deadline without re-triggering refresh.
  if (pending.closedAt !== null) {
    return {
      next: { ...state, currentScreenKind: nextKind },
      action: { type: 'none' },
    };
  }

  const closedPending: PendingUpgradeSnapshot = {
    ...pending,
    closedAt: now,
    verificationDeadlineAt: now + UPGRADE_VERIFICATION_WINDOW_MS,
  };

  const shouldRefreshHud =
    nextKind !== 'droid_card' &&
    Boolean(options?.canRefreshHud) &&
    canVerifyUpgradeChips(pending.preChips, pending.chipCost);

  return {
    next: {
      ...state,
      currentScreenKind: nextKind,
      pending: closedPending,
    },
    action: shouldRefreshHud
      ? { type: 'request_hud_refresh', droidId: pending.droidId }
      : { type: 'none' },
  };
}

/**
 * Called when an owned Droid Card is scanned after closing an Upgrade Modal.
 * - Seeing the promoted `toVariant` commits the upgrade (`card_verified`) and suppresses auto-add.
 * - Seeing the unupgraded `fromVariant` cancels the pending upgrade.
 */
export function onUpgradeDroidCardScanned(
  state: UpgradeMachineState,
  card: { droidId: string; variant: VariantId },
  now: number
): { next: UpgradeMachineState; action: UpgradeMachineAction; suppressCardAdd: boolean } {
  const pending = state.pending;
  if (!pending) {
    return { next: state, action: { type: 'none' }, suppressCardAdd: false };
  }

  if (isExpiredPending(pending, now)) {
    return {
      next: { ...state, pending: null },
      action: {
        type: 'expired',
        droidId: pending.droidId,
        reason: 'verification_timeout',
      },
      suppressCardAdd: false,
    };
  }

  if (pending.droidId !== card.droidId) {
    return { next: state, action: { type: 'none' }, suppressCardAdd: false };
  }

  if (card.variant === pending.toVariant) {
    return {
      next: { ...state, pending: null },
      action: {
        type: 'commit_upgrade',
        droidId: pending.droidId,
        fromVariant: pending.fromVariant,
        toVariant: pending.toVariant,
        source: 'card_verified',
      },
      suppressCardAdd: true,
    };
  }

  if (card.variant === pending.fromVariant) {
    return {
      next: { ...state, pending: null },
      action: {
        type: 'cancelled',
        droidId: pending.droidId,
        reason: 'returned_to_unupgraded_card',
      },
      suppressCardAdd: false,
    };
  }

  // Different tier of the same droid while upgrade verification is still in flight:
  // avoid auto-adding a ghost duplicate while verification finishes.
  return { next: state, action: { type: 'none' }, suppressCardAdd: true };
}

/**
 * Fails closed when the verification window elapses without positive evidence.
 * Never commits an unverified upgrade.
 */
export function onUpgradeVerificationTimeout(
  state: UpgradeMachineState,
  now: number
): { next: UpgradeMachineState; action: UpgradeMachineAction } {
  const pending = state.pending;
  if (!pending || !isExpiredPending(pending, now)) {
    return { next: state, action: { type: 'none' } };
  }

  return {
    next: { ...state, pending: null },
    action: {
      type: 'expired',
      droidId: pending.droidId,
      reason: 'verification_timeout',
    },
  };
}
