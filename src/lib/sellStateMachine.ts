import { KYBER_COLOR_RANK, VARIANT_RANK } from '../data';
import type { KyberColor, OwnedDroid, SellVerdict, VariantId } from '../types/game';

export interface ActiveCardSnapshot {
  droidId: string;
  variant: VariantId | null;
  kyberColor?: KyberColor | null;
  frameHash?: string;
  seenAt: number;
}

export interface PendingSellSnapshot {
  droidId: string | null;
  variant: VariantId | null;
  kyberColor?: KyberColor | null;
  frameHash?: string;
  armedAt: number;
  seenSellModal: boolean;
  armedBy: 'input_click_sell' | 'sell_modal';
}

export interface PendingSellVerification {
  droidId: string | null;
  variant: VariantId | null;
  kyberColor?: KyberColor | null;
  frameHash?: string;
  dismissedAt: number;
  preCredits: number | null;
  preChips: number | null;
  expectedCredits: number | null;
  expectedChips: number | null;
}

export interface CompletedSellAwaitingCard {
  at: number;
  source: string;
}

export interface SellMachineState {
  activeCard: ActiveCardSnapshot | null;
  leftCardAt: number | null;
  pendingSell: PendingSellSnapshot | null;
  pendingSellVerification: PendingSellVerification | null;
  recentlyCancelledSell: {
    droidId: string;
    variant: VariantId | null;
    kyberColor?: KyberColor | null;
    at: number;
  } | null;
  completedSellAwaitingCard: CompletedSellAwaitingCard | null;
  lastCommittedSaleAt: number;
  lastCommittedCardHash: string | null;
  hasNewSellTransactionSinceLastSale: boolean;
  lastSellCancelledAt: number;
  currentScreenKind: string;
}

export type SellMachineAction =
  | { type: 'none' }
  | {
      type: 'armed';
      droidId: string | null;
      variant: VariantId | null;
      kyberColor?: KyberColor | null;
      source: string;
    }
  | { type: 'cancelled'; droidId: string | null; source: string }
  | {
      type: 'commit_sell';
      droidId: string;
      variant: VariantId | null;
      kyberColor?: KyberColor | null;
      source: string;
    }
  | { type: 'awaiting_card_for_sell'; source: string }
  | {
      type: 'skip_add_and_commit_sell';
      droidId: string;
      variant: VariantId | null;
      kyberColor?: KyberColor | null;
      source: string;
    };

export function createInitialSellMachineState(): SellMachineState {
  return {
    activeCard: null,
    leftCardAt: null,
    pendingSell: null,
    pendingSellVerification: null,
    recentlyCancelledSell: null,
    completedSellAwaitingCard: null,
    lastCommittedSaleAt: 0,
    lastCommittedCardHash: null,
    hasNewSellTransactionSinceLastSale: false,
    lastSellCancelledAt: 0,
    currentScreenKind: 'hud',
  };
}

export const RECENT_SALE_LOCKOUT_MS = 3_500;
const SELL_VERIFICATION_WINDOW_MS = 2_500;

function withKyberColor(kyberColor?: KyberColor | null): { kyberColor?: KyberColor } {
  return kyberColor ? { kyberColor } : {};
}

function getFreshActiveCard(state: SellMachineState, now: number): ActiveCardSnapshot | null {
  if (!state.activeCard) return null;
  if (now - state.activeCard.seenAt > 45_000) return null;
  // Immediate gameplay disarm: once the player has left the card for >1.8s without an active sell modal,
  // never let normal gameplay clicks/keys sell a previously viewed droid!
  if (
    state.leftCardAt !== null &&
    now - state.leftCardAt > 1_800 &&
    !state.pendingSell?.seenSellModal
  ) {
    return null;
  }
  return state.activeCard;
}

function getFreshPendingSell(state: SellMachineState, now: number): PendingSellSnapshot | null {
  if (!state.pendingSell) return null;
  if (!state.pendingSell.seenSellModal && now - state.pendingSell.armedAt > 2_800) {
    return null;
  }
  if (state.pendingSell.seenSellModal && now - state.pendingSell.armedAt > 25_000) {
    return null;
  }
  return state.pendingSell;
}

function getFreshPendingSellVerification(
  state: SellMachineState,
  now: number
): PendingSellVerification | null {
  if (!state.pendingSellVerification) return null;
  if (now - state.pendingSellVerification.dismissedAt > SELL_VERIFICATION_WINDOW_MS) {
    return null;
  }
  return state.pendingSellVerification;
}

/**
 * Called when a Droid Card OCR result resolves (either from Thread 2 push-stream or manual scan).
 */
export function onDroidCardResolved(
  state: SellMachineState,
  card: { droidId: string; variant: VariantId | null; kyberColor?: KyberColor | null; frameHash?: string },
  now: number
): { next: SellMachineState; action: SellMachineAction } {
  // Ignore stale OCR frame from the exact card frame that was just committed.
  if (
    card.frameHash &&
    state.lastCommittedCardHash &&
    card.frameHash === state.lastCommittedCardHash &&
    now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS
  ) {
    return { next: state, action: { type: 'none' } };
  }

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
        pendingSellVerification: null,
        completedSellAwaitingCard: null,
        lastCommittedSaleAt: now,
        lastCommittedCardHash: card.frameHash ?? null,
        hasNewSellTransactionSinceLastSale: false,
      },
      action: {
        type: 'skip_add_and_commit_sell',
        droidId: card.droidId,
        variant: card.variant,
        ...withKyberColor(card.kyberColor),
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
          kyberColor: card.kyberColor ?? null,
          frameHash: card.frameHash ?? state.pendingSell.frameHash,
        },
        hasNewSellTransactionSinceLastSale: true,
      },
      action: { type: 'none' },
    };
  }

  // If user returned to the SAME card after seeing sell_modal (clicked CLOSE / Esc), cancel pendingSell!
  if (state.pendingSell && state.pendingSell.seenSellModal) {
    const sameDroid =
      state.pendingSell.droidId &&
      state.pendingSell.droidId === card.droidId &&
      (!state.pendingSell.variant || !card.variant || state.pendingSell.variant === card.variant) &&
      (!state.pendingSell.kyberColor || !card.kyberColor || state.pendingSell.kyberColor === card.kyberColor);
    if (sameDroid) {
      const cancelledId = state.pendingSell.droidId;
      return {
        next: {
          ...state,
          activeCard: { ...card, seenAt: now },
          leftCardAt: null,
          pendingSell: null,
          pendingSellVerification: null,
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
      pendingSellVerification: null,
      hasNewSellTransactionSinceLastSale: true,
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
  const freshPending = getFreshPendingSell(state, now);
  const effectiveScreenKind = signal.screenKind ?? state.currentScreenKind;
  const hasNewCardSinceLastSale = Boolean(
    recentCard && recentCard.seenAt > state.lastCommittedSaleAt
  );

  if (signal.action === 'click_sell') {
    if (
      effectiveScreenKind === 'upgrade_modal' ||
      effectiveScreenKind === 'rebirth_modal' ||
      effectiveScreenKind === 'super_rebirth_modal'
    ) {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    // Block stray gameplay clicks/keys right after a committed sale unless a brand-new card/modal transaction started
    if (
      !hasNewCardSinceLastSale &&
      !state.hasNewSellTransactionSinceLastSale &&
      state.lastCommittedSaleAt > 0 &&
      now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS &&
      effectiveScreenKind !== 'droid_card'
    ) {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    // In normal 'hud' gameplay with no fresh card and no active pending sell, never arm a blind null-droid sell!
    if (effectiveScreenKind === 'hud' && !recentCard && !freshPending) {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    const targetDroidId = freshPending?.droidId ?? recentCard?.droidId ?? null;
    const targetVariant = freshPending?.variant ?? recentCard?.variant ?? null;
    const targetKyberColor = freshPending?.kyberColor ?? recentCard?.kyberColor ?? null;
    const targetFrameHash = freshPending?.frameHash ?? recentCard?.frameHash;
    return {
      next: {
        ...state,
        pendingSell: {
          droidId: targetDroidId,
          variant: targetVariant,
          kyberColor: targetKyberColor,
          frameHash: targetFrameHash,
          armedAt: now,
          seenSellModal: freshPending?.seenSellModal ?? false,
          armedBy: 'input_click_sell',
        },
        pendingSellVerification: null,
        hasNewSellTransactionSinceLastSale:
          state.hasNewSellTransactionSinceLastSale ||
          effectiveScreenKind === 'droid_card' ||
          hasNewCardSinceLastSale,
      },
      action: {
        type: 'armed',
        droidId: targetDroidId,
        variant: targetVariant,
        ...withKyberColor(targetKyberColor),
        source: signal.source,
      },
    };
  }

  if (signal.action === 'cancel_sell') {
    const prevId = freshPending?.droidId ?? recentCard?.droidId ?? null;
    const prevVariant = freshPending?.variant ?? recentCard?.variant ?? null;
    const prevKyberColor = freshPending?.kyberColor ?? recentCard?.kyberColor ?? null;
    return {
      next: {
        ...state,
        pendingSell: null,
        pendingSellVerification: null,
        recentlyCancelledSell: prevId
          ? { droidId: prevId, variant: prevVariant, kyberColor: prevKyberColor, at: now }
          : state.recentlyCancelledSell,
        completedSellAwaitingCard: null,
        lastSellCancelledAt: now,
      },
      action: freshPending
        ? { type: 'cancelled', droidId: prevId, source: signal.source }
        : { type: 'none' },
    };
  }

  if (signal.action === 'confirm_sell') {
    if (
      effectiveScreenKind === 'upgrade_modal' ||
      effectiveScreenKind === 'rebirth_modal' ||
      effectiveScreenKind === 'super_rebirth_modal'
    ) {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    // Require either an armed pendingSell OR sell_modal on screen before accepting confirm_sell!
    if (!freshPending && effectiveScreenKind !== 'sell_modal') {
      return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
    }
    // Transaction-scoped deduplication: block duplicate confirm_sell for the SAME sale transaction,
    // while allowing a rapid second sale (new card, modal re-entry, or newly armed pendingSell) to proceed!
    const isSameSaleTransaction =
      !hasNewCardSinceLastSale &&
      !state.hasNewSellTransactionSinceLastSale &&
      !(freshPending && freshPending.armedAt > state.lastCommittedSaleAt) &&
      state.lastCommittedSaleAt > 0 &&
      now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS;
    if (isSameSaleTransaction) {
      return {
        next: { ...state, pendingSell: null, pendingSellVerification: null, completedSellAwaitingCard: null },
        action: { type: 'none' },
      };
    }
    const targetDroidId = freshPending?.droidId ?? recentCard?.droidId ?? null;
    const targetVariant = freshPending?.variant ?? recentCard?.variant ?? null;
    const targetKyberColor = freshPending?.kyberColor ?? recentCard?.kyberColor ?? null;
    const targetFrameHash = freshPending?.frameHash ?? recentCard?.frameHash;

    if (targetDroidId) {
      return {
        next: {
          ...state,
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          pendingSellVerification: null,
          recentlyCancelledSell: null,
          completedSellAwaitingCard: null,
          lastCommittedSaleAt: now,
          lastCommittedCardHash: targetFrameHash ?? null,
          hasNewSellTransactionSinceLastSale: false,
        },
        action: {
          type: 'commit_sell',
          droidId: targetDroidId,
          variant: targetVariant,
          ...withKyberColor(targetKyberColor),
          source: signal.source,
        },
      };
    }

    // Confirmed sell BEFORE Thread 2 OCR finished reading the card -> pin backfill slot ONLY if card just opened!
    if (effectiveScreenKind === 'droid_card' || effectiveScreenKind === 'sell_modal' || freshPending) {
      return {
        next: {
          ...state,
          pendingSell: null,
          pendingSellVerification: null,
          completedSellAwaitingCard: { at: now, source: signal.source },
        },
        action: { type: 'awaiting_card_for_sell', source: signal.source },
      };
    }
    return { next: { ...state, pendingSell: null }, action: { type: 'none' } };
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
  explicitSellInfo?: {
    droidId?: string | null;
    variant?: VariantId | null;
    kyberColor?: KyberColor | null;
    frameHash?: string;
    preCredits?: number | null;
    preChips?: number | null;
    expectedCredits?: number | null;
    expectedChips?: number | null;
  }
): { next: SellMachineState; action: SellMachineAction } {
  const prevKind = state.currentScreenKind;
  const recentCard = getFreshActiveCard(state, now);
  const freshPending = getFreshPendingSell(state, now);
  const freshVerification = getFreshPendingSellVerification(state, now);
  const hasNewCardSinceLastSale = Boolean(
    recentCard && recentCard.seenAt > state.lastCommittedSaleAt
  );
  const hasDistinctFrameHash = Boolean(
    explicitSellInfo?.frameHash &&
      state.lastCommittedCardHash &&
      explicitSellInfo.frameHash !== state.lastCommittedCardHash
  );

  if (nextKind === 'sell_modal') {
    // Late in-flight sell_modal OCR arriving 50–1,500ms AFTER confirm_sell already committed:
    // ignore if it belongs to the same already-committed transaction (no new card, modal re-entry,
    // distinct frameHash, or newly armed pendingSell/verification).
    const isLateInFlightSellModal =
      !hasNewCardSinceLastSale &&
      !state.hasNewSellTransactionSinceLastSale &&
      !hasDistinctFrameHash &&
      !(freshPending && freshPending.armedAt > state.lastCommittedSaleAt) &&
      !(freshVerification && freshVerification.dismissedAt > state.lastCommittedSaleAt) &&
      state.lastCommittedSaleAt > 0 &&
      now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS;
    if (isLateInFlightSellModal) {
      return {
        next: {
          ...state,
          currentScreenKind: 'sell_modal',
          pendingSell: null,
          pendingSellVerification: null,
          completedSellAwaitingCard: null,
        },
        action: { type: 'none' },
      };
    }
    const targetDroidId =
      recentCard?.droidId ??
      freshPending?.droidId ??
      freshVerification?.droidId ??
      explicitSellInfo?.droidId ??
      null;
    const targetVariant =
      recentCard?.variant ??
      freshPending?.variant ??
      freshVerification?.variant ??
      explicitSellInfo?.variant ??
      null;
    const targetKyberColor =
      recentCard?.kyberColor ??
      freshPending?.kyberColor ??
      freshVerification?.kyberColor ??
      explicitSellInfo?.kyberColor ??
      null;
    const targetFrameHash =
      recentCard?.frameHash ??
      freshPending?.frameHash ??
      freshVerification?.frameHash ??
      explicitSellInfo?.frameHash;
    const wasAlreadyArmed = Boolean(freshPending || freshVerification);
    return {
      next: {
        ...state,
        currentScreenKind: 'sell_modal',
        pendingSell: {
          droidId: targetDroidId,
          variant: targetVariant,
          kyberColor: targetKyberColor,
          frameHash: targetFrameHash,
          armedAt: freshPending?.armedAt ?? now,
          seenSellModal: true,
          armedBy: freshPending?.armedBy ?? 'sell_modal',
        },
        pendingSellVerification: null,
        hasNewSellTransactionSinceLastSale:
          state.hasNewSellTransactionSinceLastSale || hasDistinctFrameHash || hasNewCardSinceLastSale,
      },
      action: wasAlreadyArmed
        ? { type: 'none' }
        : {
            type: 'armed',
            droidId: targetDroidId,
            variant: targetVariant,
            ...withKyberColor(targetKyberColor),
            source: 'sell_modal',
          },
    };
  }

  if (nextKind === 'droid_sold') {
    // If a stray/mismapped mouse cancel fired moments before DROID SOLD! proved the sale succeeded,
    // recover the exact droid & variant instead of dropping the sale.
    const cancelledFallback =
      state.recentlyCancelledSell && now - state.recentlyCancelledSell.at <= 2_500
        ? state.recentlyCancelledSell
        : null;

    // Toast-linger guard: a DROID SOLD! toast lingers ~1–2.5s after a committed sale.
    // Inside RECENT_SALE_LOCKOUT_MS, only commit a second sale if a new sell transaction was
    // actually armed/dismissed/cancelled AFTER lastCommittedSaleAt so repeated toast frames
    // from the same sale never double-delete or arm backfill!
    const hasNewSellArmedSinceLastSale =
      Boolean(freshPending && freshPending.armedAt > state.lastCommittedSaleAt) ||
      Boolean(freshVerification && freshVerification.dismissedAt > state.lastCommittedSaleAt) ||
      Boolean(cancelledFallback && cancelledFallback.at > state.lastCommittedSaleAt);

    if (
      !hasNewSellArmedSinceLastSale &&
      state.lastCommittedSaleAt > 0 &&
      now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS
    ) {
      return {
        next: {
          ...state,
          currentScreenKind: 'droid_sold',
          pendingSell: null,
          pendingSellVerification: null,
          completedSellAwaitingCard: null,
        },
        action: { type: 'none' },
      };
    }

    const targetDroidId =
      freshPending?.droidId ??
      freshVerification?.droidId ??
      recentCard?.droidId ??
      cancelledFallback?.droidId ??
      null;
    const targetVariant =
      freshPending?.variant ??
      freshVerification?.variant ??
      recentCard?.variant ??
      cancelledFallback?.variant ??
      null;
    const targetKyberColor =
      freshPending?.kyberColor ??
      freshVerification?.kyberColor ??
      recentCard?.kyberColor ??
      cancelledFallback?.kyberColor ??
      null;
    const targetFrameHash =
      freshPending?.frameHash ?? freshVerification?.frameHash ?? recentCard?.frameHash;
    if (targetDroidId) {
      return {
        next: {
          ...state,
          currentScreenKind: 'droid_sold',
          activeCard: null,
          leftCardAt: null,
          pendingSell: null,
          pendingSellVerification: null,
          recentlyCancelledSell: null,
          completedSellAwaitingCard: null,
          lastCommittedSaleAt: now,
          lastCommittedCardHash: targetFrameHash ?? null,
          hasNewSellTransactionSinceLastSale: false,
        },
        action: {
          type: 'commit_sell',
          droidId: targetDroidId,
          variant: targetVariant,
          ...withKyberColor(targetKyberColor),
          source:
            cancelledFallback && !freshPending?.droidId && !freshVerification?.droidId && !recentCard?.droidId
              ? 'droid_sold_after_cancel'
              : 'droid_sold_banner',
        },
      };
    }
    return {
      next: {
        ...state,
        currentScreenKind: 'droid_sold',
        pendingSell: null,
        pendingSellVerification: null,
        completedSellAwaitingCard: { at: now, source: 'droid_sold_banner' },
      },
      action: { type: 'awaiting_card_for_sell', source: 'droid_sold_banner' },
    };
  }

  // Exiting sell_modal to HUD (or another non-card screen):
  // Never auto-commit on bare sell_modal_dismiss (controller cancels and OCR flickers also exit to HUD).
  // Instead, disarm pendingSell and record a short-lived pendingSellVerification snapshot so either
  // a follow-up droid_sold banner or a verified HUD currency delta can confirm the sale.
  if (
    freshPending &&
    freshPending.seenSellModal &&
    nextKind !== 'droid_card'
  ) {
    const recentlyCancelled = now - state.lastSellCancelledAt < 600;
    const alreadyCommittedSameTx =
      !hasNewCardSinceLastSale &&
      !state.hasNewSellTransactionSinceLastSale &&
      !(freshPending.armedAt > state.lastCommittedSaleAt) &&
      state.lastCommittedSaleAt > 0 &&
      now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS;

    if (recentlyCancelled || alreadyCommittedSameTx) {
      return {
        next: {
          ...state,
          currentScreenKind: nextKind,
          pendingSell: null,
          pendingSellVerification: null,
          completedSellAwaitingCard: null,
        },
        action: { type: 'none' },
      };
    }

    return {
      next: {
        ...state,
        currentScreenKind: nextKind,
        pendingSell: null,
        pendingSellVerification: {
          droidId: freshPending.droidId,
          variant: freshPending.variant,
          kyberColor: freshPending.kyberColor ?? null,
          frameHash: freshPending.frameHash,
          dismissedAt: now,
          preCredits: explicitSellInfo?.preCredits ?? null,
          preChips: explicitSellInfo?.preChips ?? null,
          expectedCredits: explicitSellInfo?.expectedCredits ?? null,
          expectedChips: explicitSellInfo?.expectedChips ?? null,
        },
      },
      action: { type: 'none' },
    };
  }

  // Returning to HUD from droid_card: stamp leftCardAt immediately so gameplay disarms after 1.8s
  let nextActiveCard = state.activeCard;
  let nextLeftAt = state.leftCardAt;
  let nextPending = freshPending;
  let nextVerification = freshVerification;
  let nextHasNewTx = state.hasNewSellTransactionSinceLastSale;

  if (nextKind === 'hud') {
    if (nextActiveCard) {
      nextLeftAt = nextLeftAt ?? now;
      if (now - nextLeftAt > 1_800 && !nextPending?.seenSellModal) {
        nextActiveCard = null;
        nextLeftAt = null;
      }
    }
    // Expire click_sell arming if sell_modal never appeared within 1.5s
    if (nextPending && !nextPending.seenSellModal && now - nextPending.armedAt > 1_500) {
      nextPending = null;
    }
  } else if (nextKind === 'droid_card') {
    nextLeftAt = null;
    nextVerification = null;
    const isSameCommittedFrame = Boolean(
      explicitSellInfo?.frameHash &&
        state.lastCommittedCardHash &&
        explicitSellInfo.frameHash === state.lastCommittedCardHash &&
        now - state.lastCommittedSaleAt < RECENT_SALE_LOCKOUT_MS
    );
    if (!isSameCommittedFrame) {
      nextHasNewTx = true;
    }
    // If transitioning directly from sell_modal back to droid_card, cancel immediately
    if (prevKind === 'sell_modal' && nextPending?.seenSellModal) {
      nextPending = null;
      return {
        next: {
          ...state,
          currentScreenKind: 'droid_card',
          leftCardAt: null,
          pendingSell: null,
          pendingSellVerification: null,
          hasNewSellTransactionSinceLastSale: nextHasNewTx,
          lastSellCancelledAt: now,
        },
        action: { type: 'cancelled', droidId: state.pendingSell?.droidId ?? null, source: 'sell_modal_to_card' },
      };
    }
  } else if (nextKind === 'upgrade_modal' || nextKind === 'rebirth_modal' || nextKind === 'super_rebirth_modal') {
    return {
      next: {
        ...state,
        currentScreenKind: nextKind,
        activeCard: null,
        leftCardAt: null,
        pendingSell: null,
        pendingSellVerification: null,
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
      pendingSellVerification: nextVerification,
      hasNewSellTransactionSinceLastSale: nextHasNewTx,
    },
    action: { type: 'none' },
  };
}

/**
 * Verifies whether a post-sell_modal HUD currency update confirms a sale via Upgrade Chips or Credits increase.
 */
export function verifySellCurrencyDelta(params: {
  preCredits: number | null;
  postCredits: number | null;
  expectedCredits: number | null;
  preChips: number | null;
  postChips: number | null;
  expectedChips: number | null;
}): 'confirmed_chips' | 'confirmed_credits' | 'unverifiable' {
  const { preCredits, postCredits, expectedCredits, preChips, postChips, expectedChips } = params;

  // Upgrade Chips do not accrue passively from base income, making a chip increase a strong positive signal.
  if (
    preChips != null &&
    postChips != null &&
    expectedChips != null &&
    Number.isFinite(preChips) &&
    Number.isFinite(postChips) &&
    Number.isFinite(expectedChips) &&
    preChips >= 0 &&
    expectedChips > 0
  ) {
    const chipGain = postChips - preChips;
    if (chipGain >= Math.max(1, expectedChips * 0.45)) {
      return 'confirmed_chips';
    }
  }

  // For Credits, require expectedCredits to be visibly significant relative to preCredits so passive
  // income ticks on a huge credit stack cannot trigger false positives.
  if (
    preCredits != null &&
    postCredits != null &&
    expectedCredits != null &&
    Number.isFinite(preCredits) &&
    Number.isFinite(postCredits) &&
    Number.isFinite(expectedCredits) &&
    preCredits >= 0 &&
    expectedCredits > 0
  ) {
    const creditGain = postCredits - preCredits;
    const visiblyDetectable = expectedCredits >= Math.max(10, preCredits * 0.015);
    if (visiblyDetectable && creditGain >= Math.max(1, expectedCredits * 0.45)) {
      return 'confirmed_credits';
    }
  }

  return 'unverifiable';
}

/**
 * Called when live HUD telemetry updates after a sell_modal dismissed without confirm_sell or droid_sold.
 * Commits the pending sale only when a positive chip or credit delta confirms the sale actually happened.
 */
export function onSellHudCurrencyUpdate(
  state: SellMachineState,
  hud: { postCredits: number | null; postChips: number | null },
  now: number
): { next: SellMachineState; action: SellMachineAction } {
  const verification = getFreshPendingSellVerification(state, now);
  if (!verification) {
    if (state.pendingSellVerification) {
      return {
        next: { ...state, pendingSellVerification: null },
        action: { type: 'none' },
      };
    }
    return { next: state, action: { type: 'none' } };
  }

  if (!verification.droidId) {
    return { next: state, action: { type: 'none' } };
  }

  const outcome = verifySellCurrencyDelta({
    preCredits: verification.preCredits,
    postCredits: hud.postCredits,
    expectedCredits: verification.expectedCredits,
    preChips: verification.preChips,
    postChips: hud.postChips,
    expectedChips: verification.expectedChips,
  });

  if (outcome === 'unverifiable') {
    return { next: state, action: { type: 'none' } };
  }

  return {
    next: {
      ...state,
      activeCard: null,
      leftCardAt: null,
      pendingSell: null,
      pendingSellVerification: null,
      recentlyCancelledSell: null,
      completedSellAwaitingCard: null,
      lastCommittedSaleAt: now,
      lastCommittedCardHash: verification.frameHash ?? null,
      hasNewSellTransactionSinceLastSale: false,
    },
    action: {
      type: 'commit_sell',
      droidId: verification.droidId,
      variant: verification.variant,
      ...withKyberColor(verification.kyberColor),
      source: outcome === 'confirmed_chips' ? 'sell_hud_chips_delta' : 'sell_hud_credits_delta',
    },
  };
}

/**
 * Shared Kyber-aware inventory matcher used by both sale commits and turn-in confirmations.
 * Filters by droidId, variant (when known), and kyberColor (when known), then prefers
 * SAFE_TO_SELL copies, lowest VARIANT_RANK, and lowest KYBER_COLOR_RANK.
 */
export function findBestInventoryMatch(
  inventory: OwnedDroid[],
  verdicts: Record<string, SellVerdict>,
  target: {
    droidId: string;
    variant?: VariantId | null;
    kyberColor?: KyberColor | null;
  }
): OwnedDroid | undefined {
  let candidates = inventory.filter((i) => i.droidId === target.droidId);
  if (target.variant) {
    candidates = candidates.filter((i) => i.variant === target.variant);
  }
  if (target.kyberColor) {
    candidates = candidates.filter((i) => i.kyberColor === target.kyberColor);
  }
  if (candidates.length <= 1) return candidates[0];

  return [...candidates].sort((a, b) => {
    const aSafe = verdicts[a.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
    const bSafe = verdicts[b.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
    if (aSafe !== bSafe) return aSafe - bSafe;
    const rankDiff = (VARIANT_RANK[a.variant] ?? 1) - (VARIANT_RANK[b.variant] ?? 1);
    if (rankDiff !== 0) return rankDiff;
    const aKyber = a.kyberColor ? (KYBER_COLOR_RANK[a.kyberColor] ?? 0) : 0;
    const bKyber = b.kyberColor ? (KYBER_COLOR_RANK[b.kyberColor] ?? 0) : 0;
    return aKyber - bKyber;
  })[0];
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
