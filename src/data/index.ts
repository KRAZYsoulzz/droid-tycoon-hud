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
  { label: string; short: string; badgeBg: string; border: string; text: string; swatch: string; glow: string }
> = {
  BASE: {
    label: 'Default',
    short: 'DEF',
    badgeBg: 'bg-white/[0.06]',
    border: 'border-white/15',
    text: 'text-slate-300',
    swatch: 'bg-slate-400',
    glow: '',
  },
  GOLD: {
    label: 'Gold',
    short: 'GLD',
    badgeBg: 'bg-[#F5A623]/14',
    border: 'border-[#F5A623]/40',
    text: 'text-[#F6C453]',
    swatch: 'bg-[#F5A623]',
    glow: '',
  },
  DIAMOND: {
    label: 'Diamond',
    short: 'DIA',
    badgeBg: 'bg-sky-400/14',
    border: 'border-sky-400/40',
    text: 'text-sky-300',
    swatch: 'bg-sky-400',
    glow: '',
  },
  RAINBOW: {
    label: 'Rainbow',
    short: 'RBW',
    badgeBg: 'bg-gradient-to-r from-pink-500/20 via-amber-400/20 to-sky-400/20',
    border: 'border-pink-400/40',
    text: 'text-pink-200',
    swatch: 'bg-gradient-to-tr from-pink-400 via-amber-300 to-sky-400',
    glow: '',
  },
  BESKAR: {
    label: 'Beskar',
    short: 'BSK',
    badgeBg: 'bg-zinc-300/12',
    border: 'border-amber-500/35',
    text: 'text-zinc-100',
    swatch: 'bg-gradient-to-tr from-zinc-400 to-zinc-100',
    glow: '',
  },
  GALACTIC: {
    label: 'Galactic',
    short: 'GLC',
    badgeBg: 'bg-violet-500/16',
    border: 'border-violet-400/40',
    text: 'text-violet-300',
    swatch: 'bg-violet-400',
    glow: '',
  },
  STELLAR: {
    label: 'Stellar',
    short: 'STL',
    badgeBg: 'bg-blue-500/16',
    border: 'border-blue-400/40',
    text: 'text-blue-200',
    swatch: 'bg-blue-400',
    glow: '',
  },
  KYBER: {
    label: 'Kyber',
    short: 'KYB',
    badgeBg: 'bg-emerald-500/16',
    border: 'border-emerald-400/40',
    text: 'text-emerald-300',
    swatch: 'bg-emerald-400',
    glow: '',
  },
  SCOURGE: {
    label: 'Scourge',
    short: 'SCR',
    badgeBg: 'bg-rose-500/16',
    border: 'border-rose-400/40',
    text: 'text-rose-300',
    swatch: 'bg-rose-400',
    glow: '',
  },
};

export const RARITY_STYLES: Record<RarityId, { label: string; text: string; dot: string; pill: string }> = {
  COMMON: { label: 'Common', text: 'text-slate-400', dot: 'bg-slate-400', pill: 'text-slate-400' },
  RARE: { label: 'Rare', text: 'text-sky-300', dot: 'bg-sky-400', pill: 'text-sky-300' },
  EPIC: { label: 'Epic', text: 'text-purple-300', dot: 'bg-purple-400', pill: 'text-purple-300' },
  LEGENDARY: { label: 'Legendary', text: 'text-[#F6C453]', dot: 'bg-[#F5A623]', pill: 'text-[#F6C453]' },
  MYTHIC: { label: 'Mythic', text: 'text-rose-300', dot: 'bg-rose-400', pill: 'text-rose-300' },
  ICONIC: { label: 'Iconic', text: 'text-amber-200', dot: 'bg-amber-300', pill: 'text-amber-200' },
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
