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
 * Crisp geometric Gonk-inspired brand emblem (pure inline SVG, razor sharp at every DPI).
 */
export const BrandMark: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="shrink-0"
  >
    <rect x="2" y="2" width="24" height="24" rx="6" fill="#161A23" stroke="rgba(245,158,11,0.45)" strokeWidth="1.25" />
    <rect x="7" y="7" width="14" height="11" rx="2.5" fill="#F59E0B" />
    <rect x="9.5" y="10.25" width="9" height="3" rx="1" fill="#090A0D" />
    <circle cx="11.75" cy="11.75" r="0.9" fill="#FBBF24" />
    <circle cx="16.25" cy="11.75" r="0.9" fill="#FBBF24" />
    <rect x="9.5" y="19.5" width="3" height="2.75" rx="0.75" fill="#9CA3AF" />
    <rect x="15.5" y="19.5" width="3" height="2.75" rx="0.75" fill="#9CA3AF" />
  </svg>
);

/**
 * Clean unboxed variant tier indicator with calibrated color swatch + text.
 */
export const VariantBadge: React.FC<{ variant: VariantId; compact?: boolean; size?: 'sm' | 'md' }> = ({
  variant,
  compact = false,
  size = 'sm',
}) => {
  const st = VARIANT_STYLES[variant] ?? VARIANT_STYLES.BASE;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap font-semibold ${
        size === 'md' ? 'text-xs' : 'text-[11px]'
      } ${st.text}`}
    >
      <span
        className={`${size === 'md' ? 'h-2 w-2' : 'h-1.5 w-1.5'} shrink-0 rounded-[2px] ${st.swatch}`}
        aria-hidden="true"
      />
      <span>{compact ? st.short : st.label}</span>
    </span>
  );
};

/**
 * Unboxed typographic rarity text (zero pill clutter).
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
 * High-glancability Sell Advisor verdict indicator (semantic icon + clear human text, never color alone).
 */
export const VerdictBadge: React.FC<{
  verdict: SellVerdict;
  compact?: boolean;
  prominent?: boolean;
}> = ({ verdict, compact = false, prominent = false }) => {
  const metaMap: Record<SellVerdict['kind'], { text: string; Icon: React.ElementType }> = {
    SAFE_TO_SELL: { text: 'text-emerald-400', Icon: CheckCircle2 },
    KEEP_CURRENT_RB: { text: 'text-amber-300', Icon: Shield },
    KEEP_UPGRADE: { text: 'text-amber-400', Icon: ArrowUpRight },
    KEEP_FUTURE_RB: { text: 'text-sky-300', Icon: Shield },
    KEEP_FUSION: { text: 'text-fuchsia-300', Icon: FlaskConical },
    KEEP_SUPER_REBIRTH: { text: 'text-violet-300', Icon: Sparkles },
    PROTECTED: { text: 'text-zinc-300', Icon: Lock },
  };

  const { text, Icon } = metaMap[verdict.kind];

  return (
    <span
      title={verdict.detail}
      className={`inline-flex max-w-full items-center gap-1.5 font-semibold ${text} ${
        prominent ? 'text-[13px]' : 'text-xs'
      } ${compact ? 'max-w-[200px] truncate' : 'truncate'}`}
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
}> = ({ percent, size = 36, strokeWidth = 3.5, colorClass = 'text-amber-400' }) => {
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
        stroke="rgba(255,255,255,0.09)"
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
 * Clean tactile toggle switch (replacing raw HTML checkboxes for master-level polish).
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
      <div className="text-[13px] font-medium text-zinc-200 group-hover:text-white">{label}</div>
      {description && <div className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">{description}</div>}
    </div>
    <span
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-amber-500' : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-[#090A0D] transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
        }`}
      />
    </span>
  </button>
);
