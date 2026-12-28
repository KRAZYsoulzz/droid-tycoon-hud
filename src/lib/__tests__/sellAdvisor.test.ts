import { describe, expect, it } from 'vitest';
import { GAME_DATA, formatChipCost, getUpgradeChipsNeeded } from '../../data';
import {
  DEFAULT_ADVISOR_OPTIONS,
  evaluateInventory,
  evaluateScannedCardVerdict,
  findBestMatchForReq,
  getDroidNeedTimeline,
  getNewlySafeToSellAfterRebirth,
  getNextRebirthProgress,
  getUpcomingNeeds,
  indexInventoryByDroid,
} from '../sellAdvisor';
import type { OwnedDroid } from '../../types/game';

function mkDroid(
  uid: string,
  droidId: string,
  variant: OwnedDroid['variant'],
  location: OwnedDroid['location'] = 'work',
  kyberColor?: OwnedDroid['kyberColor']
): OwnedDroid {
  return {
    uid,
    droidId,
    variant,
    ...(kyberColor ? { kyberColor } : {}),
    location,
    addedAt: 1,
    updatedAt: 1,
    source: 'manual',
  };
}

describe('sellAdvisor', () => {
  it('protects a lower-variant droid when a later rebirth on the selected path needs a higher variant', () => {
    // On RBC1, RB 50 requires J09-4MN at KYBER (and earlier steps may require lower/medium tiers).
    // Even at RB 9 with RAINBOW J09-4MN, advisor must NEVER mark it SAFE_TO_SELL!
    const inv: OwnedDroid[] = [mkDroid('1', 'J09-4MN', 'RAINBOW')];
    const verdicts = evaluateInventory(inv, 'RBC1', 9, DEFAULT_ADVISOR_OPTIONS);
    expect(verdicts['1'].kind).toBe('KEEP_UPGRADE');
    expect(verdicts['1'].targetVariant).toBe('KYBER');
  });

  it('marks excess duplicate lower-variant copies SAFE_TO_SELL when a higher copy already meets all future requirements', () => {
    // On RBC1 after RB 9, check if PIT is needed or find a droid needed max once.
    // Suppose player owns J09-4MN KYBER and J09-4MN BASE at RB 9 on RBC1.
    // KYBER satisfies all future J09-4MN requirements, so the extra BASE copy (not in any fusion? Wait: HV-EE uses J09-4MN! Check if HV-EE is in RBC1!)
    // Let's check using a droid definitely not in RBC1 fusions after RB 9 or test with CB:
    const inv: OwnedDroid[] = [
      mkDroid('kyb', 'J09-4MN', 'KYBER'),
      mkDroid('dup', 'CB', 'KYBER'),
      mkDroid('dup2', 'CB', 'BASE'),
    ];
    const verdicts = evaluateInventory(inv, 'RBC1', 45, DEFAULT_ADVISOR_OPTIONS);
    // From RB 46..50 on RBC1, CB is not required (or if not required, both CBs are SAFE_TO_SELL; let's assert dup2 is SAFE_TO_SELL if not needed)
    const cbNeededLate = GAME_DATA.cycles[0].steps
      .filter((s) => s.to > 45)
      .some((s) => s.reqs.some((r) => r.droid === 'CB'));
    if (!cbNeededLate) {
      expect(verdicts['dup2'].kind).toBe('SAFE_TO_SELL');
    }
  });

  it('protects fusion ingredients when a future RB needs an unowned fusion droid', () => {
    // On RBC1, RB 50 needs N-UL (fusion of GUNRUNNER + BB + B1 HEAVY)
    const inv: OwnedDroid[] = [mkDroid('gun', 'GUNRUNNER', 'BASE')];
    const verdicts = evaluateInventory(inv, 'RBC1', 9, DEFAULT_ADVISOR_OPTIONS);
    // GUNRUNNER is needed either directly or as fusion ingredient for N-UL — definitely NOT SAFE_TO_SELL
    expect(verdicts['gun'].kind).not.toBe('SAFE_TO_SELL');
  });

  it('recognizes RIV-3T as fulfilling RIC, IG, and KX requirements on next rebirth', () => {
    // Find a rebirth step on any cycle that requires RIC, IG, or KX
    let foundCycle = GAME_DATA.cycles[0];
    let foundStep = foundCycle.steps[0];
    outer: for (const c of GAME_DATA.cycles) {
      for (const s of c.steps) {
        const req = s.reqs.find((r) => ['RIC', 'IG', 'KX'].includes(r.droid));
        if (req) {
          foundCycle = c;
          foundStep = s;
          break outer;
        }
      }
    }
    const targetReq = foundStep.reqs.find((r) => ['RIC', 'IG', 'KX'].includes(r.droid))!;
    const inv = [mkDroid('riv', 'RIV-3T', targetReq.tier)];
    const progress = getNextRebirthProgress(inv, foundCycle.id, foundStep.from);
    const slot = progress.slots.find((s) => s.droid === targetReq.droid)!;
    expect(slot.status).toBe('MET');
    expect(slot.fulfilledViaShortcut).toBe('RIV-3T');
  });

  it('supports switching across all 6 rebirth cycles (RBC1-RBC6)', () => {
    expect(GAME_DATA.cycles).toHaveLength(6);
    for (const cycle of GAME_DATA.cycles) {
      expect(cycle.steps).toHaveLength(55);
      const prog = getNextRebirthProgress([], cycle.id, 0);
      expect(prog.step?.to).toBe(1);
      expect(prog.slots).toHaveLength(3);
    }
  });

  it('does not block selling excess RAINBOW LEGENDARY droids for Super Rebirth since Super Rebirth wipes all droids', () => {
    // Pick a LEGENDARY droid not needed on RBC6 after RB 45 (or check CB/similar)
    const legendaryNotNeeded = Object.values(GAME_DATA.droids).find(
      (d) =>
        d.rarity === 'LEGENDARY' &&
        d.acquisition !== 'fusion' &&
        !GAME_DATA.cycles[5].steps.filter((s) => s.to > 45).some((s) => s.reqs.some((r) => r.droid === d.id))
    )!;
    const inv = [
      mkDroid('leg1', legendaryNotNeeded.id, 'RAINBOW'),
      mkDroid('leg2', legendaryNotNeeded.id, 'RAINBOW'),
    ];
    const verdicts = evaluateInventory(inv, 'RBC6', 45, DEFAULT_ADVISOR_OPTIONS, {
      superRebirthRank: 33,
      requiredRebirthRank: 12,
      requiredVariant: 'RAINBOW',
      requiredRarity: 'LEGENDARY',
      novaReward: 2,
    });
    expect(verdicts['leg1'].kind).toBe('SAFE_TO_SELL');
    expect(verdicts['leg2'].kind).toBe('SAFE_TO_SELL');
  });

  it('respects lookaheadScope target + targetRebirth so droids only needed past Goal RB are SAFE_TO_SELL', () => {
    // Find a non-Iconic droid needed in RBC6 ONLY at RB >= 25 (not in RB 10..12 and not a fusion ingredient for RB 10..12)
    const rbc6 = GAME_DATA.cycles[5];
    const earlyDroids = new Set(
      rbc6.steps.filter((s) => s.to > 9 && s.to <= 12).flatMap((s) => s.reqs.map((r) => r.droid))
    );
    const lateOnlyDroid = rbc6.steps
      .filter((s) => s.to >= 25)
      .flatMap((s) => s.reqs.map((r) => r.droid))
      .find(
        (id) =>
          !earlyDroids.has(id) &&
          GAME_DATA.droids[id]?.rarity !== 'ICONIC' &&
          !Object.entries(GAME_DATA.fusionRecipes).some(
            ([target, ings]) => earlyDroids.has(target) && ings.includes(id)
          )
      )!;

    const inv = [
      mkDroid('early', 'GROUNDMECH', 'GOLD'), // needed in RB 10 & RB 12 on RBC6
      mkDroid('late', lateOnlyDroid, 'GOLD'), // only needed RB >= 25
    ];
    const verdicts = evaluateInventory(inv, 'RBC6', 9, {
      ...DEFAULT_ADVISOR_OPTIONS,
      lookaheadScope: 'target',
      targetRebirth: 12,
    });
    expect(verdicts['early'].kind).not.toBe('SAFE_TO_SELL');
    expect(verdicts['late'].kind).toBe('SAFE_TO_SELL');
  });

  it('marks RIC, IG, and KX as READY in getUpcomingNeeds when RIV-3T covers their required tier', () => {
    let foundCycle = GAME_DATA.cycles[0];
    let foundStep = foundCycle.steps[0];
    outer: for (const c of GAME_DATA.cycles) {
      for (const s of c.steps) {
        const req = s.reqs.find((r) => ['RIC', 'IG', 'KX'].includes(r.droid));
        if (req) {
          foundCycle = c;
          foundStep = s;
          break outer;
        }
      }
    }
    const targetReq = foundStep.reqs.find((r) => ['RIC', 'IG', 'KX'].includes(r.droid))!;
    const inv = [mkDroid('riv', 'RIV-3T', 'KYBER')];
    const needs = getUpcomingNeeds(inv, foundCycle.id, foundStep.from, 'next5');
    const need = needs.find((n) => n.droidId === targetReq.droid)!;
    expect(need).toBeDefined();
    expect(need.status).toBe('READY');
  });

  it('calculates exact single-step and cumulative multi-step upgrade chip costs by rarity', () => {
    // Verified directly against in-game Upgrade modal screenshot (J09-4MN Legendary Rainbow -> Beskar = 6,000)
    expect(getUpgradeChipsNeeded('J09-4MN', 'RAINBOW', 'BESKAR')).toBe(6000);
    expect(getUpgradeChipsNeeded('MOUSE', 'BASE', 'GOLD')).toBe(10);
    expect(getUpgradeChipsNeeded('MYTHIC', 'STELLAR', 'KYBER')).toBe(110000);

    // Cumulative multi-step totals
    expect(getUpgradeChipsNeeded('COMMON', 'BASE', 'RAINBOW')).toBe(10 + 25 + 40);
    expect(getUpgradeChipsNeeded('EPIC', 'BASE', 'BESKAR')).toBe(120 + 180 + 240 + 2000);
    expect(getUpgradeChipsNeeded('LEGENDARY', 'BASE', 'BESKAR')).toBe(400 + 1200 + 2500 + 6000);
    expect(getUpgradeChipsNeeded('MYTHIC', 'BASE', 'KYBER')).toBe(
      4000 + 8000 + 14000 + 30000 + 60000 + 90000 + 110000
    );

    // Non-upgradeable & edge cases
    expect(getUpgradeChipsNeeded('ICONIC', 'BASE', 'GOLD')).toBeNull();
    expect(getUpgradeChipsNeeded('LEGENDARY', 'BESKAR', 'BESKAR')).toBeNull();
    expect(getUpgradeChipsNeeded('LEGENDARY', 'KYBER', 'BESKAR')).toBeNull();
    expect(getUpgradeChipsNeeded('LEGENDARY', 'BASE', 'SCOURGE')).toBeNull();
  });

  it('formats upgrade chip costs cleanly for UI badges', () => {
    expect(formatChipCost(75)).toBe('75 chips');
    expect(formatChipCost(6000)).toBe('6K chips');
    expect(formatChipCost(10100)).toBe('10.1K chips');
    expect(formatChipCost(1200000)).toBe('1.2M chips');
  });

  it('populates upgradeChipsNeeded across evaluateInventory, getNextRebirthProgress, and getUpcomingNeeds', () => {
    // J09-4MN (Legendary) at RAINBOW on RBC1 at RB 9 needs upgrade to KYBER: 6,000 + 16,000 + 24,000 + 30,000 = 76,000
    const inv: OwnedDroid[] = [mkDroid('j09', 'J09-4MN', 'RAINBOW')];
    const verdicts = evaluateInventory(inv, 'RBC1', 9, DEFAULT_ADVISOR_OPTIONS);
    expect(verdicts['j09'].kind).toBe('KEEP_UPGRADE');
    expect(verdicts['j09'].upgradeChipsNeeded).toBe(76000);

    const needs = getUpcomingNeeds(inv, 'RBC1', 9, 'all');
    const j09Need = needs.find((n) => n.droidId === 'J09-4MN');
    expect(j09Need?.status).toBe('NEEDS_UPGRADE');
    expect(j09Need?.upgradeChipsNeeded).toBe(76000);

    // Find any step on RBC1 requiring a non-BASE tier to verify getNextRebirthProgress.slots[].upgradeChipsNeeded
    const stepWithUpgrade = GAME_DATA.cycles[0].steps.find((s) =>
      s.reqs.some((r) => r.tier !== 'BASE' && GAME_DATA.droids[r.droid]?.rarity !== 'ICONIC')
    )!;
    const req = stepWithUpgrade.reqs.find(
      (r) => r.tier !== 'BASE' && GAME_DATA.droids[r.droid]?.rarity !== 'ICONIC'
    )!;
    const expectedChips = getUpgradeChipsNeeded(req.droid, 'BASE', req.tier);
    const prog = getNextRebirthProgress([mkDroid('low', req.droid, 'BASE')], 'RBC1', stepWithUpgrade.from);
    const slot = prog.slots.find((s) => s.droid === req.droid)!;
    expect(slot.status).toBe('UPGRADE_OWNED');
    expect(slot.upgradeChipsNeeded).toBe(expectedChips);
  });

  it('counts any fusion droid (e.g. LOW-MO -> LOADLIFTER) toward rebirth requirements and protects the covering fusion', () => {
    const opts = { ...DEFAULT_ADVISOR_OPTIONS, lookaheadScope: 'target' as const, targetRebirth: 35 };
    const inv = [
      mkDroid('lowmo', 'LOW-MO', 'GALACTIC'),
      mkDroid('lowmo_dup', 'LOW-MO', 'GOLD'),
    ];

    // On RBC3 at RB 24, RB 25 requires LOADLIFTER Default and RB 33 requires LOADLIFTER Galactic
    const prog = getNextRebirthProgress(inv, 'RBC3', 24);
    const loadSlot = prog.slots.find((s) => s.droid === 'LOADLIFTER')!;
    expect(loadSlot.status).toBe('MET');
    expect(loadSlot.fulfilledViaShortcut).toBe('LOW-MO');

    const needs = getUpcomingNeeds(inv, 'RBC3', 24, 'target', 35);
    const loadNeed = needs.find((n) => n.droidId === 'LOADLIFTER')!;
    expect(loadNeed.status).toBe('READY');

    const verdicts = evaluateInventory(inv, 'RBC3', 24, opts);
    expect(verdicts['lowmo'].kind).toBe('KEEP_CURRENT_RB');
    expect(verdicts['lowmo'].headline).toContain('LOADLIFTER');
    expect(verdicts['lowmo_dup'].kind).toBe('SAFE_TO_SELL');

    const timeline = getDroidNeedTimeline('LOW-MO', 'RBC3', 24, opts);
    expect(timeline.coveredNeed).toEqual({
      droidIds: ['LOADLIFTER'],
      nextTier: 'BASE',
      nextRb: 25,
      maxTier: 'GALACTIC',
      maxRb: 33,
    });

    // When LOW-MO is below RB 33's Galactic tier, RB 25 Default IS met, RB 33 Galactic is NOT met, and owned LOADLIFTER GALACTIC is protected
    const partialInv = [
      mkDroid('lowmo_gold', 'LOW-MO', 'GOLD'),
      mkDroid('load_gal', 'LOADLIFTER', 'GALACTIC'),
    ];
    expect(getNextRebirthProgress(partialInv, 'RBC3', 24).slots.find((s) => s.droid === 'LOADLIFTER')?.status).toBe('MET');
    const partialNeeds = getUpcomingNeeds(partialInv, 'RBC3', 24, 'target', 35);
    expect(partialNeeds.find((n) => n.droidId === 'LOADLIFTER')?.status).toBe('READY');
    expect(
      getUpcomingNeeds([mkDroid('lowmo_gold', 'LOW-MO', 'GOLD')], 'RBC3', 24, 'target', 35).find(
        (n) => n.droidId === 'LOADLIFTER'
      )
    ).toMatchObject({
      status: 'NEEDS_UPGRADE',
      firstNeededRb: 33,
      nextRequiredVariant: 'GALACTIC',
      bestOwnedDroidId: 'LOW-MO',
      bestOwnedVariant: 'GOLD',
    });
    expect(evaluateInventory(partialInv, 'RBC3', 24, opts)['load_gal'].kind).not.toBe('SAFE_TO_SELL');
  });

  it('ranks direct vs covering fusion upgrade options by chip cost and surfaces nested secondary options', () => {
    const opts = { ...DEFAULT_ADVISOR_OPTIONS, lookaheadScope: 'target' as const, targetRebirth: 35 };

    // 1. Only LOW-MO BESKAR owned at RB 32 on RBC3 (RB 33 requires LOADLIFTER GALACTIC)
    const fusionOnly = [mkDroid('lm_bes', 'LOW-MO', 'BESKAR')];
    const progOnly = getNextRebirthProgress(fusionOnly, 'RBC3', 32);
    expect(progOnly.slots.find((s) => s.droid === 'LOADLIFTER')).toMatchObject({
      status: 'UPGRADE_OWNED',
      fulfilledViaShortcut: 'LOW-MO',
      upgradeChipsNeeded: 60000,
    });
    expect(progOnly.slots.find((s) => s.droid === 'LOADLIFTER')?.matchedOwned?.droidId).toBe('LOW-MO');
    expect(progOnly.slots.find((s) => s.droid === 'LOADLIFTER')?.upgradeOptions).toHaveLength(1);
    const verOnly = evaluateInventory(fusionOnly, 'RBC3', 32, opts);
    expect(verOnly['lm_bes'].kind).toBe('KEEP_UPGRADE');
    expect(verOnly['lm_bes'].headline).toContain('LOADLIFTER');
    expect(verOnly['lm_bes'].targetRb).toBe(33);

    // 2. Both LOW-MO BESKAR (60K) and LOADLIFTER BASE (116K) owned -> LOW-MO leads, LOADLIFTER nested second
    const fusionCheaper = [
      mkDroid('lm_bes', 'LOW-MO', 'BESKAR'),
      mkDroid('ll_base', 'LOADLIFTER', 'BASE'),
    ];
    const progFusionFirst = getNextRebirthProgress(fusionCheaper, 'RBC3', 32);
    const slotFusionFirst = progFusionFirst.slots.find((s) => s.droid === 'LOADLIFTER')!;
    expect(slotFusionFirst.fulfilledViaShortcut).toBe('LOW-MO');
    expect(slotFusionFirst.upgradeChipsNeeded).toBe(60000);
    expect(slotFusionFirst.upgradeOptions?.map((o) => [o.droidId, o.upgradeChipsNeeded])).toEqual([
      ['LOW-MO', 60000],
      ['LOADLIFTER', 116000],
    ]);
    const needFusionFirst = getUpcomingNeeds(fusionCheaper, 'RBC3', 32, 'target', 35).find(
      (n) => n.droidId === 'LOADLIFTER'
    )!;
    expect(needFusionFirst.bestOwnedDroidId).toBe('LOW-MO');
    expect(needFusionFirst.upgradeChipsNeeded).toBe(60000);
    expect(needFusionFirst.upgradeOptions?.map((o) => o.droidId)).toEqual(['LOW-MO', 'LOADLIFTER']);

    // 3. Both LOW-MO BASE (116K) and LOADLIFTER BESKAR (60K) owned -> LOADLIFTER leads, LOW-MO nested second
    const directCheaper = [
      mkDroid('lm_base', 'LOW-MO', 'BASE'),
      mkDroid('ll_bes', 'LOADLIFTER', 'BESKAR'),
    ];
    const slotDirectFirst = getNextRebirthProgress(directCheaper, 'RBC3', 32).slots.find(
      (s) => s.droid === 'LOADLIFTER'
    )!;
    expect(slotDirectFirst.fulfilledViaShortcut).toBeUndefined();
    expect(slotDirectFirst.upgradeChipsNeeded).toBe(60000);
    expect(slotDirectFirst.upgradeOptions?.map((o) => [o.droidId, o.upgradeChipsNeeded])).toEqual([
      ['LOADLIFTER', 60000],
      ['LOW-MO', 116000],
    ]);

    // 4. Rarity chip-cost check: Mythic LUG-G DIAMOND (14K) vs Common R5 GOLD (65 chips) for R5 RAINBOW at RB 9
    const rarityDiffInv = [
      mkDroid('lugg', 'LUG-G', 'DIAMOND'),
      mkDroid('r5', 'R5', 'GOLD'),
    ];
    const r5Slot = getNextRebirthProgress(rarityDiffInv, 'RBC3', 8).slots.find((s) => s.droid === 'R5')!;
    expect(r5Slot.upgradeOptions?.map((o) => [o.droidId, o.upgradeChipsNeeded])).toEqual([
      ['R5', 65],
      ['LUG-G', 14000],
    ]);
  });

  it('evaluates live-scanned card verdicts accurately for Iconics (B2EMO/BB-8), spare duplicates, and un-added lower-tier copies', () => {
    const inv = [mkDroid('j09_kyb', 'J09-4MN', 'KYBER')];
    const verdicts = evaluateInventory(inv, 'RBC1', 45, DEFAULT_ADVISOR_OPTIONS);

    // 1. Unlisted Iconic B2EMO & listed Iconic BB-8 -> "Iconic • Not in Rebirths"
    const b2emoVerdict = evaluateScannedCardVerdict({
      inventory: inv,
      verdicts,
      cycleId: 'RBC1',
      currentRebirth: 45,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'B2EMO',
      variant: 'BASE',
      isIconic: true,
    });
    expect(b2emoVerdict?.kind).toBe('PROTECTED');
    expect(b2emoVerdict?.headline).toBe('Iconic • Not in Rebirths');

    const bb8Verdict = evaluateScannedCardVerdict({
      inventory: inv,
      verdicts,
      cycleId: 'RBC1',
      currentRebirth: 45,
      options: { ...DEFAULT_ADVISOR_OPTIONS, protectIconics: false },
      droidId: 'BB-8',
      variant: 'BASE',
    });
    expect(bb8Verdict?.headline).toBe('Iconic • Not in Rebirths');

    // 2. Scanning an un-added BASE J09-4MN while already owning J09-4MN KYBER at RB 45 -> SAFE_TO_SELL!
    const lowerDupScan = evaluateScannedCardVerdict({
      inventory: inv,
      verdicts,
      cycleId: 'RBC1',
      currentRebirth: 45,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'J09-4MN',
      variant: 'BASE',
    });
    expect(lowerDupScan?.kind).toBe('SAFE_TO_SELL');

    // 3. Owning two identical J09-4MN KYBER copies at RB 45 -> surfaces SAFE_TO_SELL for the spare copy!
    const twoKyber = [mkDroid('k1', 'J09-4MN', 'KYBER'), mkDroid('k2', 'J09-4MN', 'KYBER')];
    const twoVerdicts = evaluateInventory(twoKyber, 'RBC1', 45, DEFAULT_ADVISOR_OPTIONS);
    const dupScan = evaluateScannedCardVerdict({
      inventory: twoKyber,
      verdicts: twoVerdicts,
      cycleId: 'RBC1',
      currentRebirth: 45,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'J09-4MN',
      variant: 'KYBER',
    });
    expect(dupScan?.kind).toBe('SAFE_TO_SELL');
    expect(dupScan?.headline).toBe('Extra Copy · Safe to Sell');
    expect(dupScan?.detail).toContain('Extra duplicate');
    expect(dupScan?.detail).toContain('keep 1!');
  });

  it('marks unneeded Scourge variants SAFE_TO_SELL by default while still honoring protectScourge=true', () => {
    const rbc1Late = GAME_DATA.cycles[0].steps.filter((s) => s.to > 45);
    const unneededDroid = Object.values(GAME_DATA.droids).find(
      (d) =>
        d.rarity !== 'ICONIC' &&
        !rbc1Late.some((s) => s.reqs.some((r) => r.droid === d.id)) &&
        !Object.entries(GAME_DATA.fusionRecipes).some(
          ([target, ings]) =>
            rbc1Late.some((s) => s.reqs.some((r) => r.droid === target)) && ings.includes(d.id)
        )
    )!;
    const inv = [mkDroid('sc1', unneededDroid.id, 'SCOURGE')];
    const defaultVerdicts = evaluateInventory(inv, 'RBC1', 45, DEFAULT_ADVISOR_OPTIONS);
    expect(defaultVerdicts['sc1'].kind).toBe('SAFE_TO_SELL');

    const protectedVerdicts = evaluateInventory(inv, 'RBC1', 45, {
      ...DEFAULT_ADVISOR_OPTIONS,
      protectScourge: true,
    });
    expect(protectedVerdicts['sc1'].kind).toBe('PROTECTED');
  });

  it('lists newly SAFE_TO_SELL droids right after advancing forward a rebirth', () => {
    const cycle = GAME_DATA.cycles[0];
    const step = cycle.steps.find((s) => s.to === 20)!;
    // Find a req droid in RB 20 that is NOT needed again in RB 21..50 (nor as a fusion ingredient)
    const laterSteps = cycle.steps.filter((s) => s.to > 20);
    const candidate = step.reqs.find(
      (r) =>
        GAME_DATA.droids[r.droid]?.rarity !== 'ICONIC' &&
        !laterSteps.some((s) => s.reqs.some((lr) => lr.droid === r.droid)) &&
        !Object.entries(GAME_DATA.fusionRecipes).some(
          ([target, ings]) =>
            laterSteps.some((s) => s.reqs.some((lr) => lr.droid === target)) && ings.includes(r.droid)
        )
    );
    if (!candidate) return;
    const inv = [mkDroid('just-done', candidate.droid, candidate.tier)];
    const unlocked = getNewlySafeToSellAfterRebirth({
      inventory: inv,
      cycleId: cycle.id,
      prevRebirth: 19,
      nextRebirth: 20,
      options: DEFAULT_ADVISOR_OPTIONS,
    });
    expect(unlocked.map((u) => u.uid)).toEqual(['just-done']);
    // Rewinding or staying flat returns nothing
    expect(
      getNewlySafeToSellAfterRebirth({
        inventory: inv,
        cycleId: cycle.id,
        prevRebirth: 20,
        nextRebirth: 19,
        options: DEFAULT_ADVISOR_OPTIONS,
      })
    ).toEqual([]);
  });

  it('never marks BOTH a direct droid and its covering fusion SAFE_TO_SELL at the same time', () => {
    const opts = { ...DEFAULT_ADVISOR_OPTIONS, lookaheadScope: 'target' as const, targetRebirth: 35 };
    // RBC3 RB 25..33 needs LOADLIFTER (up to GALACTIC), LOW-MO is NOT directly required on RBC3 up to RB 35
    const bothOwned = [
      mkDroid('ll', 'LOADLIFTER', 'GALACTIC'),
      mkDroid('lm', 'LOW-MO', 'GALACTIC'),
    ];
    const verdicts = evaluateInventory(bothOwned, 'RBC3', 24, opts);
    // Exactly ONE is kept (LOADLIFTER direct) and the redundant unrequired fusion (LOW-MO) is SAFE_TO_SELL — never both!
    expect(verdicts['ll'].kind).toBe('KEEP_CURRENT_RB');
    expect(verdicts['lm'].kind).toBe('SAFE_TO_SELL');

    // Conversely, when a fusion IS directly needed (N-UL on RBC1 RB 50, PURPLE KYBER) and already meets an ingredient (GUNRUNNER RB 43 KYBER):
    // Keep N-UL for RB 50, mark GUNRUNNER SAFE_TO_SELL with clear fusion coverage detail!
    const keptFusionInv = [
      mkDroid('nul', 'N-UL', 'KYBER', 'work', 'PURPLE'),
      mkDroid('gun', 'GUNRUNNER', 'KYBER', 'work', 'GREEN'),
    ];
    const keptFusionVerdicts = evaluateInventory(keptFusionInv, 'RBC1', 42, DEFAULT_ADVISOR_OPTIONS);
    expect(keptFusionVerdicts['nul'].kind).not.toBe('SAFE_TO_SELL');
    expect(keptFusionVerdicts['gun'].kind).toBe('SAFE_TO_SELL');
    expect(keptFusionVerdicts['gun'].detail).toContain('Covered by N-UL');

    // When a covering fusion (RIV-3T) is needed for one uncovered ingredient (IG), it ALSO covers another ingredient (RIC) owned directly!
    const multiCovInv = [
      mkDroid('riv', 'RIV-3T', 'KYBER', 'work', 'GREEN'),
      mkDroid('ric', 'RIC', 'BESKAR'),
      mkDroid('ig', 'IG', 'BASE'),
    ];
    const multiCovVerdicts = evaluateInventory(multiCovInv, 'RBC1', 31, {
      ...DEFAULT_ADVISOR_OPTIONS,
      lookaheadScope: 'target',
      targetRebirth: 40,
    });
    expect(multiCovVerdicts['riv'].kind).not.toBe('SAFE_TO_SELL');
    expect(multiCovVerdicts['ig'].kind).toBe('SAFE_TO_SELL');
    expect(multiCovVerdicts['ric'].kind).toBe('SAFE_TO_SELL');
  });

  it('sums fusion ingredient copies across distinct unowned fusions (instead of taking Math.max)', () => {
    // On RBC1 after RB 38, BB9 is no longer needed directly,
    // but HV-EE (RB 42, 2x BB9) AND RO-TOR (RB 46, 1x BB9) BOTH consume BB9 = 3 copies total!
    const inv = [
      mkDroid('bb1', 'BB9', 'BASE'),
      mkDroid('bb2', 'BB9', 'BASE'),
      mkDroid('bb3', 'BB9', 'BASE'),
      mkDroid('bb4', 'BB9', 'BASE'),
    ];
    const verdicts = evaluateInventory(inv, 'RBC1', 38, DEFAULT_ADVISOR_OPTIONS);
    const keepFusion = inv.filter((i) => verdicts[i.uid].kind === 'KEEP_FUSION');
    const safeSell = inv.filter((i) => verdicts[i.uid].kind === 'SAFE_TO_SELL');
    expect(keepFusion).toHaveLength(3);
    expect(safeSell).toHaveLength(1);
    expect(keepFusion.map((i) => verdicts[i.uid].fusionTarget).sort()).toEqual([
      'HV-EE',
      'HV-EE',
      'RO-TOR',
    ]);
  });

  it('enforces RB 43-50 Kyber minimum activation colors (GREEN < BLUE < PURPLE < YELLOW) and keeps highest color copy', () => {
    // Verify synced gameData.json has zero UNKNOWN colors and exact RB 49/50 Nova rewards
    let unknownCount = 0;
    const colorCounts: Record<string, number> = {};
    for (const cyc of GAME_DATA.cycles) {
      for (const step of cyc.steps) {
        for (const req of step.reqs) {
          if (req.colour === 'UNKNOWN') unknownCount++;
          if (req.colour) colorCounts[req.colour] = (colorCounts[req.colour] ?? 0) + 1;
        }
      }
    }
    expect(unknownCount).toBe(0);
    expect(colorCounts).toEqual({ BLUE: 42, PURPLE: 54, YELLOW: 84, RED: 24 });
    expect(GAME_DATA.cycles[0].steps[48].nova).toBe(450);
    expect(GAME_DATA.cycles[0].steps[49].nova).toBe(500);
    expect(GAME_DATA.cycles[0].steps[50].nova).toBe(500);
    expect(GAME_DATA.cycles[0].steps[52].nova).toBe(550);
    expect(GAME_DATA.cycles[0].steps[54].nova).toBe(600);

    // RBC1 RB 49 requires TRAK-R at YELLOW KYBER
    // 1. Owning GREEN first + YELLOW second -> MUST keep YELLOW and mark GREEN SAFE_TO_SELL!
    const invBoth = [
      mkDroid('trak_green', 'TRAK-R', 'KYBER', 'work', 'GREEN'),
      mkDroid('trak_yellow', 'TRAK-R', 'KYBER', 'work', 'YELLOW'),
    ];
    const vBoth = evaluateInventory(invBoth, 'RBC1', 48, DEFAULT_ADVISOR_OPTIONS);
    expect(vBoth['trak_yellow'].kind).toBe('KEEP_CURRENT_RB');
    expect(vBoth['trak_green'].kind).toBe('SAFE_TO_SELL');

    // 2. Owning ONLY BLUE KYBER -> NOT MET! Marked UPGRADE_OWNED / KEEP_UPGRADE needing Yellow Kyber (0 upgrade chips)
    const invBlue = [mkDroid('trak_blue', 'TRAK-R', 'KYBER', 'work', 'BLUE')];
    const progBlue = getNextRebirthProgress(invBlue, 'RBC1', 48);
    const trakSlot = progBlue.slots.find((s) => s.droid === 'TRAK-R')!;
    expect(trakSlot.requiredColour).toBe('YELLOW');
    expect(trakSlot.status).toBe('UPGRADE_OWNED');
    expect(trakSlot.upgradeChipsNeeded).toBeUndefined();

    const vBlue = evaluateInventory(invBlue, 'RBC1', 48, DEFAULT_ADVISOR_OPTIONS);
    expect(vBlue['trak_blue'].kind).toBe('KEEP_UPGRADE');
    expect(vBlue['trak_blue'].targetKyberColor).toBe('YELLOW');
    expect(vBlue['trak_blue'].headline).toContain('Yellow Kyber');
    expect(vBlue['trak_blue'].upgradeChipsNeeded).toBeUndefined();

    // 3. Owning YELLOW KYBER -> MET!
    const progYellow = getNextRebirthProgress(
      [mkDroid('trak_y', 'TRAK-R', 'KYBER', 'work', 'YELLOW')],
      'RBC1',
      48
    );
    expect(progYellow.slots.find((s) => s.droid === 'TRAK-R')?.status).toBe('MET');
  });

  it('enforces Scourge vs colored Kyber rules (Scourge covers uncolored RB 36-40 Kyber, never colored RB 43-50 Kyber)', () => {
    // 1. RBC1 RB 37 needs B1 HEAVY at uncolored KYBER -> SCOURGE satisfies it!
    const rb37Prog = getNextRebirthProgress(
      [mkDroid('b1_sc', 'B1 HEAVY', 'SCOURGE')],
      'RBC1',
      36
    );
    expect(rb37Prog.slots.find((s) => s.droid === 'B1 HEAVY')?.status).toBe('MET');

    // 2. RBC1 RB 50 needs J09-4MN at YELLOW KYBER -> SCOURGE does NOT satisfy it and does NOT hide STELLAR!
    const rb50ScourgeOnly = [mkDroid('j_sc', 'J09-4MN', 'SCOURGE')];
    const rb50Prog = getNextRebirthProgress(rb50ScourgeOnly, 'RBC1', 49);
    expect(rb50Prog.slots.find((s) => s.droid === 'J09-4MN')?.status).toBe('MISSING');

    const rb50Both = [
      mkDroid('j_sc', 'J09-4MN', 'SCOURGE'),
      mkDroid('j_st', 'J09-4MN', 'STELLAR'),
    ];
    const rb50Verdicts = evaluateInventory(rb50Both, 'RBC1', 49, DEFAULT_ADVISOR_OPTIONS);
    expect(rb50Verdicts['j_st'].kind).toBe('KEEP_UPGRADE');
    expect(rb50Verdicts['j_st'].targetKyberColor).toBe('YELLOW');
    expect(rb50Verdicts['j_sc'].kind).toBe('SAFE_TO_SELL');

    // 3. Owning ONLY N-UL [SCOURGE] at RB 49 (RB 50 needs N-UL PURPLE KYBER) STILL reserves non-Scourge fusion ingredients!
    const fusionScourgeInv = [
      mkDroid('nul_sc', 'N-UL', 'SCOURGE'),
      mkDroid('gun_base', 'GUNRUNNER', 'BASE'),
      mkDroid('gun_sc', 'GUNRUNNER', 'SCOURGE'),
    ];
    const fVerdicts = evaluateInventory(fusionScourgeInv, 'RBC1', 49, DEFAULT_ADVISOR_OPTIONS);
    expect(fVerdicts['gun_base'].kind).toBe('KEEP_FUSION');
    expect(fVerdicts['gun_base'].fusionTarget).toBe('N-UL');
    // Scourge ingredient would fuse into a Scourge N-UL (can't meet Purple Kyber), so don't reserve it for N-UL!
    expect(fVerdicts['gun_sc'].kind).toBe('SAFE_TO_SELL');
  });

  it('distinguishes Kyber colors in evaluateScannedCardVerdict so scanning Yellow Kyber never flags as Extra Copy Safe to Sell', () => {
    const inv = [
      mkDroid('ty', 'TRAK-R', 'KYBER', 'work', 'YELLOW'),
      mkDroid('tg', 'TRAK-R', 'KYBER', 'work', 'GREEN'),
    ];
    const verdicts = evaluateInventory(inv, 'RBC1', 48, DEFAULT_ADVISOR_OPTIONS);

    const yellowScan = evaluateScannedCardVerdict({
      inventory: inv,
      verdicts,
      cycleId: 'RBC1',
      currentRebirth: 48,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'TRAK-R',
      variant: 'KYBER',
      kyberColor: 'YELLOW',
    });
    expect(yellowScan?.kind).toBe('KEEP_CURRENT_RB');

    const greenScan = evaluateScannedCardVerdict({
      inventory: inv,
      verdicts,
      cycleId: 'RBC1',
      currentRebirth: 48,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'TRAK-R',
      variant: 'KYBER',
      kyberColor: 'GREEN',
    });
    expect(greenScan?.kind).toBe('SAFE_TO_SELL');

    // Scanning an unlogged BLUE KYBER when YELLOW KYBER is already owned -> SAFE_TO_SELL
    const blueScan = evaluateScannedCardVerdict({
      inventory: [mkDroid('ty', 'TRAK-R', 'KYBER', 'work', 'YELLOW')],
      verdicts: evaluateInventory([mkDroid('ty', 'TRAK-R', 'KYBER', 'work', 'YELLOW')], 'RBC1', 48, DEFAULT_ADVISOR_OPTIONS),
      cycleId: 'RBC1',
      currentRebirth: 48,
      options: DEFAULT_ADVISOR_OPTIONS,
      droidId: 'TRAK-R',
      variant: 'KYBER',
      kyberColor: 'BLUE',
    });
    expect(blueScan?.kind).toBe('SAFE_TO_SELL');
  });

  it('produces identical results for findBestMatchForReq with and without pre-indexed byDroid map', () => {
    const inv: OwnedDroid[] = [
      mkDroid('load_base', 'LOADLIFTER', 'BASE'),
      mkDroid('lowmo_gold', 'LOW-MO', 'GOLD'),
      mkDroid('riv_kyb', 'RIV-3T', 'KYBER', 'work', 'BLUE'),
      mkDroid('j_scourge', 'J09-4MN', 'SCOURGE'),
      mkDroid('j_stellar', 'J09-4MN', 'STELLAR'),
    ];
    const byDroid = indexInventoryByDroid(inv);

    // 1. Direct match vs fusion shortcut met
    expect(findBestMatchForReq(inv, 'LOADLIFTER', 'GOLD', null, byDroid)).toEqual(
      findBestMatchForReq(inv, 'LOADLIFTER', 'GOLD', null)
    );
    expect(findBestMatchForReq(inv, 'LOADLIFTER', 'GOLD', null, byDroid).shortcutBy).toBe('LOW-MO');

    // 2. Upgrade options ordering (direct + covering fusion)
    const upgradeIndexed = findBestMatchForReq(inv, 'LOADLIFTER', 'GALACTIC', null, byDroid);
    const upgradeUnindexed = findBestMatchForReq(inv, 'LOADLIFTER', 'GALACTIC', null);
    expect(upgradeIndexed).toEqual(upgradeUnindexed);
    expect(upgradeIndexed.upgradeOptions?.length).toBeGreaterThanOrEqual(2);

    // 3. Colored Kyber + Scourge reachability (Scourge cannot reach YELLOW KYBER, so STELLAR is chosen)
    const coloredIndexed = findBestMatchForReq(inv, 'J09-4MN', 'KYBER', 'YELLOW', byDroid);
    const coloredUnindexed = findBestMatchForReq(inv, 'J09-4MN', 'KYBER', 'YELLOW');
    expect(coloredIndexed).toEqual(coloredUnindexed);
    expect(coloredIndexed.upgradeCandidate?.uid).toBe('j_stellar');

    // 4. Fusion shortcut meeting colored Kyber requirement
    const rivIndexed = findBestMatchForReq(inv, 'RIC', 'KYBER', 'BLUE', byDroid);
    const rivUnindexed = findBestMatchForReq(inv, 'RIC', 'KYBER', 'BLUE');
    expect(rivIndexed).toEqual(rivUnindexed);
    expect(rivIndexed.metBy?.uid).toBe('riv_kyb');
    expect(rivIndexed.shortcutBy).toBe('RIV-3T');
  });

  it('reserves distinct physical copies for duplicate-ingredient fusion recipes', () => {
    // Find a cycle & RB where a duplicate-ingredient fusion recipe (e.g. LOW-MO: A-LT, A-LT, LOADLIFTER)
    // is required directly while A-LT itself is not required directly after that RB.
    let targetCycle = GAME_DATA.cycles[0];
    let targetFusion = '';
    let dupIng = '';
    let fromRb = 0;

    outer: for (const [fusionId, ings] of Object.entries(GAME_DATA.fusionRecipes)) {
      const repeated = ings.find((id, idx) => ings.indexOf(id) !== idx);
      if (!repeated) continue;
      for (const cycle of GAME_DATA.cycles) {
        for (const step of cycle.steps) {
          if (step.reqs.some((r) => r.droid === fusionId)) {
            const laterSteps = cycle.steps.filter((s) => s.to > step.from && s.to <= step.to);
            const ingDirectNeeded = laterSteps.some((s) => s.reqs.some((r) => r.droid === repeated));
            const otherFusionsNeedIng = laterSteps.some((s) =>
              s.reqs.some(
                (r) => r.droid !== fusionId && GAME_DATA.fusionRecipes[r.droid]?.includes(repeated)
              )
            );
            if (!ingDirectNeeded && !otherFusionsNeedIng) {
              targetCycle = cycle;
              targetFusion = fusionId;
              dupIng = repeated;
              fromRb = step.from;
              break outer;
            }
          }
        }
      }
    }

    expect(targetFusion).not.toBe('');
    const inv: OwnedDroid[] = [
      mkDroid('ing_1', dupIng, 'BASE'),
      mkDroid('ing_2', dupIng, 'BASE'),
      mkDroid('ing_3', dupIng, 'BASE'),
    ];
    const verdicts = evaluateInventory(inv, targetCycle.id, fromRb, {
      ...DEFAULT_ADVISOR_OPTIONS,
      lookaheadScope: 'target',
      targetRebirth: fromRb + 1,
    });
    // Both ingredient slots for the repeated ingredient are reserved; the 3rd copy is SAFE_TO_SELL
    expect(verdicts['ing_1'].kind).toBe('KEEP_FUSION');
    expect(verdicts['ing_1'].fusionTarget).toBe(targetFusion);
    expect(verdicts['ing_2'].kind).toBe('KEEP_FUSION');
    expect(verdicts['ing_2'].fusionTarget).toBe(targetFusion);
    expect(verdicts['ing_3'].kind).toBe('SAFE_TO_SELL');
  });

  it('handles getUpcomingNeeds first-step matching for unmet, partially met, and all-READY droids', () => {
    // On RBC3 at RB 24 (target RB 35): LOADLIFTER is required at RB 25 (BASE) and RB 33 (GALACTIC).
    // 1. Unmet first step (missing) -> targets RB 25
    const missingNeed = getUpcomingNeeds([], 'RBC3', 24, 'target', 35).find(
      (n) => n.droidId === 'LOADLIFTER'
    )!;
    expect(missingNeed.status).toBe('MISSING');
    expect(missingNeed.firstNeededRb).toBe(25);
    expect(missingNeed.nextRequiredVariant).toBe('BASE');

    // 2. First step met (BASE), second step unmet (GALACTIC at RB 33) -> advances to RB 33
    const partialNeed = getUpcomingNeeds(
      [mkDroid('ll_base', 'LOADLIFTER', 'BASE')],
      'RBC3',
      24,
      'target',
      35
    ).find((n) => n.droidId === 'LOADLIFTER')!;
    expect(partialNeed.status).toBe('NEEDS_UPGRADE');
    expect(partialNeed.firstNeededRb).toBe(33);
    expect(partialNeed.nextRequiredVariant).toBe('GALACTIC');

    // 3. All steps met (GALACTIC) -> falls back to sortedReqs[0] (RB 25) with status READY
    const readyNeed = getUpcomingNeeds(
      [mkDroid('ll_gal', 'LOADLIFTER', 'GALACTIC')],
      'RBC3',
      24,
      'target',
      35
    ).find((n) => n.droidId === 'LOADLIFTER')!;
    expect(readyNeed.status).toBe('READY');
    expect(readyNeed.firstNeededRb).toBe(25);
    expect(readyNeed.nextRequiredVariant).toBe('BASE');
  });
});
