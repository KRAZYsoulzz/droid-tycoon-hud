import rawData from './gameData.json';
import type { GameData, VariantId, RarityId } from '../types/game';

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
  { label: string; short: string; badgeBg: string; border: string; text: string; glow: string }
> = {
  BASE: {
    label: 'Default',
    short: 'DEF',
    badgeBg: 'bg-slate-700/70',
    border: 'border-slate-500/50',
    text: 'text-slate-200',
    glow: 'shadow-slate-500/10',
  },
  GOLD: {
    label: 'Gold',
    short: 'GLD',
    badgeBg: 'bg-amber-500/20',
    border: 'border-amber-400/60',
    text: 'text-amber-300',
    glow: 'shadow-amber-500/20',
  },
  DIAMOND: {
    label: 'Diamond',
    short: 'DIA',
    badgeBg: 'bg-cyan-500/20',
    border: 'border-cyan-300/65',
    text: 'text-cyan-200',
    glow: 'shadow-cyan-400/25',
  },
  RAINBOW: {
    label: 'Rainbow',
    short: 'RBW',
    badgeBg: 'bg-gradient-to-r from-pink-500/25 via-amber-400/25 to-cyan-400/25',
    border: 'border-fuchsia-400/65',
    text: 'text-pink-200',
    glow: 'shadow-fuchsia-500/25',
  },
  BESKAR: {
    label: 'Beskar',
    short: 'BSK',
    badgeBg: 'bg-zinc-400/20',
    border: 'border-orange-400/60',
    text: 'text-zinc-100',
    glow: 'shadow-orange-400/20',
  },
  GALACTIC: {
    label: 'Galactic',
    short: 'GLC',
    badgeBg: 'bg-violet-600/25',
    border: 'border-purple-400/70',
    text: 'text-purple-200',
    glow: 'shadow-purple-500/30',
  },
  STELLAR: {
    label: 'Stellar',
    short: 'STL',
    badgeBg: 'bg-indigo-500/25',
    border: 'border-sky-300/75',
    text: 'text-sky-100',
    glow: 'shadow-sky-400/30',
  },
  KYBER: {
    label: 'Kyber',
    short: 'KYB',
    badgeBg: 'bg-emerald-500/25',
    border: 'border-emerald-400/75',
    text: 'text-emerald-200',
    glow: 'shadow-emerald-400/35',
  },
  SCOURGE: {
    label: 'Scourge',
    short: 'SCR',
    badgeBg: 'bg-rose-600/25',
    border: 'border-rose-400/75',
    text: 'text-rose-200',
    glow: 'shadow-rose-500/30',
  },
};

export const RARITY_STYLES: Record<RarityId, { label: string; text: string; dot: string; pill: string }> = {
  COMMON: { label: 'Common', text: 'text-slate-300', dot: 'bg-slate-400', pill: 'bg-slate-800/80 text-slate-300 border-slate-600/50' },
  RARE: { label: 'Rare', text: 'text-sky-300', dot: 'bg-sky-400', pill: 'bg-sky-950/80 text-sky-300 border-sky-500/40' },
  EPIC: { label: 'Epic', text: 'text-fuchsia-300', dot: 'bg-fuchsia-400', pill: 'bg-fuchsia-950/80 text-fuchsia-300 border-fuchsia-500/40' },
  LEGENDARY: { label: 'Legendary', text: 'text-amber-300', dot: 'bg-amber-400', pill: 'bg-amber-950/80 text-amber-300 border-amber-500/45' },
  MYTHIC: { label: 'Mythic', text: 'text-rose-300', dot: 'bg-rose-400', pill: 'bg-rose-950/80 text-rose-300 border-rose-500/45' },
  ICONIC: { label: 'Iconic', text: 'text-yellow-200', dot: 'bg-yellow-300', pill: 'bg-yellow-950/80 text-yellow-200 border-yellow-400/55' },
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
