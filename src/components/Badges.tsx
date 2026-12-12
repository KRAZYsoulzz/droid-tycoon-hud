import React from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  Lock,
  Shield,
  Sparkles,
} from 'lucide-react';
import { RARITY_STYLES, VARIANT_STYLES } from '../data';
import type { RarityId, SellVerdict, VariantId } from '../types/game';

/**
 * High-contrast unboxed variant indicator with calibrated diamond swatch.
 */
export const VariantBadge: React.FC<{ variant: VariantId; compact?: boolean; size?: 'sm' | 'md' }> = ({
  variant,
  compact = false,
  size = 'sm',
}) => {
  const st = VARIANT_STYLES[variant] ?? VARIANT_STYLES.BASE;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap font-semibold tracking-wide ${
        size === 'md' ? 'text-xs' : 'text-[11px]'
      } ${st.text}`}
    >
      <span
        className={`${size === 'md' ? 'h-2 w-2' : 'h-1.5 w-1.5'} shrink-0 rotate-45 ${st.swatch}`}
        aria-hidden="true"
      />
      <span>{compact ? st.short : st.label}</span>
    </span>
  );
};

/**
 * Clean inline typographic rarity label (zero pill boxes).
 */
export const RarityBadge: React.FC<{ rarity: RarityId; compact?: boolean }> = ({
  rarity,
  compact = false,
}) => {
  const st = RARITY_STYLES[rarity] ?? RARITY_STYLES.COMMON;
  return (
    <span className={`whitespace-nowrap text-[11px] font-semibold ${st.text}`}>
      {compact ? st.label.slice(0, 4) : st.label}
    </span>
  );
};

/**
 * High-legibility quick-glance Sell Advisor indicator (icon + crisp semantic text).
 */
export const VerdictBadge: React.FC<{ verdict: SellVerdict; compact?: boolean }> = ({
  verdict,
  compact = false,
}) => {
  const metaMap: Record<SellVerdict['kind'], { text: string; Icon: React.ElementType }> = {
    SAFE_TO_SELL: { text: 'text-emerald-300', Icon: CheckCircle2 },
    KEEP_CURRENT_RB: { text: 'text-[#FFD166]', Icon: Shield },
    KEEP_UPGRADE: { text: 'text-amber-300', Icon: ArrowUpRight },
    KEEP_FUTURE_RB: { text: 'text-sky-300', Icon: Shield },
    KEEP_FUSION: { text: 'text-fuchsia-300', Icon: FlaskConical },
    KEEP_SUPER_REBIRTH: { text: 'text-violet-300', Icon: Sparkles },
    PROTECTED: { text: 'text-slate-300', Icon: Lock },
  };

  const { text, Icon } = metaMap[verdict.kind];

  return (
    <span
      title={verdict.detail}
      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${text} ${
        compact ? 'max-w-[220px] truncate' : 'whitespace-nowrap'
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{verdict.headline}</span>
    </span>
  );
};
