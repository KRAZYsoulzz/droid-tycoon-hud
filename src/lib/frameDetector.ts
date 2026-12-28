export interface SafeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RectNorm {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ProbeDiagnostics {
  rawBars: number;
  alignedButtons: number;
  cardDark: number;
  sellOrange: number;
  sellMatchedRows: number;
  tplCardScore: number;
  tplSellScore: number;
  rejectReason: string;
}

export interface RawInputEventData {
  kind: 'lbutton_down' | 'key_q' | 'key_e' | 'key_f' | 'key_enter' | 'key_space' | 'key_esc';
  x: number;
  y: number;
  ts: number;
}

export interface LiveInputContext {
  screenKind: string;
  prevScreenKind: string;
  lastCardSeenAtMs: number;
  lastClickSellAtMs: number;
  cardRect: RectNorm;
  sellBtnRect: RectNorm;
  closeBtnRect: RectNorm;
  sellConfirmRect: RectNorm;
  sellCloseRect: RectNorm;
  monitorBounds: SafeRect;
}

export interface ResolvedInputAction {
  action: 'click_sell' | 'confirm_sell' | 'cancel_sell' | 'close_card';
  source: string;
  nx: number;
  ny: number;
}

export function getModalSafeRect(w: number, h: number): SafeRect {
  const TARGET_ASPECT = 16 / 9;
  const ASPECT_EPS = 0.02;
  const safeInputW = Math.max(1, w);
  const safeInputH = Math.max(1, h);
  const aspect = safeInputW / safeInputH;
  if (aspect > TARGET_ASPECT + ASPECT_EPS) {
    const safeW = Math.min(safeInputW, Math.max(1, Math.round(safeInputH * TARGET_ASPECT)));
    const x0 = Math.max(0, Math.floor((safeInputW - safeW) / 2));
    return { x: x0, y: 0, w: safeW, h: safeInputH };
  }
  if (aspect < TARGET_ASPECT - ASPECT_EPS) {
    const safeH = Math.min(safeInputH, Math.max(1, Math.round(safeInputW / TARGET_ASPECT)));
    const y0 = Math.max(0, Math.floor((safeInputH - safeH) / 2));
    return { x: 0, y: y0, w: safeInputW, h: safeH };
  }
  return { x: 0, y: 0, w: safeInputW, h: safeInputH };
}

/**
 * Maps a hardware WH_MOUSE_LL / WH_KEYBOARD_LL raw input event + current live UI geometry
 * into a deterministic Sell State Machine input action.
 * Never misses fast clicks, AND handles paused 1-10s confirmations even if sell_modal flickers!
 */
export function resolveRawInputToAction(
  ev: RawInputEventData,
  ctx: LiveInputContext
): ResolvedInputAction | null {
  const safe = getModalSafeRect(ctx.monitorBounds.w, ctx.monitorBounds.h);
  const sx = ctx.monitorBounds.x + safe.x;
  const sy = ctx.monitorBounds.y + safe.y;
  const nx = (ev.x - sx) / Math.max(1, safe.w);
  const ny = (ev.y - sy) / Math.max(1, safe.h);
  const inMonitor = nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02;

  const cardActive =
    ctx.screenKind === 'droid_card' ||
    (ctx.prevScreenKind === 'droid_card' && ev.ts - ctx.lastCardSeenAtMs < 650) ||
    ev.ts - ctx.lastCardSeenAtMs < 350;

  const sellModalOpen = ctx.screenKind === 'sell_modal';
  const postSellClickDeltaMs = ctx.lastClickSellAtMs > 0 ? ev.ts - ctx.lastClickSellAtMs : -1;
  // Allow a short 3.2s post-SELL-click confirm window if sell_modal hasn't finished OCR yet,
  // while tightening blind Space/Enter (jump/chat) to 2.0s unless sell_modal is visibly open!
  const armedPostCardMouseWindow =
    postSellClickDeltaMs >= 55 &&
    postSellClickDeltaMs < 3_200 &&
    ctx.screenKind !== 'droid_card';
  const armedPostCardKeyWindow =
    postSellClickDeltaMs >= 55 &&
    postSellClickDeltaMs < 2_000 &&
    ctx.screenKind !== 'droid_card';

  if (sellModalOpen || armedPostCardMouseWindow) {
    if (ev.kind === 'key_enter' && (sellModalOpen || armedPostCardKeyWindow)) {
      return { action: 'confirm_sell', source: 'hook_enter', nx, ny };
    }
    if (ev.kind === 'key_space' && (sellModalOpen || armedPostCardKeyWindow)) {
      return { action: 'confirm_sell', source: 'hook_space', nx, ny };
    }
    if (ev.kind === 'key_esc') {
      return { action: 'cancel_sell', source: 'hook_esc', nx, ny };
    }
    if (ev.kind === 'lbutton_down' && inMonitor) {
      const c = ctx.sellConfirmRect;
      const cl = ctx.sellCloseRect;
      if (nx >= c.x0 - 0.03 && nx <= c.x1 + 0.03 && ny >= c.y0 - 0.04 && ny <= c.y1 + 0.04) {
        return { action: 'confirm_sell', source: 'hook_mouse_confirm', nx, ny };
      }
      if (nx >= cl.x0 - 0.03 && nx <= cl.x1 + 0.03 && ny >= cl.y0 - 0.04 && ny <= cl.y1 + 0.04) {
        return { action: 'cancel_sell', source: 'hook_mouse_cancel', nx, ny };
      }
    }
  }

  if (cardActive) {
    if (ev.kind === 'key_f') {
      return { action: 'click_sell', source: 'hook_key_f', nx, ny };
    }
    if (ev.kind === 'key_esc') {
      return { action: 'close_card', source: 'hook_esc', nx, ny };
    }
    if (ev.kind === 'lbutton_down' && inMonitor) {
      const s = ctx.sellBtnRect;
      const cl = ctx.closeBtnRect;
      if (nx >= s.x0 - 0.025 && nx <= s.x1 + 0.025 && ny >= s.y0 - 0.025 && ny <= s.y1 + 0.025) {
        return { action: 'click_sell', source: 'hook_mouse_sell', nx, ny };
      }
      if (nx >= cl.x0 - 0.025 && nx <= cl.x1 + 0.025 && ny >= cl.y0 - 0.025 && ny <= cl.y1 + 0.025) {
        return { action: 'close_card', source: 'hook_mouse_close', nx, ny };
      }
    }
  }

  return null;
}
