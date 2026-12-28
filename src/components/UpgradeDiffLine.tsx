import React from 'react';
import {
  VARIANT_RANK,
  formatChipCost,
  getVariantLabel,
  getVariantTextClass,
} from '../data';
import type { OwnedDroid, SellVerdict } from '../types/game';

export function needsHigherVariant(
  item: Pick<OwnedDroid, 'variant'>,
  verdict?: SellVerdict | null
): boolean {
  return Boolean(
    verdict?.targetVariant &&
      ((VARIANT_RANK[verdict.targetVariant] ?? 1) > (VARIANT_RANK[item.variant] ?? 1) ||
        (verdict.kind === 'KEEP_UPGRADE' &&
          verdict.targetVariant === 'KYBER' &&
          Boolean(verdict.targetKyberColor)))
  );
}

export interface UpgradeDiffLineProps {
  item: Pick<OwnedDroid, 'variant' | 'kyberColor'>;
  verdict?: SellVerdict | null;
  layout: 'compact' | 'table' | 'card';
}

export const UpgradeDiffLine: React.FC<UpgradeDiffLineProps> = ({
  item,
  verdict,
  layout,
}) => {
  if (!needsHigherVariant(item, verdict) || !verdict?.targetVariant) {
    return null;
  }

  const wrapperClass =
    layout === 'card'
      ? 'flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]'
      : 'mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]';
  const labelClass = layout === 'compact' ? 'text-slate-500' : 'text-slate-400';
  const chipClass = layout === 'card' ? 'text-sky-200' : 'text-sky-300';

  return (
    <div className={wrapperClass}>
      <span className={labelClass}>Have</span>
      <span className={`font-semibold ${getVariantTextClass(item.variant, item.kyberColor)}`}>
        {getVariantLabel(item.variant, item.kyberColor)}
      </span>
      <span className="text-slate-500" aria-hidden="true">→</span>
      <span className={labelClass}>Need</span>
      <span
        className={`font-semibold ${getVariantTextClass(
          verdict.targetVariant,
          verdict.targetKyberColor
        )}`}
      >
        {getVariantLabel(verdict.targetVariant, verdict.targetKyberColor)}
      </span>
      {typeof verdict.upgradeChipsNeeded === 'number' && (
        <>
          <span className="text-white/25" aria-hidden="true">·</span>
          <span
            className={`font-mono-tabular font-semibold ${chipClass}`}
            title={`${verdict.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
          >
            {formatChipCost(verdict.upgradeChipsNeeded)}
          </span>
        </>
      )}
    </div>
  );
};
