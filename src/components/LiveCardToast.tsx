import React from 'react';
import { CheckCircle2, Crown, FlaskConical, Lock, ShieldAlert, Sparkles } from 'lucide-react';
import { GAME_DATA, formatChipCost, getVariantLabel, getVariantTextClass } from '../data';
import type { DroidNeedTimeline } from '../lib/sellAdvisor';
import type { FriendDroidMatch, KyberColor, SellVerdict, VariantId } from '../types/game';
import { VariantBadge } from './Badges';

interface LiveCardToastProps {
  droidId: string;
  variant: VariantId;
  kyberColor?: KyberColor;
  verdict: SellVerdict | null;
  timeline: DroidNeedTimeline;
  friendMatches?: FriendDroidMatch[];
  floating?: boolean;
  isIconic?: boolean;
}

export const LiveCardToast: React.FC<LiveCardToastProps> = ({
  droidId,
  variant,
  kyberColor,
  verdict,
  timeline,
  friendMatches,
  floating = false,
  isIconic: isIconicProp = false,
}) => {
  const knownRarity = GAME_DATA.droids[droidId]?.rarity;
  const isIconic = knownRarity
    ? knownRarity === 'ICONIC'
    : isIconicProp || Boolean(verdict?.headline?.startsWith('Iconic'));
  const isProtected = !isIconic && verdict?.kind === 'PROTECTED';
  const isSafe = !isIconic && verdict?.kind === 'SAFE_TO_SELL';
  const isFusion = !isIconic && (verdict?.kind === 'KEEP_FUSION' || (!timeline.nextNeed && Boolean(timeline.fusionNeed)));
  const coveredNeed = timeline.coveredNeed;
  const nextNeed =
    timeline.nextNeed ??
    (coveredNeed
      ? { tier: coveredNeed.nextTier, colour: coveredNeed.nextColour, rb: coveredNeed.nextRb }
      : null);
  const maxNeed =
    timeline.maxNeed ??
    (coveredNeed
      ? { tier: coveredNeed.maxTier, colour: coveredNeed.maxColour, rb: coveredNeed.maxRb }
      : null);
  const isCovering = !timeline.nextNeed && Boolean(coveredNeed);
  const isCoveringUpgrade = isCovering && verdict?.kind === 'KEEP_UPGRADE';
  const hasDistinctMax =
    Boolean(nextNeed && maxNeed) &&
    (maxNeed!.rb !== nextNeed!.rb ||
      maxNeed!.tier !== nextNeed!.tier ||
      (maxNeed!.colour ?? null) !== (nextNeed!.colour ?? null));

  // Stylized to match Fortnite's in-game Droid Tycoon Info Panel:
  // deep blueprint-grid black, electric cyan frame, bold italic arcade bars.
  const borderAccent = isIconic
    ? 'border-[#38bdf8] shadow-[0_0_20px_rgba(56,189,248,0.28)]'
    : isSafe
    ? 'border-[#10f0a0] shadow-[0_0_20px_rgba(16,240,160,0.28)]'
    : isFusion
    ? 'border-[#e879f9] shadow-[0_0_20px_rgba(232,121,249,0.28)]'
    : 'border-[#00eeff] shadow-[0_0_20px_rgba(0,238,255,0.28)]';

  const tycoonGridStyle: React.CSSProperties = {
    backgroundColor: '#050b10',
    backgroundImage:
      'linear-gradient(to right, rgba(0, 238, 255, 0.085) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 238, 255, 0.085) 1px, transparent 1px)',
    backgroundSize: '18px 18px',
  };

  return (
    <div
      className={`relative overflow-hidden border-2 px-3 py-2.5 ${
        floating ? 'rounded-[16px]' : 'alert-banner-enter mx-3 mt-2 rounded-[16px]'
      } ${borderAccent}`}
      style={tycoonGridStyle}
      role="status"
      aria-live="polite"
    >
      {/* Top cyan accent bar matching the Info Panel's header stripe */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] ${
          isIconic ? 'bg-[#38bdf8]' : isSafe ? 'bg-[#10f0a0]' : isFusion ? 'bg-[#e879f9]' : 'bg-[#00eeff]'
        }`}
        aria-hidden="true"
      />

      {/* Top Row: Heavy Italic Droid Name + Variant + Live Tag */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display truncate pr-1 text-[15px] font-black italic tracking-tight uppercase text-white drop-shadow-[0_2px_0_rgba(0,0,0,0.8)]">
            {droidId}
          </span>
          <VariantBadge variant={variant} kyberColor={kyberColor} />
        </div>
        <span className="inline-flex items-center gap-1 rounded bg-[#0b1f29] border border-[#00eeff]/50 px-1.5 py-0.5 font-mono-tabular text-[9px] font-extrabold uppercase tracking-wider text-[#7df9ff] shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-[#10f0a0] animate-pulse" />
          HUD
        </span>
      </div>

      {/* Main Verdict Action Bar — styled like the yellow WORK / SELL / CLOSE buttons */}
      {isIconic ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg border-2 border-[#0c4a6e] bg-gradient-to-b from-[#7dd3fc] to-[#0284c7] px-2.5 py-1.5 shadow-[0_3px_0_#082f49]">
          <Crown className="h-5 w-5 shrink-0 text-[#041e30]" strokeWidth={2.75} />
          <div className="min-w-0 leading-tight">
            <div className="font-display pr-1 text-[13px] font-black italic uppercase tracking-wide text-[#041e30]">
              ICONIC · NOT IN REBIRTHS
            </div>
            <div className="text-[10px] font-bold text-[#072a42]">
              Special Iconic class — never required for Rebirths or Fusions
            </div>
          </div>
        </div>
      ) : isProtected ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg border-2 border-slate-600 bg-gradient-to-b from-slate-200 to-slate-400 px-2.5 py-1.5 shadow-[0_3px_0_#1e293b]">
          <Lock className="h-4 w-4 shrink-0 text-slate-900" strokeWidth={2.75} />
          <div className="min-w-0 leading-tight">
            <div className="font-display pr-1 text-[12.5px] font-black italic uppercase tracking-wide text-slate-900">
              {verdict?.headline?.toUpperCase() || 'PROTECTED DROID'}
            </div>
            <div className="text-[10px] font-bold text-slate-800">
              {verdict?.detail || 'Protected by your Sell Advisor settings'}
            </div>
          </div>
        </div>
      ) : isSafe ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg border-2 border-[#053b27] bg-gradient-to-b from-[#34ffba] to-[#0fd18b] px-2.5 py-1.5 shadow-[0_3px_0_#064e36]">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#042419]" strokeWidth={2.75} />
          <div className="min-w-0 leading-tight">
            <div className="font-display pr-1 text-[13.5px] font-black italic uppercase tracking-wide text-[#042419]">
              {verdict?.headline?.toUpperCase() || 'SAFE TO SELL'}
            </div>
            <div className="text-[10px] font-bold text-[#053b27]">
              {verdict?.detail || 'Not needed for upcoming rebirth or fusion'}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2 space-y-1.5">
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border-2 px-2.5 py-1.5 ${
              isFusion
                ? 'border-[#4a0d5c] bg-gradient-to-b from-[#f0abfc] to-[#c026d3] shadow-[0_3px_0_#3b0764]'
                : 'border-[#5c4200] bg-gradient-to-b from-[#ffeb3b] to-[#f5b400] shadow-[0_3px_0_#593d00]'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {isFusion ? (
                <FlaskConical className="h-4 w-4 shrink-0 text-[#2e0249]" strokeWidth={2.75} />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#2b1d00]" strokeWidth={2.75} />
              )}
              <span
                className={`font-display truncate pr-1 text-[12.5px] font-black italic uppercase tracking-wide ${
                  isFusion ? 'text-[#240038]' : 'text-[#1c1300]'
                }`}
              >
                {isFusion
                  ? 'KEEP · FUSION'
                  : isCoveringUpgrade && coveredNeed
                  ? `UPGRADE FOR ${coveredNeed.droidIds.join(' / ')}`
                  : isCovering && coveredNeed
                  ? `COVERS ${coveredNeed.droidIds.join(' / ')}`
                  : 'KEEP · REBIRTH'}
              </span>
            </div>
            {isCoveringUpgrade && typeof verdict?.upgradeChipsNeeded === 'number' && (
              <span className="shrink-0 rounded bg-black/85 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-[#ffeb3b]">
                {formatChipCost(verdict.upgradeChipsNeeded)}
              </span>
            )}
          </div>

          {/* Next Needed + Max Needed Cut-Style Stat Boxes */}
          {nextNeed && (
            <div
              className={`grid gap-1.5 ${hasDistinctMax ? 'grid-cols-2' : 'grid-cols-1'}`}
            >
              <div className="rounded-lg border border-[#00eeff]/35 bg-[#07151f]/90 px-2.5 py-1.5">
                <div className="pr-1 text-[9px] font-extrabold italic uppercase tracking-wider text-[#6ee7f9]">
                  Next Needed
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1">
                  <span
                    className={`font-display pr-1 text-[12px] font-black italic uppercase ${getVariantTextClass(
                      nextNeed.tier,
                      nextNeed.colour
                    )}`}
                  >
                    {getVariantLabel(nextNeed.tier, nextNeed.colour)}
                  </span>
                  <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-white">
                    RB {nextNeed.rb}
                  </span>
                </div>
              </div>

              {hasDistinctMax && maxNeed && (
                <div className="rounded-lg border border-[#00eeff]/35 bg-[#07151f]/90 px-2.5 py-1.5">
                  <div className="pr-1 text-[9px] font-extrabold italic uppercase tracking-wider text-[#6ee7f9]">
                    Max Needed
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-1">
                    <span
                      className={`font-display pr-1 text-[12px] font-black italic uppercase ${getVariantTextClass(
                        maxNeed.tier,
                        maxNeed.colour
                      )}`}
                    >
                      {getVariantLabel(maxNeed.tier, maxNeed.colour)}
                    </span>
                    <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-white">
                      RB {maxNeed.rb}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Fusion Target Row */}
          {timeline.fusionNeed && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#e879f9]/45 bg-[#1b0826]/90 px-2.5 py-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 pr-1 font-extrabold italic uppercase text-[#f5d0fe] truncate">
                <Sparkles className="h-3 w-3 shrink-0" />
                Fuse → {timeline.fusionNeed.targetDroid}
              </span>
              <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono-tabular shrink-0 text-[10px] font-black text-white">
                <span
                  className={getVariantTextClass(
                    timeline.fusionNeed.tier,
                    timeline.fusionNeed.colour
                  )}
                >
                  {getVariantLabel(timeline.fusionNeed.tier, timeline.fusionNeed.colour)}
                </span>{' '}
                · RB {timeline.fusionNeed.rb}
              </span>
            </div>
          )}

          {!nextNeed && !timeline.fusionNeed && verdict?.detail && (
            <div className="text-[10.5px] font-semibold text-slate-200 px-0.5">{verdict.detail}</div>
          )}
        </div>
      )}

      {/* Read-only Friend Needs callout (never alters personal logging or verdicts) */}
      {friendMatches && friendMatches.length > 0 && (
        <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-sky-400/45 bg-sky-950/80 px-2.5 py-1 text-[10.5px]">
          <span className="truncate font-bold text-sky-200">
            Friend {friendMatches.map((m) => m.name).join(', ')} needs
            {friendMatches[0].viaShortcutFor ? ` (for ${friendMatches[0].viaShortcutFor})` : ''}
          </span>
          <span className="shrink-0 rounded bg-black/75 px-1.5 py-0.5 font-mono-tabular text-[9.5px] font-bold text-sky-100">
            {getVariantLabel(friendMatches[0].requiredTier)} · RB{' '}
            {friendMatches[0].firstNeededRb}
          </span>
        </div>
      )}
    </div>
  );
};
