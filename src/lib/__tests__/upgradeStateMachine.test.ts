import { describe, expect, it } from 'vitest';
import {
  UPGRADE_VERIFICATION_WINDOW_MS,
  createInitialUpgradeMachineState,
  onHudChipsObserved,
  onUpgradeDroidCardScanned,
  onUpgradeModalSeen,
  onUpgradeModalTransition,
  onUpgradeVerificationTimeout,
} from '../upgradeStateMachine';
import {
  applyPromoteDroidByNameAndVariant,
  createInitialState,
} from '../../store/useTrackerStore';
import type { OwnedDroid } from '../../types/game';

describe('upgradeStateMachine', () => {
  it('never promotes when an upgrade modal is opened and cancelled without spending chips (push-stream & frame-scan)', () => {
    let st = createInitialUpgradeMachineState();

    // Seed live raw chips: 17,730
    st = onHudChipsObserved(st, 17_730, 1_000).next;

    // Open upgrade modal for J09-4MN RAINBOW -> BESKAR (6,000 chips)
    let r = onUpgradeModalSeen(
      st,
      {
        droidId: 'J09-4MN',
        fromVariant: 'RAINBOW',
        toVariant: 'BESKAR',
        chipCost: 6_000,
      },
      1_100
    );
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.pending?.preChips).toBe(17_730);

    // Push-stream modal_transition closes to HUD -> requests HUD refresh, does NOT promote
    r = onUpgradeModalTransition(st, 'hud', 1_300, { canRefreshHud: true });
    st = r.next;
    expect(r.action).toEqual({ type: 'request_hud_refresh', droidId: 'J09-4MN' });
    expect(st.pending?.closedAt).toBe(1_300);

    // Frame-scan transition arrives shortly after -> idempotent, no duplicate refresh or promotion
    r = onUpgradeModalTransition(st, 'hud', 1_350, { canRefreshHud: true });
    st = r.next;
    expect(r.action.type).toBe('none');

    // Refreshed HUD shows chips unchanged (17,730) -> cancelled cleanly
    r = onHudChipsObserved(st, 17_730, 1_600);
    st = r.next;
    expect(r.action).toEqual({
      type: 'cancelled',
      droidId: 'J09-4MN',
      reason: 'chips_unchanged',
    });
    expect(st.pending).toBeNull();
  });

  it('commits upgrade once when post-close HUD chips drop by verified chipCost', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 17_730, 1_000).next;

    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'J09-4MN',
        fromVariant: 'RAINBOW',
        toVariant: 'BESKAR',
        chipCost: 6_000,
      },
      1_100
    ).next;

    let r = onUpgradeModalTransition(st, 'hud', 1_400, { canRefreshHud: true });
    st = r.next;
    expect(r.action).toEqual({ type: 'request_hud_refresh', droidId: 'J09-4MN' });

    // Chips drop from 17,730 to 11,730 -> confirmed!
    r = onHudChipsObserved(st, 11_730, 1_650);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_upgrade',
      droidId: 'J09-4MN',
      fromVariant: 'RAINBOW',
      toVariant: 'BESKAR',
      source: 'chips_verified',
    });
    expect(st.pending).toBeNull();

    // Subsequent timeout check or HUD frame never double-promotes
    expect(onUpgradeVerificationTimeout(st, 5_000).action.type).toBe('none');
  });

  it('fails closed without promoting when chip cost is below 1.5% of balance (unverifiable) and window expires', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 50_000_000, 1_000).next;

    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'MOUSE',
        fromVariant: 'BASE',
        toVariant: 'GOLD',
        chipCost: 50,
      },
      1_100
    ).next;

    // Close modal to HUD -> chip delta is unverifiable, so no HUD refresh requested and no auto-promote
    let r = onUpgradeModalTransition(st, 'hud', 1_200, { canRefreshHud: true });
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.pending?.closedAt).toBe(1_200);

    // HUD chips remain 50M -> unverifiable, still does not promote
    r = onHudChipsObserved(st, 50_000_000, 1_500);
    st = r.next;
    expect(r.action.type).toBe('none');
    expect(st.pending).not.toBeNull();

    // Verification window expires -> fails closed with 'expired', NEVER 'commit_upgrade'
    r = onUpgradeVerificationTimeout(st, 1_200 + UPGRADE_VERIFICATION_WINDOW_MS);
    st = r.next;
    expect(r.action).toEqual({
      type: 'expired',
      droidId: 'MOUSE',
      reason: 'verification_timeout',
    });
    expect(st.pending).toBeNull();
  });

  it('expires Droid A without promoting when rapidly switching to Droid B within 900ms', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 20_000, 1_000).next;

    // Open Droid A modal and close it without verifying
    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'MOUSE',
        fromVariant: 'BASE',
        toVariant: 'GOLD',
        chipCost: 500,
      },
      1_100
    ).next;
    st = onUpgradeModalTransition(st, 'hud', 1_300, { canRefreshHud: true }).next;

    // 400ms later (< 900ms), player opens Droid B's upgrade modal
    const r = onUpgradeModalSeen(
      st,
      {
        droidId: 'GONK',
        fromVariant: 'GOLD',
        toVariant: 'DIAMOND',
        chipCost: 1_500,
      },
      1_700
    );
    st = r.next;

    // Droid A must expire cleanly rather than force-promoting
    expect(r.action).toEqual({
      type: 'expired',
      droidId: 'MOUSE',
      reason: 'switched_droid',
    });
    expect(st.pending).toMatchObject({
      droidId: 'GONK',
      fromVariant: 'GOLD',
      toVariant: 'DIAMOND',
      chipCost: 1_500,
      preChips: 20_000,
      closedAt: null,
    });
  });

  it('captures accurate preChips from latestRawChips for consecutive upgrades even when chips drop below 15%', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 10_000, 1_000).next;

    // Upgrade 1: spend 9,000 chips (10,000 -> 1,000, which is 10% < 15% so guardCurrency would delay it)
    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'R5',
        fromVariant: 'RAINBOW',
        toVariant: 'BESKAR',
        chipCost: 9_000,
        fallbackChips: 10_000,
      },
      1_100
    ).next;
    st = onUpgradeModalTransition(st, 'hud', 1_300, { canRefreshHud: true }).next;

    // Raw HUD reports 1,000 chips immediately (even though guarded telemetry still says 10,000)
    let r = onHudChipsObserved(st, 1_000, 1_500);
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_upgrade',
      droidId: 'R5',
      fromVariant: 'RAINBOW',
      toVariant: 'BESKAR',
      source: 'chips_verified',
    });
    expect(st.latestRawChips).toBe(1_000);

    // Upgrade 2 immediately opens while guarded telemetry is STILL stale at 10,000
    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'MOUSE',
        fromVariant: 'BASE',
        toVariant: 'GOLD',
        chipCost: 500,
        fallbackChips: 10_000, // stale guarded telemetry
      },
      1_650
    ).next;
    // Must initialize preChips from latestRawChips (1,000), NOT stale fallbackChips (10,000)
    expect(st.pending?.preChips).toBe(1_000);

    // If player cancels Upgrade 2, HUD still shows 1,000 -> accurately cancels instead of falsely confirming!
    st = onUpgradeModalTransition(st, 'hud', 1_800, { canRefreshHud: true }).next;
    r = onHudChipsObserved(st, 1_000, 2_000);
    expect(r.action).toEqual({
      type: 'cancelled',
      droidId: 'MOUSE',
      reason: 'chips_unchanged',
    });
  });

  it('commits multi-click in-modal tier and chip-cost step advances without false-promoting a cancelled final step', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 5_000, 1_000).next;

    // Open BASE -> GOLD (500 chips)
    let r = onUpgradeModalSeen(
      st,
      {
        droidId: 'GONK',
        fromVariant: 'BASE',
        toVariant: 'GOLD',
        chipCost: 500,
      },
      1_100
    );
    st = r.next;
    expect(r.action.type).toBe('none');

    // Click 1 succeeds in-modal -> now shows GOLD -> DIAMOND (1,000 chips)
    r = onUpgradeModalSeen(
      st,
      {
        droidId: 'GONK',
        fromVariant: 'GOLD',
        toVariant: 'DIAMOND',
        chipCost: 1_000,
      },
      1_350
    );
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_upgrade',
      droidId: 'GONK',
      fromVariant: 'BASE',
      toVariant: 'GOLD',
      source: 'modal_step_advance',
    });
    // preChips adjusts from 5,000 -> 4,500 when HUD hasn't refreshed yet
    expect(st.pending).toMatchObject({
      droidId: 'GONK',
      fromVariant: 'GOLD',
      toVariant: 'DIAMOND',
      chipCost: 1_000,
      preChips: 4_500,
    });

    // Click 2 skips straight to RAINBOW -> BESKAR (OCR missed intermediate DIAMOND -> RAINBOW)
    r = onUpgradeModalSeen(
      st,
      {
        droidId: 'GONK',
        fromVariant: 'RAINBOW',
        toVariant: 'BESKAR',
        chipCost: 4_000,
      },
      1_600
    );
    st = r.next;
    expect(r.action).toEqual({
      type: 'commit_upgrade',
      droidId: 'GONK',
      fromVariant: 'GOLD',
      toVariant: 'RAINBOW',
      source: 'modal_step_advance',
    });
    expect(st.pending).toMatchObject({
      droidId: 'GONK',
      fromVariant: 'RAINBOW',
      toVariant: 'BESKAR',
      chipCost: 4_000,
    });

    // Player closes modal without buying RAINBOW -> BESKAR; HUD refreshes to 3,500 -> cancelled!
    st = onUpgradeModalTransition(st, 'hud', 1_800, { canRefreshHud: true }).next;
    r = onHudChipsObserved(st, 3_500, 2_000);
    expect(r.action).toEqual({
      type: 'cancelled',
      droidId: 'GONK',
      reason: 'chips_unchanged',
    });
  });

  it('commits on post-upgrade droid card scan showing promoted tier and cancels on unupgraded card', () => {
    let st = createInitialUpgradeMachineState();
    st = onHudChipsObserved(st, 50_000_000, 1_000).next;

    // Even when chip delta is unverifiable (<1.5%), scanning the promoted card commits!
    st = onUpgradeModalSeen(
      st,
      {
        droidId: 'MOUSE',
        fromVariant: 'BASE',
        toVariant: 'GOLD',
        chipCost: 50,
      },
      1_100
    ).next;
    st = onUpgradeModalTransition(st, 'hud', 1_200, { canRefreshHud: true }).next;

    const cardPromoted = onUpgradeDroidCardScanned(
      st,
      { droidId: 'MOUSE', variant: 'GOLD' },
      1_800
    );
    expect(cardPromoted.action).toEqual({
      type: 'commit_upgrade',
      droidId: 'MOUSE',
      fromVariant: 'BASE',
      toVariant: 'GOLD',
      source: 'card_verified',
    });
    expect(cardPromoted.suppressCardAdd).toBe(true);
    expect(cardPromoted.next.pending).toBeNull();

    // Returning to unupgraded card cancels cleanly
    let st2 = createInitialUpgradeMachineState();
    st2 = onUpgradeModalSeen(
      st2,
      {
        droidId: 'R5',
        fromVariant: 'GOLD',
        toVariant: 'DIAMOND',
        chipCost: 1_000,
      },
      2_000
    ).next;
    const cancelRes = onUpgradeModalTransition(st2, 'droid_card', 2_200, {
      cardInfo: { droidId: 'R5', variant: 'GOLD' },
    });
    expect(cancelRes.action).toEqual({
      type: 'cancelled',
      droidId: 'R5',
      reason: 'returned_to_unupgraded_card',
    });
    expect(cancelRes.next.pending).toBeNull();
  });
});

describe('applyPromoteDroidByNameAndVariant strict copy matching', () => {
  const makeDroid = (overrides: Partial<OwnedDroid>): OwnedDroid => ({
    uid: 'uid-1',
    droidId: 'R5',
    variant: 'BASE',
    location: 'work',
    addedAt: 100,
    updatedAt: 100,
    source: 'ocr-card',
    ...overrides,
  });

  it('promotes only the exact droidId + fromVariant copy and leaves a Kyber copy intact', () => {
    const baseState = createInitialState(true);
    const kyberCopy = makeDroid({
      uid: 'r5-kyber',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'BLUE',
    });
    const baseCopy = makeDroid({
      uid: 'r5-base',
      droidId: 'R5',
      variant: 'BASE',
    });
    const state = { ...baseState, inventory: [kyberCopy, baseCopy] };

    const next = applyPromoteDroidByNameAndVariant(state, 'R5', 'BASE', 'GOLD', 500);

    expect(next.inventory).toHaveLength(2);
    expect(next.inventory[0]).toEqual(kyberCopy);
    expect(next.inventory[1]).toMatchObject({
      uid: 'r5-base',
      droidId: 'R5',
      variant: 'GOLD',
      kyberColor: undefined,
      source: 'ocr-upgrade',
      updatedAt: 500,
    });
    expect(next.droidex['R5']).toContain('GOLD');
  });

  it('never overwrites a different tier copy when no owned copy matches fromVariant', () => {
    const baseState = createInitialState(true);
    const kyberCopy = makeDroid({
      uid: 'r5-kyber',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
    });
    const state = { ...baseState, inventory: [kyberCopy] };

    const next = applyPromoteDroidByNameAndVariant(
      state,
      'R5',
      'BASE',
      'GOLD',
      600,
      () => 'new-uid'
    );

    // Existing KYBER copy must remain completely untouched
    const existingKyber = next.inventory.find((i) => i.uid === 'r5-kyber');
    expect(existingKyber).toEqual(kyberCopy);

    // New promoted copy is inserted instead of mutating the wrong tier copy
    const addedGold = next.inventory.find((i) => i.uid === 'new-uid');
    expect(addedGold).toMatchObject({
      droidId: 'R5',
      variant: 'GOLD',
      source: 'ocr-upgrade',
    });
    expect(addedGold?.kyberColor).toBeUndefined();
  });

  it('clears kyberColor when promoting a KYBER copy to a non-KYBER tier', () => {
    const baseState = createInitialState(true);
    const kyberCopy = makeDroid({
      uid: 'r5-kyber',
      droidId: 'R5',
      variant: 'KYBER',
      kyberColor: 'RED',
    });
    const state = { ...baseState, inventory: [kyberCopy] };

    const next = applyPromoteDroidByNameAndVariant(state, 'R5', 'KYBER', 'SCOURGE', 700);

    expect(next.inventory).toHaveLength(1);
    expect(next.inventory[0]).toMatchObject({
      uid: 'r5-kyber',
      droidId: 'R5',
      variant: 'SCOURGE',
      kyberColor: undefined,
      source: 'ocr-upgrade',
      updatedAt: 700,
    });
    expect(next.scourgedex).toContain('R5');
  });
});
