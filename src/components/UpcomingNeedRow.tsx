import React from 'react';
import { ArrowUp, ChevronDown, Plus } from 'lucide-react';
import {
  GAME_DATA,
  KYBER_COLOR_RANK,
  VARIANT_RANK,
  formatChipCost,
  getVariantLabel,
  getVariantTextClass,
} from '../data';
import type { UpcomingNeed, VariantId } from '../types/game';
import { RarityBadge, VariantBadge } from './Badges';

export interface UpcomingNeedRowProps {
  need: UpcomingNeed;
  density: 'compact' | 'deck';
  onFulfillRebirthReq: (
    droidId: string,
    requiredTier: VariantId,
    requiredColour?: string | null
  ) => void;
  onOpenTierPicker?: (
    anchorEl: HTMLElement,
    droidId: string,
    requiredTier: VariantId
  ) => void;
}

export const UpcomingNeedRow: React.FC<UpcomingNeedRowProps> = ({
  need,
  density,
  onFulfillRebirthReq,
  onOpenTierPicker,
}) => {
  const isDeck = density === 'deck';
  const meta = GAME_DATA.droids[need.droidId];
  const isUpgradeNeed = need.status === 'NEEDS_UPGRADE' && Boolean(need.bestOwnedVariant);
  const primaryDroidId =
    isUpgradeNeed && need.bestOwnedDroidId ? need.bestOwnedDroidId : need.droidId;
  const isPrimaryFusion = Boolean(
    isUpgradeNeed && need.bestOwnedDroidId && need.bestOwnedDroidId !== need.droidId
  );
  const secondaryOptions =
    isUpgradeNeed && need.upgradeOptions ? need.upgradeOptions.slice(1) : [];

  const fusionLabel = isDeck ? 'Fuse' : 'Fuse to';
  const nextRank =
    (VARIANT_RANK[need.nextRequiredVariant] ?? 0) * 10 +
    (need.nextRequiredColour ? (KYBER_COLOR_RANK[need.nextRequiredColour] ?? 0) : 0);
  const maxRank =
    (VARIANT_RANK[need.maxRequiredVariant] ?? 0) * 10 +
    (need.maxRequiredColour ? (KYBER_COLOR_RANK[need.maxRequiredColour] ?? 0) : 0);
  const hasHigherMax = maxRank > nextRank;
  const maxLabel = getVariantLabel(need.maxRequiredVariant, need.maxRequiredColour);
  const maxTextClass = getVariantTextClass(need.maxRequiredVariant, need.maxRequiredColour);

  return (
    <div
      onContextMenu={
        onOpenTierPicker
          ? (e) => {
              e.preventDefault();
              onOpenTierPicker(e.currentTarget, need.droidId, need.nextRequiredVariant);
            }
          : undefined
      }
      className={
        isDeck
          ? 'px-4 py-2.5 transition-colors hover:bg-white/[0.035]'
          : 'py-1.5 transition-colors hover:bg-white/[0.03] rounded-lg px-1'
      }
    >
      <div className={`flex items-center justify-between ${isDeck ? 'gap-2.5' : 'gap-2'}`}>
        <div className={isDeck ? 'min-w-0 flex-1 space-y-1' : 'min-w-0 flex-1'}>
          <div className={isDeck ? 'flex items-center gap-2' : 'flex items-center gap-1.5 leading-tight'}>
            <span
              className={`font-display truncate font-bold text-white ${
                isDeck ? 'text-[13px]' : 'text-[12px]'
              }`}
            >
              {need.droidId}
            </span>
            {meta && <RarityBadge rarity={meta.rarity} compact={isDeck} />}
            <span
              className={`font-mono-tabular font-semibold text-sky-300 ${
                isDeck ? 'text-[11px]' : 'text-[10.5px]'
              }`}
            >
              RB {need.firstNeededRb}
            </span>
          </div>

          {isUpgradeNeed && need.bestOwnedVariant ? (
            isDeck ? (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
                {isPrimaryFusion && (
                  <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-300">
                    Via {need.bestOwnedDroidId}
                  </span>
                )}
                <span className="text-slate-400">Have</span>
                <VariantBadge
                  variant={need.bestOwnedVariant}
                  kyberColor={need.bestOwnedKyberColor}
                  compact
                />
                <span className="text-slate-500" aria-hidden="true">→</span>
                <span className="text-slate-400">Need</span>
                <VariantBadge
                  variant={need.nextRequiredVariant}
                  kyberColor={need.nextRequiredColour}
                  compact
                />
                {typeof need.upgradeChipsNeeded === 'number' && (
                  <>
                    <span className="text-white/25" aria-hidden="true">·</span>
                    <span
                      className="font-mono-tabular font-semibold text-sky-300"
                      title={`${need.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                    >
                      {formatChipCost(need.upgradeChipsNeeded)}
                    </span>
                  </>
                )}
                {hasHigherMax && (
                  <>
                    <span className="text-white/25" aria-hidden="true">·</span>
                    <span className="text-slate-400">Max:</span>
                    <span className={`font-semibold ${maxTextClass}`}>{maxLabel}</span>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[10.5px] leading-tight">
                {isPrimaryFusion && (
                  <span className="rounded bg-fuchsia-500/20 px-1 py-0 text-[9.5px] font-semibold text-fuchsia-300">
                    Via {need.bestOwnedDroidId}
                  </span>
                )}
                <span
                  className={`font-semibold ${getVariantTextClass(
                    need.bestOwnedVariant,
                    need.bestOwnedKyberColor
                  )}`}
                >
                  {getVariantLabel(need.bestOwnedVariant, need.bestOwnedKyberColor)}
                </span>
                <span className="text-slate-500" aria-hidden="true">→</span>
                <span
                  className={`font-semibold ${getVariantTextClass(
                    need.nextRequiredVariant,
                    need.nextRequiredColour
                  )}`}
                >
                  {getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour)}
                </span>
                {typeof need.upgradeChipsNeeded === 'number' && (
                  <>
                    <span className="text-white/25" aria-hidden="true">·</span>
                    <span
                      className="font-mono-tabular font-semibold text-sky-300"
                      title={`${need.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                    >
                      {formatChipCost(need.upgradeChipsNeeded)}
                    </span>
                  </>
                )}
                {hasHigherMax && (
                  <>
                    <span className="text-white/25" aria-hidden="true">·</span>
                    <span className={`font-semibold ${maxTextClass}`} title={`Max needed in target scope: ${maxLabel}`}>
                      Max: {maxLabel}
                    </span>
                  </>
                )}
              </div>
            )
          ) : (
            <>
              {hasHigherMax && (
                <div className={`${isDeck ? '' : 'mt-0.5 '}text-[10px] leading-tight text-slate-400`}>
                  Max:{' '}
                  <span className={`font-semibold ${maxTextClass}`}>{maxLabel}</span>
                </div>
              )}
              {need.forFusionOf.length > 0 && (
                <div
                  className={`${isDeck ? '' : 'mt-0.5 '}truncate text-[11px] text-fuchsia-300`}
                >
                  {fusionLabel} {need.forFusionOf.join(', ')}
                </div>
              )}
            </>
          )}

          {isUpgradeNeed && need.forFusionOf.length > 0 && (
            <div
              className={`${isDeck ? '' : 'mt-0.5 '}truncate text-[11px] text-fuchsia-300`}
            >
              {fusionLabel} {need.forFusionOf.join(', ')}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isUpgradeNeed && (
            <VariantBadge
              variant={need.nextRequiredVariant}
              kyberColor={need.nextRequiredColour}
              compact={isDeck}
            />
          )}
          <button
            type="button"
            onClick={() =>
              onFulfillRebirthReq(
                primaryDroidId,
                need.nextRequiredVariant,
                need.nextRequiredColour
              )
            }
            title={
              isUpgradeNeed && need.bestOwnedVariant
                ? `${isPrimaryFusion ? `Upgrade ${need.bestOwnedDroidId}: ` : 'Upgrade '}${getVariantLabel(need.bestOwnedVariant, need.bestOwnedKyberColor)} → ${getVariantLabel(need.nextRequiredVariant, need.nextRequiredColour)}${
                    typeof need.upgradeChipsNeeded === 'number'
                      ? ` (${need.upgradeChipsNeeded.toLocaleString()} chips)`
                      : ''
                  }`
                : 'Mark owned'
            }
            className={`rounded-lg border p-1.5 transition-colors ${
              isUpgradeNeed
                ? 'border-sky-300/40 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
                : 'border-white/[0.12] bg-white/[0.05] text-slate-300 hover:border-sky-300/50 hover:text-sky-200'
            }`}
          >
            {need.status === 'NEEDS_UPGRADE' ? (
              <ArrowUp className="h-3.5 w-3.5" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
          </button>
          {isDeck && onOpenTierPicker && (
            <button
              type="button"
              title="Choose owned tier"
              aria-label={`Choose owned tier for ${need.droidId}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenTierPicker(e.currentTarget, need.droidId, need.nextRequiredVariant);
              }}
              className="rounded-lg border border-white/[0.12] bg-white/[0.04] p-1.5 text-slate-400 hover:border-sky-300/45 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {secondaryOptions.length > 0 && (
        <div
          className={`mt-1.5 ${
            isDeck ? 'ml-3' : 'ml-2.5'
          } border-l-2 border-white/[0.14] pl-2.5 space-y-1`}
        >
          {secondaryOptions.map((opt) => (
            <div
              key={opt.ownedUid}
              className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400"
            >
              <div className="flex flex-wrap items-center gap-1 min-w-0">
                <span className="text-slate-500">or</span>
                <span className="font-semibold text-slate-300">
                  {opt.isFusion ? `Via ${opt.droidId}` : opt.droidId}
                </span>
                <VariantBadge
                  variant={opt.currentVariant}
                  kyberColor={opt.currentKyberColor}
                  compact={isDeck}
                />
                <span className="text-slate-500" aria-hidden="true">→</span>
                <VariantBadge
                  variant={opt.targetVariant}
                  kyberColor={opt.targetKyberColor}
                  compact={isDeck}
                />
                {typeof opt.upgradeChipsNeeded === 'number' && (
                  <span className="font-mono-tabular text-slate-300">
                    · {formatChipCost(opt.upgradeChipsNeeded)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  onFulfillRebirthReq(opt.droidId, opt.targetVariant, opt.targetKyberColor)
                }
                title={`Upgrade ${opt.droidId}: ${getVariantLabel(opt.currentVariant, opt.currentKyberColor)} → ${getVariantLabel(opt.targetVariant, opt.targetKyberColor)}`}
                className="shrink-0 rounded border border-white/[0.12] bg-white/[0.04] p-1 text-slate-300 hover:border-sky-300/40 hover:text-sky-200 transition-colors"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
