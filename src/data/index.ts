import rawData from './gameData.json';
import type { GameData, RarityId, VariantId } from '../types/game';
import { UPGRADEABLE_VARIANTS, UPGRADE_CHIP_COSTS } from './helpers';

export * from './helpers';

export const GAME_DATA = rawData as unknown as GameData;

export function estimateSellChips(droidId: string, variant: VariantId): number {
  const d = GAME_DATA.droids[droidId];
  if (!d) return 0;
  if (d.sellUpgradeChips && typeof d.sellUpgradeChips[variant] === 'number') {
    return d.sellUpgradeChips[variant];
  }
  if (variant === 'BASE') return 0;
  // Fallback estimate if droid is newer than gonk.tools snapshot
  const rarityMult: Record<RarityId, number> = {
    COMMON: 1,
    RARE: 3,
    EPIC: 8,
    LEGENDARY: 24,
    MYTHIC: 64,
    ICONIC: 0,
  };
  const variantMult: Record<VariantId, number> = {
    BASE: 0,
    GOLD: 2,
    DIAMOND: 5,
    RAINBOW: 12,
    BESKAR: 28,
    GALACTIC: 60,
    STELLAR: 120,
    KYBER: 240,
    SCOURGE: 80,
  };
  return (rarityMult[d.rarity] || 1) * (variantMult[variant] || 0);
}

/**
 * Computes the cumulative Upgrade Chips required to upgrade a droid from `fromVariant`
 * to `toVariant` (summing every intermediate step along the upgrade ladder).
 * Accepts either a droidId (looked up in GAME_DATA.droids) or a RarityId directly.
 */
export function getUpgradeChipsNeeded(
  droidIdOrRarity: string,
  fromVariant: VariantId,
  toVariant: VariantId
): number | null {
  const rarity: RarityId | undefined =
    (GAME_DATA.droids[droidIdOrRarity]?.rarity as RarityId | undefined) ??
    (droidIdOrRarity in UPGRADE_CHIP_COSTS ? (droidIdOrRarity as RarityId) : undefined);
  if (!rarity || rarity === 'ICONIC') return null;

  const fromIdx = UPGRADEABLE_VARIANTS.indexOf(fromVariant);
  const toIdx = UPGRADEABLE_VARIANTS.indexOf(toVariant);
  if (fromIdx === -1 || toIdx === -1 || toIdx <= fromIdx) return null;

  const table = UPGRADE_CHIP_COSTS[rarity];
  let total = 0;
  for (let i = fromIdx + 1; i <= toIdx; i++) {
    const stepCost = table[UPGRADEABLE_VARIANTS[i]];
    if (typeof stepCost !== 'number' || stepCost <= 0) return null;
    total += stepCost;
  }
  return total > 0 ? total : null;
}
