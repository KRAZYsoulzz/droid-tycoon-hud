import { GAME_DATA } from '../data';
import type { ParsedDroidSlot, ParsedFusionModal, ParsedTradeModal } from './ocrParser';

export interface PendingFusionSnapshot {
  targetDroidId: string | null;
  targetVariant: ParsedDroidSlot['variant'] | null;
  targetKyberColor?: ParsedDroidSlot['kyberColor'];
  ingredients: ParsedDroidSlot[];
  recipeVerified: boolean;
  armedAt: number;
  lastSeenAt: number;
}

export interface PendingTradeSnapshot {
  offered: ParsedDroidSlot[];
  received: ParsedDroidSlot[];
  partnerName?: string | null;
  armedAt: number;
  lastSeenAt: number;
}

export interface TradeFusionMachineState {
  pendingFusion: PendingFusionSnapshot | null;
  pendingTrade: PendingTradeSnapshot | null;
  lastCommittedFusionAt: number;
  lastCommittedTradeAt: number;
}

export type TradeFusionAction =
  | { type: 'none' }
  | { type: 'fusion_armed'; targetDroidId: string | null; ingredientCount: number }
  | {
      type: 'commit_fusion';
      target: ParsedDroidSlot;
      ingredients: ParsedDroidSlot[];
      recipeVerified: boolean;
      source: string;
    }
  | { type: 'trade_armed'; offeredCount: number; receivedCount: number }
  | { type: 'trade_cancelled'; source: string }
  | {
      type: 'commit_trade';
      offered: ParsedDroidSlot[];
      received: ParsedDroidSlot[];
      partnerName?: string | null;
      source: string;
    };

export const TRADE_FUSION_LOCKOUT_MS = 3_500;
export const PENDING_MODAL_TTL_MS = 12_000;

export function createInitialTradeFusionState(): TradeFusionMachineState {
  return {
    pendingFusion: null,
    pendingTrade: null,
    lastCommittedFusionAt: 0,
    lastCommittedTradeAt: 0,
  };
}

function getFreshPendingFusion(
  state: TradeFusionMachineState,
  now: number
): PendingFusionSnapshot | null {
  if (!state.pendingFusion) return null;
  if (now - state.pendingFusion.lastSeenAt > PENDING_MODAL_TTL_MS) return null;
  return state.pendingFusion;
}

function getFreshPendingTrade(
  state: TradeFusionMachineState,
  now: number
): PendingTradeSnapshot | null {
  if (!state.pendingTrade) return null;
  if (now - state.pendingTrade.lastSeenAt > PENDING_MODAL_TTL_MS) return null;
  return state.pendingTrade;
}

/**
 * Processes a parsed `fusion_modal` frame.
 * Never commits on modal open alone — requires `modal.completed === true` (or explicit confirm call).
 */
export function onFusionModalFrame(
  state: TradeFusionMachineState,
  modal: ParsedFusionModal,
  now: number
): { next: TradeFusionMachineState; action: TradeFusionAction } {
  const fresh = getFreshPendingFusion(state, now);

  if (modal.completed) {
    if (state.lastCommittedFusionAt > 0 && now - state.lastCommittedFusionAt < TRADE_FUSION_LOCKOUT_MS) {
      return {
        next: { ...state, pendingFusion: null },
        action: { type: 'none' },
      };
    }

    const targetDroidId = modal.targetDroidId ?? fresh?.targetDroidId ?? null;
    if (!targetDroidId) {
      return {
        next: { ...state, pendingFusion: null },
        action: { type: 'none' },
      };
    }

    const targetVariant = modal.targetVariant ?? fresh?.targetVariant ?? 'BASE';
    const targetKyberColor = modal.targetKyberColor ?? fresh?.targetKyberColor;

    // Prefer exact parsed ingredients from the completion frame or armed modal,
    // falling back to canonical GAME_DATA.fusionRecipes when the completion banner hides ingredient slots.
    let ingredients: ParsedDroidSlot[] =
      modal.ingredients.length > 0
        ? modal.ingredients
        : fresh && fresh.ingredients.length > 0
        ? fresh.ingredients
        : [];

    const recipe = GAME_DATA.fusionRecipes[targetDroidId];
    if (ingredients.length === 0 && recipe) {
      ingredients = recipe.map((id) => ({
        droidId: id,
        variant: targetVariant,
      }));
    }

    if (ingredients.length === 0) {
      return {
        next: { ...state, pendingFusion: null },
        action: { type: 'none' },
      };
    }

    return {
      next: {
        ...state,
        pendingFusion: null,
        lastCommittedFusionAt: now,
      },
      action: {
        type: 'commit_fusion',
        target: {
          droidId: targetDroidId,
          variant: targetVariant,
          ...(targetKyberColor ? { kyberColor: targetKyberColor } : {}),
        },
        ingredients,
        recipeVerified: modal.recipeVerified || Boolean(fresh?.recipeVerified) || Boolean(recipe),
        source: 'fusion_complete_banner',
      },
    };
  }

  // Modal open (not yet completed): record/merge target & ingredients without mutating inventory.
  const mergedTargetId = modal.targetDroidId ?? fresh?.targetDroidId ?? null;
  const mergedVariant = modal.targetVariant ?? fresh?.targetVariant ?? null;
  const mergedKyber = modal.targetKyberColor ?? fresh?.targetKyberColor;
  const mergedIngredients =
    modal.ingredients.length >= (fresh?.ingredients.length ?? 0) && modal.ingredients.length > 0
      ? modal.ingredients
      : fresh?.ingredients ?? modal.ingredients;

  const wasAlreadyArmed =
    Boolean(fresh) &&
    fresh?.targetDroidId === mergedTargetId &&
    fresh?.ingredients.length === mergedIngredients.length;

  return {
    next: {
      ...state,
      pendingFusion: {
        targetDroidId: mergedTargetId,
        targetVariant: mergedVariant,
        ...(mergedKyber ? { targetKyberColor: mergedKyber } : {}),
        ingredients: mergedIngredients,
        recipeVerified: modal.recipeVerified || Boolean(fresh?.recipeVerified),
        armedAt: fresh?.armedAt ?? now,
        lastSeenAt: now,
      },
    },
    action: wasAlreadyArmed
      ? { type: 'none' }
      : {
          type: 'fusion_armed',
          targetDroidId: mergedTargetId,
          ingredientCount: mergedIngredients.length,
        },
  };
}

/**
 * Processes a parsed `trade_modal` frame.
 * Never commits on modal open alone — requires `modal.completed === true`.
 */
export function onTradeModalFrame(
  state: TradeFusionMachineState,
  modal: ParsedTradeModal,
  now: number
): { next: TradeFusionMachineState; action: TradeFusionAction } {
  const fresh = getFreshPendingTrade(state, now);

  if (modal.cancelled) {
    return {
      next: { ...state, pendingTrade: null },
      action: fresh ? { type: 'trade_cancelled', source: 'trade_cancelled_banner' } : { type: 'none' },
    };
  }

  if (modal.completed) {
    if (state.lastCommittedTradeAt > 0 && now - state.lastCommittedTradeAt < TRADE_FUSION_LOCKOUT_MS) {
      return {
        next: { ...state, pendingTrade: null },
        action: { type: 'none' },
      };
    }

    const offered = modal.offered.length > 0 ? modal.offered : fresh?.offered ?? [];
    const received = modal.received.length > 0 ? modal.received : fresh?.received ?? [];
    const partnerName = modal.partnerName ?? fresh?.partnerName ?? null;

    if (offered.length === 0 && received.length === 0) {
      return {
        next: { ...state, pendingTrade: null },
        action: { type: 'none' },
      };
    }

    return {
      next: {
        ...state,
        pendingTrade: null,
        lastCommittedTradeAt: now,
      },
      action: {
        type: 'commit_trade',
        offered,
        received,
        partnerName,
        source: 'trade_complete_banner',
      },
    };
  }

  // Modal open (not yet completed): capture offered & received slots without mutating inventory.
  const mergedOffered = modal.offered.length > 0 ? modal.offered : fresh?.offered ?? [];
  const mergedReceived = modal.received.length > 0 ? modal.received : fresh?.received ?? [];
  const partnerName = modal.partnerName ?? fresh?.partnerName ?? null;

  const wasAlreadyArmed =
    Boolean(fresh) &&
    fresh?.offered.length === mergedOffered.length &&
    fresh?.received.length === mergedReceived.length;

  return {
    next: {
      ...state,
      pendingTrade: {
        offered: mergedOffered,
        received: mergedReceived,
        partnerName,
        armedAt: fresh?.armedAt ?? now,
        lastSeenAt: now,
      },
    },
    action: wasAlreadyArmed
      ? { type: 'none' }
      : {
          type: 'trade_armed',
          offeredCount: mergedOffered.length,
          receivedCount: mergedReceived.length,
        },
  };
}

/**
 * Cleans up expired pending trade/fusion snapshots when on other screens.
 * Never commits merely because a modal closed.
 */
export function pruneExpiredTradeFusion(
  state: TradeFusionMachineState,
  now: number
): TradeFusionMachineState {
  const nextFusion = getFreshPendingFusion(state, now);
  const nextTrade = getFreshPendingTrade(state, now);
  if (nextFusion === state.pendingFusion && nextTrade === state.pendingTrade) {
    return state;
  }
  return {
    ...state,
    pendingFusion: nextFusion,
    pendingTrade: nextTrade,
  };
}
