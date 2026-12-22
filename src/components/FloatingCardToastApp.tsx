import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, CheckCircle2, MinusCircle, PlusCircle, Sparkles } from 'lucide-react';
import type { DroidNeedTimeline } from '../lib/sellAdvisor';
import type { FriendDroidMatch, KyberColor, SellVerdict, VariantId } from '../types/game';
import type { CardToastFlash, CardToastPayload } from '../types/global';
import { LiveCardToast } from './LiveCardToast';

const TYCOON_GRID_STYLE: React.CSSProperties = {
  backgroundColor: '#050b10',
  backgroundImage:
    'linear-gradient(to right, rgba(0, 238, 255, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 238, 255, 0.08) 1px, transparent 1px)',
  backgroundSize: '18px 18px',
};

const FLASH_STYLES: Record<CardToastFlash['kind'], { box: string; icon: React.ReactNode; title: string }> = {
  added: {
    box: 'border-[#00eeff] shadow-[0_0_18px_rgba(0,238,255,0.22)]',
    icon: <PlusCircle className="h-4 w-4 shrink-0 text-[#00eeff]" strokeWidth={2.5} />,
    title: 'text-white',
  },
  removed: {
    box: 'border-[#10f0a0] shadow-[0_0_18px_rgba(16,240,160,0.22)]',
    icon: <MinusCircle className="h-4 w-4 shrink-0 text-[#10f0a0]" strokeWidth={2.5} />,
    title: 'text-[#a7f3d0]',
  },
  upgraded: {
    box: 'border-[#e879f9] shadow-[0_0_18px_rgba(232,121,249,0.22)]',
    icon: <ArrowUpCircle className="h-4 w-4 shrink-0 text-[#f0abfc]" strokeWidth={2.5} />,
    title: 'text-[#fae8ff]',
  },
  rebirth_ready: {
    box: 'border-[#ffeb3b] shadow-[0_0_20px_rgba(255,235,59,0.3)]',
    icon: <Sparkles className="h-4 w-4 shrink-0 text-[#ffeb3b]" strokeWidth={2.5} />,
    title: 'text-[#fef08a]',
  },
};

export const FloatingCardToastApp: React.FC = () => {
  const [payload, setPayload] = useState<CardToastPayload | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const off = window.droidHud?.onCardToastData?.((next) => {
      setPayload(next);
    });
    void window.droidHud?.markToastReady?.()?.then((pending) => {
      if (pending) setPayload(pending);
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
          kyberColor={payload.card.kyberColor as KyberColor | undefined}
          verdict={(payload.card.verdict ?? null) as SellVerdict | null}
          timeline={payload.card.timeline as DroidNeedTimeline}
          friendMatches={payload.card.friendMatches as FriendDroidMatch[] | undefined}
          isIconic={Boolean(payload.card.isIconic)}
          floating
        />
      )}
      {payload.flash && flashStyle && (
        <div
          className={`flex items-center gap-2 rounded-[14px] border-2 px-3 py-2 ${flashStyle.box}`}
          style={TYCOON_GRID_STYLE}
          role="status"
          aria-live="polite"
        >
          {flashStyle.icon ?? <CheckCircle2 className="h-4 w-4 shrink-0 text-slate-300" />}
          <div className="min-w-0 leading-tight">
            <div className={`font-display truncate pr-1 text-[12px] font-black italic uppercase tracking-wide ${flashStyle.title}`}>
              {payload.flash.title}
            </div>
            {payload.flash.subtitle && (
              <div className="truncate text-[10.5px] font-semibold text-slate-200/90">
                {payload.flash.subtitle}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
