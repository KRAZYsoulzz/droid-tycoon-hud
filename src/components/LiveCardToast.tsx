import React from 'react';
import { CheckCircle2, FlaskConical, ShieldAlert, Sparkles } from 'lucide-react';
import { VARIANT_STYLES, formatChipCost } from '../data';
import type { DroidNeedTimeline } from '../lib/sellAdvisor';
import type { SellVerdict, VariantId } from '../types/game';
import { VariantBadge } from './Badges';

interface LiveCardToastProps {
  droidId: string;
  variant: VariantId;
  verdict: SellVerdict | null;
  timeline: DroidNeedTimeline;
  floating?: boolean;
}

export const LiveCardToast: React.FC<LiveCardToastProps> = ({
  droidId,
  variant,
  verdict,
  timeline,
  floating = false,
}) => {
  const isSafe = verdict?.kind === 'SAFE_TO_SELL';
  const isFusion = verdict?.kind === 'KEEP_FUSION' || (!timeline.nextNeed && Boolean(timeline.fusionNeed));
  const coveredNeed = timeline.coveredNeed;
  const nextNeed = timeline.nextNeed ?? (coveredNeed ? { tier: coveredNeed.nextTier, rb: coveredNeed.nextRb } : null);
  const maxNeed = timeline.maxNeed ?? (coveredNeed ? { tier: coveredNeed.maxTier, rb: coveredNeed.maxRb } : null);
  const isCovering = !timeline.nextNeed && Boolean(coveredNeed);
  const isCoveringUpgrade = isCovering && verdict?.kind === 'KEEP_UPGRADE';
  const hasDistinctMax =
    Boolean(nextNeed && maxNeed) &&
    (maxNeed!.rb !== nextNeed!.rb || maxNeed!.tier !== nextNeed!.tier);

  const shellStyle = isSafe
    ? 'border-emerald-400/55 bg-[#071c16] shadow-[0_14px_36px_rgba(16,185,129,0.28)]'
    : isFusion
    ? 'border-fuchsia-400/55 bg-[#170c24] shadow-[0_14px_36px_rgba(192,38,211,0.25)]'
    : 'border-amber-400/55 bg-[#1b1407] shadow-[0_14px_36px_rgba(245,158,11,0.25)]';

  return (
    <div
      className={`border px-3.5 py-2.5 ${
        floating ? 'rounded-[16px]' : 'alert-banner-enter mx-3 mt-2 rounded-2xl backdrop-blur-md'
      } ${shellStyle}`}
      role="status"
      aria-live="polite"
    >
      {/* Top Row: Droid Name + Variant + Live Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display truncate text-[13px] font-extrabold text-white">
            {droidId}
          </span>
          <VariantBadge variant={variant} />
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-2 py-0.5 font-mono-tabular text-[9.5px] font-bold uppercase tracking-wider text-slate-300 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400 animate-pulse" />
          Live Panel
        </span>
      </div>

      {/* Main Big Verdict Callout */}
      {isSafe ? (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-2">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" />
          <div className="min-w-0">
            <div className="font-display text-[13px] font-black tracking-wide text-emerald-200">
              SAFE TO SELL
            </div>
            <div className="text-[10.5px] text-emerald-100/80">
              Not needed for any upcoming rebirth or fusion
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2 space-y-1.5">
          <div
            className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
              isFusion
                ? 'border-fuchsia-400/35 bg-fuchsia-500/15'
                : 'border-amber-400/35 bg-amber-500/15'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {isFusion ? (
                <FlaskConical className="h-4 w-4 shrink-0 text-fuchsia-300" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
              )}
              <span
                className={`font-display truncate text-[12px] font-black tracking-wide ${
                  isFusion ? 'text-fuchsia-200' : 'text-amber-200'
                }`}
              >
                {isFusion
                  ? 'KEEP · FUSION INGREDIENT'
                  : isCoveringUpgrade && coveredNeed
                  ? `KEEP · UPGRADE FOR ${coveredNeed.droidIds.join(' / ')}`
                  : isCovering && coveredNeed
                  ? `KEEP · COVERS ${coveredNeed.droidIds.join(' / ')}`
                  : 'KEEP · NEEDED FOR REBIRTH'}
              </span>
            </div>
            {isCoveringUpgrade && typeof verdict?.upgradeChipsNeeded === 'number' && (
              <span className="shrink-0 rounded-md bg-black/35 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-amber-100">
                {formatChipCost(verdict.upgradeChipsNeeded)}
              </span>
            )}
          </div>

          {/* Next Needed + Max Needed Grid */}
          {nextNeed && (
            <div
              className={`grid gap-1.5 ${hasDistinctMax ? 'grid-cols-2' : 'grid-cols-1'}`}
            >
              <div className="rounded-xl border border-white/[0.1] bg-black/35 px-2.5 py-1.5">
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Next Needed
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1">
                  <span
                    className={`font-display text-[12px] font-bold ${
                      VARIANT_STYLES[nextNeed.tier].text
                    }`}
                  >
                    {VARIANT_STYLES[nextNeed.tier].label}
                  </span>
                  <span className="font-mono-tabular text-[11px] font-bold text-white">
                    RB {nextNeed.rb}
                  </span>
                </div>
              </div>

              {hasDistinctMax && maxNeed && (
                <div className="rounded-xl border border-white/[0.1] bg-black/35 px-2.5 py-1.5">
                  <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                    Max Needed
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-1">
                    <span
                      className={`font-display text-[12px] font-bold ${
                        VARIANT_STYLES[maxNeed.tier].text
                      }`}
                    >
                      {VARIANT_STYLES[maxNeed.tier].label}
                    </span>
                    <span className="font-mono-tabular text-[11px] font-bold text-white">
                      RB {maxNeed.rb}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Fusion Target Row (if applicable) */}
          {timeline.fusionNeed && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-fuchsia-300/25 bg-fuchsia-500/10 px-2.5 py-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-fuchsia-200 truncate">
                <Sparkles className="h-3 w-3 shrink-0" />
                Fuse → {timeline.fusionNeed.targetDroid}
              </span>
              <span className="font-mono-tabular shrink-0 font-bold text-white">
                <span className={VARIANT_STYLES[timeline.fusionNeed.tier].text}>
                  {VARIANT_STYLES[timeline.fusionNeed.tier].label}
                </span>{' '}
                · RB {timeline.fusionNeed.rb}
              </span>
            </div>
          )}

          {/* Fallback detail if protected (e.g. Companion/Iconic/Scourge) with no rebirth/fusion need */}
          {!nextNeed && !timeline.fusionNeed && verdict?.detail && (
            <div className="text-[11px] text-slate-300 px-0.5">{verdict.detail}</div>
          )}
        </div>
      )}
    </div>
  );
};
