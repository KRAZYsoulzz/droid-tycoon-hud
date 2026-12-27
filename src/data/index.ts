import rawData from './gameData.json';
import type { GameData, KyberColor, RarityId, VariantId } from '../types/game';

export const GAME_DATA = rawData as unknown as GameData;

export const VARIANT_ORDER: VariantId[] = [
  'BASE',
  'GOLD',
  'DIAMOND',
  'RAINBOW',
  'BESKAR',
  'GALACTIC',
  'STELLAR',
  'KYBER',
  'SCOURGE',
];

export const UPGRADEABLE_VARIANTS: VariantId[] = [
  'BASE',
  'GOLD',
  'DIAMOND',
  'RAINBOW',
  'BESKAR',
  'GALACTIC',
  'STELLAR',
  'KYBER',
];

export const VARIANT_RANK: Record<VariantId, number> = {
  BASE: 1,
  GOLD: 2,
  DIAMOND: 3,
  RAINBOW: 4,
  BESKAR: 5,
  GALACTIC: 6,
  STELLAR: 7,
  KYBER: 8,
  SCOURGE: 9,
};

export const VARIANT_STYLES: Record<
  VariantId,
  {
    label: string;
    short: string;
    badgeBg: string;
    border: string;
    text: string;
    swatch: string;
    bar: string;
    glow: string;
  }
> = {
  BASE: {
    label: 'Default',
    short: 'Default',
    badgeBg: 'bg-slate-400/12',
    border: 'border-slate-400/25',
    text: 'text-slate-300',
    swatch: 'bg-slate-400',
    bar: 'bg-slate-400/75',
    glow: '',
  },
  GOLD: {
    label: 'Gold',
    short: 'Gold',
    badgeBg: 'bg-amber-400/15',
    border: 'border-amber-400/40',
    text: 'text-amber-300',
    swatch: 'bg-amber-400',
    bar: 'bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-300',
    glow: '',
  },
  DIAMOND: {
    label: 'Diamond',
    short: 'Diamond',
    badgeBg: 'bg-sky-400/15',
    border: 'border-sky-400/40',
    text: 'text-sky-300',
    swatch: 'bg-sky-400',
    bar: 'bg-gradient-to-r from-cyan-400 via-sky-300 to-blue-400',
    glow: '',
  },
  RAINBOW: {
    label: 'Rainbow',
    short: 'Rainbow',
    badgeBg: 'bg-gradient-to-r from-rose-500/15 via-amber-400/15 to-sky-400/15',
    border: 'border-pink-400/40',
    text: 'text-rainbow font-bold',
    swatch: 'bg-gradient-to-tr from-rose-400 via-amber-300 to-sky-400',
    bar: 'bg-gradient-to-r from-rose-400 via-amber-300 via-emerald-400 to-violet-400',
    glow: '',
  },
  BESKAR: {
    label: 'Beskar',
    short: 'Beskar',
    badgeBg: 'bg-zinc-300/14',
    border: 'border-zinc-300/35',
    text: 'text-zinc-200',
    swatch: 'bg-gradient-to-tr from-zinc-500 to-zinc-100',
    bar: 'bg-gradient-to-r from-zinc-500 via-zinc-200 to-slate-300',
    glow: '',
  },
  GALACTIC: {
    label: 'Galactic',
    short: 'Galactic',
    badgeBg: 'bg-fuchsia-500/15',
    border: 'border-fuchsia-400/40',
    text: 'text-fuchsia-300',
    swatch: 'bg-fuchsia-400',
    bar: 'bg-gradient-to-r from-indigo-500 via-purple-400 to-fuchsia-400',
    glow: '',
  },
  STELLAR: {
    label: 'Stellar',
    short: 'Stellar',
    badgeBg: 'bg-orange-500/15',
    border: 'border-orange-400/40',
    text: 'text-orange-300',
    swatch: 'bg-orange-400',
    bar: 'bg-gradient-to-r from-amber-500 via-orange-400 to-rose-400',
    glow: '',
  },
  KYBER: {
    label: 'Kyber',
    short: 'Kyber',
    badgeBg: 'bg-emerald-500/16',
    border: 'border-emerald-400/45',
    text: 'text-emerald-300',
    swatch: 'bg-emerald-400',
    bar: 'bg-gradient-to-r from-emerald-400 via-cyan-300 to-teal-400',
    glow: '',
  },
  SCOURGE: {
    label: 'Scourge',
    short: 'Scourge',
    badgeBg: 'bg-rose-500/18',
    border: 'border-rose-400/45',
    text: 'text-rose-400',
    swatch: 'bg-rose-500',
    bar: 'bg-gradient-to-r from-rose-600 via-red-500 to-orange-400',
    glow: '',
  },
};

export const KYBER_COLOR_RANK: Record<KyberColor, number> = {
  GREEN: 1,
  BLUE: 2,
  PURPLE: 3,
  YELLOW: 4,
  RED: 5,
};

export function normalizeKyberColor(raw?: string | null): KyberColor | null {
  if (!raw) return null;
  const upper = String(raw).trim().toUpperCase();
  if (
    upper === 'GREEN' ||
    upper === 'BLUE' ||
    upper === 'PURPLE' ||
    upper === 'YELLOW' ||
    upper === 'RED'
  ) {
    return upper;
  }
  return null;
}

export const KYBER_COLOR_STYLES: Record<
  KyberColor,
  {
    label: string;
    short: string;
    badgeBg: string;
    border: string;
    text: string;
    swatch: string;
  }
> = {
  GREEN: {
    label: 'Green Kyber',
    short: 'Green Kyber',
    badgeBg: 'bg-emerald-500/16',
    border: 'border-emerald-400/45',
    text: 'text-emerald-300',
    swatch: 'bg-emerald-400',
  },
  BLUE: {
    label: 'Blue Kyber',
    short: 'Blue Kyber',
    badgeBg: 'bg-sky-500/16',
    border: 'border-sky-400/45',
    text: 'text-sky-300',
    swatch: 'bg-sky-400',
  },
  PURPLE: {
    label: 'Purple Kyber',
    short: 'Purple Kyber',
    badgeBg: 'bg-purple-500/18',
    border: 'border-purple-400/45',
    text: 'text-purple-300',
    swatch: 'bg-purple-400',
  },
  YELLOW: {
    label: 'Yellow Kyber',
    short: 'Yellow Kyber',
    badgeBg: 'bg-yellow-400/16',
    border: 'border-yellow-300/45',
    text: 'text-yellow-200',
    swatch: 'bg-yellow-300',
  },
  RED: {
    label: 'Red Kyber',
    short: 'Red Kyber',
    badgeBg: 'bg-rose-500/18',
    border: 'border-rose-400/50',
    text: 'text-rose-300',
    swatch: 'bg-rose-500',
  },
};

export function formatKyberStatusLabel(variant: VariantId, kyberColor?: string | null): string {
  if (variant !== 'KYBER') return VARIANT_STYLES[variant]?.label ?? variant;
  const norm = normalizeKyberColor(kyberColor);
  if (norm && KYBER_COLOR_STYLES[norm]) return KYBER_COLOR_STYLES[norm].label;
  return 'Unactivated Kyber';
}

export function getVariantLabel(variant: VariantId, kyberColor?: string | null): string {
  const norm = normalizeKyberColor(kyberColor);
  if (variant === 'KYBER' && norm && KYBER_COLOR_STYLES[norm]) {
    return KYBER_COLOR_STYLES[norm].label;
  }
  return VARIANT_STYLES[variant]?.label ?? variant;
}

export function getVariantTextClass(variant: VariantId, kyberColor?: string | null): string {
  const norm = normalizeKyberColor(kyberColor);
  if (variant === 'KYBER' && norm && KYBER_COLOR_STYLES[norm]) {
    return KYBER_COLOR_STYLES[norm].text;
  }
  return VARIANT_STYLES[variant]?.text ?? 'text-slate-300';
}

export const RARITY_STYLES: Record<RarityId, { label: string; text: string; dot: string; pill: string }> = {
  COMMON: { label: 'Common', text: 'text-slate-400', dot: 'bg-slate-400', pill: 'text-slate-400' },
  RARE: { label: 'Rare', text: 'text-sky-400', dot: 'bg-sky-400', pill: 'text-sky-400' },
  EPIC: { label: 'Epic', text: 'text-purple-400', dot: 'bg-purple-400', pill: 'text-purple-400' },
  LEGENDARY: { label: 'Legendary', text: 'text-amber-300', dot: 'bg-amber-400', pill: 'text-amber-300' },
  MYTHIC: { label: 'Mythic', text: 'text-rose-400', dot: 'bg-rose-400', pill: 'text-rose-400' },
  ICONIC: { label: 'Iconic', text: 'text-yellow-300', dot: 'bg-yellow-300', pill: 'text-yellow-300' },
};

export function formatCompactNumber(val: number | undefined | null): string {
  if (val == null || !Number.isFinite(val)) return '—';
  if (val >= 1e18) return `${(val / 1e18).toFixed(2)}Qi`;
  if (val >= 1e15) return `${(val / 1e15).toFixed(2)}Qa`;
  if (val >= 1e12) return `${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return String(Math.round(val));
}

export function getNextVariant(variant: VariantId): VariantId | null {
  const idx = UPGRADEABLE_VARIANTS.indexOf(variant);
  if (idx === -1 || idx >= UPGRADEABLE_VARIANTS.length - 1) return null;
  return UPGRADEABLE_VARIANTS[idx + 1];
}

export function getPreviousVariant(variant: VariantId): VariantId | null {
  const idx = UPGRADEABLE_VARIANTS.indexOf(variant);
  if (idx <= 0) return null;
  return UPGRADEABLE_VARIANTS[idx - 1];
}

export function parseCompactNumber(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = String(raw).replace(/,/g, '').trim();
  const m = cleaned.match(/^(\d+(?:\.\d+)?)\s*(Qi|Qa|T|B|M|K)?$/i);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  const suf = (m[2] ?? '').toUpperCase();
  const mult =
    suf === 'QI'
      ? 1e18
      : suf === 'QA'
      ? 1e15
      : suf === 'T'
      ? 1e12
      : suf === 'B'
      ? 1e9
      : suf === 'M'
      ? 1e6
      : suf === 'K'
      ? 1e3
      : 1;
  return base * mult;
}

export function normalizeVariantToken(raw: string): VariantId | null {
  const t = raw.trim().toUpperCase();
  if (t === 'DEFAULT' || t === 'BASE' || t === 'NORMAL' || t === 'STANDARD') return 'BASE';
  if (t === 'GOLD') return 'GOLD';
  if (t === 'DIAMOND') return 'DIAMOND';
  if (t === 'RAINBOW') return 'RAINBOW';
  if (t === 'BESKAR') return 'BESKAR';
  if (t === 'GALACTIC' || t === 'GALAXY') return 'GALACTIC';
  if (t === 'STELLAR') return 'STELLAR';
  if (t.startsWith('KYBER')) return 'KYBER';
  if (t === 'SCOURGE') return 'SCOURGE';
  return null;
}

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
 * Official Star Wars: Droid Tycoon (Fortnite) Upgrade Chip cost per single tier step,
 * indexed by droid base rarity and the target variant being upgraded into.
 */
export const UPGRADE_CHIP_COSTS: Record<RarityId, Partial<Record<VariantId, number>>> = {
  COMMON: {
    GOLD: 10,
    DIAMOND: 25,
    RAINBOW: 40,
    BESKAR: 80,
    GALACTIC: 120,
    STELLAR: 180,
    KYBER: 240,
  },
  RARE: {
    GOLD: 30,
    DIAMOND: 60,
    RAINBOW: 100,
    BESKAR: 250,
    GALACTIC: 400,
    STELLAR: 750,
    KYBER: 1000,
  },
  EPIC: {
    GOLD: 120,
    DIAMOND: 180,
    RAINBOW: 240,
    BESKAR: 2000,
    GALACTIC: 5000,
    STELLAR: 8000,
    KYBER: 12000,
  },
  LEGENDARY: {
    GOLD: 400,
    DIAMOND: 1200,
    RAINBOW: 2500,
    BESKAR: 6000,
    GALACTIC: 16000,
    STELLAR: 24000,
    KYBER: 30000,
  },
  MYTHIC: {
    GOLD: 4000,
    DIAMOND: 8000,
    RAINBOW: 14000,
    BESKAR: 30000,
    GALACTIC: 60000,
    STELLAR: 90000,
    KYBER: 110000,
  },
  ICONIC: {},
};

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

export function formatChipCost(chips: number | null | undefined): string | null {
  if (typeof chips !== 'number' || !Number.isFinite(chips) || chips <= 0) return null;
  if (chips >= 1_000_000) {
    const m = chips / 1_000_000;
    const formatted = Number.isInteger(m) ? String(m) : m.toFixed(1).replace(/\.0$/, '');
    return `${formatted}M chips`;
  }
  if (chips >= 1000) {
    const k = chips / 1000;
    const formatted = Number.isInteger(k) ? String(k) : k.toFixed(1).replace(/\.0$/, '');
    return `${formatted}K chips`;
  }
  return `${Math.round(chips)} chips`;
}
