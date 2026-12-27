import { describe, expect, it } from 'vitest';
import {
  createInitialSellMachineState,
  onDroidCardResolved,
  onInputSignal,
  onModalTransition,
  verifyUpgradeOutcome,
} from '../sellStateMachine';
import { getPreviousVariant, parseCompactNumber } from '../../data';

describe('sellStateMachine', () => {
  it('commits instant sale on Card -> F key -> click SELL confirm without waiting for modal dismiss', () => {
    let st = createInitialSellMachineState();

    // 1. Open MOUSE DEFAULT card
    let r = onDroidCardResolved(st, { droidId: 'MOUSE', variant: 'BASE' }, 1000);
    st = r.next;
    expect(r.action.type).toBe('none');

    // 2. Press F on card -> immediately arms sell
    r = onInputSignal(st, { action: 'click_sell', source: 'key_f' }, 1150);
    st = r.next;
    expect(r.action).toEqual({
      type: 'armed',
      droidId: 'MOUSE',
      variant: 'BASE',
      source: 'key_f',
    });

    // 3. SELL DROID? appears (already armed, no duplicate arm spam)
    r = onModalTransition(st, 'sell_modal', 1200);
    st = r.next;
    expect(r.action.type).toBe('none');

    // 4. Click right yellow SELL confirm button -> immediate commit!
    r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm' }, 1320);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'MOUSE',
      variant: 'BASE',
      source: 'mouse_confirm',
    });

    // 5. Modal dismisses to HUD 50ms later -> must NOT double-commit!
    r = onModalTransition(st, 'hud', 1370);
    st = r.next;
    expect(r.action.type).toBe('none');
  });

  it('catches sub-70ms speedrun sell where F -> confirm SELL finishes BEFORE card OCR returns', () => {
    let st = createInitialSellMachineState();

    // 1. Thread 1 sees droid_card open
    let r = onModalTransition(st, 'droid_card', 2000);
    st = r.next;

    // 2. Player presses F after 40ms (before Thread 2 OCR returns!)
    r = onInputSignal(st, { action: 'click_sell', source: 'key_f' }, 2040);
    st = r.next;
    expect(r.action.type).toBe('armed');

    // 3. Player clicks SELL confirm after 120ms -> pins awaiting_card_for_sell
    r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm' }, 2160);
    st = r.next;
    expect(r.action.type).toBe('awaiting_card_for_sell');

    // 4. 45ms later, Thread 2 finishes OCR for MOUSE DEFAULT -> skips add & commits sell!
    r = onDroidCardResolved(st, { droidId: 'MOUSE', variant: 'BASE' }, 2205);
    st = r.next;
    expect(r.action).toEqual({
      type: 'skip_add_and_commit_sell',
      droidId: 'MOUSE',
      variant: 'BASE',
      source: 'mouse_confirm+backfill',
    });
  });

  it('cancels pending sell safely on Esc or clicking left CLOSE or returning to the same card', () => {
    let st = createInitialSellMachineState();

    st = onDroidCardResolved(st, { droidId: 'R2-D2', variant: 'BESKAR' }, 3000).next;
    st = onModalTransition(st, 'sell_modal', 3100).next;

    // Press Esc -> cancels cleanly
    let r = onInputSignal(st, { action: 'cancel_sell', source: 'key_esc' }, 3250);
    st = r.next;
    expect(r.action).toEqual({
      type: 'cancelled',
      droidId: 'R2-D2',
      source: 'key_esc',
    });

    // Returning to HUD right after Esc must NOT commit a sale!
    r = onModalTransition(st, 'hud', 3300);
    st = r.next;
    expect(r.action.type).toBe('none');

    // Returning from sell_modal directly back to droid_card also cancels safely
    st = onDroidCardResolved(st, { droidId: 'GONK', variant: 'GALACTIC' }, 4000).next;
    st = onModalTransition(st, 'sell_modal', 4100).next;
    r = onModalTransition(st, 'droid_card', 4250);
    st = r.next;
    expect(r.action).toEqual({
      type: 'cancelled',
      droidId: 'GONK',
      source: 'sell_modal_to_card',
    });
  });

  it('commits sale on sell_modal -> hud dismissal even if input triggers are turned off', () => {
    let st = createInitialSellMachineState();

    st = onDroidCardResolved(st, { droidId: 'IG', variant: 'GALACTIC' }, 5000).next;
    st = onModalTransition(st, 'sell_modal', 5150).next;
    const r = onModalTransition(st, 'hud', 5400);
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'IG',
      variant: 'GALACTIC',
      source: 'sell_modal_dismiss',
    });
  });

  it('verifies upgrade confirmation vs PS5 B-CLOSE cancel using live Upgrade Chips delta', () => {
    expect(getPreviousVariant('BESKAR')).toBe('RAINBOW');
    expect(getPreviousVariant('BASE')).toBeNull();
    expect(parseCompactNumber('17.73K')).toBeCloseTo(17730, 1);
    expect(parseCompactNumber('11.73K')).toBeCloseTo(11730, 1);
    expect(parseCompactNumber('218.83B')).toBeCloseTo(218.83e9, -4);

    // Real upgrade: J09-4MN RAINBOW -> BESKAR costs 6000 chips (17.73K -> 11.73K)
    expect(verifyUpgradeOutcome(17730, 6000, 11730)).toBe('confirmed');

    // PS5 B-CLOSE cancel: player backed out without buying (17.73K -> 17.73K)
    expect(verifyUpgradeOutcome(17730, 6000, 17730)).toBe('cancelled');

    // Tiny cost on massive chip stack (50 chips out of 50M): display won't visibly change -> unverifiable
    expect(verifyUpgradeOutcome(50_000_000, 50, 50_000_000)).toBe('unverifiable');
  });

  it('disarms active card and blocks Space/Enter sells when entering upgrade_modal', () => {
    let st = createInitialSellMachineState();
    st = onDroidCardResolved(st, { droidId: 'R8', variant: 'GOLD' }, 6000).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'hook_key_f', screenKind: 'droid_card' }, 6050).next;
    expect(st.pendingSell).not.toBeNull();

    // Opening the Upgrade modal must wipe activeCard and pendingSell completely
    st = onModalTransition(st, 'upgrade_modal', 6100).next;
    expect(st.activeCard).toBeNull();
    expect(st.pendingSell).toBeNull();

    // Pressing Space / Enter inside upgrade_modal must NEVER emit a sell!
    const confirmInsideUpgrade = onInputSignal(
      st,
      { action: 'confirm_sell', source: 'hook_space', screenKind: 'upgrade_modal' },
      6250
    );
    expect(confirmInsideUpgrade.action.type).toBe('none');
  });

  it('ignores late DROID SOLD banner 900ms after confirm_sell so opening the next card (e.g. Kyber R5) is never deleted', () => {
    let st = createInitialSellMachineState();
    st = onDroidCardResolved(st, { droidId: 'R5', variant: 'BASE' }, 1000).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'hook_key_f' }, 1050).next;
    st = onModalTransition(st, 'sell_modal', 1100).next;

    // 1. Confirmed sale commits R5 BASE at t=1200
    let r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm' }, 1200);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'R5',
      variant: 'BASE',
      source: 'mouse_confirm',
    });

    // 2. Late DROID SOLD! banner fires at t=2100 (900ms later) -> must NOT commit OR arm backfill
    r = onModalTransition(st, 'droid_sold', 2100);
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.completedSellAwaitingCard).toBeNull();

    // 3. Player immediately inspects their R5 KYBER at t=2400 -> must NOT be deleted!
    r = onDroidCardResolved(st, { droidId: 'R5', variant: 'KYBER' }, 2400);
    expect(r.action.type).toBe('none');
  });

  it('blocks late in-flight sell_modal OCR (+74ms) from re-arming or double-deleting while allowing back-to-back sells of new cards', () => {
    let st = createInitialSellMachineState();

    // 1. Exact MONO-WLKR [BESKAR] sequence from live diagnostic.log:
    st = onDroidCardResolved(st, { droidId: 'MONO-WLKR', variant: 'BESKAR' }, 848_300).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'hook_mouse_sell', screenKind: 'droid_card' }, 848_900).next;
    let r = onInputSignal(st, { action: 'confirm_sell', source: 'hook_mouse_confirm', screenKind: 'hud' }, 849_278);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'MONO-WLKR',
      variant: 'BESKAR',
      source: 'hook_mouse_confirm',
    });

    // 2. 74ms later, late in-flight sell_modal OCR arrives -> MUST NOT re-arm pendingSell!
    r = onModalTransition(st, 'sell_modal', 849_352);
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.pendingSell).toBeNull();

    // 3. 1,436ms later, modal exits to hud -> MUST NOT arm completedSellAwaitingCard!
    r = onModalTransition(st, 'hud', 850_714);
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.completedSellAwaitingCard).toBeNull();

    // 4. Opening a brand-new card 900ms after sale STILL allows immediate back-to-back speed-selling!
    st = onDroidCardResolved(st, { droidId: 'MOUSE', variant: 'GOLD' }, 850_180).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'hook_key_f', screenKind: 'droid_card' }, 850_250).next;
    r = onInputSignal(st, { action: 'confirm_sell', source: 'hook_space', screenKind: 'sell_modal' }, 850_400);
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'MOUSE',
      variant: 'GOLD',
      source: 'hook_space',
    });
  });

  it('disarms activeCard automatically in normal gameplay >1.8s after leaving a card so F + Space jump never phantom-sells', () => {
    let st = createInitialSellMachineState();
    st = onDroidCardResolved(st, { droidId: 'LOADLIFTER', variant: 'KYBER' }, 10_000).next;
    st = onModalTransition(st, 'hud', 10_500).next;

    // 3 seconds later in normal Fortnite gameplay (no second 'hud' transition needed):
    const click = onInputSignal(
      st,
      { action: 'click_sell', source: 'hook_key_f', screenKind: 'hud' },
      13_600
    );
    expect(click.action.type).toBe('none');
    expect(click.next.pendingSell).toBeNull();

    const jump = onInputSignal(
      click.next,
      { action: 'confirm_sell', source: 'hook_space', screenKind: 'hud' },
      13_800
    );
    expect(jump.action.type).toBe('none');
  });

  it('recovers and commits a sale when DROID SOLD! appears right after a stray cancel_sell click (DRK-1 PROBE episode)', () => {
    let st = createInitialSellMachineState();
    st = onDroidCardResolved(st, { droidId: 'DRK-1 PROBE', variant: 'KYBER' }, 1000).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'hook_mouse_sell', screenKind: 'droid_card' }, 1100).next;
    st = onModalTransition(st, 'sell_modal', 1200).next;
    st = onInputSignal(st, { action: 'cancel_sell', source: 'hook_mouse_cancel', screenKind: 'sell_modal' }, 1500).next;

    // 72ms later DROID SOLD! proves the sale actually went through (activeCard still fresh)!
    const sold = onModalTransition(st, 'droid_sold', 1572);
    expect(sold.action).toEqual({
      type: 'commit_sell',
      droidId: 'DRK-1 PROBE',
      variant: 'KYBER',
      source: 'droid_sold_banner',
    });

    // Even if activeCard had already expired after leaving the card (>1.8s), recentlyCancelledSell still recovers it!
    let st2 = createInitialSellMachineState();
    st2 = onDroidCardResolved(st2, { droidId: 'DRK-1 PROBE', variant: 'KYBER' }, 1000).next;
    st2 = onModalTransition(st2, 'hud', 1100).next;
    st2 = onInputSignal(st2, { action: 'click_sell', source: 'hook_mouse_sell', screenKind: 'sell_modal' }, 1200).next;
    st2 = onInputSignal(st2, { action: 'cancel_sell', source: 'hook_mouse_cancel', screenKind: 'sell_modal' }, 2950).next;
    const soldLate = onModalTransition(st2, 'droid_sold', 3500);
    expect(soldLate.action).toEqual({
      type: 'commit_sell',
      droidId: 'DRK-1 PROBE',
      variant: 'KYBER',
      source: 'droid_sold_after_cancel',
    });
  });
});
