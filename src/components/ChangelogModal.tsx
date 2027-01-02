import React, { useEffect } from 'react';
import { Check, Gem, HandHelping, ScanSearch, ShieldCheck, Sparkles, X } from 'lucide-react';
import { BrandMark } from './Badges';

import { CHANGELOG_SEEN_KEY, CURRENT_CHANGELOG_VERSION } from './changelogMeta';

export { CHANGELOG_SEEN_KEY, CURRENT_CHANGELOG_VERSION };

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
    title: 'Standalone Scourgedex Tracker (101 Turn-Ins + Prestige)',
    detail:
      'Added a dedicated Scourgedex tab completely separate from your regular Droidex Scourge column. Tracks all 101 non-Iconic turn-ins with filters (All / Missing / Turned In / Ready in Base, Rarity, Type, Fusion), shows "In base" / "In Droidex" hints, syncs via Magic Sync Code, and includes a Prestige Reset button with Hive Mind (+1) tracking.',
    icon: Sparkles,
    accent: 'text-rose-300 bg-rose-500/15 border-rose-400/35',
  },
  {
    title: 'Web/Tablet Landscape Overhaul, Tier Pickers & Goal RB Controls',
    detail:
      'Replaced the bulky left bar on web/tablet with a sleek full-width top bar (plus a fixed bottom tab bar on narrow/portrait screens) and added a Goal RB progress strip underneath. Moved Sell Guard into the nav panel, stretched Upcoming Needs full height with search & tier filter chips, added right-click / ⌄ tier pickers across Rebirth Path, Next Rebirth slots, and Upcoming Needs, and made the Rebirth Path toolbar sticky with a Jump-to-RB dropdown.',
    icon: Sparkles,
    accent: 'text-sky-300 bg-sky-500/15 border-sky-400/35',
  },
  {
    title: 'Show Later Max Needed Tier on Need & Buddy Rows',
    detail:
      'Need rows in Compact HUD / Command Deck now show "Max: <Tier>" and Buddy Tracker rows show "<Next> → <Max>" whenever a droid is needed again at a higher tier within your target scope.',
    icon: Sparkles,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
  },
  {
    title: 'Reliable F10 Mode Cycling From Full Command Deck',
    detail:
      'Swallowed bare F10 in the Windows hook and WebView2 so Windows never triggers its hidden menu-bar focus trap when cycling from the Full Deck back to Compact HUD, with a 220ms double-fire guard.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Faster Split-Lock Batched OCR & Cached Win32 Checks',
    detail:
      'Split detector and recognizer locks with batched text recognition, cached Win32 monitor/visibility/foreground lookups, and recovered poisoned mutexes for smoother low-CPU scanning.',
    icon: ScanSearch,
    accent: 'text-sky-300 bg-sky-500/15 border-sky-400/35',
  },
  {
    title: '1 Hz Telemetry Store & Lazy-Loaded Bundle Split',
    detail:
      'Isolated live stream metrics into an external telemetry store so HUD views stop re-rendering every frame, and split modals, windows, and views into lazy Vite chunks for snappier startup.',
    icon: Sparkles,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
  },
  {
    title: 'Multi-Copy Kyber Tracking, Safer Sales & Atomic Close Flush',
    detail:
      'Tracked multiple Kyber color copies per droid accurately, required explicit sale confirmation signals before removing cards, enforced strict upgrade promotions with raw chips tracking, and serialized atomic saves with a guaranteed flush on close.',
    icon: Gem,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/35',
  },
  {
    title: 'WGC Cleanup, Self-Overlay Filtering & Page 6 Droidex Fix',
    detail:
      'Removed the dead WGC capture stack and unused frontend plumbing, filtered self-overlay OCR boxes before row merging, improved vertical letterboxing, and fixed Page 6 Droidex tab detection.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Inactive Kyber Color Fix',
    detail:
      'Cards showing INACTIVE / VISIT HUYANG TO ACTIVATE! no longer inherit a Kyber color (like Purple Kyber) from another copy in your base or from stray header text.',
    icon: Gem,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    title: 'Windows Soul Compatibility Fix',
    detail:
      'Allowlisted Windows Soul (`WindowsSoul`) alongside `SmoothShell` in the visibility check so it no longer triggers `paused_covered` (0.0 FPS) while playing Fortnite.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Post-RB Safe-to-Sell Auto-Dismiss & Better Scourge OCR',
    detail:
      'The post-rebirth Safe-to-Sell popup now auto-dismisses after 5 seconds (pauses on hover). Added COURGE/QUAGE OCR aliases and stripped glued ICRAFTED signs so Scourge cards like DRFT-R log cleanly.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Ignore Own Toast/HUD in OCR & Match Glued Sell Buttons',
    detail:
      'OCR now skips text inside your visible floating toast and compact HUD even when "Hide from screen capture" is off, preventing cards like IG from reading the previous toast (e.g. LNG-SHOT) or triggering slow deep-fallback loops. Also parses glued sell buttons like "26.81T210".',
    icon: ShieldCheck,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    title: 'Stronger Anti-Flicker Card Lock, Sales & Fast Upgrades',
    detail:
      'Hard-locked open droid cards to their first confirmed tier to stop multi-logging flicker tiers, recovered sales when a stray cancel click fires right before DROID SOLD!, fixed switching upgrade modals dropping the previous promotion, and tightened upgrade timers.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Fixed World Signs & Chat Hijacking Card Variants',
    detail:
      'Explicit "<Variant> <Rarity>" badges (like "DIAMOND MYTHIC" on DRFT-R) now always beat background signs ("KYBER DROIDS CRAFTED") and chat messages ("a Kyber Droid spawned..."), even when noise pushes the badge deeper down the frame.',
    icon: ShieldCheck,
    accent: 'text-sky-300 bg-sky-500/15 border-sky-400/35',
  },
  {
    title: 'Fixed Colored Kyber Detection on Merged Rarity Badges',
    detail:
      'When OCR merges "KYBER RARE" or "KYBER MYTHIC" into one line, the bright rarity pill can no longer override the painted KYBER text color (e.g. Purple Kyber R9 on a blue Rare card). Also tightened "RED" matching to whole words.',
    icon: Gem,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/35',
  },
  {
    title: 'Rebirth 51–55 Added (All 6 Paths + Red Kyber)',
    detail:
      'Synced all 30 new Rebirth Rank 51–55 steps across Paths 1–6 (credits, Nova 500–600, Yellow & Red Kyber requirements) and raised RB max caps from 50 to 55.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Red Kyber & Explicit Unactivated Kyber Logging',
    detail:
      'Added Red Kyber (above Yellow) across card OCR, Sell Advisor, badges, and Droidex. Detection logs and badges now clearly specify Unactivated Kyber vs Green, Blue, Purple, Yellow, and Red Kyber.',
    icon: Gem,
    accent: 'text-rose-300 bg-rose-500/15 border-rose-400/35',
  },
  {
    title: 'Shift-Proof 6-Dot Kyber Droidex Detector',
    detail:
      'Reads the color dot directly beneath the yellow triangle so collection-number shifts (e.g. 1/101 vs 67/101) never misidentify a Kyber filter.',
    icon: ScanSearch,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    title: 'Sell Advisor Accuracy Overhaul',
    detail:
      'Fixed the circular direct+fusion bug that could flag both copies Safe to Sell, summed ingredients across multiple unowned fusions instead of taking the max, and separated Kyber colors on live card scans so Yellow Kyber never flags as an extra duplicate.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'RB 43–50 Exact Kyber Colors & Scourge Rules',
    detail:
      'Synced all 112 exact Blue / Purple / Yellow Kyber minimum color requirements across Paths 1–6 (plus exact RB 20–50 Nova rewards). Enforces GREEN < BLUE < PURPLE < YELLOW and the in-game rule that Scourge counts for uncolored RB 36–40 Kyber, never colored RB 43–50 Kyber.',
    icon: Gem,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    title: 'Rebirth Preview False-Bump Fixed',
    detail:
      'Opening the pre-rebirth menu to check requirements can no longer bump your RB level — only the real Rank completion screen with LET\'S GO! advances RB.',
    icon: ShieldCheck,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Cleaner Sandcrawler Spawn Alerts',
    detail:
      'Added a toggle in Watcher settings and a dismiss X button, shortened auto-hide to 30s, and matched Needed strictly to your upcoming path rarities.',
    icon: ScanSearch,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
  },
  {
    title: 'Exact 923 Droidex Counter & Scourge Fix',
    detail:
      'Matches the game 1:1 (101 normal x 9 tabs incl. Scourge + 14 Iconics = 923). Dedicated purple detector hits 101/101 Scourge tiles accurately and keeps Droidex Scourge separate from Scourgedex.',
    icon: ShieldCheck,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/35',
  },
  {
    title: 'Rebirth Rank OCR & Jump Guard',
    detail:
      'Matches RARNK/RAK/RANX/RNK typos on Rebirth Rank 11–50 screens and blocks clipped backward jumps (e.g. 30 → 3).',
    icon: ScanSearch,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Kyber Color Filter Guard in Droidex',
    detail:
      'Detects all 5 Kyber color dots (Unactivated/White, Green, Blue, Purple, Yellow). All Kyber color tabs now sync additively so traded colors never get erased, and tightened center sampling eliminates Flawless-sparkle false positives.',
    icon: Gem,
    accent: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/35',
  },
  {
    title: 'Visible Rainbow Checkmarks in Droidex',
    detail:
      'Fixed invisible Rainbow checkmarks caused by transparent gradient text fill on SVG icons.',
    icon: Sparkles,
    accent: 'text-pink-300 bg-pink-500/15 border-pink-400/35',
  },
  {
    title: 'Instant 115-Slot Droidex Auto-Scanner',
    detail:
      'Open Droidex and flip through pages 1/6–6/6 across any variant tab to auto-sync all 115 droids in <1ms per page (no per-tile OCR) — locked fusions stay locked even when hovered in any rarity color.',
    icon: ScanSearch,
    accent: 'text-sky-300 bg-sky-500/15 border-sky-400/35',
  },
  {
    title: '4 New Event Iconics Added (115 Total)',
    detail:
      'Updated the database to the full 115-droid roster (101 normal + 14 Iconic) by adding B2EMO, BOSS B9, B1 MERCENARY, and SCOURGE PRIME on Page 6.',
    icon: Sparkles,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
  },
  {
    title: 'Live Scourgedex Scanner & Auto-Remove',
    detail:
      'Flip through Scourgedex pages 1/5–5/5 (Q/E) to auto-sync submitted purple droids and auto-remove turned-in Scourge copies from Base.',
    icon: ShieldCheck,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/35',
  },
  {
    title: 'Select Droid & Hand-In Confirmation Flow',
    detail:
      'Recognizes Select Droid and Hand In Droid? screens so PC mouse-click hand-ins remove turned-in droids cleanly (with instant Undo).',
    icon: HandHelping,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    title: 'Kyber Colors, 49" Ultrawide & FPS Fixes',
    detail:
      'Includes Kyber color badges, Syndicate Token separation, 49" centered windowed support, steady non-flashing toast, and direct BGRA frame sampling.',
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
