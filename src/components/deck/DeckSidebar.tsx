import React from 'react';
import {
  Compass,
  FlaskConical,
  Grid3X3,
  Heart,
  HelpCircle,
  Layers,
  MessageSquarePlus,
  Minimize2,
  Radar,
  Route,
  ShieldCheck,
  Skull,
  Target,
  Users,
} from 'lucide-react';
import { GAME_DATA } from '../../data';
import { useStreamMetrics } from '../../store/telemetryStore';
import type { TrackerState } from '../../store/useTrackerStore';
import type { AdvisorOptions, CycleId } from '../../types/game';
import type { StreamMetricsEvent } from '../../types/global';
import { BrandMark, ToggleSwitch } from '../Badges';

export type DeckTab = 'inventory' | 'rebirths' | 'droidex' | 'scourgedex' | 'fusion' | 'friends' | 'scanner';

interface DeckSidebarProps {
  state: TrackerState;
  activeTab: DeckTab;
  onTabChange: (tab: DeckTab) => void;
  safeToSellCount: number;
  nextRbMet: number;
  nextRbTotal: number;
  droidexPct: number;
  readyFusionCount: number;
  streamMetrics?: StreamMetricsEvent | null;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onOpenCycleFinder: () => void;
  onToggleVisitingMode: () => void;
  onToggleMode: () => void;
  onOpenTutorial: () => void;
  onOpenTip: () => void;
  onOpenFeedback?: () => void;
  onUpdateAdvisorOptions?: (patch: Partial<AdvisorOptions>) => void;
  layout?: 'sidebar' | 'topbar';
}

interface WatcherNavMetaProps {
  autoScanEnabled: boolean;
  streamMetricsOverride?: StreamMetricsEvent | null;
}

const WatcherNavMeta: React.FC<WatcherNavMetaProps> = React.memo(
  ({ autoScanEnabled, streamMetricsOverride }) => {
    const streamMetrics = useStreamMetrics(streamMetricsOverride);
    return (
      <>
        {autoScanEnabled
          ? streamMetrics
            ? `${streamMetrics.fps.toFixed(0)} fps`
            : 'Live'
          : 'Off'}
      </>
    );
  }
);

export const DeckSidebar: React.FC<DeckSidebarProps> = ({
  state,
  activeTab,
  onTabChange,
  safeToSellCount,
  nextRbMet,
  nextRbTotal,
  droidexPct,
  readyFusionCount,
  streamMetrics,
  onChangeCycle,
  onChangeRebirth,
  onOpenCycleFinder,
  onToggleVisitingMode: _onToggleVisitingMode,
  onToggleMode,
  onOpenTutorial,
  onOpenTip,
  onOpenFeedback,
  onUpdateAdvisorOptions,
  layout = 'sidebar',
}) => {
  const isDesktop = typeof window === 'undefined' || Boolean(window.droidHud?.isDesktop);
  const rbPct = Math.min(100, Math.max(0, (state.currentRebirth / 55) * 100));
  const [sellGuardOpen, setSellGuardOpen] = React.useState(false);
  const sellGuardRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!sellGuardOpen) return;
    const onDown = (e: MouseEvent) => {
      if (sellGuardRef.current && !sellGuardRef.current.contains(e.target as Node)) {
        setSellGuardOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSellGuardOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [sellGuardOpen]);

  const activeGuardCount =
    (state.advisorOptions.protectCompanions ? 1 : 0) +
    (state.advisorOptions.protectIconics ? 1 : 0) +
    (state.advisorOptions.protectScourge ? 1 : 0);

  const renderSellGuardControls = () => {
    if (!onUpdateAdvisorOptions) return null;
    return (
      <div className="space-y-2.5">
        <div className="glass-track grid grid-cols-4 gap-1 rounded-xl p-1">
          {(
            [
              ['all', 'All'],
              ['target', 'Goal'],
              ['next10', '+10'],
              ['next5', '+5'],
            ] as const
          ).map(([scope, label]) => (
            <button
              key={scope}
              type="button"
              onClick={() => onUpdateAdvisorOptions({ lookaheadScope: scope })}
              className={`rounded-lg py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                state.advisorOptions.lookaheadScope === scope
                  ? 'glass-thumb-active'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {state.advisorOptions.lookaheadScope === 'target' && (
          <div className="glass-tile flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs">
            <span className="text-[11px] text-slate-300">Protect up to</span>
            <div className="glass-track flex items-center rounded-full">
              <button
                type="button"
                onClick={() =>
                  onUpdateAdvisorOptions({
                    targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                  })
                }
                className="px-2 py-0.5 text-slate-300 hover:text-white cursor-pointer"
              >
                −
              </button>
              <span className="font-mono-tabular px-1.5 text-[11px] font-bold text-sky-200">
                RB {state.advisorOptions.targetRebirth}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateAdvisorOptions({
                    targetRebirth: Math.min(55, state.advisorOptions.targetRebirth + 1),
                  })
                }
                className="px-2 py-0.5 text-slate-300 hover:text-white cursor-pointer"
              >
                +
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-white/[0.07] border-t border-white/[0.08] pt-1">
          <ToggleSwitch
            checked={state.advisorOptions.protectCompanions}
            onChange={(v) => onUpdateAdvisorOptions({ protectCompanions: v })}
            label="Protect Companions"
          />
          <ToggleSwitch
            checked={state.advisorOptions.protectIconics}
            onChange={(v) => onUpdateAdvisorOptions({ protectIconics: v })}
            label="Protect Iconics"
          />
          <ToggleSwitch
            checked={state.advisorOptions.protectScourge}
            onChange={(v) => onUpdateAdvisorOptions({ protectScourge: v })}
            label="Protect Scourge"
          />
        </div>
      </div>
    );
  };

  const navItems: Array<{
    id: DeckTab;
    label: string;
    icon: React.ElementType;
    meta?: React.ReactNode;
    metaTone?: string;
  }> = [
    {
      id: 'inventory',
      label: 'Overview',
      icon: Layers,
      meta: safeToSellCount > 0 ? `${safeToSellCount} sell` : String(state.inventory.length),
      metaTone: safeToSellCount > 0 ? 'text-emerald-300' : 'text-slate-500',
    },
    {
      id: 'rebirths',
      label: 'Rebirth Path',
      icon: Route,
      meta: nextRbTotal > 0 ? `${nextRbMet}/${nextRbTotal}` : 'Max',
      metaTone: nextRbTotal > 0 && nextRbMet === nextRbTotal ? 'text-emerald-300' : 'text-sky-300',
    },
    {
      id: 'droidex',
      label: 'Droidex',
      icon: Grid3X3,
      meta: `${droidexPct}%`,
      metaTone: 'text-slate-400',
    },
    {
      id: 'scourgedex',
      label: 'Scourgedex',
      icon: Skull,
      meta: `${state.scourgedex.length}/101`,
      metaTone: state.scourgedex.length >= 101 ? 'text-emerald-300' : 'text-rose-300',
    },
    {
      id: 'fusion',
      label: 'Fusion Lab',
      icon: FlaskConical,
      meta: readyFusionCount > 0 ? `${readyFusionCount} ready` : undefined,
      metaTone: 'text-emerald-300',
    },
    {
      id: 'friends',
      label: 'Friends',
      icon: Users,
      meta:
        state.friendSync.friends.length > 0
          ? `${state.friendSync.friends.length} live`
          : 'Link',
      metaTone: state.friendSync.friends.length > 0 ? 'text-sky-300' : 'text-slate-500',
    },
    ...(isDesktop
      ? [
          {
            id: 'scanner' as DeckTab,
            label: 'Watcher',
            icon: Radar,
            meta: (
              <WatcherNavMeta
                autoScanEnabled={state.autoScanEnabled}
                streamMetricsOverride={streamMetrics}
              />
            ),
            metaTone: state.autoScanEnabled ? 'text-emerald-300' : 'text-slate-500',
          },
        ]
      : []),
  ];

  if (layout === 'topbar') {
    const goalTargetRb =
      state.advisorOptions.lookaheadScope === 'target'
        ? state.advisorOptions.targetRebirth
        : state.advisorOptions.lookaheadScope === 'next10'
        ? Math.min(55, state.currentRebirth + 10)
        : state.advisorOptions.lookaheadScope === 'next5'
        ? Math.min(55, state.currentRebirth + 5)
        : 55;
    const goalPct =
      goalTargetRb > 0
        ? Math.min(100, Math.max(0, (state.currentRebirth / goalTargetRb) * 100))
        : 100;
    const goalMet = state.currentRebirth >= goalTargetRb;

    return (
      <>
        <header className="shrink-0 border-b border-white/[0.09] bg-white/[0.025] backdrop-blur-xl">
        {/* Row 1: Brand + Compact Path & RB Controls + Utility Icons */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 border-b border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <BrandMark size={22} />
              <span className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap">
                Droid Tycoon
              </span>
            </div>

            {/* Inline Path 1-6 Selector */}
            <div className="flex items-center gap-1.5">
              <span className="hidden sm:inline text-[11px] font-medium text-slate-400">Path</span>
              <div className="glass-track flex items-center gap-0.5 rounded-full p-0.5">
                {GAME_DATA.cycles.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onChangeCycle(c.id)}
                    title={c.label}
                    className={`font-mono-tabular flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                      state.cycleId === c.id
                        ? 'glass-thumb-active'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {c.number}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onOpenCycleFinder}
                title="Find Path"
                className="inline-flex h-7 items-center gap-1 rounded-full border border-sky-300/20 bg-sky-500/10 px-2.5 text-[11px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 hover:text-sky-100 whitespace-nowrap cursor-pointer"
              >
                <Compass className="h-3 w-3" />
                <span className="hidden md:inline">Find</span>
              </button>
            </div>

            {/* Inline Rebirth Rank Stepper */}
            <div className="glass-tile flex items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1">
              <span className="font-mono-tabular text-xs font-bold text-white whitespace-nowrap">
                RB {state.currentRebirth}
                <span className="text-[11px] font-medium text-slate-400">/55</span>
              </span>
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                aria-label="Decrease Rebirth"
                className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-slate-300 transition-colors hover:bg-white/[0.12] hover:text-white cursor-pointer"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                aria-label="Increase Rebirth"
                className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-slate-300 transition-colors hover:bg-sky-400/20 hover:text-sky-200 cursor-pointer"
              >
                +
              </button>
            </div>

            {/* Prominent Rebirth Goal Stepper */}
            {onUpdateAdvisorOptions && (
              <div className="glass-tile-ice flex items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1">
                <Target className="h-3 w-3 shrink-0 text-sky-300" />
                <span className="font-mono-tabular text-xs font-bold text-sky-100 whitespace-nowrap">
                  {state.advisorOptions.lookaheadScope === 'target'
                    ? `Goal RB ${state.advisorOptions.targetRebirth}`
                    : state.advisorOptions.lookaheadScope === 'next10'
                    ? 'Goal +10'
                    : state.advisorOptions.lookaheadScope === 'next5'
                    ? 'Goal +5'
                    : 'Goal All'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvisorOptions({
                      lookaheadScope: 'target',
                      targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                    })
                  }
                  aria-label="Decrease Rebirth Goal"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-sky-200 transition-colors hover:bg-white/[0.14] hover:text-white cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvisorOptions({
                      lookaheadScope: 'target',
                      targetRebirth: Math.min(55, state.advisorOptions.targetRebirth + 1),
                    })
                  }
                  aria-label="Increase Rebirth Goal"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-sky-200 transition-colors hover:bg-sky-400/25 hover:text-white cursor-pointer"
                >
                  +
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenTutorial}
              title="Guide"
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.03] px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap cursor-pointer"
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span className="hidden lg:inline">Guide</span>
            </button>
            {onOpenFeedback && (
              <button
                type="button"
                onClick={onOpenFeedback}
                title="Feedback"
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.03] px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                <span className="hidden lg:inline">Feedback</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenTip}
              title="Tip"
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300/25 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 hover:text-white whitespace-nowrap cursor-pointer"
            >
              <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-400/40 text-rose-300" />
              <span className="hidden lg:inline">Tip</span>
            </button>
            <a
              href="https://github.com/KRAZYsoulzz/droid-tycoon-hud/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center rounded-lg border border-sky-300/25 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20 hover:text-white whitespace-nowrap"
            >
              Desktop App
            </a>
          </div>
        </div>

        {/* Row 2: Full-Width Scrollable Navigation Tabs (md+) + Inline Sell Guard Popover */}
        <div className="flex items-center justify-between gap-2 px-4 py-1.5">
          <nav
            className="hud-scroll hidden md:flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
            aria-label="Primary sections"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'glass-thumb-active'
                      : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                  {item.meta && (
                    <span className={`font-mono-tabular text-[11px] font-semibold ${item.metaTone ?? 'text-slate-500'}`}>
                      {item.meta}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <span className="md:hidden text-[11px] font-semibold text-slate-400">
            {navItems.find((i) => i.id === activeTab)?.label ?? 'Tracker'}
          </span>

          {onUpdateAdvisorOptions && (
            <div ref={sellGuardRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setSellGuardOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  sellGuardOpen
                    ? 'border-emerald-300/45 bg-emerald-500/18 text-emerald-100'
                    : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:bg-white/[0.09] hover:text-white'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                <span>Sell Guard</span>
                <span className="font-mono-tabular text-[10px] text-emerald-300/90">
                  {activeGuardCount}/3
                </span>
              </button>

              {sellGuardOpen && (
                <div className="fixed right-4 top-[98px] z-50 w-[268px] rounded-2xl border border-white/15 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur-xl space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-display text-xs font-bold text-white">Sell Guard</h3>
                    <span className="font-mono-tabular text-[10px] text-slate-400">
                      {state.cycleId}
                    </span>
                  </div>
                  {renderSellGuardControls()}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Thin Goal RB Progress Strip */}
        <div
          className="h-[3px] w-full bg-white/[0.06]"
          title={`Progress toward RB ${goalTargetRb}: ${Math.round(goalPct)}%`}
        >
          <div
            className={`h-full transition-all duration-300 ${
              goalMet
                ? 'bg-gradient-to-r from-emerald-500 via-emerald-300 to-teal-200'
                : 'bg-gradient-to-r from-sky-500 via-sky-300 to-cyan-200'
            }`}
            style={{ width: `${goalPct}%` }}
          />
        </div>
      </header>

        {/* Portrait Tablet / Mobile Fixed Bottom Tab Bar */}
        <nav
          aria-label="Mobile sections"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 flex items-center justify-around border-t border-white/[0.12] bg-slate-950/92 px-1.5 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 transition-colors cursor-pointer ${
                  active ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate text-[10px] font-semibold">
                  {item.label === 'Rebirth Path'
                    ? 'Rebirths'
                    : item.label === 'Fusion Lab'
                    ? 'Fusion'
                    : item.label === 'Scourgedex'
                    ? 'Scourge'
                    : item.label}
                </span>
              </button>
            );
          })}
        </nav>
      </>
    );
  }

  return (
    <aside className="flex w-[196px] lg:w-[228px] shrink-0 flex-col border-r border-white/[0.09] bg-white/[0.025] backdrop-blur-xl">
      {/* Brand Drag Zone */}
      <div className="app-drag flex h-13 items-center gap-2.5 border-b border-white/[0.09] px-4">
        <BrandMark size={24} />
        <span className="font-display text-[15px] font-bold tracking-tight text-white whitespace-nowrap">
          Droid Tycoon
        </span>
      </div>

      {/* Run Cockpit (Path + Rebirth + Live Glass Currencies) */}
      <div className="border-b border-white/[0.09] p-3.5 space-y-3">
        {/* Path 1-6 Frosted Pill Selector + Find Path */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-400">Path</span>
            <button
              type="button"
              onClick={onOpenCycleFinder}
              className="inline-flex items-center gap-1 font-semibold text-sky-300 transition-colors hover:text-sky-200 whitespace-nowrap"
            >
              <Compass className="h-3 w-3" />
              Find Path
            </button>
          </div>
          <div className="glass-track grid grid-cols-6 gap-0.5 rounded-full p-1">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCycle(c.id)}
                title={c.label}
                className={`font-mono-tabular flex h-6 items-center justify-center rounded-full text-[11px] font-semibold transition-all ${
                  state.cycleId === c.id
                    ? 'glass-thumb-active'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {c.number}
              </button>
            ))}
          </div>
        </div>

        {/* Frosted Glass Rebirth Rank Card */}
        <div className="glass-tile rounded-xl p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium text-slate-400">Rebirth Rank</div>
              <div className="font-mono-tabular text-lg font-bold leading-tight text-white">
                RB {state.currentRebirth}
                <span className="text-xs font-medium text-slate-500"> / 55</span>
              </div>
            </div>
            <div className="glass-track flex items-center rounded-full p-0.5">
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                aria-label="Decrease Rebirth"
                className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-slate-300 transition-colors hover:bg-white/[0.12] hover:text-white"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                aria-label="Increase Rebirth"
                className="flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold text-slate-300 transition-colors hover:bg-sky-400/20 hover:text-sky-200"
              >
                +
              </button>
            </div>
          </div>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 to-sky-200 transition-all duration-300"
              style={{ width: `${rbPct}%` }}
            />
          </div>
        </div>

        {/* 2x2 Frosted Glass Telemetry Tiles (Chips highlighted in signature Glacial Ice) */}
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <div className="glass-tile rounded-xl px-2.5 py-1.5 min-w-0">
            <div className="text-[10px] font-medium text-slate-400">Credits</div>
            <div className="font-mono-tabular truncate text-[12px] font-bold text-amber-300">
              {state.telemetry.creditsText || '—'}
            </div>
          </div>
          <div className="glass-tile-ice rounded-xl px-2.5 py-1.5 min-w-0">
            <div className="text-[10px] font-medium text-sky-100/85">Chips</div>
            <div className="font-mono-tabular truncate text-[12px] font-bold text-sky-200">
              {state.telemetry.upgradeChipsText || '—'}
            </div>
          </div>
          <div className="glass-tile rounded-xl px-2.5 py-1.5 min-w-0">
            <div className="text-[10px] font-medium text-slate-400">Nova</div>
            <div className="font-mono-tabular truncate text-[12px] font-bold text-violet-300">
              {state.telemetry.novaCrystalsText || '—'}
            </div>
          </div>
          <div className="glass-tile rounded-xl px-2.5 py-1.5 min-w-0">
            <div className="text-[10px] font-medium text-slate-400">Kyber</div>
            <div className="font-mono-tabular truncate text-[12px] font-bold text-emerald-300">
              {state.telemetry.kyberCrystalsText || '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Primary Workspace Navigation */}
      <nav className="hud-scroll flex-1 overflow-y-auto space-y-1 p-2.5" aria-label="Primary sections">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-all whitespace-nowrap ${
                active
                  ? 'glass-thumb-active'
                  : 'border border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta && (
                <span className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${item.metaTone ?? 'text-slate-500'}`}>
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}

        {onUpdateAdvisorOptions && (
          <div className="mt-3 border-t border-white/[0.09] pt-3 px-0.5 space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                Sell Guard
              </span>
              <span className="font-mono-tabular text-[10px] text-emerald-300/90">
                {activeGuardCount}/3
              </span>
            </div>
            {renderSellGuardControls()}
          </div>
        )}
      </nav>

      {/* Bottom Utility Actions */}
      <div className="border-t border-white/[0.09] p-2.5 space-y-1">
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={onOpenTutorial}
            className="flex items-center justify-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.03] px-1.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap"
          >
            <HelpCircle className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            Guide
          </button>
          {onOpenFeedback && (
            <button
              type="button"
              onClick={onOpenFeedback}
              className="flex items-center justify-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.03] px-1.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              Feedback
            </button>
          )}
          <button
            type="button"
            onClick={onOpenTip}
            className="flex items-center justify-center gap-1 rounded-xl border border-rose-300/25 bg-rose-500/10 px-1.5 py-1.5 text-[11px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 hover:text-white whitespace-nowrap"
          >
            <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-400/40 text-rose-300" />
            Tip
          </button>
        </div>

        {isDesktop ? (
          <button
            type="button"
            onClick={onToggleMode}
            className="glass-tile flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 transition-all hover:text-white whitespace-nowrap"
          >
            <span className="flex items-center gap-2">
              <Minimize2 className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              Compact HUD
            </span>
            <kbd className="font-mono-tabular text-[10px] text-slate-400">F10</kbd>
          </button>
        ) : (
          <a
            href="https://github.com/KRAZYsoulzz/droid-tycoon-hud/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
            className="glass-tile flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-sky-200 transition-all hover:text-white whitespace-nowrap"
          >
            Get Desktop Auto-Tracker
          </a>
        )}
      </div>
    </aside>
  );
};
