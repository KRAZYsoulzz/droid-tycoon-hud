import React from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  Lock,
  Shield,
  Sparkles,
} from 'lucide-react';
import { KYBER_COLOR_STYLES, RARITY_STYLES, VARIANT_STYLES, normalizeKyberColor } from '../data/helpers';
import type { RarityId, SellVerdict, VariantId } from '../types/game';

import gonkEmblemImg from '../assets/images/gonk_emblem_icon_1797089852819.jpg';

/**
 * Studio-rendered emblem framed in Frosted Obsidian glass.
 */
export const BrandMark: React.FC<{ size?: number }> = ({ size = 24 }) => (
  <img
    src={gonkEmblemImg}
    alt="Droid Tycoon"
    width={size}
    height={size}
    style={{ width: size, height: size }}
    className="shrink-0 rounded-lg border border-white/20 object-cover shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_8px_rgba(0,0,0,0.35)]"
  />
);

/**
 * Clean frosted variant tier indicator with calibrated color swatch + text.
 */
export const VariantBadge: React.FC<{
  variant: VariantId;
  kyberColor?: string | null;
  compact?: boolean;
  size?: 'sm' | 'md';
}> = ({ variant, kyberColor, size = 'sm' }) => {
  const normColor = normalizeKyberColor(kyberColor);
  const isUnactivatedKyber = variant === 'KYBER' && !normColor;
  const st =
    variant === 'KYBER' && normColor && KYBER_COLOR_STYLES[normColor]
      ? KYBER_COLOR_STYLES[normColor]
      : isUnactivatedKyber
      ? {
          label: 'Kyber · Unact',
          badgeBg: 'bg-slate-200/10',
          border: 'border-slate-200/35',
          text: 'text-slate-100',
          swatch: 'bg-white',
        }
      : VARIANT_STYLES[variant] ?? VARIANT_STYLES.BASE;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 font-semibold border backdrop-blur-sm ${st.badgeBg} ${st.border} ${
        size === 'md' ? 'text-xs' : 'text-[11px]'
      }`}
    >
      <span
        className={`${size === 'md' ? 'h-2 w-2' : 'h-1.5 w-1.5'} shrink-0 rounded-full ${st.swatch}`}
        aria-hidden="true"
      />
      <span className={st.text}>{st.label}</span>
    </span>
  );
};

/**
 * Unboxed color-coded typographic rarity text (never abbreviated).
 */
export const RarityBadge: React.FC<{ rarity: RarityId; compact?: boolean }> = ({ rarity }) => {
  const st = RARITY_STYLES[rarity] ?? RARITY_STYLES.COMMON;
  return (
    <span className={`whitespace-nowrap text-[11px] font-semibold ${st.text}`}>
      {st.label}
    </span>
  );
};

/**
 * High-glancability Sell Advisor verdict indicator (semantic icon + clear human text, never color alone).
 */
export const VerdictBadge: React.FC<{
  verdict: SellVerdict;
  compact?: boolean;
  prominent?: boolean;
}> = ({ verdict, compact = false, prominent = false }) => {
  const metaMap: Record<SellVerdict['kind'], { text: string; Icon: React.ElementType }> = {
    SAFE_TO_SELL: { text: 'text-emerald-300', Icon: CheckCircle2 },
    KEEP_CURRENT_RB: { text: 'text-amber-300', Icon: Shield },
    KEEP_UPGRADE: { text: 'text-sky-300', Icon: ArrowUpRight },
    KEEP_FUTURE_RB: { text: 'text-sky-200', Icon: Shield },
    KEEP_FUSION: { text: 'text-fuchsia-300', Icon: FlaskConical },
    KEEP_SUPER_REBIRTH: { text: 'text-violet-300', Icon: Sparkles },
    PROTECTED: { text: 'text-slate-300', Icon: Lock },
  };

  const { text, Icon } = metaMap[verdict.kind];

  return (
    <span
      title={verdict.detail}
      className={`inline-flex max-w-full items-center gap-1.5 font-semibold ${text} ${
        prominent ? 'text-[13px]' : 'text-xs'
      } ${compact ? 'max-w-[205px] truncate' : 'truncate'}`}
    >
      <Icon className={`${prominent ? 'h-4 w-4' : 'h-3.5 w-3.5'} shrink-0`} aria-hidden="true" />
      <span className="truncate">{verdict.headline}</span>
    </span>
  );
};

/**
 * Clean circular SVG progress ring for instant glanceable completion percentages.
 */
export const ProgressRing: React.FC<{
  percent: number;
  size?: number;
  strokeWidth?: number;
  colorClass?: string;
}> = ({ percent, size = 36, strokeWidth = 3.5, colorClass = 'text-sky-300' }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90" aria-hidden="true">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="rgba(255,255,255,0.11)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        className={`${colorClass} transition-all duration-300`}
      />
    </svg>
  );
};

/**
 * Clean tactile Liquid Glass toggle switch.
 */
export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}> = ({ checked, onChange, label, description }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex w-full items-center justify-between gap-4 py-2 text-left transition-colors hover:text-white group"
  >
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-slate-200 group-hover:text-white">{label}</div>
      {description && <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</div>}
    </div>
    <span
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
        checked
          ? 'border-sky-300/60 bg-sky-400/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]'
          : 'border-white/[0.14] bg-white/[0.08]'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-[17px] bg-[#061422]' : 'translate-x-[3px] bg-slate-300'
        }`}
      />
    </span>
  </button>
);
