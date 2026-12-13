import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Radar,
  ScanSearch,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { LastScanInfo } from '../App';
import workshopBannerImg from '../assets/images/workshop_datapad_banner_1797089853370.jpg';
import {
  GAME_DATA,
  RARITY_STYLES,
  VARIANT_ORDER,
  VARIANT_RANK,
  VARIANT_STYLES,
  formatChipCost,
  getNextVariant,
} from '../data';
import { getNextRebirthProgress, getUpcomingNeeds } from '../lib/sellAdvisor';
import type { TrackerState } from '../store/useTrackerStore';
import type {
  AdvisorOptions,
  CycleId,
  OwnedDroid,
  SellVerdict,
  UndoableNotice,
  VariantId,
} from '../types/game';
import type { StreamMetricsEvent, UpdateStatusEvent } from '../types/global';
import { ActionAlertBanner } from './ActionAlertBanner';
import { BrandMark, RarityBadge, VariantBadge, VerdictBadge } from './Badges';

interface CompactHudProps {
  state: TrackerState;
  verdicts: Record<string, SellVerdict>;
  isClickThrough: boolean;
  isScanning: boolean;
  lastScanInfo: LastScanInfo | null;
  streamMetrics: StreamMetricsEvent | null;
  updateStatus?: UpdateStatusEvent | null;
  onInstallUpdate?: () => void;
  undoNotice: UndoableNotice | null;
  onUndoNotice: () => void;
  onDismissUndo: () => void;
  onToggleMode: () => void;
  onToggleClickThrough: () => void;
  onScanNow: () => void;
  onToggleAutoScan: () => void;
  onToggleVisitingMode: () => void;
  onChangeCycle: (cycleId: CycleId) => void;
  onChangeRebirth: (rb: number) => void;
  onCompleteRebirth: (nextRb: number) => void;
  onUpdateAdvisorOptions: (patch: Partial<AdvisorOptions>) => void;
  onAddDroid: (droidId: string, variant: VariantId) => void;
  onFulfillRebirthReq: (droidId: string, requiredTier: VariantId) => void;
  onUpgradeDroid: (uid: string) => void;
  onRemoveDroid: (uid: string) => void;
  onSellAllSafe: (uids: string[]) => void;
  onMinimize: () => void;
  onClose: () => void;
}

type FilterTab = 'sell' | 'all' | 'keep' | 'needed';

const ALL_DROIDS = Object.values(GAME_DATA.droids).sort((a, b) => a.name.localeCompare(b.name));

export const CompactHud: React.FC<CompactHudProps> = ({
  state,
  verdicts,
  isClickThrough,
  isScanning,
  lastScanInfo,
  streamMetrics,
  updateStatus,
  onInstallUpdate,
  undoNotice,
  onUndoNotice,
  onDismissUndo,
  onToggleMode,
  onToggleClickThrough,
  onScanNow,
  onToggleAutoScan,
  onToggleVisitingMode,
  onChangeCycle,
  onChangeRebirth,
  onCompleteRebirth,
  onUpdateAdvisorOptions,
  onAddDroid,
  onFulfillRebirthReq,
  onUpgradeDroid,
  onRemoveDroid,
  onSellAllSafe,
  onMinimize,
  onClose,
}) => {
  const [tab, setTab] = useState<FilterTab>('all');
  const [quickQuery, setQuickQuery] = useState('');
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

  const filteredInventory = useMemo(() => {
    if (tab === 'sell') return safeToSellItems;
    if (tab === 'keep') {
      return state.inventory.filter((item) => verdicts[item.uid]?.kind !== 'SAFE_TO_SELL');
    }
    return state.inventory;
  }, [tab, state.inventory, safeToSellItems, verdicts]);

  const latestDroid = useMemo(() => {
    if (state.inventory.length === 0) return null;
    return [...state.inventory].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }, [state.inventory]);

  const quickMatches = useMemo(() => {
    const q = quickQuery.trim().toUpperCase();
    if (!q) return [];
    return ALL_DROIDS.filter((d) => d.name.includes(q)).slice(0, 5);
  }, [quickQuery]);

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

  const missingNeedCount = useMemo(
    () => upcomingNeeds.filter((n) => n.status !== 'READY').length,
    [upcomingNeeds]
  );

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const match = quickMatches[0];
    if (!match) return;
    onAddDroid(match.id, quickVariant);
    setQuickQuery('');
  };

  const latestVerdict = latestDroid ? verdicts[latestDroid.uid] : null;
  const latestIsSell = latestVerdict?.kind === 'SAFE_TO_SELL';

  const activeCycle = GAME_DATA.cycles.find((c) => c.id === state.cycleId);
  const superVariantStyle = superRbGoal.requiredVariant
    ? VARIANT_STYLES[superRbGoal.requiredVariant]
    : null;
  const superRarityStyle = superRbGoal.requiredRarity
    ? RARITY_STYLES[superRbGoal.requiredRarity]
    : null;

  return (
    <div
      className="carbon-shell flex h-full w-full flex-col overflow-hidden rounded-2xl border border-white/[0.12] text-zinc-100"
      style={{ opacity: state.overlayOpacity }}
    >
      {/* Top Datapad Header + Telemetry */}
      <div className="relative shrink-0 overflow-hidden border-b border-white/[0.08] bg-[#0B0E15]">
        <img
          src={workshopBannerImg}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20 mix-blend-screen"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0A0D14]/70 via-[#0A0D14]/88 to-[#0B0E15]"
          aria-hidden="true"
        />

        {/* Drag Bar */}
        <header className="app-drag relative z-10 flex h-11 items-center justify-between gap-2 px-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={24} />
            <div className="min-w-0 leading-tight">
              <div className="font-display truncate text-[13px] font-bold tracking-tight text-white">
                Droid Tycoon
              </div>
              <div className="text-[10px] font-medium text-zinc-400 truncate">
                {activeCycle ? `Path ${activeCycle.number}` : 'Workshop Datapad'}
              </div>
            </div>
          </div>

          <div className="app-no-drag flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleAutoScan}
              title={
                state.autoScanEnabled
                  ? streamMetrics
                    ? `${streamMetrics.engine || 'Live'} · ${streamMetrics.fps.toFixed(0)} FPS (${streamMetrics.captureMs.toFixed(1)}ms)`
                    : `Watcher Active${lastScanInfo ? ` · ${lastScanInfo.elapsedMs}ms` : ''}`
                  : 'Watcher Paused — click to start'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                state.autoScanEnabled
                  ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  state.autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
                aria-hidden="true"
              />
              {state.autoScanEnabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              <span>
                {state.autoScanEnabled
                  ? streamMetrics
                    ? `Live · ${streamMetrics.fps.toFixed(0)} FPS`
                    : 'Live'
                  : 'Paused'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleVisitingMode}
              title="Visiting Mode (pause auto-add on another player's base)"
              className={`rounded-lg p-1.5 transition-colors ${
                state.visitingMode
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onScanNow}
              title="Scan screen now (F9)"
              className="rounded-lg p-1.5 text-amber-300 transition-colors hover:bg-amber-500/15"
            >
              <ScanSearch className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onToggleClickThrough}
              title="Click-through lock (F8)"
              className={`rounded-lg p-1.5 transition-colors ${
                isClickThrough
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {isClickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onToggleMode}
              title="Open Full Command Deck (F10)"
              className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onMinimize}
              title="Minimize"
              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Live Telemetry Bar */}
        <div className="relative z-10 grid grid-cols-4 gap-1.5 px-3.5 pb-2.5">
          {[
            { label: 'Credits', val: state.telemetry.creditsText || '—', accent: 'text-amber-300' },
            { label: 'Chips', val: state.telemetry.upgradeChipsText || '—', accent: 'text-sky-300' },
            { label: 'Nova', val: state.telemetry.novaCrystalsText || '—', accent: 'text-indigo-300' },
            { label: 'Kyber', val: state.telemetry.kyberCrystalsText || '—', accent: 'text-emerald-300' },
          ].map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-white/[0.07] bg-black/40 px-2 py-1.5 backdrop-blur-sm"
            >
              <div className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                {m.label}
              </div>
              <div className={`font-mono-tabular truncate text-xs font-bold ${m.accent}`}>
                {m.val}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Contextual Banners */}
      {updateStatus?.state === 'downloaded' && (
        <div className="flex items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-500/15 px-3.5 py-1.5 text-[11px] text-emerald-200">
          <span className="truncate font-semibold">
            Update v{updateStatus.version} ready
          </span>
          <button
            type="button"
            onClick={onInstallUpdate}
            className="shrink-0 rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-[#090A0D] hover:bg-emerald-400"
          >
            Restart & Update
          </button>
        </div>
      )}

      {isClickThrough && (
        <div className="border-b border-amber-500/30 bg-amber-500/15 px-3.5 py-1 text-center text-[11px] font-semibold text-amber-300">
          Click-Through Locked · Press F8 to Unlock
        </div>
      )}

      {state.visitingMode && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5 text-[11px] text-amber-200">
          <span className="truncate font-medium">Visiting Mode — Auto-logging paused</span>
          <button
            type="button"
            onClick={onToggleVisitingMode}
            className="shrink-0 font-semibold text-amber-300 hover:underline"
          >
            Resume
          </button>
        </div>
      )}

      {undoNotice && (
        <ActionAlertBanner
          notice={undoNotice}
          onUndo={onUndoNotice}
          onDismiss={onDismissUndo}
          compact
        />
      )}

      {latestAlert && Date.now() - latestAlert.timestamp < 120_000 && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-[#16120B] px-3.5 py-1.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 truncate">
            <Radar className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="truncate font-medium">
              Sandcrawler Spawn:{' '}
              <span className={VARIANT_STYLES[latestAlert.variant].text}>
                {VARIANT_STYLES[latestAlert.variant].label}
              </span>
              {latestAlert.rarity && (
                <>
                  {' · '}
                  <span className={RARITY_STYLES[latestAlert.rarity].text}>
                    {RARITY_STYLES[latestAlert.rarity].label}
                  </span>
                </>
              )}
            </span>
          </div>
          {latestAlert.isNeeded && (
            <span className="shrink-0 font-bold text-emerald-400">Needed</span>
          )}
        </div>
      )}

      {/* Latest Scanned Droid Spotlight */}
      {latestDroid && latestVerdict && (
        <div
          className={`flex items-center justify-between gap-2 border-b px-3.5 py-2 ${
            latestIsSell
              ? 'border-emerald-500/25 bg-emerald-500/[0.08]'
              : 'border-white/[0.075] bg-[#121620]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display truncate text-xs font-bold text-white">
              {latestDroid.droidId}
            </span>
            <VariantBadge variant={latestDroid.variant} />
          </div>
          <VerdictBadge verdict={latestVerdict} />
        </div>
      )}

      {/* Path + Rebirth Progress */}
      <section className="border-b border-white/[0.08] bg-[#0D1017] px-3.5 py-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#080A0F] p-0.5">
            {GAME_DATA.cycles.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCycle(c.id)}
                title={c.label}
                className={`font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  state.cycleId === c.id
                    ? 'bg-amber-400 text-[#090A0D]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {c.number}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-lg border border-white/[0.09] bg-[#131722]">
            <button
              type="button"
              onClick={() => onChangeRebirth(state.currentRebirth - 1)}
              aria-label="Decrease Rebirth"
              className="px-2 py-0.5 text-xs font-bold text-zinc-400 hover:text-white"
            >
              −
            </button>
            <span className="font-mono-tabular px-2 text-xs font-bold text-amber-300 whitespace-nowrap">
              Rebirth {state.currentRebirth}
            </span>
            <button
              type="button"
              onClick={() => onChangeRebirth(state.currentRebirth + 1)}
              aria-label="Increase Rebirth"
              className="px-2 py-0.5 text-xs font-bold text-zinc-400 hover:text-white"
            >
              +
            </button>
          </div>
        </div>

        {/* Next Rebirth Requirement Cards */}
        {nextRb.step && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-display font-bold text-white whitespace-nowrap">
                  Next: Rebirth {nextRb.step.to}
                </span>
                <span
                  className={`font-mono-tabular font-bold ${
                    nextRb.metCount === nextRb.slots.length ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  ({nextRb.metCount}/3)
                </span>
                <span className="font-mono-tabular truncate text-zinc-400">
                  · {nextRb.step.credits}
                </span>
              </div>

              {nextRb.slots.length > 0 && nextRb.metCount === nextRb.slots.length ? (
                <button
                  type="button"
                  onClick={() => onCompleteRebirth(nextRb.step!.to)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold text-[#090A0D] whitespace-nowrap hover:bg-emerald-400"
                >
                  <Check className="h-3 w-3" />
                  Complete Rebirth {nextRb.step.to}
                </button>
              ) : (
                nextRb.step.unlocks && (
                  <span className="truncate text-[10px] font-medium text-zinc-400">
                    {nextRb.step.unlocks}
                  </span>
                )
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {nextRb.slots.map((slot) => {
                const isMet = slot.status === 'MET';
                const isUpgrade = slot.status === 'UPGRADE_OWNED';
                const vStyle = VARIANT_STYLES[slot.requiredTier];
                const ownedStyle = slot.matchedOwned ? VARIANT_STYLES[slot.matchedOwned.variant] : null;
                const hint = isMet
                  ? slot.fulfilledViaShortcut
                    ? `Via ${slot.fulfilledViaShortcut}`
                    : 'Ready'
                  : 'Needed';

                return (
                  <button
                    key={slot.droid}
                    type="button"
                    title={
                      isMet
                        ? 'Click to unmark owned'
                        : isUpgrade && ownedStyle
                        ? `Have ${ownedStyle.label} → Upgrade to ${vStyle.label}${
                            typeof slot.upgradeChipsNeeded === 'number'
                              ? ` (${slot.upgradeChipsNeeded.toLocaleString()} chips)`
                              : ''
                          }`
                        : 'Click to mark owned'
                    }
                    onClick={() => onFulfillRebirthReq(slot.droid, slot.requiredTier)}
                    className={`relative overflow-hidden rounded-lg border text-left cursor-pointer transition-all ${
                      isMet
                        ? 'border-emerald-500/35 bg-emerald-500/[0.08] hover:border-emerald-400/55 hover:bg-emerald-500/[0.15]'
                        : isUpgrade
                        ? 'border-amber-400/40 bg-amber-500/[0.08] hover:bg-amber-500/[0.15]'
                        : 'border-white/[0.09] bg-[#151923] hover:border-amber-400/50 hover:bg-[#1A202D]'
                    }`}
                  >
                    <div className={`h-[3px] w-full ${vStyle.bar}`} aria-hidden="true" />
                    <div className="px-2 py-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-display truncate text-[11px] font-bold text-white">
                          {slot.droid}
                        </span>
                        {isMet ? (
                          <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                        ) : isUpgrade ? (
                          <ArrowUp className="h-3 w-3 shrink-0 text-amber-300" />
                        ) : null}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                        {isUpgrade && ownedStyle ? (
                          <div className="min-w-0 w-full space-y-0.5">
                            <div className="flex items-center gap-1 truncate font-semibold">
                              <span className={ownedStyle.text}>{ownedStyle.short}</span>
                              <span className="text-zinc-500" aria-hidden="true">→</span>
                              <span className={vStyle.text}>{vStyle.short}</span>
                            </div>
                            {typeof slot.upgradeChipsNeeded === 'number' && (
                              <div
                                className="font-mono-tabular truncate text-[10px] font-semibold text-sky-300"
                                title={`${slot.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                              >
                                {formatChipCost(slot.upgradeChipsNeeded)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            <span className={`font-semibold ${vStyle.text}`}>{vStyle.label}</span>
                            <span
                              className={`truncate font-semibold ${
                                isMet ? 'text-emerald-300' : 'text-zinc-500'
                              }`}
                            >
                              {hint}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Super Rebirth + Protection Scope */}
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 truncate text-zinc-400">
                <span className="font-semibold text-violet-300 whitespace-nowrap">
                  Super Rebirth {superRbGoal.superRebirthRank + 1}
                </span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span className={`font-mono-tabular font-semibold ${superRbRankMet ? 'text-emerald-400' : 'text-zinc-300'}`}>
                  {state.currentRebirth}/{superRbGoal.requiredRebirthRank}
                </span>
                {superVariantStyle && superRarityStyle && (
                  <>
                    <span className="text-zinc-600" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 truncate font-semibold">
                      {superRbDroidMet ? (
                        <span className="text-emerald-400">
                          {superVariantStyle.label} {superRarityStyle.label}
                        </span>
                      ) : (
                        <>
                          <span className={superVariantStyle.text}>{superVariantStyle.label}</span>
                          <span className={superRarityStyle.text}>{superRarityStyle.label}</span>
                        </>
                      )}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvisorOptions({
                      lookaheadScope:
                        state.advisorOptions.lookaheadScope === 'target' ? 'all' : 'target',
                    })
                  }
                  className="font-mono-tabular rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:bg-white/[0.10] whitespace-nowrap"
                >
                  {state.advisorOptions.lookaheadScope === 'target'
                    ? `Target: Rebirth ${state.advisorOptions.targetRebirth}`
                    : state.advisorOptions.lookaheadScope === 'next10'
                    ? 'Guard +10 Rebirths'
                    : state.advisorOptions.lookaheadScope === 'next5'
                    ? 'Guard +5 Rebirths'
                    : 'Protect All'}
                </button>
                {state.advisorOptions.lookaheadScope === 'target' && (
                  <div className="flex items-center rounded-md border border-white/[0.09] bg-[#131722]">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.max(1, state.advisorOptions.targetRebirth - 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-zinc-400 hover:text-white"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAdvisorOptions({
                          targetRebirth: Math.min(50, state.advisorOptions.targetRebirth + 1),
                        })
                      }
                      className="px-1.5 py-0.5 text-[10px] font-bold text-zinc-400 hover:text-white"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Roster Filter Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.075] bg-[#10141D] px-3.5 py-2">
        <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[#080A0F] p-0.5">
          {(
            [
              ['all', `Base (${state.inventory.length})`],
              ['sell', `Sell (${safeToSellItems.length})`],
              ['keep', 'Keep'],
              ['needed', `Need (${missingNeedCount})`],
            ] as Array<[FilterTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                tab === id
                  ? id === 'sell'
                    ? 'bg-emerald-500 text-[#090A0D]'
                    : 'bg-white/[0.14] text-white'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {safeToSellItems.length > 0 && (
          <button
            type="button"
            onClick={() => onSellAllSafe(safeToSellItems.map((i) => i.uid))}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-[#090A0D] whitespace-nowrap hover:bg-emerald-400"
          >
            <Trash2 className="h-3 w-3" />
            Sell All ({safeToSellItems.length})
          </button>
        )}
      </div>

      {/* Scrollable Droid List */}
      <div className="hud-scroll flex-1 divide-y divide-white/[0.055] overflow-y-auto bg-[#090B10]">
        {tab === 'needed' ? (
          upcomingNeeds
            .filter((n) => n.status !== 'READY')
            .slice(0, 35)
            .map((need) => {
              const meta = GAME_DATA.droids[need.droidId];
              const isUpgradeNeed = need.status === 'NEEDS_UPGRADE' && Boolean(need.bestOwnedVariant);
              return (
                <div
                  key={need.droidId}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-display truncate text-[13px] font-bold text-white">
                        {need.droidId}
                      </span>
                      {meta && <RarityBadge rarity={meta.rarity} />}
                      <span className="font-mono-tabular text-[11px] font-semibold text-amber-300">
                        RB {need.firstNeededRb}
                      </span>
                    </div>
                    {isUpgradeNeed && need.bestOwnedVariant ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
                        <span className="text-zinc-500">Have</span>
                        <VariantBadge variant={need.bestOwnedVariant} />
                        <span className="text-zinc-500" aria-hidden="true">→</span>
                        <span className="text-zinc-500">Need</span>
                        <VariantBadge variant={need.maxRequiredVariant} />
                        {typeof need.upgradeChipsNeeded === 'number' && (
                          <>
                            <span className="text-zinc-600" aria-hidden="true">·</span>
                            <span
                              className="font-mono-tabular font-semibold text-sky-300"
                              title={`${need.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                            >
                              {formatChipCost(need.upgradeChipsNeeded)}
                            </span>
                          </>
                        )}
                      </div>
                    ) : (
                      need.forFusionOf.length > 0 && (
                        <div className="mt-1 truncate text-[11px] text-fuchsia-300">
                          Fuse to {need.forFusionOf.join(', ')}
                        </div>
                      )
                    )}
                    {isUpgradeNeed && need.forFusionOf.length > 0 && (
                      <div className="mt-0.5 truncate text-[11px] text-fuchsia-300">
                        Fuse to {need.forFusionOf.join(', ')}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!isUpgradeNeed && <VariantBadge variant={need.maxRequiredVariant} />}
                    <button
                      type="button"
                      onClick={() => onFulfillRebirthReq(need.droidId, need.maxRequiredVariant)}
                      title={
                        isUpgradeNeed && need.bestOwnedVariant
                          ? `Upgrade ${VARIANT_STYLES[need.bestOwnedVariant].label} → ${VARIANT_STYLES[need.maxRequiredVariant].label}${
                              typeof need.upgradeChipsNeeded === 'number'
                                ? ` (${need.upgradeChipsNeeded.toLocaleString()} chips)`
                                : ''
                            }`
                          : 'Mark owned'
                      }
                      className={`rounded-md border p-1 transition-colors ${
                        isUpgradeNeed
                          ? 'border-amber-400/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                          : 'border-white/[0.10] bg-[#151923] text-zinc-300 hover:border-amber-400/60 hover:text-amber-300'
                      }`}
                    >
                      {need.status === 'NEEDS_UPGRADE' ? (
                        <ArrowUp className="h-3.5 w-3.5" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })
        ) : filteredInventory.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center px-5 text-center">
            <p className="font-display text-xs font-bold text-zinc-400">No droids tracked yet</p>
            <p className="mt-1 text-[11px] text-zinc-500">
              Open any Droid Card in-game or add one below
            </p>
          </div>
        ) : (
          filteredInventory.map((item: OwnedDroid) => {
            const meta = GAME_DATA.droids[item.droidId];
            const verdict = verdicts[item.uid];
            const nextVar = getNextVariant(item.variant);
            const isSell = verdict?.kind === 'SAFE_TO_SELL';
            const isUpgrade = verdict?.kind === 'KEEP_UPGRADE';
            const needsHigher = Boolean(
              verdict?.targetVariant &&
                (VARIANT_RANK[verdict.targetVariant] ?? 1) > (VARIANT_RANK[item.variant] ?? 1)
            );

            return (
              <div
                key={item.uid}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                  isSell
                    ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.11]'
                    : isUpgrade
                    ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.08]'
                    : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="font-display truncate text-[13px] font-bold text-white">
                      {item.droidId}
                    </span>
                    <VariantBadge variant={item.variant} />
                    {meta && <RarityBadge rarity={meta.rarity} />}
                  </div>
                  <div className="mt-1 flex items-center gap-2 min-w-0">
                    {verdict && <VerdictBadge verdict={verdict} />}
                    <span className="text-[10px] capitalize text-zinc-500 shrink-0">
                      {item.location}
                    </span>
                  </div>
                  {needsHigher && verdict?.targetVariant && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]">
                      <span className="text-zinc-500">Have</span>
                      <span className={`font-semibold ${VARIANT_STYLES[item.variant].text}`}>
                        {VARIANT_STYLES[item.variant].label}
                      </span>
                      <span className="text-zinc-600" aria-hidden="true">→</span>
                      <span className="text-zinc-500">Need</span>
                      <span className={`font-semibold ${VARIANT_STYLES[verdict.targetVariant].text}`}>
                        {VARIANT_STYLES[verdict.targetVariant].label}
                      </span>
                      {typeof verdict.upgradeChipsNeeded === 'number' && (
                        <>
                          <span className="text-zinc-600" aria-hidden="true">·</span>
                          <span
                            className="font-mono-tabular font-semibold text-sky-300"
                            title={`${verdict.upgradeChipsNeeded.toLocaleString()} upgrade chips needed`}
                          >
                            {formatChipCost(verdict.upgradeChipsNeeded)}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {nextVar && (
                    <button
                      type="button"
                      onClick={() => onUpgradeDroid(item.uid)}
                      title={`Upgrade to ${VARIANT_STYLES[nextVar].label}`}
                      className={`rounded-md p-1.5 transition-colors ${
                        isUpgrade
                          ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          : 'text-zinc-500 hover:bg-amber-500/15 hover:text-amber-300'
                      }`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveDroid(item.uid)}
                    title={isSell ? 'Mark sold & remove' : 'Remove'}
                    className={`rounded-md p-1.5 transition-colors ${
                      isSell
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35'
                        : 'text-zinc-500 hover:bg-rose-500/18 hover:text-rose-300'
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

      {/* Quick-Add Footer */}
      <footer className="border-t border-white/[0.08] bg-[#0D1017] px-3.5 py-2.5 space-y-1.5">
        {quickMatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {quickMatches.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  onAddDroid(d.id, quickVariant);
                  setQuickQuery('');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-[#151923] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-400 hover:text-[#090A0D]"
              >
                <Plus className="h-3 w-3" />
                {d.name}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleQuickAddSubmit} className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick add droid..."
              className="w-full rounded-lg border border-white/[0.10] bg-[#080A0F] py-1.5 pl-8 pr-2 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-amber-400/70"
            />
          </div>

          <select
            value={quickVariant}
            onChange={(e) => setQuickVariant(e.target.value as VariantId)}
            aria-label="Variant"
            className="rounded-lg border border-white/[0.10] bg-[#080A0F] px-2.5 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-amber-400/70"
          >
            {VARIANT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VARIANT_STYLES[v].label}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={quickMatches.length === 0}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-[#090A0D] whitespace-nowrap shrink-0 hover:bg-amber-300 disabled:opacity-35"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </form>

        <div className="flex items-center justify-between text-[10px] text-zinc-500">
          <span className="font-mono-tabular">F8 Lock · F9 Scan · F10 Full Deck</span>
          <button
            type="button"
            onClick={onToggleMode}
            className="font-semibold text-amber-300 hover:text-amber-200 whitespace-nowrap"
          >
            Open Command Deck →
          </button>
        </div>
      </footer>
    </div>
  );
};
