import React from 'react';
import {
  ArrowLeftRight,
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
    surface: 'glass-tile-emerald',
    iconBox: 'bg-emerald-400/20 text-emerald-200 border-emerald-300/35',
    kicker: 'text-emerald-200',
    bar: 'bg-emerald-300',
    defaultLabel: 'Added to Base',
    Icon: CheckCircle2,
  },
  upgraded: {
    surface: 'glass-tile-ice',
    iconBox: 'bg-sky-400/20 text-sky-200 border-sky-300/40',
    kicker: 'text-sky-200',
    bar: 'bg-sky-300',
    defaultLabel: 'Tier Upgraded',
    Icon: ArrowUpCircle,
  },
  removed: {
    surface: 'glass-tile-rose',
    iconBox: 'bg-rose-400/20 text-rose-200 border-rose-300/35',
    kicker: 'text-rose-200',
    bar: 'bg-rose-300',
    defaultLabel: 'Removed from Base',
    Icon: Trash2,
  },
  removed_bulk: {
    surface: 'glass-tile-rose',
    iconBox: 'bg-rose-400/20 text-rose-200 border-rose-300/35',
    kicker: 'text-rose-200',
    bar: 'bg-rose-300',
    defaultLabel: 'Base Updated',
    Icon: Trash2,
  },
  rebirth: {
    surface: 'glass-tile-violet',
    iconBox: 'bg-violet-400/20 text-violet-200 border-violet-300/35',
    kicker: 'text-violet-200',
    bar: 'bg-violet-300',
    defaultLabel: 'Rebirth Complete',
    Icon: Sparkles,
  },
  fusion: {
    surface: 'glass-tile-violet',
    iconBox: 'bg-violet-400/20 text-violet-200 border-violet-300/35',
    kicker: 'text-violet-200',
    bar: 'bg-violet-300',
    defaultLabel: 'Fusion Complete',
    Icon: Sparkles,
  },
  trade: {
    surface: 'glass-tile-ice',
    iconBox: 'bg-sky-400/20 text-sky-200 border-sky-300/40',
    kicker: 'text-sky-200',
    bar: 'bg-sky-300',
    defaultLabel: 'Trade Complete',
    Icon: ArrowLeftRight,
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
    <div className={compact ? 'px-3.5 pt-2.5' : 'px-5 pt-3'}>
      <div
        key={notice.id}
        role="status"
        aria-live="polite"
        className={`alert-banner-enter relative overflow-hidden rounded-xl backdrop-blur-md ${theme.surface} ${
          compact ? 'px-3 py-2.5' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex shrink-0 items-center justify-center rounded-lg border shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] ${theme.iconBox} ${
                compact ? 'h-8 w-8' : 'h-9 w-9'
              }`}
            >
              <Icon className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold leading-tight">
                <span className={theme.kicker}>{actionLabel}</span>
                {sourceLabel && (
                  <>
                    <span className="text-white/35" aria-hidden="true">·</span>
                    <span className="text-slate-300/80">{sourceLabel}</span>
                  </>
                )}
                {droidMeta && (
                  <>
                    <span className="text-white/35" aria-hidden="true">·</span>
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
                {notice.kind === 'fusion' || notice.kind === 'trade' ? (
                  <span className="truncate">{notice.message}</span>
                ) : notice.droidId && prevVariantStyle && variantStyle ? (
                  <>
                    <span className="truncate">{notice.droidId}</span>
                    <span className="text-white/40 font-normal" aria-hidden="true">·</span>
                    <span className={prevVariantStyle.text}>{prevVariantStyle.label}</span>
                    <span className="text-white/55 font-normal" aria-hidden="true">→</span>
                    <span className={variantStyle.text}>{variantStyle.label}</span>
                  </>
                ) : notice.droidId && variantStyle ? (
                  <>
                    <span className="truncate">{notice.droidId}</span>
                    <span className="text-white/40 font-normal" aria-hidden="true">·</span>
                    <span className={variantStyle.text}>{variantStyle.label}</span>
                  </>
                ) : (
                  <span className="truncate">{notice.message}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onUndo}
              className={`inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/[0.12] font-semibold text-white whitespace-nowrap shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] transition-colors hover:bg-white/[0.22] ${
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
              className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              <X className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            </button>
          </div>
        </div>

        {/* Subtle 2px bottom auto-dismiss indicator */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.08]">
          <div className={`alert-banner-drain h-full w-full ${theme.bar} opacity-80`} />
        </div>
      </div>
    </div>
  );
};
