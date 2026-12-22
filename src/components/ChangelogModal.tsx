import React, { useEffect } from 'react';
import { Check, Gem, HandHelping, Info, ScanSearch, ShieldCheck, Sparkles, X } from 'lucide-react';
import { BrandMark } from './Badges';

export const CURRENT_CHANGELOG_VERSION = '2.0.16';
export const CHANGELOG_SEEN_KEY = 'droid_hud_changelog_seen_version';

interface ChangelogModalProps {
  onClose: () => void;
}

interface ChangelogEntry {
  title: string;
  detail: string;
  icon: React.ElementType;
  accent: string;
}

const CHANGELOG_ITEMS: ChangelogEntry[] = [
  {
    title: 'Live Scourgedex Scanner & Auto-Remove',
    detail:
      'Open Scourgedex and flip through pages 1/5–5/5 (Q/E) to auto-sync submitted purple droids into your Scourgedex — and automatically remove submitted Scourge copies from Base.',
    icon: ScanSearch,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/35',
  },
  {
    title: 'Select Droid & Hand-In Confirmation Flow',
    detail:
      'Added recognition for the Select Droid and Hand In Droid? screens so PC mouse-click hand-ins can remove the turned-in droid cleanly (with instant Undo).',
    icon: HandHelping,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Deactivated Kyber IG Card Fix',
    detail:
      'Tightened short 2-letter droid matching (IG, R2–R9, CB, BB) and perk cross-checks so deactivated Kyber cards never flicker as Iconic D-0 or MO-TRAK.',
    icon: ShieldCheck,
    accent: 'text-sky-300 bg-sky-500/15 border-sky-400/35',
  },
  {
    title: 'Syndicate Contracts Heads-Up',
    detail:
      'Handing a droid in to the Syndicate may not auto-remove on controllers or rapid clicks yet — just tap the trashcan icon next to it in Base until full Syndicate scanning is added.',
    icon: Info,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
  },
  {
    title: 'Includes All v2.0.15 Polish',
    detail:
      'Kyber crystal colors in lists & popups, Syndicate Tokens excluded from Kyber count, 49" ultrawide windowed HUD support, steady non-flashing toast, and direct BGRA frame sampling.',
    icon: Gem,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
];

export const ChangelogModal: React.FC<ChangelogModalProps> = ({ onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2.5 sm:p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
    >
      <div
        className="glass-shell relative flex max-h-full w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-white/[0.16] text-slate-100 shadow-[0_28px_90px_rgba(0,0,0,0.88)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2.5 border-b border-white/[0.09] bg-white/[0.025] px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={28} />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-400/15 px-2 py-0.5 font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-sky-200">
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>What&apos;s New · v{CURRENT_CHANGELOG_VERSION}</span>
              </div>
              <h2
                id="changelog-modal-title"
                className="font-display mt-1 truncate text-[15px] font-bold tracking-tight text-white"
              >
                Droid Tycoon HUD Updated
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close changelog"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Change List */}
        <div className="hud-scroll flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
          {CHANGELOG_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="glass-tile flex items-start gap-2.5 rounded-xl px-3 py-2"
              >
                <div
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${item.accent}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[12px] font-bold leading-snug text-white">
                    {item.title}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
                    {item.detail}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.09] bg-white/[0.02] px-4 py-2.5">
          <span className="font-mono-tabular text-[10.5px] font-medium text-slate-400">
            Release v{CURRENT_CHANGELOG_VERSION}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="glass-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold"
          >
            <Check className="h-3.5 w-3.5" />
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
