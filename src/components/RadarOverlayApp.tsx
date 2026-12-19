import React, { useEffect, useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { RadarPin } from '../types/global';

export const RadarOverlayApp: React.FC = () => {
  const [pins, setPins] = useState<RadarPin[]>([]);

  useEffect(() => {
    const off = window.droidHud?.onRadarPins?.((next) => {
      setPins(Array.isArray(next) ? next : []);
    });
    return () => {
      off?.();
    };
  }, []);

  if (pins.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 h-screen w-screen overflow-hidden bg-transparent select-none">
      {pins.map((pin) => {
        const leftPct = Math.max(4, Math.min(96, pin.nx * 100));
        const topPct = Math.max(6, Math.min(92, pin.ny * 100));
        const boxW = Math.max(64, Math.min(260, pin.nw * window.innerWidth * 1.35));
        const boxH = Math.max(32, Math.min(180, pin.nh * window.innerHeight * 2.4));

        return (
          <div
            key={pin.id}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              transform: 'translate(-50%, -100%)',
            }}
            className="absolute flex flex-col items-center will-change-transform"
          >
            {/* Floating Needed Tag pinned right above the card */}
            <div
              className={`mb-1.5 flex items-center gap-1.5 rounded-lg border-2 px-2 py-1 shadow-[0_0_20px_rgba(0,238,255,0.45)] ${
                pin.isShortcut
                  ? 'border-[#e879f9] bg-[#12071c]/90 text-[#fae8ff]'
                  : 'border-[#00eeff] bg-[#04121b]/90 text-white'
              }`}
            >
              <Crosshair
                className={`h-3.5 w-3.5 shrink-0 ${
                  pin.isShortcut ? 'text-[#f0abfc]' : 'text-[#00eeff]'
                }`}
                strokeWidth={2.5}
              />
              <div className="leading-none whitespace-nowrap">
                <div className="font-display text-[11px] font-black italic uppercase tracking-wide">
                  {pin.droidId} · {pin.label}
                </div>
                {pin.subtitle && (
                  <div className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-sky-200/90">
                    {pin.subtitle}
                  </div>
                )}
              </div>
            </div>

            {/* Subtle target reticle around the detected card name */}
            <div
              style={{ width: `${boxW}px`, height: `${boxH}px` }}
              className={`rounded-md border-2 ${
                pin.isShortcut
                  ? 'border-[#e879f9]/80 shadow-[inset_0_0_12px_rgba(232,121,249,0.22)]'
                  : 'border-[#00eeff]/85 shadow-[inset_0_0_12px_rgba(0,238,255,0.25)]'
              }`}
            />
          </div>
        );
      })}
    </div>
  );
};
