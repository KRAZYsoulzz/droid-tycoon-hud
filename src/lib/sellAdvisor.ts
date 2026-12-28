import {
  GAME_DATA,
  KYBER_COLOR_RANK,
  VARIANT_RANK,
  estimateSellChips,
  formatChipCost,
  formatCompactNumber,
  getUpgradeChipsNeeded,
  getVariantLabel,
  normalizeKyberColor,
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

function kyberColorRank(c?: string | null): number {
  const norm = normalizeKyberColor(c);
  return norm ? KYBER_COLOR_RANK[norm] : 0;
}

/**
 * Comparable numeric strength for ordering multiple owned copies of the same droid.
 * Higher variants outrank lower ones, higher Kyber colors outrank lower/uncolored Kyber,
 * and Scourge outranks uncolored requirements (reachability is checked separately for colored Kyber steps).
 */
export function copyStrengthRank(variant: VariantId, kyberColor?: string | null): number {
  if (variant === 'SCOURGE') return 85;
  if (variant === 'KYBER') return 80 + kyberColorRank(kyberColor);
  return variantRank(variant) * 10;
}

/**
 * Official in-game requirement check (verified Dec 2026):
 * - Non-Kyber tiers: any variant with rank >= requiredTier satisfies it (including Scourge).
 * - Uncolored Kyber (RB 36-40 & non-colored RB 41-46): any Kyber or Scourge satisfies it.
 * - Colored Kyber (BLUE / PURPLE / YELLOW on RB 43-50): requires an actual KYBER droid whose
 *   activation color rank >= minColor (GREEN < BLUE < PURPLE < YELLOW). Scourge does NOT count!
 */
export function copyMeetsRequirement(
  variant: VariantId,
  kyberColor: string | null | undefined,
  requiredTier: VariantId,
  requiredColour?: string | null
): boolean {
  const minColor = normalizeKyberColor(requiredColour);
  if (requiredTier !== 'KYBER') {
    return variantRank(variant) >= variantRank(requiredTier);
  }
  if (variant === 'SCOURGE') {
    return !minColor;
  }
  if (variant !== 'KYBER') {
    return false;
  }
  if (!minColor) {
    return true;
  }
  return kyberColorRank(kyberColor) >= KYBER_COLOR_RANK[minColor];
}

/**
 * Whether an owned copy can satisfy a requirement directly OR be upgraded/rerolled into it.
 * Scourge cannot be upgraded with chips or activated to Kyber colors, so it cannot reach colored Kyber steps.
 */
export function canReachRequirement(
  variant: VariantId,
  kyberColor: string | null | undefined,
  requiredTier: VariantId,
  requiredColour?: string | null
): boolean {
  if (copyMeetsRequirement(variant, kyberColor, requiredTier, requiredColour)) return true;
  if (variant === 'SCOURGE') return false;
  return true;
}

function getCycle(cycleId: CycleId): RebirthCycle {
  return GAME_DATA.cycles.find((c) => c.id === cycleId) ?? GAME_DATA.cycles[0];
}

// Compute transitive fusion coverage so chained fusions (a fusion used inside another fusion) also propagate credit.
const FUSION_COVERAGE: Map<string, string[]> = (() => {
  const direct = new Map<string, Set<string>>();
  const addCovers = (fusionId: string, list: string[]) => {
    const cur = direct.get(fusionId) ?? new Set<string>();
    for (const id of list) cur.add(id);
    direct.set(fusionId, cur);
  };
  for (const [fusionId, ings] of Object.entries(GAME_DATA.fusionRecipes)) {
    addCovers(fusionId, ings);
  }
  for (const [fusionId, covers] of Object.entries(GAME_DATA.fusionShortcuts)) {
    addCovers(fusionId, covers);
  }

  const map = new Map<string, string[]>();
  for (const fusionId of direct.keys()) {
    const visited = new Set<string>();
    const queue = [...(direct.get(fusionId) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next === fusionId || visited.has(next)) continue;
      visited.add(next);
      const sub = direct.get(next);
      if (sub) {
        for (const s of sub) {
          if (!visited.has(s)) queue.push(s);
        }
      }
    }
    map.set(fusionId, [...visited]);
  }
  return map;
})();

const FUSION_COVERAGE_BY_DROID: Map<string, string[]> = (() => {
  const reverse = new Map<string, string[]>();
  for (const [fusionId, covers] of FUSION_COVERAGE.entries()) {
    for (const coveredId of covers) {
      const list = reverse.get(coveredId);
      if (list) list.push(fusionId);
      else reverse.set(coveredId, [fusionId]);
    }
  }
  return reverse;
})();

export function indexInventoryByDroid(inventory: OwnedDroid[]): Map<string, OwnedDroid[]> {
  const byDroid = new Map<string, OwnedDroid[]>();
  for (const item of inventory) {
    const list = byDroid.get(item.droidId);
    if (list) list.push(item);
    else byDroid.set(item.droidId, [item]);
  }
  return byDroid;
}

export function getFusionCoveredBaseIds(droidId: string): string[] {
  return FUSION_COVERAGE.get(droidId) ?? [];
}

export function isIconicDroidId(droidId: string, explicitFlag?: boolean): boolean {
  const known = GAME_DATA.droids[droidId];
  if (known) return known.rarity === 'ICONIC';
  return Boolean(explicitFlag);
}

interface NormalizedReq {
  rb: number;
  tier: VariantId;
  colour: KyberColor | null;
}

function reqStrengthRank(tier: VariantId, colour?: KyberColor | null): number {
  if (tier === 'KYBER') return 80 + kyberColorRank(colour);
  return variantRank(tier) * 10;
}

function copyMeetsAllReqs(item: OwnedDroid, reqs: NormalizedReq[]): boolean {
  return reqs.every((r) => copyMeetsRequirement(item.variant, item.kyberColor, r.tier, r.colour));
}

function copyCanReachAllReqs(item: OwnedDroid, reqs: NormalizedReq[]): boolean {
  return reqs.every((r) => canReachRequirement(item.variant, item.kyberColor, r.tier, r.colour));
}

function sortCopiesForReqs(copies: OwnedDroid[], reqs?: NormalizedReq[]): OwnedDroid[] {
  return [...copies].sort((a, b) => {
    if (reqs && reqs.length > 0) {
      const aReach = copyCanReachAllReqs(a, reqs) ? 1 : 0;
      const bReach = copyCanReachAllReqs(b, reqs) ? 1 : 0;
      if (aReach !== bReach) return bReach - aReach;
    }
    const diff = copyStrengthRank(b.variant, b.kyberColor) - copyStrengthRank(a.variant, a.kyberColor);
    if (diff !== 0) return diff;
    return a.uid.localeCompare(b.uid);
  });
}

function getUpgradeChipsOrColorReroll(
  droidId: string,
  fromVariant: VariantId,
  fromColor: string | null | undefined,
  toVariant: VariantId,
  toColor: KyberColor | null
): { chips: number | undefined; sortableChips: number } | null {
  if (!canReachRequirement(fromVariant, fromColor, toVariant, toColor)) return null;
  if (copyMeetsRequirement(fromVariant, fromColor, toVariant, toColor)) {
    return { chips: undefined, sortableChips: 0 };
  }
  if (fromVariant === 'KYBER' && toVariant === 'KYBER') {
    // Same tier (Kyber -> colored Kyber): reroll uses Kyber Crystals, 0 Upgrade Chips
    return { chips: undefined, sortableChips: 0 };
  }
  const chips = getUpgradeChipsNeeded(droidId, fromVariant, toVariant);
  if (chips === null) return null;
  return { chips, sortableChips: chips };
}

export function evaluateScannedCardVerdict(params: {
  inventory: OwnedDroid[];
  verdicts: Record<string, SellVerdict>;
  cycleId: CycleId;
  currentRebirth: number;
  options: AdvisorOptions;
  droidId: string;
  variant: VariantId;
  kyberColor?: KyberColor;
  isIconic?: boolean;
}): SellVerdict | null {
  const {
    inventory,
    verdicts,
    cycleId,
    currentRebirth,
    options,
    droidId,
    variant,
    kyberColor,
    isIconic,
  } = params;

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

  const normScanColor = variant === 'KYBER' ? normalizeKyberColor(kyberColor) : null;
  const exactMatches = inventory.filter(
    (d) =>
      d.droidId === droidId &&
      d.variant === variant &&
      (variant !== 'KYBER' || normalizeKyberColor(d.kyberColor) === normScanColor)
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
      ...(normScanColor ? { kyberColor: normScanColor } : {}),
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
    const cap = Math.max(currentRebirth + 1, Math.min(55, targetRebirth));
    return remaining.filter((s) => s.to <= cap);
  }
  if (scope === 'next5') return remaining.slice(0, 5);
  if (scope === 'next10') return remaining.slice(0, 10);
  return remaining;
}

/**
 * Checks whether any owned copy satisfies a rebirth requirement (including covering fusion droids
 * and Kyber minimum color / Scourge rules), and otherwise collects & ranks all reachable owned
 * direct + covering-fusion upgrade/reroll options cheapest chip-cost first.
 */
export function findBestMatchForReq(
  inventory: OwnedDroid[],
  droidId: string,
  requiredTier: VariantId,
  requiredColour?: string | null,
  byDroid?: Map<string, OwnedDroid[]>
): {
  metBy?: OwnedDroid;
  upgradeCandidate?: OwnedDroid;
  shortcutBy?: string;
  upgradeChipsNeeded?: number;
  upgradeOptions?: UpgradeOption[];
} {
  const minColor = normalizeKyberColor(requiredColour);
  const reqObj: NormalizedReq = { rb: 0, tier: requiredTier, colour: minColor };

  // Direct matches sorted by reachability + strength descending
  const directOwned = byDroid
    ? (byDroid.get(droidId) ?? [])
    : inventory.filter((item) => item.droidId === droidId);
  const direct = sortCopiesForReqs(directOwned, [reqObj]);

  const directMet = direct.find((item) =>
    copyMeetsRequirement(item.variant, item.kyberColor, requiredTier, minColor)
  );
  if (directMet) return { metBy: directMet };

  // Fusion coverage matches across all fusion recipes (e.g. LOW-MO -> A-LT / LOADLIFTER, RIV-3T -> RIC / IG / KX)
  let bestFusionMet: OwnedDroid | undefined;
  const coveringFusionIds = FUSION_COVERAGE_BY_DROID.get(droidId) ?? [];
  for (const fusionId of coveringFusionIds) {
    const ownedFusions = byDroid
      ? (byDroid.get(fusionId) ?? [])
      : inventory.filter((item) => item.droidId === fusionId);
    for (const item of ownedFusions) {
      if (!copyMeetsRequirement(item.variant, item.kyberColor, requiredTier, minColor)) continue;
      if (
        !bestFusionMet ||
        copyStrengthRank(item.variant, item.kyberColor) >
          copyStrengthRank(bestFusionMet.variant, bestFusionMet.kyberColor)
      ) {
        bestFusionMet = item;
      }
    }
  }
  if (bestFusionMet) return { metBy: bestFusionMet, shortcutBy: bestFusionMet.droidId };

  // Collect all reachable upgrade/color-reroll options (best reachable direct copy + best reachable copy per covering fusion)
  const upgradeOptions: Array<UpgradeOption & { _sortableChips: number; _owned: OwnedDroid }> = [];
  const reachableDirect = direct.find((item) =>
    canReachRequirement(item.variant, item.kyberColor, requiredTier, minColor)
  );
  if (reachableDirect) {
    const cost = getUpgradeChipsOrColorReroll(
      droidId,
      reachableDirect.variant,
      reachableDirect.kyberColor,
      requiredTier,
      minColor
    );
    if (cost !== null) {
      upgradeOptions.push({
        droidId,
        ownedUid: reachableDirect.uid,
        currentVariant: reachableDirect.variant,
        currentKyberColor: reachableDirect.kyberColor,
        targetVariant: requiredTier,
        targetKyberColor: minColor,
        upgradeChipsNeeded: cost.chips,
        isFusion: false,
        _sortableChips: cost.sortableChips,
        _owned: reachableDirect,
      });
    }
  }

  for (const fusionId of coveringFusionIds) {
    const ownedFusions = byDroid
      ? (byDroid.get(fusionId) ?? [])
      : inventory.filter((item) => item.droidId === fusionId);
    const fusionOwned = sortCopiesForReqs(
      ownedFusions.filter((item) =>
        canReachRequirement(item.variant, item.kyberColor, requiredTier, minColor)
      ),
      [reqObj]
    )[0];
    if (!fusionOwned) continue;
    const cost = getUpgradeChipsOrColorReroll(
      fusionId,
      fusionOwned.variant,
      fusionOwned.kyberColor,
      requiredTier,
      minColor
    );
    if (cost !== null) {
      upgradeOptions.push({
        droidId: fusionId,
        ownedUid: fusionOwned.uid,
        currentVariant: fusionOwned.variant,
        currentKyberColor: fusionOwned.kyberColor,
        targetVariant: requiredTier,
        targetKyberColor: minColor,
        upgradeChipsNeeded: cost.chips,
        isFusion: true,
        _sortableChips: cost.sortableChips,
        _owned: fusionOwned,
      });
    }
  }

  if (upgradeOptions.length > 0) {
    upgradeOptions.sort((a, b) => {
      if (a._sortableChips !== b._sortableChips) return a._sortableChips - b._sortableChips;
      const rankDiff =
        copyStrengthRank(b.currentVariant, b.currentKyberColor) -
        copyStrengthRank(a.currentVariant, a.currentKyberColor);
      if (rankDiff !== 0) return rankDiff;
      if (a.isFusion !== b.isFusion) return a.isFusion ? 1 : -1;
      return a.droidId.localeCompare(b.droidId);
    });
    const best = upgradeOptions[0];
    const cleanedOptions: UpgradeOption[] = upgradeOptions.map(
      ({ _sortableChips: _, _owned: __, ...rest }) => rest
    );
    return {
      upgradeCandidate: best._owned,
      shortcutBy: best.isFusion ? best.droidId : undefined,
      upgradeChipsNeeded: best.upgradeChipsNeeded,
      upgradeOptions: cleanedOptions,
    };
  }

  return {};
}

export type NextRebirthProgress = ReturnType<typeof getNextRebirthProgress>;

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

  const byDroid = indexInventoryByDroid(inventory);

  const slots: RebirthSlotStatus[] = step.reqs.map((req) => {
    const minColor = normalizeKyberColor(req.colour);
    const match = findBestMatchForReq(inventory, req.droid, req.tier, minColor, byDroid);
    if (match.metBy) {
      return {
        droid: req.droid,
        requiredTier: req.tier,
        requiredColour: minColor,
        status: 'MET',
        matchedOwned: match.metBy,
        fulfilledViaShortcut: match.shortcutBy,
      };
    }
    if (match.upgradeCandidate) {
      const upgradeChipsNeeded =
        match.upgradeChipsNeeded ??
        (match.upgradeCandidate.variant === 'KYBER' && req.tier === 'KYBER'
          ? undefined
          : getUpgradeChipsNeeded(match.upgradeCandidate.droidId, match.upgradeCandidate.variant, req.tier) ??
            undefined);
      return {
        droid: req.droid,
        requiredTier: req.tier,
        requiredColour: minColor,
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
      requiredColour: minColor,
      status: 'MISSING',
    };
  });

  const metCount = slots.filter((s) => s.status === 'MET').length;
  return { step, slots, metCount };
}

/**
 * Evaluates every droid in the player's inventory and determines whether it is:
 * - Needed now or later (at current OR higher upgraded variant / Kyber activation color)
 * - Needed as a covering fusion droid for an uncovered or cheaper-to-upgrade ingredient
 * - Needed as a fusion ingredient for unowned upcoming fusion droids (summed across distinct fusions!)
 * - Protected (Iconic / Companion / Scourge)
 * - Safe to Sell (including excess lower-variant / lower-color duplicates)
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

  // 1. Aggregate variant + Kyber color + RB timeline needed per droidId across remaining steps
  interface NeedTracker {
    droidId: string;
    reqs: NormalizedReq[];
    maxRank: number;
    maxTier: VariantId;
    maxColour: KyberColor | null;
    maxStrength: number;
    maxTierRb: number;
    firstRb: number;
    isCurrentRb: boolean;
    currentRbTier?: VariantId;
    currentRbColour?: KyberColor | null;
    needsColoredKyber: boolean;
  }

  const directNeeds = new Map<string, NeedTracker>();

  for (const step of remainingSteps) {
    const isCurrent = step.to === currentRebirth + 1;
    for (const req of step.reqs) {
      const rRank = variantRank(req.tier);
      const rColour = normalizeKyberColor(req.colour);
      const rStrength = reqStrengthRank(req.tier, rColour);
      const normReq: NormalizedReq = { rb: step.to, tier: req.tier, colour: rColour };
      const existing = directNeeds.get(req.droid);
      if (!existing) {
        directNeeds.set(req.droid, {
          droidId: req.droid,
          reqs: [normReq],
          maxRank: rRank,
          maxTier: req.tier,
          maxColour: rColour,
          maxStrength: rStrength,
          maxTierRb: step.to,
          firstRb: step.to,
          isCurrentRb: isCurrent,
          currentRbTier: isCurrent ? req.tier : undefined,
          currentRbColour: isCurrent ? rColour : undefined,
          needsColoredKyber: req.tier === 'KYBER' && Boolean(rColour),
        });
      } else {
        existing.reqs.push(normReq);
        if (step.to < existing.firstRb) existing.firstRb = step.to;
        if (rStrength > existing.maxStrength || (rStrength === existing.maxStrength && step.to > existing.maxTierRb)) {
          existing.maxRank = rRank;
          existing.maxTier = req.tier;
          existing.maxColour = rColour;
          existing.maxStrength = rStrength;
          existing.maxTierRb = step.to;
        }
        if (req.tier === 'KYBER' && rColour) {
          existing.needsColoredKyber = true;
        }
        if (isCurrent) {
          existing.isCurrentRb = true;
          if (
            !existing.currentRbTier ||
            rStrength > reqStrengthRank(existing.currentRbTier, existing.currentRbColour)
          ) {
            existing.currentRbTier = req.tier;
            existing.currentRbColour = rColour;
          }
        }
      }
    }
  }

  // 2. Group owned inventory by droidId before fusion ingredient & coverage passes
  const byDroid = indexInventoryByDroid(inventory);

  // 3. Collect fusion ingredient slots across ALL distinct unowned (or non-reachable Scourge-only) fusions on the path.
  // Each slot represents one physical copy permanently consumed when fusing that target.
  interface FusionIngredientSlot {
    fusionTarget: string;
    requiredTier: VariantId;
    requiredColour: KyberColor | null;
    rb: number;
    disallowScourge: boolean;
  }

  const fusionIngredientSlots = new Map<string, FusionIngredientSlot[]>();

  for (const [targetDroidId, need] of directNeeds.entries()) {
    const ingredients = GAME_DATA.fusionRecipes[targetDroidId];
    if (!ingredients) continue;

    // If player already owns a copy of the fusion droid that meets or can upgrade/reroll to all its reqs,
    // they'll upgrade/reroll that copy directly instead of re-fusing from scratch.
    // (If they ONLY own a SCOURGE copy and RB 43-50 needs a colored Kyber, SCOURGE cannot reach it so we still reserve ingredients!)
    const ownedTarget = byDroid.get(targetDroidId);
    const alreadyHasUsableFusion = Boolean(
      ownedTarget?.some((item) => copyCanReachAllReqs(item, need.reqs))
    );
    if (alreadyHasUsableFusion) continue;

    for (const ing of ingredients) {
      const list = fusionIngredientSlots.get(ing) ?? [];
      list.push({
        fusionTarget: targetDroidId,
        requiredTier: need.maxTier,
        requiredColour: need.maxColour,
        rb: need.firstRb,
        disallowScourge: need.needsColoredKyber,
      });
      fusionIngredientSlots.set(ing, list);
    }
  }

  for (const slots of fusionIngredientSlots.values()) {
    slots.sort((a, b) => a.rb - b.rb || a.fusionTarget.localeCompare(b.fusionTarget));
  }

  // Pass A: Identify uncovered or cheaper-to-upgrade requirements and assign EACH to the single best covering fusion.
  interface FusionCoverageTracker {
    coveredDroids: string[];
    reqs: NormalizedReq[];
    firstRb: number;
    maxTierRb: number;
    maxTier: VariantId;
    maxColour: KyberColor | null;
    maxStrength: number;
    maxRank: number;
    isCurrentRb: boolean;
    currentRbTier?: VariantId;
    currentRbColour?: KyberColor | null;
  }

  const fusionCoverageNeeds = new Map<string, FusionCoverageTracker>();
  const directFusionIds = new Set<string>(
    [...directNeeds.keys()].filter((id) => FUSION_COVERAGE.has(id))
  );

  for (const [covered, need] of directNeeds.entries()) {
    const directOwned = byDroid.get(covered) ?? [];

    for (const req of need.reqs) {
      // If a direct copy already meets this exact requirement (tier + color + Scourge rule), no fusion coverage is needed here.
      if (directOwned.some((d) => copyMeetsRequirement(d.variant, d.kyberColor, req.tier, req.colour))) {
        continue;
      }

      // Compute best reachable direct copy upgrade cost (if any)
      const bestDirect = sortCopiesForReqs(
        directOwned.filter((d) => canReachRequirement(d.variant, d.kyberColor, req.tier, req.colour)),
        [req]
      )[0];
      const directCost = bestDirect
        ? getUpgradeChipsOrColorReroll(covered, bestDirect.variant, bestDirect.kyberColor, req.tier, req.colour)
        : null;
      const directChips = directCost ? directCost.sortableChips : Number.POSITIVE_INFINITY;

      // Pick the single best owned covering fusion that either already meets req or is strictly cheaper to upgrade than direct.
      let winner: {
        fusionId: string;
        met: boolean;
        alreadyKept: boolean;
        chips: number;
        strength: number;
      } | null = null;

      for (const fusionId of FUSION_COVERAGE_BY_DROID.get(covered) ?? []) {
        const ownedFusions = byDroid.get(fusionId);
        if (!ownedFusions || ownedFusions.length === 0) continue;

        const bestFusion = sortCopiesForReqs(
          ownedFusions.filter((f) => canReachRequirement(f.variant, f.kyberColor, req.tier, req.colour)),
          [req]
        )[0];
        if (!bestFusion) continue;

        const met = copyMeetsRequirement(bestFusion.variant, bestFusion.kyberColor, req.tier, req.colour);
        const fCost = getUpgradeChipsOrColorReroll(
          fusionId,
          bestFusion.variant,
          bestFusion.kyberColor,
          req.tier,
          req.colour
        );
        if (!fCost) continue;
        if (!met && bestDirect && fCost.sortableChips >= directChips) continue;

        const cand = {
          fusionId,
          met,
          alreadyKept: directFusionIds.has(fusionId) || fusionCoverageNeeds.has(fusionId),
          chips: fCost.sortableChips,
          strength: copyStrengthRank(bestFusion.variant, bestFusion.kyberColor),
        };
        if (
          !winner ||
          (cand.met !== winner.met && cand.met) ||
          (cand.met === winner.met && cand.alreadyKept !== winner.alreadyKept && cand.alreadyKept) ||
          (cand.met === winner.met && cand.alreadyKept === winner.alreadyKept && cand.chips < winner.chips) ||
          (cand.met === winner.met &&
            cand.alreadyKept === winner.alreadyKept &&
            cand.chips === winner.chips &&
            cand.strength > winner.strength) ||
          (cand.met === winner.met &&
            cand.alreadyKept === winner.alreadyKept &&
            cand.chips === winner.chips &&
            cand.strength === winner.strength &&
            cand.fusionId.localeCompare(winner.fusionId) < 0)
        ) {
          winner = cand;
        }
      }

      if (!winner) continue;

      const rRank = variantRank(req.tier);
      const rStrength = reqStrengthRank(req.tier, req.colour);
      const isCur = req.rb === currentRebirth + 1;
      const existing = fusionCoverageNeeds.get(winner.fusionId);
      if (!existing) {
        fusionCoverageNeeds.set(winner.fusionId, {
          coveredDroids: [covered],
          reqs: [req],
          firstRb: req.rb,
          maxTierRb: req.rb,
          maxTier: req.tier,
          maxColour: req.colour,
          maxStrength: rStrength,
          maxRank: rRank,
          isCurrentRb: isCur,
          currentRbTier: isCur ? req.tier : undefined,
          currentRbColour: isCur ? req.colour : undefined,
        });
      } else {
        if (!existing.coveredDroids.includes(covered)) {
          existing.coveredDroids.push(covered);
        }
        existing.reqs.push(req);
        if (req.rb < existing.firstRb) existing.firstRb = req.rb;
        if (rStrength > existing.maxStrength || (rStrength === existing.maxStrength && req.rb > existing.maxTierRb)) {
          existing.maxRank = rRank;
          existing.maxTier = req.tier;
          existing.maxColour = req.colour;
          existing.maxStrength = rStrength;
          existing.maxTierRb = req.rb;
        }
        if (isCur) {
          existing.isCurrentRb = true;
          if (
            !existing.currentRbTier ||
            rStrength > reqStrengthRank(existing.currentRbTier, existing.currentRbColour)
          ) {
            existing.currentRbTier = req.tier;
            existing.currentRbColour = req.colour;
          }
        }
      }
    }
  }

  // Pass B: Determine which fusions have a GUARANTEED-KEPT copy (via directNeeds or fusionCoverageNeeds),
  // and ONLY mark a direct droid `shortcutSatisfied` if one of those actually-kept fusion copies
  // satisfies ALL remaining requirements of that direct droid (preventing the circular both-safe-to-sell bug!).
  const keptCopyByFusion = new Map<string, OwnedDroid>();
  for (const fusionId of new Set([...directFusionIds, ...fusionCoverageNeeds.keys()])) {
    const owned = byDroid.get(fusionId);
    if (!owned || owned.length === 0) continue;
    const combinedReqs = [
      ...(directNeeds.get(fusionId)?.reqs ?? []),
      ...(fusionCoverageNeeds.get(fusionId)?.reqs ?? []),
    ];
    const bestKept = sortCopiesForReqs(owned, combinedReqs).find(
      (item) => copyCanReachAllReqs(item, combinedReqs) || combinedReqs.some((r) => copyMeetsRequirement(item.variant, item.kyberColor, r.tier, r.colour))
    );
    if (bestKept) {
      keptCopyByFusion.set(fusionId, bestKept);
    }
  }

  const shortcutSatisfiedBy = new Map<string, string>();
  for (const [fusionId, keptCopy] of keptCopyByFusion.entries()) {
    const covers = FUSION_COVERAGE.get(fusionId) ?? [];
    for (const covered of covers) {
      if (shortcutSatisfiedBy.has(covered)) continue;
      const need = directNeeds.get(covered);
      if (!need) continue;
      if (copyMeetsAllReqs(keptCopy, need.reqs)) {
        shortcutSatisfiedBy.set(covered, fusionId);
        const cov = fusionCoverageNeeds.get(fusionId);
        if (cov && !cov.coveredDroids.includes(covered)) {
          cov.coveredDroids.push(covered);
        }
      }
    }
  }

  // 4. Assign verdicts per owned instance
  for (const [droidId, ownedList] of byDroid.entries()) {
    const directNeed = directNeeds.get(droidId);
    const covNeed = fusionCoverageNeeds.get(droidId);
    const combinedReqs: NormalizedReq[] = [
      ...(directNeed?.reqs ?? []),
      ...(covNeed?.reqs ?? []),
    ];
    const sorted = sortCopiesForReqs(ownedList, combinedReqs.length > 0 ? combinedReqs : undefined);
    const fusionSlots = [...(fusionIngredientSlots.get(droidId) ?? [])];
    const usedFusionSlotIdx = new Set<number>();

    let directReserved = false;
    let scourgeBridgeReserved = false;
    const hasUpgradeableDirectCopy =
      Boolean(directNeed) && sorted.some((c) => copyCanReachAllReqs(c, directNeed!.reqs));

    for (const item of sorted) {
      const droidMeta = GAME_DATA.droids[item.droidId];
      const chips = estimateSellChips(item.droidId, item.variant);
      const credits = droidMeta?.sellCredits?.[item.variant] ?? 0;
      const haveLabel = getVariantLabel(item.variant, item.kyberColor);

      // Priority 1: Direct Rebirth need (one reachable copy kept & upgraded/rerolled to highest future requirement)
      if (directNeed && !directReserved && !shortcutSatisfiedBy.has(droidId)) {
        const effectiveReqs = covNeed ? [...directNeed.reqs, ...covNeed.reqs] : directNeed.reqs;
        const canReachAll = copyCanReachAllReqs(item, directNeed.reqs);

        if (canReachAll) {
          directReserved = true;

          // Combine directNeed + any stricter covered-ingredient need on the same fusion droid
          const maxNeedReq = effectiveReqs.reduce((best, r) =>
            reqStrengthRank(r.tier, r.colour) > reqStrengthRank(best.tier, best.colour) ||
            (reqStrengthRank(r.tier, r.colour) === reqStrengthRank(best.tier, best.colour) && r.rb > best.rb)
              ? r
              : best
          );
          const curReqs = effectiveReqs.filter((r) => r.rb === currentRebirth + 1);
          const curNeedReq =
            curReqs.length > 0
              ? curReqs.reduce((best, r) =>
                  reqStrengthRank(r.tier, r.colour) > reqStrengthRank(best.tier, best.colour) ? r : best
                )
              : null;

          if (curNeedReq) {
            const curMet = copyMeetsRequirement(
              item.variant,
              item.kyberColor,
              curNeedReq.tier,
              curNeedReq.colour
            );
            const curNeedLabel = getVariantLabel(curNeedReq.tier, curNeedReq.colour);
            if (!curMet) {
              const upChips =
                item.variant === 'KYBER' && curNeedReq.tier === 'KYBER'
                  ? undefined
                  : getUpgradeChipsNeeded(item.droidId, item.variant, curNeedReq.tier) ?? undefined;
              const chipTag = formatChipCost(upChips);
              verdicts[item.uid] = {
                uid: item.uid,
                kind: 'KEEP_UPGRADE',
                headline: `RB ${currentRebirth + 1} · Need ${curNeedLabel}`,
                detail: `Have ${haveLabel} → Need ${curNeedLabel} for Rebirth ${currentRebirth + 1}${chipTag ? ` (${chipTag})` : ''}`,
                targetRb: currentRebirth + 1,
                targetVariant: curNeedReq.tier,
                ...(curNeedReq.colour ? { targetKyberColor: curNeedReq.colour } : {}),
                upgradeChipsNeeded: upChips,
                estimatedChips: chips,
                estimatedCredits: credits,
              };
              continue;
            }
            const maxMet = copyMeetsRequirement(
              item.variant,
              item.kyberColor,
              maxNeedReq.tier,
              maxNeedReq.colour
            );
            if (!maxMet) {
              const maxNeedLabel = getVariantLabel(maxNeedReq.tier, maxNeedReq.colour);
              const upChips =
                item.variant === 'KYBER' && maxNeedReq.tier === 'KYBER'
                  ? undefined
                  : getUpgradeChipsNeeded(item.droidId, item.variant, maxNeedReq.tier) ?? undefined;
              const chipTag = formatChipCost(upChips);
              verdicts[item.uid] = {
                uid: item.uid,
                kind: 'KEEP_CURRENT_RB',
                headline: `RB ${currentRebirth + 1} ok · Need ${maxNeedLabel} (RB ${maxNeedReq.rb})`,
                detail: `Have ${haveLabel} (ready for RB ${currentRebirth + 1}) → Need ${maxNeedLabel} for RB ${maxNeedReq.rb}${chipTag ? ` (${chipTag})` : ''}`,
                targetRb: maxNeedReq.rb,
                targetVariant: maxNeedReq.tier,
                ...(maxNeedReq.colour ? { targetKyberColor: maxNeedReq.colour } : {}),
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

          // Not in current RB, needed in a future RB
          const maxMet = copyMeetsRequirement(
            item.variant,
            item.kyberColor,
            maxNeedReq.tier,
            maxNeedReq.colour
          );
          const maxNeedLabel = getVariantLabel(maxNeedReq.tier, maxNeedReq.colour);
          if (!maxMet) {
            const upChips =
              item.variant === 'KYBER' && maxNeedReq.tier === 'KYBER'
                ? undefined
                : getUpgradeChipsNeeded(item.droidId, item.variant, maxNeedReq.tier) ?? undefined;
            const chipTag = formatChipCost(upChips);
            verdicts[item.uid] = {
              uid: item.uid,
              kind: 'KEEP_UPGRADE',
              headline: `RB ${maxNeedReq.rb} · Need ${maxNeedLabel}`,
              detail: `Have ${haveLabel} → Need ${maxNeedLabel} for RB ${maxNeedReq.rb} (first needed RB ${directNeed.firstRb})${chipTag ? ` · ${chipTag}` : ''}`,
              targetRb: maxNeedReq.rb,
              targetVariant: maxNeedReq.tier,
              ...(maxNeedReq.colour ? { targetKyberColor: maxNeedReq.colour } : {}),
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
            detail: `Meets ${maxNeedLabel} requirement through RB ${maxNeedReq.rb}`,
            targetRb: directNeed.firstRb,
            targetVariant: maxNeedReq.tier,
            ...(maxNeedReq.colour ? { targetKyberColor: maxNeedReq.colour } : {}),
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        // Scourge bridge case: this copy (Scourge) cannot satisfy a later colored Kyber step,
        // so ONLY hold it if there's an earlier non-colored step it meets right now and no upgradeable copy already covers that step.
        if (!scourgeBridgeReserved && !hasUpgradeableDirectCopy) {
          const metEarlierReqs = directNeed.reqs.filter((r) =>
            copyMeetsRequirement(item.variant, item.kyberColor, r.tier, r.colour)
          );
          if (metEarlierReqs.length > 0) {
            scourgeBridgeReserved = true;
            const firstMet = metEarlierReqs[0];
            const lastMet = metEarlierReqs[metEarlierReqs.length - 1];
            const isCurMet = metEarlierReqs.some((r) => r.rb === currentRebirth + 1);
            const coloredReq = directNeed.reqs.find((r) => r.tier === 'KYBER' && r.colour);
            const coloredLabel = coloredReq ? getVariantLabel(coloredReq.tier, coloredReq.colour) : 'Kyber';
            verdicts[item.uid] = {
              uid: item.uid,
              kind: isCurMet ? 'KEEP_CURRENT_RB' : 'KEEP_FUTURE_RB',
              headline: isCurMet ? `Needed · Rebirth ${currentRebirth + 1}` : `Keep · Rebirth ${firstMet.rb}`,
              detail: `Meets through RB ${lastMet.rb} (RB ${coloredReq?.rb ?? directNeed.maxTierRb} still needs ${coloredLabel})`,
              targetRb: isCurMet ? currentRebirth + 1 : firstMet.rb,
              targetVariant: lastMet.tier,
              estimatedChips: chips,
              estimatedCredits: credits,
            };
            continue;
          }
        }
      }

      // Priority 1b: Owned fusion droid actively covering or providing a cheaper upgrade path for ingredient rebirth steps
      const cov = !directReserved ? covNeed : undefined;
      if (cov && copyCanReachAllReqs(item, cov.reqs)) {
        directReserved = true;
        const coveredLabel = cov.coveredDroids.join(' / ');

        if (
          cov.isCurrentRb &&
          cov.currentRbTier &&
          !copyMeetsRequirement(item.variant, item.kyberColor, cov.currentRbTier, cov.currentRbColour)
        ) {
          const curNeedLabel = getVariantLabel(cov.currentRbTier, cov.currentRbColour);
          const upChips =
            item.variant === 'KYBER' && cov.currentRbTier === 'KYBER'
              ? undefined
              : getUpgradeChipsNeeded(item.droidId, item.variant, cov.currentRbTier) ?? undefined;
          const chipTag = formatChipCost(upChips);
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_UPGRADE',
            headline: `Upgrade → ${curNeedLabel} (for ${coveredLabel} · RB ${currentRebirth + 1})`,
            detail: `Have ${haveLabel} → Upgrade ${droidId} to ${curNeedLabel} for ${coveredLabel} (RB ${currentRebirth + 1})${chipTag ? ` · ${chipTag}` : ''}`,
            targetRb: currentRebirth + 1,
            targetVariant: cov.currentRbTier,
            ...(cov.currentRbColour ? { targetKyberColor: cov.currentRbColour } : {}),
            upgradeChipsNeeded: upChips,
            estimatedChips: chips,
            estimatedCredits: credits,
          };
          continue;
        }

        if (!copyMeetsRequirement(item.variant, item.kyberColor, cov.maxTier, cov.maxColour)) {
          const maxNeedLabel = getVariantLabel(cov.maxTier, cov.maxColour);
          const upChips =
            item.variant === 'KYBER' && cov.maxTier === 'KYBER'
              ? undefined
              : getUpgradeChipsNeeded(item.droidId, item.variant, cov.maxTier) ?? undefined;
          const chipTag = formatChipCost(upChips);
          verdicts[item.uid] = {
            uid: item.uid,
            kind: 'KEEP_UPGRADE',
            headline: `Upgrade → ${maxNeedLabel} (for ${coveredLabel} · RB ${cov.maxTierRb})`,
            detail: `Have ${haveLabel} → Upgrade ${droidId} to ${maxNeedLabel} for ${coveredLabel} (RB ${cov.maxTierRb})${chipTag ? ` · ${chipTag}` : ''}`,
            targetRb: cov.maxTierRb,
            targetVariant: cov.maxTier,
            ...(cov.maxColour ? { targetKyberColor: cov.maxColour } : {}),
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
          ...(cov.maxColour ? { targetKyberColor: cov.maxColour } : {}),
          estimatedChips: chips,
          estimatedCredits: credits,
        };
        continue;
      }

      // Priority 2: Fusion ingredient protection (exact SUM across all distinct unowned needed fusions!)
      const nextFusionSlotIdx = fusionSlots.findIndex(
        (slot, idx) =>
          !usedFusionSlotIdx.has(idx) && !(slot.disallowScourge && item.variant === 'SCOURGE')
      );
      if (nextFusionSlotIdx !== -1) {
        usedFusionSlotIdx.add(nextFusionSlotIdx);
        const slot = fusionSlots[nextFusionSlotIdx];
        const targetLabel = getVariantLabel(slot.requiredTier, slot.requiredColour);
        verdicts[item.uid] = {
          uid: item.uid,
          kind: 'KEEP_FUSION',
          headline: `Fuse → ${slot.fusionTarget}`,
          detail: `Ingredient for ${slot.fusionTarget} (${targetLabel} · RB ${slot.rb})`,
          targetRb: slot.rb,
          targetVariant: slot.requiredTier,
          ...(slot.requiredColour ? { targetKyberColor: slot.requiredColour } : {}),
          fusionTarget: slot.fusionTarget,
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
      const coveringFusion = shortcutSatisfiedBy.get(droidId);
      let dupNote: string;
      if (directNeed && coveringFusion) {
        dupNote = `Covered by ${coveringFusion} (RB ${directNeed.firstRb}–${directNeed.maxTierRb})`;
      } else if (directNeed && item.variant === 'SCOURGE' && directNeed.needsColoredKyber && !directReserved) {
        const coloredReq = directNeed.reqs.find((r) => r.tier === 'KYBER' && r.colour);
        const colLabel = coloredReq ? getVariantLabel(coloredReq.tier, coloredReq.colour) : 'colored Kyber';
        dupNote = `Scourge can't meet ${colLabel} (RB ${coloredReq?.rb ?? directNeed.maxTierRb})`;
      } else if (directNeed) {
        dupNote = `Kept copy covers RB ${directNeed.firstRb}–${directNeed.maxTierRb}`;
      } else {
        dupNote = `Not needed in ${cycleId} (${scopeDesc})`;
      }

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
      maxStrength: number;
      maxVariant: VariantId;
      maxColour: KyberColor | null;
      firstRb: number;
      stepReqs: NormalizedReq[];
      rbs: Set<number>;
      fusions: Set<string>;
    }
  >();

  for (const step of steps) {
    for (const req of step.reqs) {
      const rColour = normalizeKyberColor(req.colour);
      const rStrength = reqStrengthRank(req.tier, rColour);
      const cur = map.get(req.droid);
      if (!cur) {
        map.set(req.droid, {
          maxStrength: rStrength,
          maxVariant: req.tier,
          maxColour: rColour,
          firstRb: step.to,
          stepReqs: [{ rb: step.to, tier: req.tier, colour: rColour }],
          rbs: new Set([step.to]),
          fusions: new Set(),
        });
      } else {
        cur.rbs.add(step.to);
        cur.stepReqs.push({ rb: step.to, tier: req.tier, colour: rColour });
        if (step.to < cur.firstRb) cur.firstRb = step.to;
        if (rStrength > cur.maxStrength) {
          cur.maxStrength = rStrength;
          cur.maxVariant = req.tier;
          cur.maxColour = rColour;
        }
      }
    }
  }

  // Add fusion targets note
  for (const [droidId] of [...map.entries()]) {
    const ings = GAME_DATA.fusionRecipes[droidId];
    if (!ings) continue;
    for (const ing of ings) {
      const existing = map.get(ing);
      if (existing) {
        existing.fusions.add(droidId);
      }
    }
  }

  const byDroid = indexInventoryByDroid(inventory);
  const out: UpcomingNeed[] = [];
  for (const [droidId, info] of map.entries()) {
    const sortedReqs = [...info.stepReqs].sort((a, b) => a.rb - b.rb);
    if (sortedReqs.length === 0) continue;
    // Find the earliest remaining RB step that is NOT yet satisfied by owned inventory
    let targetReq = sortedReqs[0];
    let targetMatch = findBestMatchForReq(inventory, droidId, targetReq.tier, targetReq.colour, byDroid);
    if (targetMatch.metBy) {
      for (let i = 1; i < sortedReqs.length; i++) {
        const req = sortedReqs[i];
        const m = findBestMatchForReq(inventory, droidId, req.tier, req.colour, byDroid);
        if (!m.metBy) {
          targetReq = req;
          targetMatch = m;
          break;
        }
      }
    }

    const bestOwned = targetMatch.metBy ?? targetMatch.upgradeCandidate;
    const bestVar = bestOwned?.variant ?? null;
    const status = targetMatch.metBy ? 'READY' : bestVar ? 'NEEDS_UPGRADE' : 'MISSING';
    const upgradeChipsNeeded =
      status === 'NEEDS_UPGRADE' && bestOwned
        ? targetMatch.upgradeChipsNeeded ??
          (bestOwned.variant === 'KYBER' && targetReq.tier === 'KYBER'
            ? undefined
            : getUpgradeChipsNeeded(bestOwned.droidId, bestOwned.variant, targetReq.tier) ?? undefined)
        : undefined;

    out.push({
      droidId,
      nextRequiredVariant: targetReq.tier,
      nextRequiredColour: targetReq.colour,
      maxRequiredVariant: info.maxVariant,
      maxRequiredColour: info.maxColour,
      firstNeededRb: targetReq.rb,
      rebirthsNeededIn: [...info.rbs].sort((a, b) => a - b),
      forFusionOf: [...info.fusions],
      bestOwnedVariant: bestVar,
      bestOwnedKyberColor: bestOwned?.kyberColor,
      bestOwnedDroidId: bestOwned?.droidId ?? null,
      status,
      upgradeChipsNeeded,
      upgradeOptions: status === 'NEEDS_UPGRADE' ? targetMatch.upgradeOptions : undefined,
    });
  }

  return out.sort((a, b) => a.firstNeededRb - b.firstNeededRb);
}

export interface DroidNeedTimeline {
  nextNeed: { tier: VariantId; colour?: KyberColor | null; rb: number } | null;
  maxNeed: { tier: VariantId; colour?: KyberColor | null; rb: number } | null;
  fusionNeed: { targetDroid: string; tier: VariantId; colour?: KyberColor | null; rb: number } | null;
  coveredNeed?: {
    droidIds: string[];
    nextTier: VariantId;
    nextColour?: KyberColor | null;
    nextRb: number;
    maxTier: VariantId;
    maxColour?: KyberColor | null;
    maxRb: number;
  } | null;
}

/**
 * Returns the next upcoming rebirth need, the maximum required variant + Kyber color + rebirth,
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

  let nextNeed: DroidNeedTimeline['nextNeed'] = null;
  let maxNeed: DroidNeedTimeline['maxNeed'] = null;
  let fusionNeed: DroidNeedTimeline['fusionNeed'] = null;
  const covers = FUSION_COVERAGE.get(droidId);
  let coveredNeed: DroidNeedTimeline['coveredNeed'] = null;

  for (const step of remainingSteps) {
    for (const req of step.reqs) {
      const rColour = normalizeKyberColor(req.colour);
      const rStrength = reqStrengthRank(req.tier, rColour);

      if (req.droid === droidId) {
        if (!nextNeed || step.to < nextNeed.rb) {
          nextNeed = { tier: req.tier, ...(rColour ? { colour: rColour } : {}), rb: step.to };
        }
        const curMaxStr = maxNeed ? reqStrengthRank(maxNeed.tier, maxNeed.colour) : -1;
        if (!maxNeed || rStrength > curMaxStr || (rStrength === curMaxStr && step.to > maxNeed.rb)) {
          maxNeed = { tier: req.tier, ...(rColour ? { colour: rColour } : {}), rb: step.to };
        }
      }

      if (covers?.includes(req.droid)) {
        if (!coveredNeed) {
          coveredNeed = {
            droidIds: [req.droid],
            nextTier: req.tier,
            ...(rColour ? { nextColour: rColour } : {}),
            nextRb: step.to,
            maxTier: req.tier,
            ...(rColour ? { maxColour: rColour } : {}),
            maxRb: step.to,
          };
        } else {
          if (!coveredNeed.droidIds.includes(req.droid)) {
            coveredNeed.droidIds.push(req.droid);
          }
          if (step.to < coveredNeed.nextRb) {
            coveredNeed.nextRb = step.to;
            coveredNeed.nextTier = req.tier;
            if (rColour) coveredNeed.nextColour = rColour;
            else delete coveredNeed.nextColour;
          }
          const covMaxStr = reqStrengthRank(coveredNeed.maxTier, coveredNeed.maxColour);
          if (rStrength > covMaxStr || (rStrength === covMaxStr && step.to > coveredNeed.maxRb)) {
            coveredNeed.maxTier = req.tier;
            if (rColour) coveredNeed.maxColour = rColour;
            else delete coveredNeed.maxColour;
            coveredNeed.maxRb = step.to;
          }
        }
      }

      // Check if this droid is a fusion ingredient for req.droid
      const ings = GAME_DATA.fusionRecipes[req.droid];
      if (ings?.includes(droidId)) {
        if (!fusionNeed || step.to < fusionNeed.rb) {
          fusionNeed = {
            targetDroid: req.droid,
            tier: req.tier,
            ...(rColour ? { colour: rColour } : {}),
            rb: step.to,
          };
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
