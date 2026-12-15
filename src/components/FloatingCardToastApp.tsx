import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, CheckCircle2, MinusCircle, PlusCircle, Sparkles } from 'lucide-react';
import type { DroidNeedTimeline } from '../lib/sellAdvisor';
import type { SellVerdict, VariantId } from '../types/game';
import type { CardToastFlash, CardToastPayload } from '../types/global';
import { LiveCardToast } from './LiveCardToast';

const FLASH_STYLES: Record<CardToastFlash['kind'], { box: string; icon: React.ReactNode; title: string }> = {
  added: {
    box: 'border-sky-400/50 bg-[#071824] shadow-[0_10px_28px_rgba(56,189,248,0.22)]',
    icon: <PlusCircle className="h-4 w-4 shrink-0 text-sky-300" />,
    title: 'text-sky-100',
  },
  removed: {
    box: 'border-emerald-400/50 bg-[#071c16] shadow-[0_10px_28px_rgba(16,185,129,0.22)]',
    icon: <MinusCircle className="h-4 w-4 shrink-0 text-emerald-300" />,
    title: 'text-emerald-100',
  },
  upgraded: {
    box: 'border-fuchsia-400/50 bg-[#170c24] shadow-[0_10px_28px_rgba(192,38,211,0.22)]',
    icon: <ArrowUpCircle className="h-4 w-4 shrink-0 text-fuchsia-300" />,
    title: 'text-fuchsia-100',
  },
  rebirth_ready: {
    box: 'border-amber-400/60 bg-[#1f1606] shadow-[0_10px_30px_rgba(245,158,11,0.28)]',
    icon: <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />,
    title: 'text-amber-100',
  },
};

export const FloatingCardToastApp: React.FC = () => {
  const [payload, setPayload] = useState<CardToastPayload | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const off = window.droidHud?.onCardToastData?.((next) => {
      setPayload(next);
    });
    return () => {
      off?.();
    };
  }, []);

  useEffect(() => {
    if (!payload || (!payload.card && !payload.flash) || !containerRef.current) return;
    const el = containerRef.current;
    const reportHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        void window.droidHud?.resizeCardToast?.(h, payload.monitorIndex ?? -1);
      }
    };
    reportHeight();
    const ro = new ResizeObserver(reportHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [payload]);

  if (!payload || (!payload.card && !payload.flash)) return null;

  const flashStyle = payload.flash ? FLASH_STYLES[payload.flash.kind] : null;

  return (
    <div ref={containerRef} className="flex w-full flex-col gap-1.5 select-none">
      {payload.card && (
        <LiveCardToast
          droidId={payload.card.droidId}
          variant={payload.card.variant as VariantId}
          verdict={(payload.card.verdict ?? null) as SellVerdict | null}
          timeline={payload.card.timeline as DroidNeedTimeline}
          floating
        />
      )}
      {payload.flash && flashStyle && (
        <div
          className={`flex items-center gap-2 rounded-[14px] border px-3 py-2 ${flashStyle.box}`}
          role="status"
          aria-live="polite"
        >
          {flashStyle.icon ?? <CheckCircle2 className="h-4 w-4 shrink-0 text-slate-300" />}
          <div className="min-w-0 leading-tight">
            <div className={`font-display truncate text-[12px] font-bold ${flashStyle.title}`}>
              {payload.flash.title}
            </div>
            {payload.flash.subtitle && (
              <div className="truncate text-[10.5px] text-slate-300/90">
                {payload.flash.subtitle}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
