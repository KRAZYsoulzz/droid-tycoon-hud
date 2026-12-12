import React from 'react';
import { RARITY_STYLES, VARIANT_STYLES } from '../data';
import type { RarityId, SellVerdict, VariantId } from '../types/game';

export const VariantBadge: React.FC<{ variant: VariantId; compact?: boolean }> = ({
  variant,
  compact = false,
}) => {
  const st = VARIANT_STYLES[variant] ?? VARIANT_STYLES.BASE;
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${st.badgeBg} ${st.border} ${st.text}`}
    >
      {compact ? st.short : st.label}
    </span>
  );
};

const RARITY_SHORT: Record<RarityId, string> = {
  COMMON: 'COM',
  RARE: 'RARE',
  EPIC: 'EPIC',
  LEGENDARY: 'LEG',
  MYTHIC: 'MYTH',
  ICONIC: 'ICON',
};

export const RarityBadge: React.FC<{ rarity: RarityId; compact?: boolean }> = ({
  rarity,
  compact = false,
}) => {
  const st = RARITY_STYLES[rarity] ?? RARITY_STYLES.COMMON;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${st.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
      {compact ? RARITY_SHORT[rarity] ?? st.label.slice(0, 4) : st.label}
    </span>
  );
};

export const VerdictBadge: React.FC<{ verdict: SellVerdict; compact?: boolean }> = ({
  verdict,
  compact = false,
}) => {
  const styleMap: Record<SellVerdict['kind'], string> = {
    SAFE_TO_SELL: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300',
    KEEP_CURRENT_RB: 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200',
    KEEP_UPGRADE: 'bg-amber-500/20 border-amber-400/65 text-amber-200',
    KEEP_FUTURE_RB: 'bg-sky-500/15 border-sky-400/50 text-sky-200',
    KEEP_FUSION: 'bg-fuchsia-500/20 border-fuchsia-400/60 text-fuchsia-200',
    KEEP_SUPER_REBIRTH: 'bg-purple-500/20 border-purple-400/60 text-purple-200',
    PROTECTED: 'bg-slate-600/30 border-slate-400/40 text-slate-300',
  };

  return (
    <span
      title={verdict.detail}
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${styleMap[verdict.kind]} ${
        compact ? 'max-w-[165px] truncate' : ''
      }`}
    >
      {verdict.headline}
    </span>
  );
};
