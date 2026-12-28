import { describe, expect, it } from 'vitest';
import {
  createInitialSellMachineState,
  findBestInventoryMatch,
  onDroidCardResolved,
  onInputSignal,
  onModalTransition,
  onSellHudCurrencyUpdate,
  verifySellCurrencyDelta,
  verifyUpgradeOutcome,
} from '../sellStateMachine';
import { getPreviousVariant, parseCompactNumber } from '../../data';
import type { OwnedDroid, SellVerdict } from '../../types/game';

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

  it('does NOT auto-commit on bare sell_modal -> hud dismissal (controller cancel / OCR flicker), and requires droid_sold, confirm_sell, or HUD currency delta', () => {
    let st = createInitialSellMachineState();

    // 1. Controller player opens IG GALACTIC sell modal and cancels with gamepad B/Circle (no keyboard/mouse cancel_sell hook)
    st = onDroidCardResolved(st, { droidId: 'IG', variant: 'GALACTIC' }, 5000).next;
    st = onModalTransition(st, 'sell_modal', 5150).next;
    let r = onModalTransition(st, 'hud', 5400, {
      preCredits: 100_000,
      preChips: 500,
      expectedCredits: 10_000,
      expectedChips: 180,
    });
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.pendingSell).toBeNull();
    expect(st.pendingSellVerification).not.toBeNull();

    // HUD currencies unchanged -> still no commit!
    r = onSellHudCurrencyUpdate(st, { postCredits: 100_000, postChips: 500 }, 5650);
    st = r.next;
    expect(r.action.type).toBe('none');

    // 2. OCR HUD flicker (sell_modal -> hud -> sell_modal) must NOT commit, and later confirm_sell still works
    let stFlicker = createInitialSellMachineState();
    stFlicker = onDroidCardResolved(stFlicker, { droidId: 'IG', variant: 'GALACTIC' }, 6000).next;
    stFlicker = onModalTransition(stFlicker, 'sell_modal', 6100).next;
    const flickHud = onModalTransition(stFlicker, 'hud', 6160);
    expect(flickHud.action.type).toBe('none');
    const flickBack = onModalTransition(flickHud.next, 'sell_modal', 6220);
    expect(flickBack.action.type).toBe('none');
    expect(flickBack.next.pendingSell?.droidId).toBe('IG');
    const confirmAfterFlicker = onInputSignal(
      flickBack.next,
      { action: 'confirm_sell', source: 'mouse_confirm', screenKind: 'sell_modal' },
      6300
    );
    expect(confirmAfterFlicker.action).toEqual({
      type: 'commit_sell',
      droidId: 'IG',
      variant: 'GALACTIC',
      source: 'mouse_confirm',
    });

    // 3. Controller player actually confirms sale and DROID SOLD! banner arrives after brief HUD transition -> commits!
    let stBanner = createInitialSellMachineState();
    stBanner = onDroidCardResolved(stBanner, { droidId: 'IG', variant: 'GALACTIC' }, 7000).next;
    stBanner = onModalTransition(stBanner, 'sell_modal', 7100).next;
    stBanner = onModalTransition(stBanner, 'hud', 7250).next;
    const soldBanner = onModalTransition(stBanner, 'droid_sold', 7350);
    expect(soldBanner.action).toEqual({
      type: 'commit_sell',
      droidId: 'IG',
      variant: 'GALACTIC',
      source: 'droid_sold_banner',
    });

    // 4. Controller player confirms sale, DROID SOLD! is missed, but HUD Upgrade Chips increase confirms it!
    let stDelta = createInitialSellMachineState();
    stDelta = onDroidCardResolved(stDelta, { droidId: 'IG', variant: 'GALACTIC' }, 8000).next;
    stDelta = onModalTransition(stDelta, 'sell_modal', 8100).next;
    stDelta = onModalTransition(stDelta, 'hud', 8250, {
      preCredits: 100_000,
      preChips: 500,
      expectedCredits: 10_000,
      expectedChips: 180,
    }).next;
    const confirmedByChips = onSellHudCurrencyUpdate(
      stDelta,
      { postCredits: 100_000, postChips: 680 },
      8500
    );
    expect(confirmedByChips.action).toEqual({
      type: 'commit_sell',
      droidId: 'IG',
      variant: 'GALACTIC',
      source: 'sell_hud_chips_delta',
    });
  });

  it('verifies sell currency delta safely without false positives from passive credit ticks', () => {
    expect(
      verifySellCurrencyDelta({
        preCredits: 1_000,
        postCredits: 1_500,
        expectedCredits: 500,
        preChips: 100,
        postChips: 100,
        expectedChips: 0,
      })
    ).toBe('confirmed_credits');

    // Tiny expectedCredits on a massive 50M balance is not visibly detectable -> unverifiable
    expect(
      verifySellCurrencyDelta({
        preCredits: 50_000_000,
        postCredits: 50_001_000,
        expectedCredits: 500,
        preChips: 100,
        postChips: 100,
        expectedChips: 0,
      })
    ).toBe('unverifiable');

    expect(
      verifySellCurrencyDelta({
        preCredits: 50_000_000,
        postCredits: 50_000_000,
        expectedCredits: 500,
        preChips: 1000,
        postChips: 1240,
        expectedChips: 240,
      })
    ).toBe('confirmed_chips');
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

  it('commits two consecutive rapid sales 1.5s apart (even before second card OCR settles) while duplicate droid_sold frames commit only once', () => {
    let st = createInitialSellMachineState();

    // Sale 1 at t=1200 (with frameHash 'card-1')
    st = onDroidCardResolved(st, { droidId: 'MOUSE', variant: 'BASE', frameHash: 'card-1' }, 1000).next;
    st = onInputSignal(st, { action: 'click_sell', source: 'key_f', screenKind: 'droid_card' }, 1100).next;
    st = onModalTransition(st, 'sell_modal', 1150, { frameHash: 'card-1' }).next;
    let r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm', screenKind: 'sell_modal' }, 1200);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'MOUSE',
      variant: 'BASE',
      source: 'mouse_confirm',
    });

    // Duplicate lingering droid_sold frames from Sale 1 must NOT commit or arm backfill
    r = onModalTransition(st, 'droid_sold', 1350);
    st = r.next;
    expect(r.action.type).toBe('none');
    r = onModalTransition(st, 'droid_sold', 1550);
    st = r.next;
    expect(r.action.type).toBe('none');

    // Sale 2 starts 1.5s after Sale 1 via explicit droid_card modal re-entry BEFORE Thread 2 OCR resolves Card 2
    st = onModalTransition(st, 'droid_card', 2500, { frameHash: 'card-2' }).next;
    r = onInputSignal(st, { action: 'click_sell', source: 'key_f', screenKind: 'droid_card' }, 2580);
    st = r.next;
    expect(r.action.type).toBe('armed');
    st = onModalTransition(st, 'sell_modal', 2620, { frameHash: 'card-2' }).next;
    r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm', screenKind: 'sell_modal' }, 2700);
    st = r.next;
    expect(r.action).toEqual({ type: 'awaiting_card_for_sell', source: 'mouse_confirm' });

    // Stale OCR frame for Card 1 must NOT hijack Card 2's backfill!
    r = onDroidCardResolved(st, { droidId: 'MOUSE', variant: 'BASE', frameHash: 'card-1' }, 2720);
    st = r.next;
    expect(r.action.type).toBe('none');

    // Card 2 OCR arrives 40ms later -> commits Sale 2 cleanly!
    r = onDroidCardResolved(st, { droidId: 'GONK', variant: 'GOLD', frameHash: 'card-2' }, 2740);
    st = r.next;
    expect(r.action).toEqual({
      type: 'skip_add_and_commit_sell',
      droidId: 'GONK',
      variant: 'GOLD',
      source: 'mouse_confirm+backfill',
    });

    // Controller rapid back-to-back sales 1.5s apart via droid_sold banners
    let stCtrl = createInitialSellMachineState();
    stCtrl = onDroidCardResolved(stCtrl, { droidId: 'R5', variant: 'GOLD', frameHash: 'c1' }, 10_000).next;
    stCtrl = onModalTransition(stCtrl, 'sell_modal', 10_100, { frameHash: 'c1' }).next;
    let rc = onModalTransition(stCtrl, 'droid_sold', 10_200);
    stCtrl = rc.next;
    expect(rc.action).toEqual({
      type: 'commit_sell',
      droidId: 'R5',
      variant: 'GOLD',
      source: 'droid_sold_banner',
    });

    // Duplicate droid_sold frame 200ms later commits nothing
    rc = onModalTransition(stCtrl, 'droid_sold', 10_400);
    stCtrl = rc.next;
    expect(rc.action.type).toBe('none');

    // Second sale 1.5s later via droid_card -> sell_modal -> droid_sold commits!
    stCtrl = onModalTransition(stCtrl, 'droid_card', 11_300, { frameHash: 'c2' }).next;
    stCtrl = onDroidCardResolved(stCtrl, { droidId: 'R5', variant: 'DIAMOND', frameHash: 'c2' }, 11_400).next;
    stCtrl = onModalTransition(stCtrl, 'sell_modal', 11_550, { frameHash: 'c2' }).next;
    rc = onModalTransition(stCtrl, 'droid_sold', 11_700);
    expect(rc.action).toEqual({
      type: 'commit_sell',
      droidId: 'R5',
      variant: 'DIAMOND',
      source: 'droid_sold_banner',
    });
  });

  it('propagates kyberColor across armed, commit_sell, backfill, and HUD-delta commits', () => {
    // 1. Standard confirm_sell with KYBER BLUE
    let st = createInitialSellMachineState();
    st = onDroidCardResolved(st, { droidId: 'R5', variant: 'KYBER', kyberColor: 'BLUE', frameHash: 'k1' }, 1000).next;
    let r = onInputSignal(st, { action: 'click_sell', source: 'key_f', screenKind: 'droid_card' }, 1100);
    st = r.next;
    expect(r.action).toEqual({
      type: 'armed',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'BLUE',
      source: 'key_f',
    });
    st = onModalTransition(st, 'sell_modal', 1150).next;
    r = onInputSignal(st, { action: 'confirm_sell', source: 'mouse_confirm', screenKind: 'sell_modal' }, 1250);
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'BLUE',
      source: 'mouse_confirm',
    });

    // 2. Fast-sell backfill with KYBER GREEN
    let stFast = createInitialSellMachineState();
    stFast = onModalTransition(stFast, 'droid_card', 2000).next;
    stFast = onInputSignal(stFast, { action: 'click_sell', source: 'key_f', screenKind: 'droid_card' }, 2040).next;
    stFast = onInputSignal(stFast, { action: 'confirm_sell', source: 'mouse_confirm' }, 2100).next;
    r = onDroidCardResolved(stFast, { droidId: 'R5', variant: 'KYBER', kyberColor: 'GREEN', frameHash: 'k2' }, 2150);
    expect(r.action).toEqual({
      type: 'skip_add_and_commit_sell',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'GREEN',
      source: 'mouse_confirm+backfill',
    });

    // 3. Post-dismiss HUD chips delta commit with KYBER PURPLE
    let stDelta = createInitialSellMachineState();
    stDelta = onDroidCardResolved(stDelta, { droidId: 'R5', variant: 'KYBER', kyberColor: 'PURPLE', frameHash: 'k3' }, 3000).next;
    stDelta = onModalTransition(stDelta, 'sell_modal', 3100).next;
    stDelta = onModalTransition(stDelta, 'hud', 3200, {
      preCredits: 500_000,
      preChips: 1000,
      expectedCredits: 50_000,
      expectedChips: 240,
    }).next;
    r = onSellHudCurrencyUpdate(stDelta, { postCredits: 500_000, postChips: 1240 }, 3400);
    expect(r.action).toEqual({
      type: 'commit_sell',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      source: 'sell_hud_chips_delta',
    });
  });

  it('findBestInventoryMatch matches exact kyberColor and prefers SAFE_TO_SELL lowest-tier copies for sales and hand-ins', () => {
    const mkDroid = (
      uid: string,
      droidId: string,
      variant: OwnedDroid['variant'],
      kyberColor?: OwnedDroid['kyberColor']
    ): OwnedDroid => ({
      uid,
      droidId,
      variant,
      ...(kyberColor ? { kyberColor } : {}),
      location: 'work',
      addedAt: 1000,
      updatedAt: 1000,
      source: 'ocr-card',
    });

    const mkVerdict = (uid: string, kind: SellVerdict['kind']): SellVerdict => ({
      uid,
      kind,
      headline: kind,
      detail: '',
      estimatedChips: 0,
      estimatedCredits: 0,
    });

    const inv: OwnedDroid[] = [
      mkDroid('kyber-yellow', 'R5', 'KYBER', 'YELLOW'),
      mkDroid('kyber-green', 'R5', 'KYBER', 'GREEN'),
      mkDroid('beskar-keep', 'R5', 'BESKAR'),
      mkDroid('beskar-safe', 'R5', 'BESKAR'),
      mkDroid('gold-safe', 'R5', 'GOLD'),
      mkDroid('base-safe', 'R5', 'BASE'),
    ];

    const verdicts: Record<string, SellVerdict> = {
      'kyber-yellow': mkVerdict('kyber-yellow', 'KEEP_CURRENT_RB'),
      'kyber-green': mkVerdict('kyber-green', 'SAFE_TO_SELL'),
      'beskar-keep': mkVerdict('beskar-keep', 'KEEP_FUTURE_RB'),
      'beskar-safe': mkVerdict('beskar-safe', 'SAFE_TO_SELL'),
      'gold-safe': mkVerdict('gold-safe', 'SAFE_TO_SELL'),
      'base-safe': mkVerdict('base-safe', 'SAFE_TO_SELL'),
    };

    // Selling or handing in KYBER GREEN removes exact KYBER GREEN copy (not KYBER YELLOW)
    expect(
      findBestInventoryMatch(inv, verdicts, { droidId: 'R5', variant: 'KYBER', kyberColor: 'GREEN' })?.uid
    ).toBe('kyber-green');

    // Selling a non-owned KYBER RED returns undefined (never deletes protected KYBER YELLOW)
    expect(
      findBestInventoryMatch(inv, verdicts, { droidId: 'R5', variant: 'KYBER', kyberColor: 'RED' })
    ).toBeUndefined();

    // Selling BESKAR when two BESKAR copies exist prefers the SAFE_TO_SELL copy over KEEP_FUTURE_RB
    expect(
      findBestInventoryMatch(inv, verdicts, { droidId: 'R5', variant: 'BESKAR' })?.uid
    ).toBe('beskar-safe');

    // Null-variant hand-in prefers SAFE_TO_SELL and lowest VARIANT_RANK (BASE before GOLD/BESKAR/KYBER)
    expect(
      findBestInventoryMatch(inv, verdicts, { droidId: 'R5', variant: null, kyberColor: null })?.uid
    ).toBe('base-safe');
  });
});
