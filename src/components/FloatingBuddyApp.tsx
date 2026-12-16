import React, { useEffect, useState } from 'react';
import { Check, Copy, Users, X } from 'lucide-react';
import { GAME_DATA, VARIANT_STYLES } from '../data';
import type { BuddyWindowPayload } from '../types/global';
import { RarityBadge } from './Badges';

export const FloatingBuddyApp: React.FC = () => {
  const [payload, setPayload] = useState<BuddyWindowPayload | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    const off = window.droidHud?.onBuddyData?.((next) => {
      setPayload(next);
    });
    void window.droidHud?.markBuddyReady?.()?.then((pending) => {
      if (pending) setPayload(pending);
    });
    return () => {
      off?.();
    };
  }, []);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!window.droidHud?.resizeBuddyWindow) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.screenX;
    const startY = e.screenY;
    const startW = window.innerWidth;
    const startH = window.innerHeight;
    let rafId = 0;
    let lastW = startW;
    let lastH = startH;

    const onMove = (ev: PointerEvent) => {
      lastW = Math.max(250, Math.min(720, Math.round(startW + (ev.screenX - startX))));
      lastH = Math.max(220, Math.round(startH + (ev.screenY - startY)));
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          void window.droidHud?.resizeBuddyWindow?.(lastW, lastH, false);
        });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      void window.droidHud?.resizeBuddyWindow?.(lastW, lastH, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const friends = payload?.friends ?? [];
  const friendProfiles = payload?.friendProfiles ?? {};
  const syncStatus = payload?.syncStatus ?? 'idle';

  return (
    <div className="glass-shell-solid relative flex h-full w-full flex-col overflow-hidden rounded-[18px] border border-white/[0.15] text-slate-100 select-none">
      {/* Draggable Header Bar */}
      <header className="app-drag flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-sky-300/30 bg-sky-400/15 text-sky-200">
            <Users className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="font-display truncate text-[12.5px] font-bold text-white">
              Buddy Tracker
            </div>
            <div className="flex items-center gap-1 text-[9.5px] text-slate-400">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  syncStatus === 'error'
                    ? 'bg-rose-400'
                    : syncStatus === 'syncing'
                    ? 'bg-sky-400 animate-pulse'
                    : 'bg-emerald-400'
                }`}
              />
              <span className="truncate">
                {friends.length > 0
                  ? `${friends.length} linked · Read-Only`
                  : 'Read-Only Live Sync'}
              </span>
            </div>
          </div>
        </div>

        <div className="app-no-drag flex shrink-0 items-center gap-1">
          {payload?.shareCode && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText?.(payload.shareCode);
                setCopiedCode(true);
                setTimeout(() => setCopiedCode(false), 1500);
              }}
              title={`Copy your Share Code (${payload.shareCode})`}
              className="app-no-drag inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-sky-200 hover:bg-white/[0.1]"
            >
              {copiedCode ? <Check className="h-2.5 w-2.5 text-emerald-300" /> : <Copy className="h-2.5 w-2.5" />}
              <span>{copiedCode ? 'Copied' : payload.shareCode}</span>
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => void window.droidHud?.closeBuddyWindow?.()}
            title="Close Buddy Window"
            aria-label="Close Buddy Window"
            className="app-no-drag rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Scrollable Live Buddy Cards */}
      <div className="hud-scroll flex-1 overflow-y-auto px-3 py-2.5 space-y-2.5">
        {payload?.syncError && (
          <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-[10.5px] text-rose-200">
            {payload.syncError}
          </div>
        )}

        {friends.length === 0 ? (
          <div className="flex h-full min-h-[140px] flex-col items-center justify-center px-4 text-center space-y-1.5">
            <Users className="h-6 w-6 text-slate-500" />
            <p className="font-display text-[12px] font-bold text-slate-200">
              No Buddy Linked Yet
            </p>
            <p className="text-[11px] text-slate-400">
              Add your buddy&apos;s share code inside the Buddy tab on the main HUD or Full Deck to watch their live Needed list here.
            </p>
          </div>
        ) : (
          friends.map((link) => {
            const prof = friendProfiles[link.code];
            const label = link.nickname || prof?.displayName || link.code;
            const cycleObj = prof ? GAME_DATA.cycles.find((c) => c.id === prof.cycleId) : null;
            return (
              <div key={link.code} className="glass-tile rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display truncate text-[13px] font-bold text-white">
                        {label}
                      </span>
                      {prof && (
                        <span className="font-mono-tabular rounded bg-sky-400/15 border border-sky-300/25 px-1.5 py-0 text-[10px] font-bold text-sky-200">
                          RB {prof.currentRebirth}
                        </span>
                      )}
                      {cycleObj && (
                        <span className="text-[9.5px] font-semibold text-slate-400">
                          P{cycleObj.number}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {prof
                        ? `${prof.upcomingNeeds.length} needed · ${prof.inventoryCount} logged`
                        : `Waiting on ${link.code}…`}
                    </div>
                  </div>
                </div>

                {/* Next Rebirth Slots */}
                {prof?.nextRebirth?.to && prof.nextRebirth.slots.length > 0 && (
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Next: RB {prof.nextRebirth.to}</span>
                      <span className="font-mono-tabular text-sky-300">
                        {prof.nextRebirth.slots.filter((s) => s.status === 'MET').length}/
                        {prof.nextRebirth.slots.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {prof.nextRebirth.slots.map((slot) => {
                        const isMet = slot.status === 'MET';
                        const vStyle = VARIANT_STYLES[slot.requiredTier];
                        return (
                          <div
                            key={slot.droid}
                            className={`rounded-lg px-1.5 py-1 text-[10px] ${
                              isMet
                                ? 'glass-tile-emerald'
                                : slot.status === 'UPGRADE_OWNED'
                                ? 'glass-tile-ice'
                                : 'bg-white/[0.04]'
                            }`}
                          >
                            <div className="truncate font-bold text-white">{slot.droid}</div>
                            <div className={`truncate font-semibold ${vStyle.text}`}>
                              {vStyle.label}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Full Needed Queue */}
                {prof && prof.upcomingNeeds.length > 0 ? (
                  <div className="divide-y divide-white/[0.06] border-t border-white/[0.08] pt-1">
                    {prof.upcomingNeeds.map((n) => {
                      const meta = GAME_DATA.droids[n.droidId];
                      return (
                        <div
                          key={n.droidId}
                          className="flex items-center justify-between gap-2 py-1 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-semibold text-slate-100">
                              {n.droidId}
                            </span>
                            {meta && <RarityBadge rarity={meta.rarity} />}
                            <span className="font-mono-tabular shrink-0 text-[9.5px] text-sky-300">
                              RB {n.firstNeededRb}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 font-semibold ${VARIANT_STYLES[n.nextRequiredVariant].text}`}
                          >
                            {VARIANT_STYLES[n.nextRequiredVariant].label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : prof ? (
                  <div className="border-t border-white/[0.08] pt-2 text-[10.5px] text-emerald-300">
                    All tracked rebirth needs met!
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Bottom-Right Resize Grip */}
      <div
        onPointerDown={handleResizePointerDown}
        title="Drag to resize Buddy window"
        aria-label="Resize Buddy window"
        className="app-no-drag absolute bottom-1.5 right-1.5 z-20 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-0.5 text-white/40 transition-colors hover:text-sky-300"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
};
