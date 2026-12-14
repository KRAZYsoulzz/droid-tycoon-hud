import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Heart, Share2, Sparkles, X } from 'lucide-react';

interface TipCreatorModalProps {
  onClose: () => void;
}

interface PaymentHandle {
  id: string;
  label: string;
  handle: string;
  note: string;
  accentBg: string;
  accentBorder: string;
  accentText: string;
  badgeBg: string;
  externalUrl?: string;
}

const PAYMENT_HANDLES: PaymentHandle[] = [
  {
    id: 'chime',
    label: 'Chime',
    handle: '$GageEwalt',
    note: 'Instant & fee-free via Chime Pay Anyone',
    accentBg: 'bg-emerald-500/12',
    accentBorder: 'border-emerald-400/30 hover:border-emerald-300/55',
    accentText: 'text-emerald-300',
    badgeBg: 'bg-emerald-400/15 text-emerald-200',
  },
  {
    id: 'venmo',
    label: 'Venmo',
    handle: '@GageEwalt',
    note: 'Send via Venmo app or web',
    accentBg: 'bg-sky-500/12',
    accentBorder: 'border-sky-400/30 hover:border-sky-300/55',
    accentText: 'text-sky-300',
    badgeBg: 'bg-sky-400/15 text-sky-200',
    externalUrl: 'https://venmo.com/u/GageEwalt',
  },
  {
    id: 'zelle',
    label: 'Zelle',
    handle: 'gage.ewalt@gmail.com',
    note: 'Direct bank-to-bank transfer',
    accentBg: 'bg-violet-500/12',
    accentBorder: 'border-violet-400/30 hover:border-violet-300/55',
    accentText: 'text-violet-300',
    badgeBg: 'bg-violet-400/15 text-violet-200',
  },
];

const RELEASES_URL = 'https://github.com/KRAZYsoulzz/droid-tycoon-hud/releases/latest';

export const TipCreatorModal: React.FC<TipCreatorModalProps> = ({ onClose }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyValue = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Fallback for older webview permissions
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    }
  };

  const openUrl = (url: string) => {
    if (window.droidHud?.openExternal) {
      void window.droidHud.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tip-creator-title"
    >
      <div
        className="glass-shell relative w-full max-w-md overflow-hidden rounded-3xl border border-white/[0.16] p-5 text-slate-100 shadow-[0_30px_90px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle warm ambient glow */}
        <div
          className="pointer-events-none absolute -top-20 left-1/2 h-40 w-72 -translate-x-1/2 rounded-full bg-gradient-to-r from-rose-500/20 via-amber-400/20 to-sky-400/20 blur-3xl"
          aria-hidden="true"
        />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-300/30 bg-gradient-to-br from-rose-500/25 via-amber-500/20 to-sky-500/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
              <Heart className="h-5 w-5 text-rose-300 fill-rose-400/40" />
            </div>
            <div>
              <h2
                id="tip-creator-title"
                className="font-display text-[16px] font-bold tracking-tight text-white"
              >
                Tip the Creator
              </h2>
              <p className="text-[11.5px] text-slate-400">
                Built free for the Droid Tycoon community by Gage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Tip Modal"
            className="rounded-xl p-1.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="relative mt-3 text-[12px] leading-relaxed text-slate-300">
          This is a passion project and active work in progress, so there may be occasional bugs.
          Feature requests are always welcome (though not guaranteed) — if it&apos;s saved your
          rebirth droids or sped up your grind, tips are always appreciated!
        </p>

        {/* Payment Handles */}
        <div className="relative mt-4 space-y-2.5">
          {PAYMENT_HANDLES.map((item) => {
            const isCopied = copiedId === item.id;
            return (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 transition-all ${item.accentBg} ${item.accentBorder}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${item.badgeBg}`}
                    >
                      {item.label}
                    </span>
                    <span className="truncate text-[10.5px] text-slate-400">{item.note}</span>
                  </div>
                  <div className={`font-mono-tabular mt-1 truncate text-[14px] font-bold ${item.accentText}`}>
                    {item.handle}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {item.externalUrl && (
                    <button
                      type="button"
                      onClick={() => openUrl(item.externalUrl!)}
                      title={`Open ${item.label}`}
                      className="rounded-xl border border-white/[0.12] bg-white/[0.06] p-2 text-slate-300 transition-colors hover:bg-white/[0.14] hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => copyValue(item.id, item.handle)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold transition-all ${
                      isCopied
                        ? 'border-emerald-300/45 bg-emerald-400/20 text-emerald-200'
                        : 'border-white/[0.14] bg-white/[0.08] text-white hover:bg-white/[0.16]'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Share with Community Footer */}
        <div className="relative mt-4 flex items-center justify-between gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.03] px-3.5 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-4 w-4 shrink-0 text-sky-300" />
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-slate-200">
                Share with your squad
              </div>
              <div className="truncate text-[10px] text-slate-400">
                Latest Windows installer (auto-updates)
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => copyValue('share', RELEASES_URL)}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                copiedId === 'share'
                  ? 'border-emerald-300/45 bg-emerald-400/20 text-emerald-200'
                  : 'border-white/[0.12] bg-white/[0.07] text-slate-200 hover:bg-white/[0.14]'
              }`}
            >
              {copiedId === 'share' ? <Check className="h-3 w-3" /> : <Share2 className="h-3 w-3" />}
              {copiedId === 'share' ? 'Link Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={() => openUrl(RELEASES_URL)}
              title="Open GitHub Releases"
              className="rounded-xl border border-white/[0.12] bg-white/[0.06] p-1.5 text-slate-300 transition-colors hover:bg-white/[0.14] hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
