import React, { useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Coins,
  Cpu,
  Eye,
  EyeOff,
  Gem,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Radar,
  ScanSearch,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { GAME_DATA, RARITY_STYLES, VARIANT_ORDER, VARIANT_RANK, VARIANT_STYLES, getNextVariant } from '../data';
import { getNextRebirthProgress, getUpcomingNeeds } from '../lib/sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type { AdvisorOptions, CycleId, OwnedDroid, SellVerdict, VariantId } from '../types/game';
import { RarityBadge, VariantBadge, VerdictBadge } from './Badges';

interface CompactHudProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  isClickThrough: boolean;
  isScanning: boolean;
  onToggleMode: () => void;
  onToggleClickThrough: () => void;
  onScanNow: () => void;
  onToggleAutoScan: () => void;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onAddDroid: (droidId: string, variant: VariantId) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onMinimize: () => void;
  onClose: () => void;
}

type FilterTab = 'all' | 'sell' | 'keep' | 'needed';

const ALL_DROID_NAMES = Object.keys(GAME_DATA.droids).sort();

export const CompactHud: React.FC<CompactHudProps> = ({
  state,
  verdicts,
  isClickThrough,
  isScanning,
  onToggleMode,
  onToggleClickThrough,
  onScanNow,
  onToggleAutoScan,
  onChangeCycle,
  onChangeRebirth,
  onUpdateAdvisorOptions,
  onAddDroid,
  onUpgradeDroid,
  onRemoveDroid,
  onMinimize,
  onClose,
}) => {
  const [tab, setTab] = useState<FilterTab>('all');
  const [quickDroid, setQuickDroid] = useState('J09-4MN');
  const [quickVariant, setQuickVariant] = useState<VariantId>('BASE');

  const nextRb = useMemo(
    () => getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth),
    [state.inventory, state.cycleId, state.currentRebirth]
  );

  const upcomingNeeds = useMemo(
    () =>
      getUpcomingNeeds(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions.lookaheadScope,
        state.advisorOptions.targetRebirth
      ),
    [
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth,
    ]
  );

  const safeToSellItems = useMemo(
    () => state.inventory.filter((item) => verdicts[item.uid]?.kind === 'SAFE_TO_SELL'),
    [state.inventory, verdicts]
  );

  const totalSellChips = useMemo(
    () => safeToSellItems.reduce((sum, item) => sum + (verdicts[item.uid]?.estimatedChips ?? 0), 0),
    [safeToSellItems, verdicts]
  );

  const filteredInventory = useMemo(() => {
    if (tab === 'sell') return safeToSellItems;
    if (tab === 'keep') return state.inventory.filter((item) => verdicts[item.uid]?.kind !== 'SAFE_TO_SELL');
    return state.inventory;
  }, [tab, state.inventory, safeToSellItems, verdicts]);

  const latestAlert = state.alerts[0];

  const superRbGoal = state.superRebirth;
  const superRbRankMet = state.currentRebirth >= superRbGoal.requiredRebirthRank;
  const superRbDroidMet = useMemo(() => {
    if (!superRbGoal.requiredVariant || !superRbGoal.requiredRarity) return false;
    const reqRank = VARIANT_RANK[superRbGoal.requiredVariant] ?? 1;
    return state.inventory.some(
      (item) =>
        GAME_DATA.droids[item.droidId]?.rarity === superRbGoal.requiredRarity &&
        (VARIANT_RANK[item.variant] ?? 1) >= reqRank
    );
  }, [state.inventory, superRbGoal.requiredRarity, superRbGoal.requiredVariant]);

  return (
    <div
      className="beskar-shell flex h-full w-full flex-col overflow-hidden rounded-2xl border border-cyan-400/30 shadow-[0_0_32px_rgba(6,182,212,0.18)]"
      style={{ opacity: state.overlayOpacity }}
    >
      {/* Top Drag Titlebar */}
      <div className="app-drag flex items-center justify-between border-b border-cyan-500/20 bg-slate-950/75 px-3 py-2">
        <div className="flex items-center gap-2">
          <img
            src="./art/datapad-emblem.png"
            alt="Emblem"
            className="h-6 w-6 rounded-md border border-cyan-400/40 object-cover"
          />
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-cyan-100 uppercase">
              <span>Droid HUD</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                  state.autoScanEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${state.autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                {state.autoScanEnabled ? 'LIVE' : 'IDLE'}
              </span>
            </div>
          </div>
        </div>

        <div className="app-no-drag flex items-center gap-1">
          <button
            onClick={onToggleAutoScan}
            title={state.autoScanEnabled ? 'Pause live watcher' : 'Start live watcher'}
            className={`rounded-md p-1.5 text-xs transition ${
              state.autoScanEnabled
                ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {state.autoScanEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={onScanNow}
            title="Scan screen now (F9)"
            className="rounded-md bg-cyan-500/15 p-1.5 text-cyan-300 transition hover:bg-cyan-500/30"
          >
            <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={onToggleClickThrough}
            title="Toggle click-through lock (F8)"
            className={`rounded-md p-1.5 transition ${
              isClickThrough
                ? 'bg-amber-500/25 text-amber-300'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={onToggleMode}
            title="Open Full Command Deck (F10)"
            className="rounded-md bg-slate-800/80 p-1.5 text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onMinimize}
            title="Minimize"
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onClose}
            title="Quit"
            className="rounded-md p-1 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Click-through warning banner */}
      {isClickThrough && (
        <div className="bg-amber-500/20 px-3 py-1 text-center text-[10px] font-bold tracking-wider text-amber-200 uppercase border-b border-amber-400/30">
          {'HUD Locked (Click-Through) \u2022 Press F8 to Unlock'}
        </div>
      )}

      {/* Path & Rebirth Selector + Telemetry Strip */}
      <div className="border-b border-slate-800/90 bg-slate-950/60 px-3 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <select
            value={state.cycleId}
            onChange={(e) => onChangeCycle(e.target.value as CycleId)}
            className="rounded-lg border border-cyan-500/35 bg-slate-900/90 px-2 py-1 text-xs font-semibold text-cyan-200 outline-none focus:border-cyan-400"
          >
            {GAME_DATA.cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <span
              title={`Super Rebirth Rank ${superRbGoal.superRebirthRank}`}
              className="inline-flex items-center gap-1 rounded-lg border border-purple-400/40 bg-purple-500/15 px-1.5 py-0.5 text-[11px] font-bold text-purple-200 whitespace-nowrap"
            >
              <Sparkles className="h-3 w-3 text-purple-300" />
              SRB {superRbGoal.superRebirthRank}
            </span>

            <div className="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5">
              <button
                onClick={() => onChangeRebirth(state.currentRebirth - 1)}
                className="rounded px-1 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                -
              </button>
              <span className="px-1.5 text-xs font-bold text-amber-300">
                RB {state.currentRebirth}
              </span>
              <button
                onClick={() => onChangeRebirth(state.currentRebirth + 1)}
                className="rounded px-1 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Live Telemetry Chips */}
        <div className="grid grid-cols-4 gap-1 text-[10px]">
          <div
            title="Credits"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/75 px-1.5 py-1"
          >
            <Coins className="h-3 w-3 text-amber-400 shrink-0" />
            <span className="truncate font-semibold text-amber-200">{state.telemetry.creditsText || '0'}</span>
          </div>
          <div
            title="Upgrade Chips"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/75 px-1.5 py-1"
          >
            <Cpu className="h-3 w-3 text-orange-400 shrink-0" />
            <span className="truncate font-semibold text-orange-200">{state.telemetry.upgradeChipsText || '0'}</span>
          </div>
          <div
            title="Nova Crystals"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/75 px-1.5 py-1"
          >
            <Sparkles className="h-3 w-3 text-purple-400 shrink-0" />
            <span className="truncate font-semibold text-purple-200">{state.telemetry.novaCrystalsText || '0'}</span>
          </div>
          <div
            title="Kyber Crystals"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/75 px-1.5 py-1"
          >
            <Gem className="h-3 w-3 text-emerald-400 shrink-0" />
            <span className="truncate font-semibold text-emerald-200">{state.telemetry.kyberCrystalsText || '0'}</span>
          </div>
        </div>
      </div>

      {/* Sandcrawler Live Alert Banner */}
      {latestAlert && Date.now() - latestAlert.timestamp < 120_000 && (
        <div className="flex items-center justify-between gap-2 border-b border-orange-400/30 bg-orange-500/15 px-3 py-1.5 text-[11px] text-orange-200">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-orange-300 animate-pulse" />
            <span className="truncate font-medium">
              Sandcrawler: {VARIANT_STYLES[latestAlert.variant].label}{' '}
              {latestAlert.rarity ? `(${latestAlert.rarity})` : ''}
            </span>
          </div>
          {latestAlert.isNeeded && (
            <span className="shrink-0 rounded bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">
              NEEDED
            </span>
          )}
        </div>
      )}

      {/* Next Rebirth Target Card */}
      {nextRb.step && (
        <div className="border-b border-slate-800/80 bg-slate-900/50 px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-cyan-300 uppercase">
              Next: RB {nextRb.step.to} ({nextRb.metCount}/3)
            </span>
            <span className="text-[11px] font-semibold text-amber-300">
              {nextRb.step.credits} cr
              {nextRb.step.unlocks ? ` \u2022 ${nextRb.step.unlocks}` : ''}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {nextRb.slots.map((slot) => {
              const colorClass =
                slot.status === 'MET'
                  ? 'border-emerald-400/50 bg-emerald-500/10'
                  : slot.status === 'UPGRADE_OWNED'
                  ? 'border-amber-400/50 bg-amber-500/10'
                  : 'border-rose-500/40 bg-rose-500/10';
              return (
                <div
                  key={slot.droid}
                  className={`rounded-lg border px-2 py-1.5 ${colorClass}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-bold text-slate-100">
                      {slot.droid}
                    </span>
                    {slot.status === 'MET' && (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <VariantBadge variant={slot.requiredTier} compact />
                    <span className="text-[9px] font-semibold text-slate-300">
                      {slot.status === 'MET'
                        ? slot.fulfilledViaShortcut
                          ? `via ${slot.fulfilledViaShortcut}`
                          : 'READY'
                        : slot.status === 'UPGRADE_OWNED'
                        ? `OWN ${VARIANT_STYLES[slot.matchedOwned!.variant].short}`
                        : 'NEED'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Super Rebirth Goal Strip */}
      {(superRbGoal.requiredRebirthRank > 0 || (superRbGoal.requiredVariant && superRbGoal.requiredRarity)) && (
        <div className="flex items-center justify-between gap-2 border-b border-purple-500/20 bg-purple-950/20 px-3 py-1 text-[10px]">
          <div className="flex items-center gap-1.5 font-bold text-purple-200 whitespace-nowrap">
            <Sparkles className="h-3 w-3 text-purple-300 shrink-0" />
            <span>SRB {superRbGoal.superRebirthRank + 1}</span>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`rounded border px-1.5 py-0.5 font-bold whitespace-nowrap ${
                superRbRankMet
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-900/80 text-slate-300'
              }`}
            >
              RB {state.currentRebirth}/{superRbGoal.requiredRebirthRank}
            </span>
            {superRbGoal.requiredVariant && superRbGoal.requiredRarity && (
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-bold truncate ${
                  superRbDroidMet
                    ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-amber-400/45 bg-amber-500/10 text-amber-200'
                }`}
              >
                {superRbDroidMet && <CheckCircle2 className="h-2.5 w-2.5 shrink-0 text-emerald-300" />}
                {VARIANT_STYLES[superRbGoal.requiredVariant].short}{' '}
                {RARITY_STYLES[superRbGoal.requiredRarity].label}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Compact Sell Advisor Goal Strip */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/60 px-3 py-1 text-[10px]">
        <span className="font-bold uppercase tracking-wider text-slate-400">Sell Guard</span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() =>
              onUpdateAdvisorOptions({
                lookaheadScope:
                  state.advisorOptions.lookaheadScope === 'target' ? 'all' : 'target',
              })
            }
            title="Toggle protecting all rebirths (to 50) vs up to your Goal RB"
            className={`rounded border px-1.5 py-0.5 font-bold transition ${
              state.advisorOptions.lookaheadScope === 'target'
                ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {state.advisorOptions.lookaheadScope === 'target'
              ? `Goal: RB ${state.advisorOptions.targetRebirth}`
              : state.advisorOptions.lookaheadScope === 'next10'
              ? 'Next 10 RBs'
              : state.advisorOptions.lookaheadScope === 'next5'
              ? 'Next 5 RBs'
              : 'All (to RB 50)'}
          </button>
          {state.advisorOptions.lookaheadScope === 'target' && (
            <div className="flex items-center gap-0.5">
              <button
                onClick={() =>
                  onUpdateAdvisorOptions({
                    targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                  })
                }
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-bold text-slate-300 hover:bg-slate-800"
              >
                -
              </button>
              <button
                onClick={() =>
                  onUpdateAdvisorOptions({
                    targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                  })
                }
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-bold text-slate-300 hover:bg-slate-800"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/50 px-3 py-1.5">
        <div className="flex items-center gap-1">
          {(
            [
              ['all', `Base (${state.inventory.length})`],
              ['sell', `Sell (${safeToSellItems.length})`],
              ['keep', 'Keep'],
              ['needed', `Need (${upcomingNeeds.filter((n) => n.status !== 'READY').length})`],
            ] as Array<[FilterTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                tab === id
                  ? id === 'sell'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                    : 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/50'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {safeToSellItems.length > 0 && (
          <span className="text-[10px] font-bold text-emerald-300">
            +{totalSellChips} chips
          </span>
        )}
      </div>

      {/* Main Scrollable List */}
      <div className="hud-scroll flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 30)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-slate-900/75 px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-slate-100">{need.droidId}</span>
                      {meta && <RarityBadge rarity={meta.rarity} compact />}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      First RB {need.firstNeededRb}
                      {need.forFusionOf.length > 0 ? ` \u2022 Fuse: ${need.forFusionOf.join(', ')}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <VariantBadge variant={need.maxRequiredVariant} />
                    <button
                      onClick={() => onAddDroid(need.droidId, need.maxRequiredVariant)}
                      title="Add to base inventory"
                      className="rounded bg-cyan-500/20 p-1 text-cyan-300 hover:bg-cyan-500/35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center text-center text-xs text-slate-400">
            <p className="font-semibold text-slate-300">No droids in this view</p>
            <p className="mt-1 text-[11px]">Press F9 on a Droid Card or add one below.</p>
          </div>
        ) : (
          filteredInventory.map((item: OwnedDroid) => {
            const meta = GAME_DATA.droids[item.droidId];
            const verdict = verdicts[item.uid];
            const nextVar = getNextVariant(item.variant);
            const isSell = verdict?.kind === 'SAFE_TO_SELL';

            return (
              <div
                key={item.uid}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                  isSell
                    ? 'border-emerald-500/35 bg-emerald-950/20'
                    : 'border-slate-800/90 bg-slate-900/75'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-slate-100">
                      {item.droidId}
                    </span>
                    <VariantBadge variant={item.variant} compact />
                    {meta && <RarityBadge rarity={meta.rarity} compact />}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    {verdict && <VerdictBadge verdict={verdict} compact />}
                    <span className="text-[9px] uppercase text-slate-500">
                      {item.location}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className="rounded border border-amber-400/30 bg-amber-500/10 p-1 text-amber-300 transition hover:bg-amber-500/25"
                    >
                      <ArrowUpCircle className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => onRemoveDroid(item.uid)}
                    title="Mark as sold / remove"
                    className={`rounded border p-1 transition ${
                      isSell
                        ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/35'
                        : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Quick-Add Bar */}
      <div className="border-t border-cyan-500/20 bg-slate-950/85 px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <select
            value={quickDroid}
            onChange={(e) => setQuickDroid(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-100 outline-none focus:border-cyan-400"
          >
            {ALL_DROID_NAMES.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] font-medium text-slate-100 outline-none focus:border-cyan-400"
          >
            {VARIANT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VARIANT_STYLES[v].label}
              </option>
            ))}
          </select>
          <button
            onClick={() => onAddDroid(quickDroid, quickVariant)}
            className="inline-flex items-center gap-1 rounded-md bg-cyan-500/25 px-2.5 py-1 text-[11px] font-bold text-cyan-100 border border-cyan-400/50 transition hover:bg-cyan-500/40"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
          <span>{'F8 Lock \u2022 F9 Scan \u2022 F10 Deck'}</span>
          <button
            onClick={onToggleMode}
            className="font-semibold text-cyan-400 hover:text-cyan-300"
          >
            {'Open Full Deck \u203A'}
          </button>
        </div>
      </div>
    </div>
  );
};
