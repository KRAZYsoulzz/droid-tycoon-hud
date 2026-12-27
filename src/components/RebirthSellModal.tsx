import React, { useEffect, useRef } from 'react';
import { CheckCircle2, Sparkles, Trash2, X } from 'lucide-react';
import { formatCompactNumber } from '../data';
import type { NewlySellableDroid } from '../lib/sellAdvisor';
import { VariantBadge } from './Badges';

export interface RebirthSellNotice {
  prevRb: number;
  nextRb: number;
  items: NewlySellableDroid[];
}

interface RebirthSellModalProps {
  notice: RebirthSellNotice;
  onSellAll: (uids: string[]) => void;
  onDismiss: () => void;
}

export const RebirthSellModal: React.FC<RebirthSellModalProps> = ({
  notice,
  onSellAll,
  onDismiss,
}) => {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const pausedRef = useRef(false);

  // Auto-dismiss 5s after RB unless the user hovers over the popup
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!pausedRef.current) onDismissRef.current();
    }, 5000);
    return () => window.clearInterval(id);
  }, [notice.prevRb, notice.nextRb, notice.items.length]);

  const totalCredits = notice.items.reduce((sum, i) => sum + (i.estimatedCredits || 0), 0);
  const totalChips = notice.items.reduce((sum, i) => sum + (i.estimatedChips || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Newly Safe to Sell after Rebirth"
    >
      <div
        onMouseEnter={() => {
          pausedRef.current = true;
        }}
        onMouseLeave={() => {
          pausedRef.current = false;
        }}
        className="w-full max-w-[340px] overflow-hidden rounded-2xl border-2 border-[#10f0a0]/85 text-slate-100 shadow-[0_0_28px_rgba(16,240,160,0.28)]"
        style={{
          backgroundColor: '#050b10',
          backgroundImage:
            'linear-gradient(to right, rgba(16, 240, 160, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(16, 240, 160, 0.06) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>
                RB {notice.prevRb} → RB {notice.nextRb} Complete
              </span>
            </div>
            <h2 className="font-display mt-0.5 text-[15px] font-black italic uppercase tracking-tight text-white">
              Safe to Sell Now ({notice.items.length})
            </h2>
            {(totalCredits > 0 || totalChips > 0) && (
              <div className="mt-0.5 font-mono-tabular text-[10.5px] font-semibold text-emerald-200/85">
                {totalCredits > 0 ? `~${formatCompactNumber(totalCredits)} cr` : ''}
                {totalCredits > 0 && totalChips > 0 ? ' · ' : ''}
                {totalChips > 0 ? `~${formatCompactNumber(totalChips)} chips` : ''}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close popup"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Newly Sellable Droid List */}
        <div className="hud-scroll max-h-[220px] space-y-1.5 overflow-y-auto px-3 py-2.5">
          {notice.items.map((item) => (
            <div
              key={item.uid}
              className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.08] px-2.5 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10f0a0]" />
                <span className="font-display truncate text-[12px] font-bold text-white">
                  {item.droidId}
                </span>
                <VariantBadge variant={item.variant} kyberColor={item.kyberColor} />
              </div>
              <div className="shrink-0 text-right font-mono-tabular text-[10px] font-semibold text-emerald-200">
                {item.estimatedCredits > 0
                  ? `~${formatCompactNumber(item.estimatedCredits)} cr`
                  : item.estimatedChips > 0
                  ? `~${formatCompactNumber(item.estimatedChips)} ch`
                  : 'Sell'}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] px-3 py-2.5">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg border border-white/[0.14] bg-white/[0.05] px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors hover:bg-white/[0.12]"
          >
            Got it
          </button>
          <button
            type="button"
            onClick={() => {
              onSellAll(notice.items.map((i) => i.uid));
              onDismiss();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/40 bg-emerald-500/20 px-3 py-1.5 text-[11px] font-bold text-emerald-100 transition-colors hover:bg-emerald-500/30"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear {notice.items.length} from Log</span>
          </button>
        </div>
      </div>
    </div>
  );
};
