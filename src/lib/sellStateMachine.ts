import type { VariantId } from '../types/game';

export interface ActiveCardSnapshot {
  droidId: string;
  variant: VariantId | null;
  frameHash?: string;
  seenAt: number;
}

export interface PendingSellSnapshot {
  droidId: string | null;
  variant: VariantId | null;
  armedAt: number;
  seenSellModal: boolean;
  armedBy: 'input_click_sell' | 'sell_modal';
}

export interface CompletedSellAwaitingCard {
  at: number;
  source: string;
}

export interface SellMachineState {
  activeCard: ActiveCardSnapshot | null;
  leftCardAt: number | null;
  pendingSell: PendingSellSnapshot | null;
  completedSellAwaitingCard: CompletedSellAwaitingCard | null;
  lastCommittedSaleAt: number;
  lastSellCancelledAt: number;
  currentScreenKind: string;
}

export type SellMachineAction =
  | { type: 'none' }
  | { type: 'armed'; droidId: string | null; variant: VariantId | null; source: string }
  | { type: 'cancelled'; droidId: string | null; source: string }
  | { type: 'commit_sell'; droidId: string; variant: VariantId | null; source: string }
  | { type: 'awaiting_card_for_sell'; source: string }
  | { type: 'skip_add_and_commit_sell'; droidId: string; variant: VariantId | null; source: string };

export function createInitialSellMachineState(): SellMachineState {
  return {
    activeCard: null,
    leftCardAt: null,
    pendingSell: null,
    completedSellAwaitingCard: null,
    lastCommittedSaleAt: 0,
    lastSellCancelledAt: 0,
    currentScreenKind: 'hud',
  };
}

function getFreshActiveCard(state: SellMachineState, now: number): ActiveCardSnapshot | null {
  if (!state.activeCard) return null;
  if (now - state.activeCard.seenAt > 45_000) return null;
  return state.activeCard;
}

/**
 * Called when a Droid Card OCR result resolves (either from Thread 2 push-stream or manual scan).
 */
export function onDroidCardResolved(
  state: SellMachineState,
  card: { droidId: string; variant: VariantId | null; frameHash?: string },
  now: number
): { next: SellMachineState; action: SellMachineAction } {
  // Sub-70ms fast-sell race condition backfill:
  // User opened card, pressed F -> clicked SELL before Thread 2 OCR finished!
  if (
    state.completedSellAwaitingCard &&
    now - state.completedSellAwaitingCard.at <= 3_000
  ) {
    const src = state.completedSellAwaitingCard.source;
    return {
      next: {
        ...state,
        activeCard: null,
        leftCardAt: null,
        pendingSell: null,
        completedSellAwaitingCard: null,
        lastCommittedSaleAt: now,
      },
      action: {
        type: 'skip_add_and_commit_sell',
        droidId: card.droidId,
        variant: card.variant,
        source: `${src}+backfill`,
      },
    };
  }

  // If sell was already armed via F / click_sell before card OCR completed, backfill pendingSell!
  if (state.pendingSell && !state.pendingSell.droidId && now - state.pendingSell.armedAt <= 4_000) {
    return {
      next: {
        ...state,
        activeCard: { ...card, seenAt: now },
        leftCardAt: null,
        pendingSell: {
          ...state.pendingSell,
          droidId: card.droidId,
          variant: card.variant,
        },
      },
      action: { type: 'none' },
    };
  }

  // If user returned to the SAME card after seeing sell_modal (clicked CLOSE / Esc), cancel pendingSell!
  if (state.pendingSell && state.pendingSell.seenSellModal) {
    const sameDroid =
      state.pendingSell.droidId &&
      state.pendingSell.droidId === card.droidId &&
      (!state.pendingSell.variant || !card.variant || state.pendingSell.variant === card.variant);
    if (sameDroid) {
      const cancelledId = state.pendingSell.droidId;
      return {
        next: {
          ...state,
          activeCard: { ...card, seenAt: now },
          leftCardAt: null,
          pendingSell: null,
          lastSellCancelledAt: now,
        },
        action: { type: 'cancelled', droidId: cancelledId, source: 'returned_to_card' },
      };
    }
  }

  return {
    next: {
      ...state,
      activeCard: { ...card, seenAt: now },
      leftCardAt: null,
    },
    action: { type: 'none' },
  };
}

/**
 * Called on Thread 1 global input signal (F key, mouse click on SELL / confirm SELL / CLOSE, Enter, Space, Esc).
 */
export function onInputSignal(
  state: SellMachineState,
  signal: { action: 'click_sell' | 'confirm_sell' | 'cancel_sell' | 'close_card'; source: string; screenKind?: string },
  now: number
): { next: SellMachineState; action: SellMachineAction } {
  const recentCard = getFreshActiveCard(state, now);

  if (signal.action === 'click_sell') {
    if (signal.screenKind === 'upgrade_modal' || signal.screenKind === 'rebirth_modal' || signal.screenKind === 'super_rebirth_modal') {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    if (signal.source === 'hook_key_f' && signal.screenKind === 'hud' && !recentCard && !state.pendingSell) {
      return { next: state, action: { type: 'none' } };
    }
    const targetDroidId = state.pendingSell?.droidId ?? recentCard?.droidId ?? null;
    const targetVariant = state.pendingSell?.variant ?? recentCard?.variant ?? null;
    return {
      next: {
        ...state,
        pendingSell: {
          droidId: targetDroidId,
          variant: targetVariant,
          armedAt: now,
          seenSellModal: state.pendingSell?.seenSellModal ?? false,
          armedBy: 'input_click_sell',
        },
      },
      action: {
        type: 'armed',
        droidId: targetDroidId,
        variant: targetVariant,
        source: signal.source,
      },
    };
  }

  if (signal.action === 'cancel_sell') {
    const prevId = state.pendingSell?.droidId ?? recentCard?.droidId ?? null;
    return {
      next: {
        ...state,
        pendingSell: null,
        completedSellAwaitingCard: null,
        lastSellCancelledAt: now,
      },
      action: state.pendingSell
        ? { type: 'cancelled', droidId: prevId, source: signal.source }
        : { type: 'none' },
    };
  }

  if (signal.action === 'confirm_sell') {
    if (signal.screenKind === 'upgrade_modal' || signal.screenKind === 'rebirth_modal' || signal.screenKind === 'super_rebirth_modal') {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    if (
      (signal.source === 'hook_space' || signal.source === 'hook_enter') &&
      signal.screenKind === 'hud' &&
      !state.pendingSell
    ) {
      return { next: state, action: { type: 'none' } };
    }
    // Prevent double-committing the same sale within 1,200ms
    if (now - state.lastCommittedSaleAt < 1_200) {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    const targetDroidId = state.pendingSell?.droidId ?? recentCard?.droidId ?? null;
    const targetVariant = state.pendingSell?.variant ?? recentCard?.variant ?? null;

    if (targetDroidId) {
      return {
        next: {
          ...state,
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          completedSellAwaitingCard: null,
          lastCommittedSaleAt: now,
        },
        action: {
          type: 'commit_sell',
          droidId: targetDroidId,
          variant: targetVariant,
          source: signal.source,
        },
      };
    }

    // Confirmed sell BEFORE Thread 2 OCR finished reading the card -> pin backfill slot!
    return {
      next: {
        ...state,
        pendingSell: null,
        completedSellAwaitingCard: { at: now, source: signal.source },
      },
      action: { type: 'awaiting_card_for_sell', source: signal.source },
    };
  }

  if (signal.action === 'close_card') {
    // Only clear pendingSell if it wasn't already inside sell_modal
    const nextPending = state.pendingSell?.seenSellModal ? state.pendingSell : null;
    return {
      next: {
        ...state,
        leftCardAt: state.leftCardAt ?? now,
        pendingSell: nextPending,
      },
      action: { type: 'none' },
    };
  }

  return { next: state, action: { type: 'none' } };
}

/**
 * Called on Thread 1 instant modal transition (30 FPS push-stream) OR fallback poll screenKind change.
 */
export function onModalTransition(
  state: SellMachineState,
  nextKind: string,
  now: number,
  explicitSellInfo?: { droidId?: string | null; variant?: VariantId | null }
): { next: SellMachineState; action: SellMachineAction } {
  const prevKind = state.currentScreenKind;
  const recentCard = getFreshActiveCard(state, now);

  if (nextKind === 'sell_modal') {
    const targetDroidId =
      recentCard?.droidId ?? state.pendingSell?.droidId ?? explicitSellInfo?.droidId ?? null;
    const targetVariant =
      recentCard?.variant ?? state.pendingSell?.variant ?? explicitSellInfo?.variant ?? null;
    const wasAlreadyArmed = Boolean(state.pendingSell);
    return {
      next: {
        ...state,
        currentScreenKind: 'sell_modal',
        pendingSell: {
          droidId: targetDroidId,
          variant: targetVariant,
          armedAt: state.pendingSell?.armedAt ?? now,
          seenSellModal: true,
          armedBy: state.pendingSell?.armedBy ?? 'sell_modal',
        },
      },
      action: wasAlreadyArmed
        ? { type: 'none' }
        : { type: 'armed', droidId: targetDroidId, variant: targetVariant, source: 'sell_modal' },
    };
  }

  if (nextKind === 'droid_sold') {
    // A DROID SOLD! toast lingers ~1–2.5s after a confirmed click/key sale; ignore it AND never
    // arm completedSellAwaitingCard within 3.5s of an already-committed sale so the next card opened
    // (e.g. a Kyber copy of the same droid) cannot be double-deleted!
    if (now - state.lastCommittedSaleAt < 3_500) {
      return {
        next: { ...state, currentScreenKind: 'droid_sold', pendingSell: null, completedSellAwaitingCard: null },
        action: { type: 'none' },
      };
    }
    const targetDroidId = state.pendingSell?.droidId ?? recentCard?.droidId ?? null;
    const targetVariant = state.pendingSell?.variant ?? recentCard?.variant ?? null;
    if (targetDroidId) {
      return {
        next: {
          ...state,
          currentScreenKind: 'droid_sold',
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          completedSellAwaitingCard: null,
          lastCommittedSaleAt: now,
        },
        action: {
          type: 'commit_sell',
          droidId: targetDroidId,
          variant: targetVariant,
          source: 'droid_sold_banner',
        },
      };
    }
    return {
      next: {
        ...state,
        currentScreenKind: 'droid_sold',
        pendingSell: null,
        completedSellAwaitingCard: { at: now, source: 'droid_sold_banner' },
      },
      action: { type: 'awaiting_card_for_sell', source: 'droid_sold_banner' },
    };
  }

  // Exiting sell_modal to HUD (or another non-card screen):
  // If NOT explicitly cancelled within 500ms and NOT already committed by confirm_sell click/key, commit now!
  if (
    state.pendingSell &&
    state.pendingSell.seenSellModal &&
    nextKind !== 'droid_card'
  ) {
    const pending = state.pendingSell;
    if (now - state.lastSellCancelledAt < 500 || now - state.lastCommittedSaleAt < 1_200) {
      return {
        next: { ...state, currentScreenKind: nextKind, pendingSell: null },
        action: { type: 'none' },
      };
    }
    if (pending.droidId) {
      return {
        next: {
          ...state,
          currentScreenKind: nextKind,
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          completedSellAwaitingCard: null,
          lastCommittedSaleAt: now,
        },
        action: {
          type: 'commit_sell',
          droidId: pending.droidId,
          variant: pending.variant,
          source: 'sell_modal_dismiss',
        },
      };
    }
    return {
      next: {
        ...state,
        currentScreenKind: nextKind,
        pendingSell: null,
        completedSellAwaitingCard: { at: now, source: 'sell_modal_dismiss' },
      },
      action: { type: 'awaiting_card_for_sell', source: 'sell_modal_dismiss' },
    };
  }

  // Returning to HUD from droid_card: track leftCardAt so stale cards expire after 4s
  let nextActiveCard = state.activeCard;
  let nextLeftAt = state.leftCardAt;
  let nextPending = state.pendingSell;

  if (nextKind === 'hud') {
    if (prevKind === 'droid_card' && nextActiveCard) {
      nextLeftAt = nextLeftAt ?? now;
    } else if (nextActiveCard && nextLeftAt && now - nextLeftAt > 4_000) {
      nextActiveCard = null;
      nextLeftAt = null;
    }
    // Expire click_sell arming if sell_modal never appeared within 1.5s
    if (nextPending && !nextPending.seenSellModal && now - nextPending.armedAt > 1_500) {
      nextPending = null;
    }
  } else if (nextKind === 'droid_card') {
    nextLeftAt = null;
    // If transitioning directly from sell_modal back to droid_card, wait for card OCR or cancel immediately if same card
    if (prevKind === 'sell_modal' && nextPending?.seenSellModal) {
      nextPending = null;
      return {
        next: {
          ...state,
          currentScreenKind: 'droid_card',
          leftCardAt: null,
          pendingSell: null,
          lastSellCancelledAt: now,
        },
        action: { type: 'cancelled', droidId: state.pendingSell?.droidId ?? null, source: 'sell_modal_to_card' },
      };
    }
  } else if (nextKind === 'upgrade_modal' || nextKind === 'rebirth_modal' || nextKind === 'super_rebirth_modal') {
    nextActiveCard = null;
    nextLeftAt = null;
    nextPending = null;
    return {
      next: {
        ...state,
        currentScreenKind: nextKind,
        activeCard: null,
        leftCardAt: null,
        pendingSell: null,
        completedSellAwaitingCard: null,
      },
      action: { type: 'none' },
    };
  }

  return {
    next: {
      ...state,
      currentScreenKind: nextKind,
      activeCard: nextActiveCard,
      leftCardAt: nextLeftAt,
      pendingSell: nextPending,
    },
    action: { type: 'none' },
  };
}

/**
 * Verifies whether an Upgrade Modal exit was a confirmed upgrade or a cancel (e.g. PS5 B/O CLOSE)
 * by comparing live HUD Upgrade Chips before and after the modal closed against the modal's chipCost.
 */
export function verifyUpgradeOutcome(
  preChips: number | null,
  chipCost: number | null,
  postChips: number | null
): 'confirmed' | 'cancelled' | 'unverifiable' {
  if (
    preChips == null ||
    postChips == null ||
    chipCost == null ||
    !Number.isFinite(preChips) ||
    !Number.isFinite(postChips) ||
    !Number.isFinite(chipCost) ||
    preChips <= 0 ||
    chipCost <= 0
  ) {
    return 'unverifiable';
  }

  const drop = preChips - postChips;
  // Chips dropped by at least 45% of chipCost (tolerates K/M display rounding like 17.73K -> 11.73K)
  if (drop >= Math.max(1, chipCost * 0.45)) {
    return 'confirmed';
  }

  // Only declare a cancel if spending chipCost was large enough to visibly move the displayed Chips number
  // (e.g., >= 1.5% of preChips and >= 20 chips, so spending 50 chips on a 50M stack won't falsely cancel)
  const visiblyDetectableCost = chipCost >= Math.max(20, preChips * 0.015);
  if (visiblyDetectableCost && drop <= Math.max(0, chipCost * 0.15)) {
    return 'cancelled';
  }

  return 'unverifiable';
}
