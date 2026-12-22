import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Keyboard,
  Pause,
  Play,
  Radar,
  RefreshCw,
  Route,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

interface TutorialModalProps {
  onClose: () => void;
  onOpenTip: () => void;
}

const SLIDE_DURATION_MS = 6500;

interface SlideMeta {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  icon: React.ElementType;
  accent: string;
}

const SLIDES: SlideMeta[] = [
  {
    id: 'overlay',
    tag: '01 · FIRST-TIME SYNC',
    title: "Open Each Droid's Info Panel (~1s)",
    subtitle:
      "Your inventory starts completely empty. Walk around and open each droid's Info Panel for ~1 second to log it automatically. Tip: Giving a droid to the Syndicate may not auto-remove it from Base yet — just click the trashcan icon next to it.",
    icon: Radar,
    accent: 'from-sky-400/30 via-cyan-400/15 to-transparent',
  },
  {
    id: 'advisor',
    tag: '02 · SMART FEEDS & SELL GUARD',
    title: 'Safe to Sell & Needed Next Feeds',
    subtitle:
      'Set your Target Rebirth Goal and everything adapts to you. Dedicated Safe to Sell, Keep, and Needed Next feeds separate your base so you never sell a droid needed for future Rebirths or Fusions.',
    icon: ShieldCheck,
    accent: 'from-emerald-400/30 via-sky-400/15 to-transparent',
  },
  {
    id: 'rebirth',
    tag: '03 · REBIRTH ROADMAP',
    title: 'Auto-Synced Rebirth & Scourgedex',
    subtitle:
      'Open your Rebirth screen once to lock onto your Path (1–6) and Rebirth level, or flip through Scourgedex pages (1/5–5/5 with Q/E) to auto-sync submitted Scourge droids and clear turn-ins from Base.',
    icon: Route,
    accent: 'from-violet-400/30 via-sky-400/15 to-transparent',
  },
  {
    id: 'hotkeys',
    tag: '04 · PRO HOTKEYS',
    title: 'Zero-Interruption Controls',
    subtitle:
      'Lock click-through so your mouse passes straight into the game, force a scan anytime, or expand to the Full Command Deck and snap right back to your corner.',
    icon: Keyboard,
    accent: 'from-amber-400/30 via-sky-400/15 to-transparent',
  },
  {
    id: 'ready',
    tag: '05 · AUTO-UPDATES & WIP',
    title: 'Passion Project & Work in Progress',
    subtitle:
      'This is a passion project and work in progress, so there may be occasional bugs. Feature requests are welcome (not guaranteed), and updates download automatically when released.',
    icon: Sparkles,
    accent: 'from-rose-400/25 via-sky-400/20 to-transparent',
  },
];

export const TutorialModal: React.FC<TutorialModalProps> = ({ onClose, onOpenTip }) => {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setTick((t) => {
        if (t >= 100) {
          setIndex((prev) => (prev + 1 < SLIDES.length ? prev + 1 : 0));
          return 0;
        }
        return t + 2;
      });
    }, SLIDE_DURATION_MS / 50);
    return () => window.clearInterval(id);
  }, [playing, index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        setIndex((i) => Math.min(SLIDES.length - 1, i + 1));
        setTick(0);
      }
      if (e.key === 'ArrowLeft') {
        setIndex((i) => Math.max(0, i - 1));
        setTick(0);
      }
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const slide = SLIDES[index];
  const SlideIcon = slide.icon;

  const goTo = (nextIdx: number) => {
    setIndex(nextIdx);
    setTick(0);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-title"
    >
      <div
        className="glass-shell relative flex max-h-full w-full max-w-[560px] flex-col overflow-hidden rounded-3xl border border-white/[0.16] text-slate-100 shadow-[0_32px_100px_rgba(0,0,0,0.88)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Story Progress Bars */}
        <div className="flex items-center gap-1.5 px-4 pt-3.5 sm:px-5 sm:pt-4">
          {SLIDES.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Slide ${i + 1}: ${s.title}`}
              className="group relative h-1 flex-1 overflow-hidden rounded-full bg-white/[0.12]"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-300 to-emerald-300 transition-all duration-100"
                style={{
                  width: i < index ? '100%' : i === index ? `${Math.min(100, tick)}%` : '0%',
                }}
              />
            </button>
          ))}
        </div>

        {/* Header Controls */}
        <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-1 sm:px-5 sm:pt-3">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-full border border-sky-300/25 bg-sky-400/10 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wider text-sky-200">
            <SlideIcon className="h-3 w-3 shrink-0" />
            <span className="truncate">{slide.tag}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              title={playing ? 'Pause auto-play (Space)' : 'Resume auto-play (Space)'}
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Tutorial"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Animated Motion-Graphic Stage */}
        <div className="relative mx-3.5 mt-2 h-[208px] sm:mx-5 sm:h-[220px] overflow-hidden rounded-2xl border border-white/[0.11] bg-[#070b14]">
          {/* Dynamic radial stage glow */}
          <div
            className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${slide.accent} transition-all duration-500`}
            aria-hidden="true"
          />
          {/* Subtle animated grid */}
          <div
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'linear-gradient(rgba(125,211,252,0.18) 1px, transparent 1px), linear-gradient(90deg, rgba(125,211,252,0.18) 1px, transparent 1px)',
              backgroundSize: '28px 28px',
            }}
            aria-hidden="true"
          />

          {/* Scene 1: Live Overlay */}
          {index === 0 && (
            <div className="relative flex h-full items-center justify-center p-3 sm:p-4 mg-fade-in">
              <div className="w-full max-w-[300px] rounded-2xl border border-sky-300/30 bg-[#0b101b]/95 p-2.5 sm:p-3 shadow-[0_18px_45px_rgba(0,0,0,0.75)] mg-float">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-5 w-5 shrink-0 rounded-md bg-gradient-to-br from-sky-400 to-emerald-400 flex items-center justify-center text-[10px] font-black text-[#06111c]">
                      DT
                    </div>
                    <span className="font-display truncate text-xs font-bold text-white">Droid Tycoon</span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-400/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 whitespace-nowrap">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Live · 30 fps
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-4 gap-1 sm:gap-1.5">
                  {[
                    { k: 'Credits', v: '6.17Qa', c: 'text-amber-200' },
                    { k: 'Chips', v: '158.4K', c: 'text-sky-200' },
                    { k: 'Nova', v: '837', c: 'text-violet-300' },
                    { k: 'Kyber', v: '166', c: 'text-emerald-300' },
                  ].map((item, idx) => (
                    <div
                      key={item.k}
                      className="min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-1 py-1.5 text-center mg-pop"
                      style={{ animationDelay: `${idx * 120}ms` }}
                    >
                      <div className="text-[8.5px] sm:text-[9px] text-slate-400">{item.k}</div>
                      <div className={`font-mono-tabular truncate text-[10px] sm:text-[11px] font-bold ${item.c}`}>
                        {item.v}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] sm:text-[10.5px]">
                  <span className="truncate font-semibold text-emerald-200">Open Info Panel ~1s</span>
                  <span className="font-mono-tabular shrink-0 text-emerald-300 font-bold">Auto-Logs Live</span>
                </div>
              </div>
            </div>
          )}

          {/* Scene 2: Droid Scan & Sell Guard */}
          {index === 1 && (
            <div className="relative flex h-full items-center justify-center p-2.5 sm:p-4 mg-fade-in">
              <div className="flex w-full max-w-[395px] items-center justify-center gap-2 sm:gap-4">
                {/* Mock Game Droid Card with Laser Sweep */}
                <div className="relative w-[41%] max-w-[168px] shrink-0 overflow-hidden rounded-2xl border border-fuchsia-400/40 bg-gradient-to-b from-fuchsia-950/60 to-[#0a0f1c] p-2.5 sm:p-3 shadow-lg">
                  <div className="mg-scanline pointer-events-none absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-sky-300 to-transparent shadow-[0_0_14px_#38bdf8]" />
                  <div className="text-[8.5px] sm:text-[9px] font-bold uppercase tracking-wider text-fuchsia-300">
                    In-Game Card
                  </div>
                  <div className="font-display mt-1 truncate text-sm sm:text-base font-black text-white">CYCLENS</div>
                  <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-md bg-emerald-400/15 px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-emerald-300 whitespace-nowrap">
                    ● Kyber · Mythic
                  </div>
                  <div className="mt-2.5 sm:mt-3 font-mono-tabular text-[9.5px] sm:text-[10px] text-slate-300">193.60K/s</div>
                </div>

                {/* Advisor Verdicts */}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:gap-2">
                  <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-2 sm:px-3 mg-slide-right">
                    <div className="flex items-center justify-between gap-1 text-[10px] sm:text-[11px] font-bold text-emerald-200">
                      <span className="truncate">PROTO-ROLLER</span>
                      <span className="shrink-0 rounded-md bg-emerald-400/20 px-1.5 py-0.5 text-[8.5px] sm:text-[9.5px] whitespace-nowrap">
                        ✓ Safe to Sell
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[9.5px] sm:text-[10px] text-emerald-200/75">
                      Not needed for upcoming rebirths
                    </div>
                  </div>
                  <div
                    className="rounded-xl border border-amber-400/35 bg-amber-500/15 px-2.5 py-2 sm:px-3 mg-slide-right"
                    style={{ animationDelay: '220ms' }}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] sm:text-[11px] font-bold text-amber-200">
                      <span className="truncate">CYCLENS</span>
                      <span className="shrink-0 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[8.5px] sm:text-[9.5px] whitespace-nowrap">
                        🛡 Needed · RB 41
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[9.5px] sm:text-[10px] text-amber-200/75">
                      Protected for your next Rebirth
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Scene 3: Auto-Synced Rebirth Roadmap */}
          {index === 2 && (
            <div className="relative flex h-full flex-col items-center justify-center gap-2.5 sm:gap-3 p-2.5 sm:p-4 mg-fade-in">
              <div className="flex max-w-full items-center gap-1.5 sm:gap-2 rounded-full border border-violet-300/35 bg-violet-500/15 px-2.5 sm:px-3 py-1 text-[10px] sm:text-[11px] font-semibold text-violet-200 mg-pop">
                <RefreshCw className="h-3 w-3 shrink-0 animate-spin" />
                <span className="truncate">Auto-Detected: Path 4 · Rebirth 40 → 41</span>
              </div>
              <div className="grid w-full max-w-[390px] grid-cols-3 gap-1.5 sm:gap-2">
                {[
                  { name: 'LUG-G', tier: 'Galactic', status: 'Ready', ok: true, c: 'text-fuchsia-300' },
                  { name: 'PZ', tier: 'Stellar', status: 'Ready', ok: true, c: 'text-amber-300' },
                  { name: 'LNG-SHOT', have: 'Beskar', tier: 'Kyber', chips: '25K chips', ok: false, c: 'text-emerald-300' },
                ].map((slot, idx) => (
                  <div
                    key={slot.name}
                    className={`min-w-0 rounded-xl border p-2 sm:p-2.5 mg-pop ${
                      slot.ok
                        ? 'border-emerald-400/40 bg-emerald-500/15'
                        : 'border-sky-400/40 bg-sky-500/15'
                    }`}
                    style={{ animationDelay: `${idx * 150}ms` }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display truncate text-[10.5px] sm:text-[11px] font-bold text-white">
                        {slot.name}
                      </span>
                      {slot.ok ? (
                        <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-emerald-300" />
                      ) : (
                        <span className="shrink-0 text-[10.5px] sm:text-[11px] font-bold text-sky-200">↑</span>
                      )}
                    </div>
                    {slot.ok ? (
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[9px] sm:text-[10px]">
                        <span className={`truncate font-semibold ${slot.c}`}>{slot.tier}</span>
                        <span className="shrink-0 font-semibold text-emerald-300">{slot.status}</span>
                      </div>
                    ) : (
                      <div className="mt-1 space-y-0.5 text-[9px] sm:text-[9.5px] leading-tight">
                        <div className="truncate">
                          <span className="text-slate-300">Have </span>
                          <span className="font-semibold text-slate-200">{slot.have}</span>
                        </div>
                        <div className="truncate">
                          <span className="text-sky-200/75">→ </span>
                          <span className="text-slate-300">Need </span>
                          <span className={`font-semibold ${slot.c}`}>{slot.tier}</span>
                        </div>
                        <div className="font-mono-tabular truncate font-semibold text-sky-200">{slot.chips}</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Scene 4: Pro Global Hotkeys */}
          {index === 3 && (
            <div className="relative flex h-full items-center justify-center p-2.5 sm:p-4 mg-fade-in">
              <div className="grid w-full max-w-[446px] grid-cols-3 gap-2 sm:gap-3.5">
                {[
                  { key: 'F8', title: 'Lock HUD', desc: 'Click straight through to Fortnite', delay: '0ms' },
                  { key: 'F9', title: 'Scan Now', desc: 'Force instant OCR check', delay: '180ms' },
                  { key: 'F10', title: 'Full Deck', desc: 'Expand & snap back to corner', delay: '360ms' },
                ].map((hk) => (
                  <div
                    key={hk.key}
                    className="flex min-w-0 flex-col items-center rounded-2xl border border-white/[0.12] bg-white/[0.04] p-2 sm:p-3 text-center mg-pop"
                    style={{ animationDelay: hk.delay }}
                  >
                    <kbd className="mg-keycap flex h-9 w-12 sm:h-11 sm:w-14 items-center justify-center rounded-xl border border-sky-300/45 bg-gradient-to-b from-sky-400/25 to-sky-500/10 font-mono-tabular text-sm sm:text-base font-black text-sky-100 shadow-[0_4px_0_rgba(56,189,248,0.35)]">
                      {hk.key}
                    </kbd>
                    <div className="font-display mt-2 sm:mt-2.5 text-[11px] sm:text-xs font-bold text-white">
                      {hk.title}
                    </div>
                    <div className="mt-0.5 text-[9.5px] sm:text-[10px] leading-snug text-slate-400">
                      {hk.desc}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Scene 5: Auto-Updates & Support */}
          {index === 4 && (
            <div className="relative flex h-full flex-col items-center justify-center gap-2.5 sm:gap-3 p-3 sm:p-4 text-center mg-fade-in">
              <div className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl border border-sky-300/40 bg-gradient-to-br from-sky-400/30 to-emerald-400/25 shadow-[0_0_30px_rgba(56,189,248,0.3)] mg-float">
                <ScanSearch className="h-5 w-5 sm:h-6 sm:w-6 text-sky-200" />
              </div>
              <div className="space-y-1">
                <div className="font-display text-sm font-bold text-white">
                  You&apos;re All Set to Grind
                </div>
                <div className="text-[10.5px] sm:text-[11px] text-slate-400 max-w-[340px]">
                  Keep Fortnite in <span className="text-slate-200 font-semibold">Windowed Fullscreen</span> so the HUD floats cleanly on top.
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTip();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300/35 bg-rose-500/15 px-3 py-1.5 text-[11px] sm:text-[11.5px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/25"
                >
                  <Heart className="h-3.5 w-3.5 fill-rose-400/40" />
                  Tip the Creator
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="glass-btn-ice inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-[11px] sm:text-[11.5px] font-bold"
                >
                  Start Tracking
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Copy Area */}
        <div className="px-4 pt-3.5 pb-3 sm:px-5 sm:pt-4">
          <h2 id="tutorial-title" className="font-display text-[15.5px] sm:text-[17px] font-bold text-white">
            {slide.title}
          </h2>
          <p className="mt-1 text-[12px] sm:text-[12.5px] leading-relaxed text-slate-300">{slide.subtitle}</p>
        </div>

        {/* Footer Navigation */}
        <div className="flex items-center justify-between border-t border-white/[0.09] bg-white/[0.02] px-4 py-2.5 sm:px-5 sm:py-3">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-400 transition-colors hover:text-white"
          >
            Skip Tutorial
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => goTo(index - 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/[0.12] disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Back
            </button>
            {index < SLIDES.length - 1 ? (
              <button
                type="button"
                onClick={() => goTo(index + 1)}
                className="glass-btn-ice inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-bold"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="glass-btn-emerald inline-flex items-center gap-1 rounded-xl px-4 py-1.5 text-xs font-bold"
              >
                <Check className="h-3.5 w-3.5" />
                Got It
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
