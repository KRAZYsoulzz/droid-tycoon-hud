import {
  GAME_DATA,
  VARIANT_RANK,
  VARIANT_STYLES,
  estimateSellChips,
  formatChipCost,
  formatCompactNumber,
  getUpgradeChipsNeeded,
} from '../data';
import type {
  AdvisorOptions,
  CycleId,
  KyberColor,
  OwnedDroid,
  RebirthCycle,
  RebirthSlotStatus,
  SellVerdict,
  SuperRebirthGoal,
  UpcomingNeed,
  UpgradeOption,
  VariantId,
} from '../types/game';

export const DEFAULT_ADVISOR_OPTIONS: AdvisorOptions = {
  protectIconics: true,
  protectCompanions: true,
  protectScourge: false,
  lookaheadScope: 'all',
  targetRebirth: 12,
};

function variantRank(v: VariantId): number {
  return VARIANT_RANK[v] ?? 1;
}

function getCycle(cycleId: CycleId): RebirthCycle {
  return GAME_DATA.cycles.find((c) => c.id === cycleId) ?? GAME_DATA.cycles[0];
}

const FUSION_COVERAGE: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  const addCovers = (fusionId: string, list: string[]) => {
    const cur = map.get(fusionId) ?? [];
    for (const id of list) {
      if (!cur.includes(id)) cur.push(id);
    }
    map.set(fusionId, cur);
  };
  for (const [fusionId, ings] of Object.entries(GAME_DATA.fusionRecipes)) {
    addCovers(fusionId, ings);
  }
  for (const [fusionId, covers] of Object.entries(GAME_DATA.fusionShortcuts)) {
    addCovers(fusionId, covers);
  }
  return map;
})();

export function getFusionCoveredBaseIds(droidId: string): string[] {
  return FUSION_COVERAGE.get(droidId) ?? [];
}

export function isIconicDroidId(droidId: string, explicitFlag?: boolean): boolean {
  const known = GAME_DATA.droids[droidId];
  if (known) return known.rarity === 'ICONIC';
  return Boolean(explicitFlag);
}

export function evaluateScannedCardVerdict(params: {
  inventory: OwnedDroid[];
  verdicts: Record<string, SellVerdict>;
  cycleId: CycleId;
  currentRebirth: number;
  options: AdvisorOptions;
  droidId: string;
  variant: VariantId;
  isIconic?: boolean;
}): SellVerdict | null {
  const { inventory, verdicts, cycleId, currentRebirth, options, droidId, variant, isIconic } = params;

  if (isIconicDroidId(droidId, isIconic)) {
    return {
      uid: '__iconic_scan__',
      kind: 'PROTECTED',
      headline: 'Iconic • Not in Rebirths',
      detail: 'Iconic class — never needed for Rebirths or Fusions',
      estimatedChips: 0,
      estimatedCredits: 0,
    };
  }

  const exactMatches = inventory.filter(
    (d) => d.droidId === droidId && d.variant === variant
  );
  if (exactMatches.length > 0) {
    const spareSell = exactMatches
      .map((d) => verdicts[d.uid])
      .find((v) => v?.kind === 'SAFE_TO_SELL');
    if (spareSell && exactMatches.length > 1) {
      return {
        ...spareSell,
        headline: 'Extra Copy · Safe to Sell',
        detail: `Extra duplicate (${exactMatches.length} logged — keep 1!) • ${spareSell.detail}`,
      };
    }
    return verdicts[exactMatches[0].uid] ?? null;
  }

  const probeUid = '__live_scan_probe__';
  const simInventory: OwnedDroid[] = [
    ...inventory,
    {
      uid: probeUid,
      droidId,
      variant,
      location: 'work',
      addedAt: 0,
      updatedAt: 0,
      source: 'ocr-card',
    },
  ];
  const simVerdicts = evaluateInventory(simInventory, cycleId, currentRebirth, options);
  return simVerdicts[probeUid] ?? null;
}

function getRemainingSteps(
  cycle: RebirthCycle,
  currentRebirth: number,
  scope: AdvisorOptions['lookaheadScope'],
  targetRebirth?: number
) {
  const remaining = cycle.steps.filter((s) => s.to > currentRebirth);
  if (scope === 'target' && typeof targetRebirth === 'number') {
    const cap = Math.max(currentRebirth + 1, Math.min(50, targetRebirth));
    return remaining.filter((s) => s.to <= cap);
  }
  if (scope === 'next5') return remaining.slice(0, 5);
  if (scope === 'next10') return remaining.slice(0, 10);
  return remaining;
}

/**
 * Checks whether any owned copy satisfies a rebirth requirement (including all fusion droids covering their ingredients),
 * and otherwise collects & ranks all owned direct + covering-fusion upgrade options cheapest chip-cost first.
 */
function findBestMatchForReq(
  inventory: OwnedDroid[],
  droidId: string,
  requiredTier: VariantId
): {
  metBy?: OwnedDroid;
  upgradeCandidate?: OwnedDroid;
  shortcutBy?: string;
  upgradeChipsNeeded?: number;
  upgradeOptions?: UpgradeOption[];
} {
  const reqRank = variantRank(requiredTier);

  // Direct matches sorted highest variant first
  const direct = inventory
    .filter((item) => item.droidId === droidId)
    .sort((a, b) => variantRank(b.variant) - variantRank(a.variant));

  const directMet = direct.find((item) => variantRank(item.variant) >= reqRank);
  if (directMet) return { metBy: directMet };

  // Fusion coverage matches across all fusion recipes (e.g. LOW-MO -> A-LT / LOADLIFTER, RIV-3T -> RIC / IG / KX)
  let bestFusionMet: OwnedDroid | undefined;
  const coveringFusionIds: string[] = [];
  for (const [fusionId, covers] of FUSION_COVERAGE.entries()) {
    if (!covers.includes(droidId)) continue;
    coveringFusionIds.push(fusionId);
    for (const item of inventory) {
      if (item.droidId !== fusionId) continue;
      if (variantRank(item.variant) < reqRank) continue;
      if (!bestFusionMet || variantRank(item.variant) > variantRank(bestFusionMet.variant)) {
        bestFusionMet = item;
      }
    }
  }
  if (bestFusionMet) return { metBy: bestFusionMet, shortcutBy: bestFusionMet.droidId };

  // Collect all upgradeable owned options (highest owned copy of direct droid + highest copy of each covering fusion)
  const upgradeOptions: UpgradeOption[] = [];
  if (direct.length > 0 && variantRank(direct[0].variant) < reqRank) {
    const item = direct[0];
    const chips = getUpgradeChipsNeeded(droidId, item.variant, requiredTier);
    if (chips !== null) {
      upgradeOptions.push({
        droidId,
        ownedUid: item.uid,
        currentVariant: item.variant,
        targetVariant: requiredTier,
        upgradeChipsNeeded: chips,
        isFusion: false,
      });
    }
  }

  for (const fusionId of coveringFusionIds) {
    const fusionOwned = inventory
      .filter((item) => item.droidId === fusionId && variantRank(item.variant) < reqRank)
      .sort((a, b) => variantRank(b.variant) - variantRank(a.variant))[0];
    if (!fusionOwned) continue;
    const chips = getUpgradeChipsNeeded(fusionId, fusionOwned.variant, requiredTier);
    if (chips !== null) {
      upgradeOptions.push({
        droidId: fusionId,
        ownedUid: fusionOwned.uid,
        currentVariant: fusionOwned.variant,
        targetVariant: requiredTier,
        upgradeChipsNeeded: chips,
        isFusion: true,
      });
    }
  }

  if (upgradeOptions.length > 0) {
    upgradeOptions.sort((a, b) => {
      const aChips = a.upgradeChipsNeeded ?? Number.POSITIVE_INFINITY;
      const bChips = b.upgradeChipsNeeded ?? Number.POSITIVE_INFINITY;
      if (aChips !== bChips) return aChips - bChips;
      const rankDiff = variantRank(b.currentVariant) - variantRank(a.currentVariant);
      if (rankDiff !== 0) return rankDiff;
      if (a.isFusion !== b.isFusion) return a.isFusion ? 1 : -1;
      return a.droidId.localeCompare(b.droidId);
    });
    const best = upgradeOptions[0];
    const bestOwned = inventory.find((item) => item.uid === best.ownedUid);
    if (bestOwned) {
      return {
        upgradeCandidate: bestOwned,
        shortcutBy: best.isFusion ? best.droidId : undefined,
        upgradeChipsNeeded: best.upgradeChipsNeeded,
        upgradeOptions,
      };
    }
  }

  return {};
}

export function getNextRebirthProgress(
  inventory: OwnedDroid[],
  cycleId: CycleId,
  currentRebirth: number
): {
  step: RebirthCycle['steps'][number] | null;
  slots: RebirthSlotStatus[];
  metCount: number;
} {
  const cycle = getCycle(cycleId);
  const step = cycle.steps.find((s) => s.to === currentRebirth + 1) ?? null;
  if (!step) {
    return { step: null, slots: [], metCount: 0 };
  }

  const slots: RebirthSlotStatus[] = step.reqs.map((req) => {
    const match = findBestMatchForReq(inventory, req.droid, req.tier);
    if (match.metBy) {
      return {
        droid: req.droid,
        requiredTier: req.tier,
        requiredColour: req.colour,
        status: 'MET',
        matchedOwned: match.metBy,
        fulfilledViaShortcut: match.shortcutBy,
      };
    }
    if (match.upgradeCandidate) {
      const upgradeChipsNeeded =
        match.upgradeChipsNeeded ??
        getUpgradeChipsNeeded(match.upgradeCandidate.droidId, match.upgradeCandidate.variant, req.tier) ??
        undefined;
      return {
        droid: req.droid,
        requiredTier: req.tier,
        requiredColour: req.colour,
        status: 'UPGRADE_OWNED',
        matchedOwned: match.upgradeCandidate,
        fulfilledViaShortcut: match.shortcutBy,
        upgradeChipsNeeded,
        upgradeOptions: match.upgradeOptions,
      };
    }
    return {
      droid: req.droid,
      requiredTier: req.tier,
      requiredColour: req.colour,
      status: 'MISSING',
    };
  });

  const metCount = slots.filter((s) => s.status === 'MET').length;
  return { step, slots, metCount };
}

/**
 * Evaluates every droid in the player's inventory and determines whether it is:
 * - Needed now or later (at current OR higher upgraded variant)
 * - Needed as a fusion ingredient for an upcoming rebirth fusion droid
 * - Protected (Iconic / Companion / Scourge)
 * - Safe to Sell (including excess lower-variant duplicates)
 */
export function evaluateInventory(
  inventory: OwnedDroid[],
  cycleId: CycleId,
  currentRebirth: number,
  options: AdvisorOptions = DEFAULT_ADVISOR_OPTIONS,
  _superRebirth?: SuperRebirthGoal | null
): Record<string, SellVerdict> {
  const cycle = getCycle(cycleId);
  const remainingSteps = getRemainingSteps(
    cycle,
    currentRebirth,
    options.lookaheadScope,
    options.targetRebirth
  );
  const verdicts: Record<string, SellVerdict> = {};

  // 1. Aggregate max variant & RB timeline needed per droidId across remaining steps
  interface NeedTracker {
    droidId: string;
    maxRank: number;
    maxTier: VariantId;
    maxTierRb: number;
    firstRb: number;
    allRbs: number[];
    isCurrentRb: boolean;
    currentRbTier?: VariantId;
  }

  const directNeeds = new Map<string, NeedTracker>();

  for (const step of remainingSteps) {
    const isCurrent = step.to === currentRebirth + 1;
    for (const req of step.reqs) {
      const rRank = variantRank(req.tier);
      const existing = directNeeds.get(req.droid);
      if (!existing) {
        directNeeds.set(req.droid, {
          droidId: req.droid,
          maxRank: rRank,
          maxTier: req.tier,
          maxTierRb: step.to,
          firstRb: step.to,
          allRbs: [step.to],
          isCurrentRb: isCurrent,
          currentRbTier: isCurrent ? req.tier : undefined,
        });
      } else {
        existing.allRbs.push(step.to);
        if (step.to < existing.firstRb) existing.firstRb = step.to;
        if (rRank > existing.maxRank) {
          existing.maxRank = rRank;
          existing.maxTier = req.tier;
          existing.maxTierRb = step.to;
        }
        if (isCurrent) {
          existing.isCurrentRb = true;
          existing.currentRbTier = req.tier;
        }
      }
    }
  }

  // 2. Also collect fusion ingredient needs for any future fusion droid that isn't already owned at the needed tier
  // Map: ingredientDroidId -> array of { fusionTarget, requiredTier, rb }
  const fusionIngredientDemands = new Map<
    string,
    Array<{ fusionTarget: string; requiredTier: VariantId; requiredRank: number; rb: number }>
  >();

  for (const [targetDroidId, need] of directNeeds.entries()) {
    const ingredients = GAME_DATA.fusionRecipes[targetDroidId];
    if (!ingredients) continue;

    // If player already owns the fusion droid itself at >= maxRank, we don't need to hoard its ingredients
    const alreadyHasFusionAtMax = inventory.some(
      (item) => item.droidId === targetDroidId && variantRank(item.variant) >= need.maxRank
    );
    if (alreadyHasFusionAtMax) continue;

    // Also if player owns the fusion droid at a lower tier, they'll upgrade the fusion droid directly with chips rather than re-fusing
    const alreadyHasFusionAny = inventory.some((item) => item.droidId === targetDroidId);
    if (alreadyHasFusionAny) continue;

    for (const ing of ingredients) {
      const list = fusionIngredientDemands.get(ing) ?? [];
      list.push({
        fusionTarget: targetDroidId,
        requiredTier: need.maxTier,
        requiredRank: need.maxRank,
        rb: need.maxTierRb,
      });
      fusionIngredientDemands.set(ing, list);
    }
  }

  // 3. Group owned inventory by droidId, sorted highest variant first
  const byDroid = new Map<string, OwnedDroid[]>();
  for (const item of inventory) {
    const list = byDroid.get(item.droidId) ?? [];
    list.push(item);
    byDroid.set(item.droidId, list);
  }

  // Track which fusion droids already satisfy all future needs of a base droid,
  // and protect fusion droids actively covering or offering cheaper upgrade paths for ingredient rebirth steps
  const shortcutSatisfied = new Set<string>();
  const fusionCoverageNeeds = new Map<
    string,
    {
      coveredDroids: string[];
      firstRb: number;
      maxTierRb: number;
      maxTier: VariantId;
      maxRank: number;
      isCurrentRb: boolean;
      currentRbTier?: VariantId;
    }
  >();

  for (const [fusionId, covers] of FUSION_COVERAGE.entries()) {
    const ownedFusion = (byDroid.get(fusionId) ?? []).sort(
      (a, b) => variantRank(b.variant) - variantRank(a.variant)
    )[0];
    if (!ownedFusion) continue;

    const fusionRank = variantRank(ownedFusion.variant);
    for (const covered of covers) {
      const need = directNeeds.get(covered);
      if (!need) continue;
      if (fusionRank >= need.maxRank) {
        shortcutSatisfied.add(covered);
      }

      const bestDirect = (byDroid.get(covered) ?? []).sort(
        (a, b) => variantRank(b.variant) - variantRank(a.variant)
      )[0];
      const bestDirectRank = bestDirect ? variantRank(bestDirect.variant) : 0;

      for (const step of remainingSteps) {
        for (const req of step.reqs) {
          if (req.droid !== covered) continue;
          const rRank = variantRank(req.tier);
          if (bestDirectRank >= rRank) continue;

          const fusionChips =
            fusionRank >= rRank ? 0 : getUpgradeChipsNeeded(fusionId, ownedFusion.variant, req.tier);
          if (fusionChips === null) continue;
          const directChips = bestDirect
            ? getUpgradeChipsNeeded(covered, bestDirect.variant, req.tier) ?? Number.POSITIVE_INFINITY
            : Number.POSITIVE_INFINITY;
          if (fusionRank < rRank && bestDirect && fusionChips >= directChips) continue;

          const existing = fusionCoverageNeeds.get(fusionId);
          const isCur = step.to === currentRebirth + 1;
          if (!existing) {
            fusionCoverageNeeds.set(fusionId, {
              coveredDroids: [covered],
              firstRb: step.to,
              maxTierRb: step.to,
              maxTier: req.tier,
              maxRank: rRank,
              isCurrentRb: isCur,
              currentRbTier: isCur ? req.tier : undefined,
            });
          } else {
            if (!existing.coveredDroids.includes(covered)) {
              existing.coveredDroids.push(covered);
            }
            if (step.to < existing.firstRb) existing.firstRb = step.to;
            if (
              rRank > existing.maxRank ||
              (rRank === existing.maxRank && step.to > existing.maxTierRb)
            ) {
              existing.maxRank = rRank;
              existing.maxTier = req.tier;
              existing.maxTierRb = step.to;
            }
            if (isCur) {
              existing.isCurrentRb = true;
              if (!existing.currentRbTier || rRank > variantRank(existing.currentRbTier)) {
                existing.currentRbTier = req.tier;
              }
            }
          }
        }
      }
    }
  }

  // 4. Assign verdicts per owned instance
  for (const [droidId, ownedList] of byDroid.entries()) {
    const sorted = [...ownedList].sort((a, b) => variantRank(b.variant) - variantRank(a.variant));
    const directNeed = directNeeds.get(droidId);
    const fusionDemands = fusionIngredientDemands.get(droidId) ?? [];

    let directReserved = false;
    // Count how many copies are reserved for fusion recipes (e.g. if HV-EE needs BB9 + BB9, reserve up to 2 copies for that fusion!)
    // Group fusion demands by fusionTarget to find max copies of this ingredient needed by a single unowned fusion
    const copiesPerFusion = new Map<string, { count: number; targetTier: VariantId; targetRank: number; rb: number }>();
    for (const fd of fusionDemands) {
      const cur = copiesPerFusion.get(fd.fusionTarget);
      if (!cur) {
        copiesPerFusion.set(fd.fusionTarget, {
          count: 1,
          targetTier: fd.requiredTier,
          targetRank: fd.requiredRank,
          rb: fd.rb,
        });
      } else {
        cur.count += 1;
        if (fd.requiredRank > cur.targetRank) {
          cur.targetRank = fd.requiredRank;
          cur.targetTier = fd.requiredTier;
          cur.rb = fd.rb;
        }
      }
    }

    let fusionSlotsNeeded = 0;
    let primaryFusionInfo: { fusionTarget: string; targetTier: VariantId; targetRank: number; rb: number } | null = null;
    for (const [fusionTarget, info] of copiesPerFusion.entries()) {
      fusionSlotsNeeded = Math.max(fusionSlotsNeeded, info.count);
      if (!primaryFusionInfo || info.rb < primaryFusionInfo.rb) {
        primaryFusionInfo = { fusionTarget, ...info };
      }
    }

    let fusionReservedCount = 0;

    for (const item of sorted) {
      const droidMeta = GAME_DATA.droids[item.droidId];
      const itemRank = variantRank(item.variant);
      const chips = estimateSellChips(item.droidId, item.variant);
      const credits = droidMeta?.sellCredits?.[item.variant] ?? 0;

      // Priority 1: Direct Rebirth need (one copy kept & upgraded to highest future tier on path)
      if (directNeed && !directReserved && !shortcutSatisfied.has(droidId)) {
        directReserved = true;

        const haveLabel = VARIANT_STYLES[item.variant].label;

        if (directNeed.isCurrentRb && directNeed.currentRbTier) {
          const curRank = variantRank(directNeed.currentRbTier);
          const curNeedLabel = VARIANT_STYLES[directNeed.currentRbTier].label;
          if (itemRank < curRank) {
            const upChips = getUpgradeChipsNeeded(item.droidId, item.variant, directNeed.currentRbTier) ?? undefined;
            const chipTag = formatChipCost(upChips);
            verdicts[item.uid] = {
              uid: item.uid,
              kind: 'KEEP_UPGRADE',
              headline: `RB ${currentRebirth + 1} · Need ${curNeedLabel}`,
              detail: `Have ${haveLabel} → Need ${curNeedLabel} for Rebirth ${currentRebirth + 1}${chipTag ? ` (${chipTag})` : ''}`,
              targetRb: currentRebirth + 1,
              targetVariant: directNeed.currentRbTier,
              upgradeChipsNeeded: upChips,
              estimatedChips: chips,
              estimatedCredits: credits,
            };
            continue;
          }
          if (itemRank < directNeed.maxRank) {
            const maxNeedLabel = VARIANT_STYLES[directNeed.maxTier].label;
            const upChips = getUpgradeChipsNeeded(item.droidId, item.variant, directNeed.maxTier) ?? undefined;
            const chipTag = formatChipCost(upChips);
            verdicts[item.uid] = {
              uid: item.uid,
              kind: 'KEEP_CURRENT_RB',
              headline: `RB ${currentRebirth + 1} ok · Need ${maxNeedLabel} (RB ${directNeed.maxTierRb})`,
              detail: `Have ${haveLabel} (ready for RB ${currentRebirth + 1}) → Need ${maxNeedLabel} for RB ${directNeed.maxTierRb}${chipTag ? ` (${chipTag})` : ''}`,
              targetRb: directNeed.maxTierRb,
              targetVariant: directNeed.maxTier,
              upgradeChipsNeeded: upChips,
              estimatedChips: chips,
              estimatedCredits: credits,
            };
            continue;
          }
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_CURRENT_RB',
            headline: `Needed · Rebirth ${currentRebirth + 1}`,
            detail: `Meets RB ${currentRebirth + 1} & all later tiers on ${cycleId}`,
            targetRb: currentRebirth + 1,
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        // Not in current RB, but needed in a future RB
        if (itemRank < directNeed.maxRank) {
          const maxNeedLabel = VARIANT_STYLES[directNeed.maxTier].label;
          const upChips = getUpgradeChipsNeeded(item.droidId, item.variant, directNeed.maxTier) ?? undefined;
          const chipTag = formatChipCost(upChips);
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_UPGRADE',
            headline: `RB ${directNeed.maxTierRb} · Need ${maxNeedLabel}`,
            detail: `Have ${haveLabel} → Need ${maxNeedLabel} for RB ${directNeed.maxTierRb} (first needed RB ${directNeed.firstRb})${chipTag ? ` · ${chipTag}` : ''}`,
            targetRb: directNeed.maxTierRb,
            targetVariant: directNeed.maxTier,
            upgradeChipsNeeded: upChips,
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'KEEP_FUTURE_RB',
          headline: `Keep · Rebirth ${directNeed.firstRb}`,
          detail: `Meets ${VARIANT_STYLES[directNeed.maxTier].label} requirement through RB ${directNeed.maxTierRb}`,
          targetRb: directNeed.firstRb,
          targetVariant: directNeed.maxTier,
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      // Priority 1b: Owned fusion droid actively covering or providing an upgrade path for an ingredient's rebirth steps
      const cov = !directReserved ? fusionCoverageNeeds.get(droidId) : undefined;
      if (cov) {
        directReserved = true;
        const coveredLabel = cov.coveredDroids.join(' / ');
        const haveLabel = VARIANT_STYLES[item.variant].label;

        if (cov.isCurrentRb && cov.currentRbTier && itemRank < variantRank(cov.currentRbTier)) {
          const curNeedLabel = VARIANT_STYLES[cov.currentRbTier].label;
          const upChips = getUpgradeChipsNeeded(item.droidId, item.variant, cov.currentRbTier) ?? undefined;
          const chipTag = formatChipCost(upChips);
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_UPGRADE',
            headline: `Upgrade → ${curNeedLabel} (for ${coveredLabel} · RB ${currentRebirth + 1})`,
            detail: `Have ${haveLabel} → Upgrade ${droidId} to ${curNeedLabel} for ${coveredLabel} (RB ${currentRebirth + 1})${chipTag ? ` · ${chipTag}` : ''}`,
            targetRb: currentRebirth + 1,
            targetVariant: cov.currentRbTier,
            upgradeChipsNeeded: upChips,
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        if (itemRank < cov.maxRank) {
          const maxNeedLabel = VARIANT_STYLES[cov.maxTier].label;
          const upChips = getUpgradeChipsNeeded(item.droidId, item.variant, cov.maxTier) ?? undefined;
          const chipTag = formatChipCost(upChips);
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_UPGRADE',
            headline: `Upgrade → ${maxNeedLabel} (for ${coveredLabel} · RB ${cov.maxTierRb})`,
            detail: `Have ${haveLabel} → Upgrade ${droidId} to ${maxNeedLabel} for ${coveredLabel} (RB ${cov.maxTierRb})${chipTag ? ` · ${chipTag}` : ''}`,
            targetRb: cov.maxTierRb,
            targetVariant: cov.maxTier,
            upgradeChipsNeeded: upChips,
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        verdicts[item.uid] = {
          uid: item.uid,
          kind: cov.isCurrentRb ? 'KEEP_CURRENT_RB' : 'KEEP_FUTURE_RB',
          headline: `Covers ${coveredLabel} · RB ${cov.firstRb}`,
          detail: `Satisfies ${coveredLabel} (${cov.firstRb === cov.maxTierRb ? `RB ${cov.firstRb}` : `RB ${cov.firstRb}–${cov.maxTierRb}`}) via fusion`,
          targetRb: cov.firstRb,
          targetVariant: cov.maxTier,
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      // Priority 2: Fusion ingredient protection
      if (fusionReservedCount < fusionSlotsNeeded && primaryFusionInfo) {
        fusionReservedCount += 1;
        const haveLabel = VARIANT_STYLES[item.variant].label;
        const needLabel = VARIANT_STYLES[primaryFusionInfo.targetTier].label;
        const needsUp = itemRank < primaryFusionInfo.targetRank;
        const upChips = needsUp
          ? getUpgradeChipsNeeded(item.droidId, item.variant, primaryFusionInfo.targetTier) ?? undefined
          : undefined;
        const chipTag = formatChipCost(upChips);
        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'KEEP_FUSION',
          headline: needsUp
            ? `Fuse ${primaryFusionInfo.fusionTarget} · Need ${needLabel}`
            : `Fuse to ${primaryFusionInfo.fusionTarget}`,
          detail: needsUp
            ? `Have ${haveLabel} → Need ${needLabel} to fuse ${primaryFusionInfo.fusionTarget} (RB ${primaryFusionInfo.rb})${chipTag ? ` · ${chipTag}` : ''}`
            : `Ingredient for ${primaryFusionInfo.fusionTarget} (RB ${primaryFusionInfo.rb})`,
          targetRb: primaryFusionInfo.rb,
          targetVariant: primaryFusionInfo.targetTier,
          fusionTarget: primaryFusionInfo.fusionTarget,
          upgradeChipsNeeded: upChips,
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      // Priority 3: Protected flags (Companions / Iconics / Scourge)
      if (options.protectCompanions && item.location === 'companion') {
        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'PROTECTED',
          headline: 'Protected • Companion',
          detail: 'Equipped in companion slot',
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      if (options.protectIconics && droidMeta?.rarity === 'ICONIC') {
        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'PROTECTED',
          headline: 'Iconic • Not in Rebirths',
          detail: 'Iconic class — never needed for Rebirths or Fusions',
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      if (options.protectScourge && item.variant === 'SCOURGE') {
        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'PROTECTED',
          headline: 'Protected • Scourge',
          detail: 'Scourge variant protected',
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      // Otherwise: Safe to Sell!
      const scopeDesc =
        options.lookaheadScope === 'target'
          ? `up to RB ${Math.max(currentRebirth + 1, options.targetRebirth)}`
          : `${remainingSteps.length} checked`;
      const dupNote = directNeed
        ? `Kept copy covers RB ${directNeed.firstRb}–${directNeed.maxTierRb}`
        : `Not needed in ${cycleId} (${scopeDesc})`;

      verdicts[item.uid] = {
        uid: item.uid,
        kind: 'SAFE_TO_SELL',
        headline: 'Safe to Sell',
        detail: credits > 0 ? `${dupNote} • ~${formatCompactNumber(credits)} cr` : dupNote,
        estimatedChips: chips,
        estimatedCredits: credits,
      };
    }
  }

  return verdicts;
}

export function getUpcomingNeeds(
  inventory: OwnedDroid[],
  cycleId: CycleId,
  currentRebirth: number,
  scope: AdvisorOptions['lookaheadScope'] = 'all',
  targetRebirth?: number
): UpcomingNeed[] {
  const cycle = getCycle(cycleId);
  const steps = getRemainingSteps(cycle, currentRebirth, scope, targetRebirth);

  const map = new Map<
    string,
    {
      maxRank: number;
      maxVariant: VariantId;
      firstRb: number;
      stepReqs: Array<{ rb: number; tier: VariantId }>;
      rbs: Set<number>;
      fusions: Set<string>;
    }
  >();

  for (const step of steps) {
    for (const req of step.reqs) {
      const rRank = variantRank(req.tier);
      const cur = map.get(req.droid);
      if (!cur) {
        map.set(req.droid, {
          maxRank: rRank,
          maxVariant: req.tier,
          firstRb: step.to,
          stepReqs: [{ rb: step.to, tier: req.tier }],
          rbs: new Set([step.to]),
          fusions: new Set(),
        });
      } else {
        cur.rbs.add(step.to);
        cur.stepReqs.push({ rb: step.to, tier: req.tier });
        if (step.to < cur.firstRb) cur.firstRb = step.to;
        if (rRank > cur.maxRank) {
          cur.maxRank = rRank;
          cur.maxVariant = req.tier;
        }
      }
    }
  }

  // Add fusion targets note
  for (const [droidId, info] of [...map.entries()]) {
    const ings = GAME_DATA.fusionRecipes[droidId];
    if (!ings) continue;
    for (const ing of ings) {
      const existing = map.get(ing);
      if (existing) {
        existing.fusions.add(droidId);
      }
    }
    void info;
  }

  const out: UpcomingNeed[] = [];
  for (const [droidId, info] of map.entries()) {
    const sortedReqs = [...info.stepReqs].sort((a, b) => a.rb - b.rb);
    // Find the earliest remaining RB step that is NOT yet satisfied by owned inventory
    let targetReq = sortedReqs[0];
    let targetMatch = findBestMatchForReq(inventory, droidId, targetReq.tier);
    for (const req of sortedReqs) {
      const m = findBestMatchForReq(inventory, droidId, req.tier);
      if (!m.metBy) {
        targetReq = req;
        targetMatch = m;
        break;
      }
    }

    const bestOwned = targetMatch.metBy ?? targetMatch.upgradeCandidate;
    const bestVar = bestOwned?.variant ?? null;
    const status = targetMatch.metBy ? 'READY' : bestVar ? 'NEEDS_UPGRADE' : 'MISSING';
    const upgradeChipsNeeded =
      status === 'NEEDS_UPGRADE' && bestOwned
        ? targetMatch.upgradeChipsNeeded ??
          getUpgradeChipsNeeded(bestOwned.droidId, bestOwned.variant, targetReq.tier) ??
          undefined
        : undefined;

    out.push({
      droidId,
      nextRequiredVariant: targetReq.tier,
      maxRequiredVariant: info.maxVariant,
      firstNeededRb: targetReq.rb,
      rebirthsNeededIn: [...info.rbs].sort((a, b) => a - b),
      forFusionOf: [...info.fusions],
      bestOwnedVariant: bestVar,
      bestOwnedDroidId: bestOwned?.droidId ?? null,
      status,
      upgradeChipsNeeded,
      upgradeOptions: status === 'NEEDS_UPGRADE' ? targetMatch.upgradeOptions : undefined,
    });
  }

  return out.sort((a, b) => a.firstNeededRb - b.firstNeededRb);
}

export interface DroidNeedTimeline {
  nextNeed: { tier: VariantId; rb: number } | null;
  maxNeed: { tier: VariantId; rb: number } | null;
  fusionNeed: { targetDroid: string; tier: VariantId; rb: number } | null;
  coveredNeed?: {
    droidIds: string[];
    nextTier: VariantId;
    nextRb: number;
    maxTier: VariantId;
    maxRb: number;
  } | null;
}

/**
 * Returns the next upcoming rebirth need, the maximum required variant + rebirth,
 * the nearest fusion-ingredient need, and any covered ingredient requirements for a fusion droid.
 */
export function getDroidNeedTimeline(
  droidId: string,
  cycleId: CycleId,
  currentRebirth: number,
  options: AdvisorOptions = DEFAULT_ADVISOR_OPTIONS
): DroidNeedTimeline {
  const cycle = getCycle(cycleId);
  const remainingSteps = getRemainingSteps(
    cycle,
    currentRebirth,
    options.lookaheadScope,
    options.targetRebirth
  );

  let nextNeed: { tier: VariantId; rb: number } | null = null;
  let maxNeed: { tier: VariantId; rb: number } | null = null;
  let fusionNeed: { targetDroid: string; tier: VariantId; rb: number } | null = null;
  const covers = FUSION_COVERAGE.get(droidId);
  let coveredNeed: DroidNeedTimeline['coveredNeed'] = null;

  for (const step of remainingSteps) {
    for (const req of step.reqs) {
      if (req.droid === droidId) {
        if (!nextNeed || step.to < nextNeed.rb) {
          nextNeed = { tier: req.tier, rb: step.to };
        }
        if (
          !maxNeed ||
          variantRank(req.tier) > variantRank(maxNeed.tier) ||
          (variantRank(req.tier) === variantRank(maxNeed.tier) && step.to > maxNeed.rb)
        ) {
          maxNeed = { tier: req.tier, rb: step.to };
        }
      }

      if (covers?.includes(req.droid)) {
        if (!coveredNeed) {
          coveredNeed = {
            droidIds: [req.droid],
            nextTier: req.tier,
            nextRb: step.to,
            maxTier: req.tier,
            maxRb: step.to,
          };
        } else {
          if (!coveredNeed.droidIds.includes(req.droid)) {
            coveredNeed.droidIds.push(req.droid);
          }
          if (step.to < coveredNeed.nextRb) {
            coveredNeed.nextRb = step.to;
            coveredNeed.nextTier = req.tier;
          }
          if (
            variantRank(req.tier) > variantRank(coveredNeed.maxTier) ||
            (variantRank(req.tier) === variantRank(coveredNeed.maxTier) && step.to > coveredNeed.maxRb)
          ) {
            coveredNeed.maxTier = req.tier;
            coveredNeed.maxRb = step.to;
          }
        }
      }

      // Check if this droid is a fusion ingredient for req.droid
      const ings = GAME_DATA.fusionRecipes[req.droid];
      if (ings?.includes(droidId)) {
        if (!fusionNeed || step.to < fusionNeed.rb) {
          fusionNeed = { targetDroid: req.droid, tier: req.tier, rb: step.to };
        }
      }
    }
  }

  return { nextNeed, maxNeed, fusionNeed, coveredNeed };
}

export interface NewlySellableDroid {
  uid: string;
  droidId: string;
  variant: VariantId;
  kyberColor?: KyberColor;
  estimatedCredits: number;
  estimatedChips: number;
}

/**
 * Returns every owned droid that flipped from kept/upgrade/fusion to SAFE_TO_SELL
 * when advancing forward from `prevRebirth` to `nextRebirth` on `cycleId`.
 */
export function getNewlySafeToSellAfterRebirth(params: {
  inventory: OwnedDroid[];
  cycleId: CycleId;
  prevRebirth: number;
  nextRebirth: number;
  options: AdvisorOptions;
}): NewlySellableDroid[] {
  const { inventory, cycleId, prevRebirth, nextRebirth, options } = params;
  if (nextRebirth <= prevRebirth || inventory.length === 0) return [];

  const before = evaluateInventory(inventory, cycleId, prevRebirth, options);
  const after = evaluateInventory(inventory, cycleId, nextRebirth, options);

  const unlocked: NewlySellableDroid[] = [];
  for (const item of inventory) {
    const prevKind = before[item.uid]?.kind;
    const nextVerdict = after[item.uid];
    if (prevKind && prevKind !== 'SAFE_TO_SELL' && nextVerdict?.kind === 'SAFE_TO_SELL') {
      unlocked.push({
        uid: item.uid,
        droidId: item.droidId,
        variant: item.variant,
        kyberColor: item.kyberColor,
        estimatedCredits: nextVerdict.estimatedCredits,
        estimatedChips: nextVerdict.estimatedChips,
      });
    }
  }

  return unlocked.sort(
    (a, b) => b.estimatedCredits - a.estimatedCredits || a.droidId.localeCompare(b.droidId)
  );
}
