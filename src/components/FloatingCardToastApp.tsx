import React, { useEffect, useRef, useState } from 'react';
import type { DroidNeedTimeline } from '../lib/sellAdvisor';
import type { SellVerdict, VariantId } from '../types/game';
import type { CardToastPayload } from '../types/global';
import { LiveCardToast } from './LiveCardToast';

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
    if (!payload || !containerRef.current) return;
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

  if (!payload) return null;

  return (
    <div ref={containerRef} className="w-full select-none">
      <LiveCardToast
        droidId={payload.droidId}
        variant={payload.variant as VariantId}
        verdict={(payload.verdict ?? null) as SellVerdict | null}
        timeline={payload.timeline as DroidNeedTimeline}
        floating
      />
    </div>
  );
};
