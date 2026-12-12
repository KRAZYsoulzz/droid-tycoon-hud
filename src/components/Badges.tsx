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
 * Clean unboxed variant indicator with a calibrated color swatch (zero pill clutter).
 */
export const VariantBadge: React.FC<{ variant: VariantId; compact?: boolean }> = ({
  variant,
  compact = false,
}) => {
  const st = VARIANT_STYLES[variant] ?? VARIANT_STYLES.BASE;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium ${st.text}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rotate-45 ${st.swatch}`} aria-hidden="true" />
      <span>{compact ? st.short : st.label}</span>
    </span>
  );
};

/**
 * Quiet inline typographic rarity label (zero pill boxes).
 */
export const RarityBadge: React.FC<{ rarity: RarityId; compact?: boolean }> = ({
  rarity,
  compact = false,
}) => {
  const st = RARITY_STYLES[rarity] ?? RARITY_STYLES.COMMON;
  return (
    <span className={`whitespace-nowrap text-[11px] font-medium ${st.text}`}>
      {compact ? st.label.slice(0, 4) : st.label}
    </span>
  );
};

/**
 * Semantic sell-advisor status line combining icon + clear text (never color-only, never pill-soup).
 */
export const VerdictBadge: React.FC<{ verdict: SellVerdict; compact?: boolean }> = ({
  verdict,
  compact = false,
}) => {
  const metaMap: Record<
    SellVerdict['kind'],
    { text: string; Icon: React.ElementType }
  > = {
    SAFE_TO_SELL: { text: 'text-emerald-400', Icon: CheckCircle2 },
    KEEP_CURRENT_RB: { text: 'text-[#F6C453]', Icon: Shield },
    KEEP_UPGRADE: { text: 'text-amber-300', Icon: ArrowUpRight },
    KEEP_FUTURE_RB: { text: 'text-sky-300', Icon: Shield },
    KEEP_FUSION: { text: 'text-fuchsia-300', Icon: FlaskConical },
    KEEP_SUPER_REBIRTH: { text: 'text-violet-300', Icon: Sparkles },
    PROTECTED: { text: 'text-slate-400', Icon: Lock },
  };

  const { text, Icon } = metaMap[verdict.kind];

  return (
    <span
      title={verdict.detail}
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${text} ${
        compact ? 'max-w-[195px] truncate' : 'whitespace-nowrap'
      }`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{verdict.headline}</span>
    </span>
  );
};
