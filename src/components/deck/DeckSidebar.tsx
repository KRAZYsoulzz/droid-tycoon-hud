import React from 'react';
import {
  Compass,
  FlaskConical,
  Grid3X3,
  Layers,
  Minimize2,
  Radar,
  Route,
  ShieldAlert,
} from 'lucide-react';
import { GAME_DATA } from '../../data';
import type { TrackerState } from '../../store/useTrackerStore';
import type { CycleId } from '../../types/game';
import type { StreamMetricsEvent } from '../../types/global';
import { BrandMark } from '../Badges';

export type DeckTab = 'inventory' | 'rebirths' | 'droidex' | 'fusion' | 'scanner';

interface DeckSidebarProps {
  state: TrackerState;
  activeTab: DeckTab;
  onTabChange: (tab: DeckTab) => void;
  safeToSellCount: number;
  nextRbMet: number;
  nextRbTotal: number;
  droidexPct: number;
  readyFusionCount: number;
  streamMetrics: StreamMetricsEvent | null;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onOpenCycleFinder: () => void;
  onToggleVisitingMode: () => void;
  onToggleMode: () => void;
}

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
  onToggleVisitingMode,
  onToggleMode,
}) => {
  const rbPct = Math.min(100, Math.max(0, (state.currentRebirth / 50) * 100));

  const navItems: Array<{
    id: DeckTab;
    label: string;
    icon: React.ElementType;
    meta?: string;
    metaTone?: string;
  }> = [
    {
      id: 'inventory',
      label: 'Overview',
      icon: Layers,
      meta: safeToSellCount > 0 ? `${safeToSellCount} sell` : String(state.inventory.length),
      metaTone: safeToSellCount > 0 ? 'text-emerald-400' : 'text-zinc-500',
    },
    {
      id: 'rebirths',
      label: 'Rebirth Path',
      icon: Route,
      meta: nextRbTotal > 0 ? `${nextRbMet}/${nextRbTotal}` : 'Max',
      metaTone: nextRbTotal > 0 && nextRbMet === nextRbTotal ? 'text-emerald-400' : 'text-amber-300',
    },
    {
      id: 'droidex',
      label: 'Droidex',
      icon: Grid3X3,
      meta: `${droidexPct}%`,
      metaTone: 'text-zinc-400',
    },
    {
      id: 'fusion',
      label: 'Fusion Lab',
      icon: FlaskConical,
      meta: readyFusionCount > 0 ? `${readyFusionCount} ready` : undefined,
      metaTone: 'text-emerald-400',
    },
    {
      id: 'scanner',
      label: 'Watcher',
      icon: Radar,
      meta: state.autoScanEnabled
        ? streamMetrics
          ? `${streamMetrics.fps.toFixed(0)} fps`
          : 'Live'
        : 'Off',
      metaTone: state.autoScanEnabled ? 'text-emerald-400' : 'text-zinc-500',
    },
  ];

  return (
    <aside className="flex w-[216px] shrink-0 flex-col border-r border-white/[0.075] bg-[#0E1015]">
      {/* Brand Drag Zone */}
      <div className="app-drag flex h-12 items-center gap-2.5 border-b border-white/[0.075] px-4">
        <BrandMark size={22} />
        <span className="font-display text-[15px] font-bold tracking-tight text-white whitespace-nowrap">
          Droid Tycoon
        </span>
      </div>

      {/* Run Cockpit (Cycle + Rebirth + Live Currencies) */}
      <div className="border-b border-white/[0.075] p-3.5 space-y-3">
        {/* Path P1-P6 Selector + Discover Button */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-400">Path</span>
            <button
              type="button"
              onClick={onOpenCycleFinder}
              className="inline-flex items-center gap-1 font-semibold text-amber-400 transition-colors hover:text-amber-300 whitespace-nowrap"
            >
              <Compass className="h-3 w-3" />
              Find Path
            </button>
          </div>
          <div className="grid grid-cols-6 gap-0.5 rounded-lg bg-[#090A0D] p-0.5 border border-white/[0.06]">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCycle(c.id)}
                title={c.label}
                className={`font-mono-tabular rounded-md py-1 text-[11px] font-semibold transition-colors ${
                  state.cycleId === c.id
                    ? 'bg-amber-500 text-[#090A0D]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                P{c.number}
              </button>
            ))}
          </div>
        </div>

        {/* Prominent Rebirth Rank Stepper + Progress Bar */}
        <div className="rounded-lg border border-white/[0.075] bg-[#13161D] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium text-zinc-400">Rank</div>
              <div className="font-mono-tabular text-lg font-bold leading-tight text-white">
                RB {state.currentRebirth}
                <span className="text-xs font-medium text-zinc-500"> / 50</span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                aria-label="Decrease Rebirth"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.09] bg-[#090A0D] text-sm font-semibold text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                aria-label="Increase Rebirth"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.09] bg-[#090A0D] text-sm font-semibold text-zinc-300 transition-colors hover:border-amber-400/50 hover:text-amber-300"
              >
                +
              </button>
            </div>
          </div>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-amber-500 transition-all duration-300"
              style={{ width: `${rbPct}%` }}
            />
          </div>
        </div>

        {/* Clean 2x2 Tabular Currencies */}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 px-0.5 text-xs">
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-zinc-500">Credits</div>
            <div className="font-mono-tabular truncate text-[13px] font-semibold text-amber-300">
              {state.telemetry.creditsText || '0'}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-zinc-500">Chips</div>
            <div className="font-mono-tabular truncate text-[13px] font-semibold text-white">
              {state.telemetry.upgradeChipsText || '0'}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-zinc-500">Nova</div>
            <div className="font-mono-tabular truncate text-[13px] font-semibold text-violet-300">
              {state.telemetry.novaCrystalsText || '0'}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-zinc-500">Kyber</div>
            <div className="font-mono-tabular truncate text-[13px] font-semibold text-emerald-300">
              {state.telemetry.kyberCrystalsText || '0'}
            </div>
          </div>
        </div>
      </div>

      {/* Primary Workspace Navigation */}
      <nav className="flex-1 space-y-0.5 p-2.5" aria-label="Primary sections">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white/[0.09] text-white'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-amber-400' : 'text-zinc-500'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta && (
                <span className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${item.metaTone ?? 'text-zinc-500'}`}>
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Utility Actions */}
      <div className="border-t border-white/[0.075] p-2.5 space-y-1">
        <button
          type="button"
          onClick={onToggleVisitingMode}
          className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            state.visitingMode
              ? 'bg-amber-500/15 text-amber-300'
              : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            Visiting Mode
          </span>
          <span className="font-mono-tabular text-[11px] font-semibold">
            {state.visitingMode ? 'ON' : 'OFF'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleMode}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap"
        >
          <span className="flex items-center gap-2">
            <Minimize2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            Compact HUD
          </span>
          <kbd className="font-mono-tabular text-[10px] text-zinc-500">F10</kbd>
        </button>
      </div>
    </aside>
  );
};
