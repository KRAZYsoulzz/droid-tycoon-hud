import React from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { GAME_DATA, RARITY_STYLES, VARIANT_STYLES } from '../data';
import type { UndoableNotice } from '../types/game';

interface ActionAlertBannerProps {
  notice: UndoableNotice;
  onUndo: () => void;
  onDismiss: () => void;
  compact?: boolean;
}

const KIND_THEMES: Record<
  UndoableNotice['kind'],
  {
    surface: string;
    iconBox: string;
    kicker: string;
    bar: string;
    defaultLabel: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  added: {
    surface: 'border-emerald-400/40 bg-emerald-500/[0.13]',
    iconBox: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35',
    kicker: 'text-emerald-300',
    bar: 'bg-emerald-400',
    defaultLabel: 'Added to Base',
    Icon: CheckCircle2,
  },
  upgraded: {
    surface: 'border-amber-400/40 bg-amber-500/[0.13]',
    iconBox: 'bg-amber-500/20 text-amber-300 border-amber-400/35',
    kicker: 'text-amber-300',
    bar: 'bg-amber-400',
    defaultLabel: 'Tier Upgraded',
    Icon: ArrowUpCircle,
  },
  removed: {
    surface: 'border-rose-400/40 bg-rose-500/[0.13]',
    iconBox: 'bg-rose-500/20 text-rose-300 border-rose-400/35',
    kicker: 'text-rose-300',
    bar: 'bg-rose-400',
    defaultLabel: 'Removed from Base',
    Icon: Trash2,
  },
  removed_bulk: {
    surface: 'border-rose-400/40 bg-rose-500/[0.13]',
    iconBox: 'bg-rose-500/20 text-rose-300 border-rose-400/35',
    kicker: 'text-rose-300',
    bar: 'bg-rose-400',
    defaultLabel: 'Base Updated',
    Icon: Trash2,
  },
  rebirth: {
    surface: 'border-violet-400/40 bg-violet-500/[0.14]',
    iconBox: 'bg-violet-500/20 text-violet-300 border-violet-400/35',
    kicker: 'text-violet-300',
    bar: 'bg-violet-400',
    defaultLabel: 'Rebirth Complete',
    Icon: Sparkles,
  },
};

export const ActionAlertBanner: React.FC<ActionAlertBannerProps> = ({
  notice,
  onUndo,
  onDismiss,
  compact = false,
}) => {
  const theme = KIND_THEMES[notice.kind];
  const Icon = theme.Icon;
  const actionLabel = notice.titleLabel || theme.defaultLabel;
  const droidMeta = notice.droidId ? GAME_DATA.droids[notice.droidId] : null;
  const variantStyle = notice.variant ? VARIANT_STYLES[notice.variant] : null;
  const prevVariantStyle = notice.prevVariant ? VARIANT_STYLES[notice.prevVariant] : null;
  const sourceLabel = notice.source === 'scan' ? 'Auto-Scan' : notice.source === 'manual' ? 'Manual' : null;

  return (
    <div
      key={notice.id}
      role="status"
      aria-live="polite"
      className={`alert-banner-enter relative overflow-hidden border-b ${theme.surface} ${
        compact ? 'px-3.5 py-2.5' : 'px-5 py-3.5'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex shrink-0 items-center justify-center rounded-xl border ${theme.iconBox} ${
              compact ? 'h-8 w-8' : 'h-10 w-10'
            }`}
          >
            <Icon className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold leading-tight">
              <span className={theme.kicker}>{actionLabel}</span>
              {sourceLabel && (
                <>
                  <span className="text-zinc-500" aria-hidden="true">·</span>
                  <span className="text-zinc-400">{sourceLabel}</span>
                </>
              )}
              {droidMeta && (
                <>
                  <span className="text-zinc-500" aria-hidden="true">·</span>
                  <span className={RARITY_STYLES[droidMeta.rarity].text}>
                    {RARITY_STYLES[droidMeta.rarity].label}
                  </span>
                </>
              )}
            </div>

            <div
              className={`font-display mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-bold text-white ${
                compact ? 'text-[13px] leading-snug' : 'text-[15px] leading-snug'
              }`}
            >
              {notice.droidId && prevVariantStyle && variantStyle ? (
                <>
                  <span className="truncate">{notice.droidId}</span>
                  <span className="text-zinc-500 font-normal" aria-hidden="true">·</span>
                  <span className={prevVariantStyle.text}>{prevVariantStyle.label}</span>
                  <span className="text-zinc-400 font-normal" aria-hidden="true">→</span>
                  <span className={variantStyle.text}>{variantStyle.label}</span>
                </>
              ) : notice.droidId && variantStyle ? (
                <>
                  <span className="truncate">{notice.droidId}</span>
                  <span className="text-zinc-500 font-normal" aria-hidden="true">·</span>
                  <span className={variantStyle.text}>{variantStyle.label}</span>
                </>
              ) : (
                <span className="truncate">{notice.message}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onUndo}
            className={`inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.08] font-bold text-white whitespace-nowrap transition-colors hover:bg-white/[0.16] ${
              compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
            }`}
          >
            <Undo2 className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
            Undo
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss alert"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          </button>
        </div>
      </div>

      {/* Subtle 2px bottom auto-dismiss indicator */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.06]">
        <div className={`alert-banner-drain h-full w-full ${theme.bar} opacity-75`} />
      </div>
    </div>
  );
};
