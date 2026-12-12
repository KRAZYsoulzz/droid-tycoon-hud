import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandDeck, type DeckTab } from './components/CommandDeck';
import { CompactHud } from './components/CompactHud';
import { GAME_DATA, VARIANT_RANK, getNextVariant } from './data';
import { parseScannerFrame, type OcrScanOutput } from './lib/ocrParser';
import { evaluateInventory, getUpcomingNeeds } from './lib/sellAdvisor';
import { useTrackerStore } from './store/useTrackerStore';
import type { VariantId } from './types/game';

function getInitialMode(): 'hud' | 'deck' {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'deck') return 'deck';
  }
  return 'hud';
}

export function App() {
  const {
    state,
    setCycleId,
    setCurrentRebirth,
    addDroid,
    addDroidFromScan,
    updateDroidVariant,
    stepUpgradeDroid,
    updateDroidLocation,
    removeDroid,
    promoteDroidByNameAndVariant,
    toggleDroidexVariant,
    updateAdvisorOptions,
    updateTelemetry,
    pushAlert,
    pushDetection,
    setScannerConfig,
    updateSuperRebirth,
    performSuperRebirth,
    loadDemoBase,
    clearInventory,
  } = useTrackerStore();

  const [mode, setMode] = useState<'hud' | 'deck'>(getInitialMode);
  const [deckTab, setDeckTab] = useState<DeckTab>('inventory');
  const [isClickThrough, setIsClickThrough] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [monitors, setMonitors] = useState<Array<{ index: number; label: string }>>([]);

  const lastCardKeyRef = useRef<string | null>(null);
  const lastRebirthKeyRef = useRef<string | null>(null);
  const lastSuperKeyRef = useRef<string | null>(null);
  const pendingHudRbRef = useRef<{ value: number; count: number } | null>(null);
  const pendingHudMetricsRef = useRef<{
    credits?: { value: string; count: number };
    chips?: { value: string; count: number };
    nova?: { value: string; count: number };
    kyber?: { value: string; count: number };
  }>({});
  const pendingUpgradeRef = useRef<{ droidId: string; fromVariant: VariantId; toVariant: VariantId } | null>(null);
  const scanInFlightRef = useRef(false);

  const verdicts = useMemo(
    () =>
      evaluateInventory(
        state.inventory,
        state.cycleId,
        state.currentRebirth,
        state.advisorOptions,
        state.superRebirth
      ),
    [state.inventory, state.cycleId, state.currentRebirth, state.advisorOptions, state.superRebirth]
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

  const handleToggleMode = useCallback(() => {
    setMode((prev) => {
      const next = prev === 'hud' ? 'deck' : 'hud';
      window.droidHud?.setMode(next);
      return next;
    });
  }, []);

  const handleToggleClickThrough = useCallback(() => {
    setIsClickThrough((prev) => {
      const next = !prev;
      window.droidHud?.setClickThrough(next);
      return next;
    });
  }, []);

  const processScanResult = useCallback(
    (res: OcrScanOutput, isManual: boolean) => {
      if (!res.ok) {
        if (isManual && res.error) {
          pushDetection({ type: 'error', summary: `Scan failed: ${res.error}` });
        }
        return;
      }

      const parsed = parseScannerFrame(res);

      // Update live HUD numbers if found (require 2 consecutive matching readings on auto-scans)
      const commitMetric = (
        key: 'credits' | 'chips' | 'nova' | 'kyber',
        val: string | undefined
      ): string | undefined => {
        if (!val) return undefined;
        if (isManual) {
          pendingHudMetricsRef.current[key] = { value: val, count: 2 };
          return val;
        }
        const cur = pendingHudMetricsRef.current[key];
        if (cur?.value === val) {
          cur.count += 1;
          return cur.count >= 2 ? val : undefined;
        }
        pendingHudMetricsRef.current[key] = { value: val, count: 1 };
        return undefined;
      };

      const confirmedCredits = commitMetric('credits', parsed.hud.creditsText);
      const confirmedChips = commitMetric('chips', parsed.hud.upgradeChipsText);
      const confirmedNova = commitMetric('nova', parsed.hud.novaCrystalsText);
      const confirmedKyber = commitMetric('kyber', parsed.hud.kyberCrystalsText);

      if (
        confirmedCredits ||
        confirmedChips ||
        confirmedNova ||
        confirmedKyber ||
        parsed.hud.companions.length > 0
      ) {
        updateTelemetry({
          ...(confirmedCredits ? { creditsText: confirmedCredits } : {}),
          ...(confirmedChips ? { upgradeChipsText: confirmedChips } : {}),
          ...(confirmedNova ? { novaCrystalsText: confirmedNova } : {}),
          ...(confirmedKyber ? { kyberCrystalsText: confirmedKyber } : {}),
          ...(parsed.hud.companions.length > 0 ? { companions: parsed.hud.companions } : {}),
        });
      }

      if (typeof parsed.hud.rebirthLevel === 'number') {
        const detectedRb = parsed.hud.rebirthLevel;
        if (isManual) {
          pendingHudRbRef.current = { value: detectedRb, count: 2 };
          if (detectedRb !== state.currentRebirth) {
            setCurrentRebirth(detectedRb);
          }
        } else if (pendingHudRbRef.current?.value === detectedRb) {
          pendingHudRbRef.current.count += 1;
          if (pendingHudRbRef.current.count >= 2 && detectedRb !== state.currentRebirth) {
            setCurrentRebirth(detectedRb);
            pushDetection({
              type: 'hud',
              summary: `HUD Rebirth Sync: RB ${detectedRb}`,
            });
          }
        } else {
          pendingHudRbRef.current = { value: detectedRb, count: 1 };
        }
      }

      // Sandcrawler spawn alerts
      for (const spawn of parsed.sandcrawlerSpawns) {
        const isNeeded = upcomingNeeds.some((n) => n.status !== 'READY');
        pushAlert({
          variant: spawn.variant,
          rarity: spawn.rarity,
          rawText: spawn.rawText,
          isNeeded,
        });
        pushDetection({
          type: 'sandcrawler',
          summary: `Sandcrawler Spawn: ${spawn.variant}${spawn.rarity ? ` (${spawn.rarity})` : ''}`,
          rawLines: [spawn.rawText],
        });
      }

      // Modal handling
      if (parsed.modal?.kind === 'super_rebirth_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        pendingUpgradeRef.current = null;
        const srb = parsed.modal;
        const superKey = `${srb.superRebirthRank ?? '?'}:${srb.requiredRebirthRank ?? '?'}:${srb.requiredVariant ?? '?'}:${srb.requiredRarity ?? '?'}`;

        if (state.autoSyncRebirthScreen) {
          updateSuperRebirth({
            ...(typeof srb.superRebirthRank === 'number' ? { superRebirthRank: srb.superRebirthRank } : {}),
            ...(typeof srb.requiredRebirthRank === 'number' ? { requiredRebirthRank: srb.requiredRebirthRank } : {}),
            ...(srb.requiredVariant ? { requiredVariant: srb.requiredVariant } : {}),
            ...(srb.requiredRarity ? { requiredRarity: srb.requiredRarity } : {}),
            ...(typeof srb.novaReward === 'number' ? { novaReward: srb.novaReward } : {}),
          });
        }

        if (superKey !== lastSuperKeyRef.current || isManual) {
          lastSuperKeyRef.current = superKey;
          pushDetection({
            type: 'super_rebirth_modal',
            summary: `Super Rebirth #${srb.superRebirthRank ?? '?'} • Req RB ${srb.requiredRebirthRank ?? '?'} & ${srb.requiredVariant ?? '?'} ${srb.requiredRarity ?? '?'}`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'rebirth_modal') {
        lastCardKeyRef.current = null;
        lastSuperKeyRef.current = null;
        pendingUpgradeRef.current = null;
        const rb = parsed.modal;
        const resolvedCycle = rb.cycleId ?? state.cycleId;
        const resolvedTarget = rb.targetRank ?? state.currentRebirth + 1;
        const rbKey = `${resolvedCycle}:${resolvedTarget}:${rb.slotStates.join(',')}`;

        if (state.autoSyncRebirthScreen) {
          if (rb.cycleId) setCycleId(rb.cycleId);
          if (typeof rb.targetRank === 'number' && rb.targetRank >= 1) {
            setCurrentRebirth(rb.targetRank - 1);
          }

          const cycle = GAME_DATA.cycles.find((c) => c.id === resolvedCycle);
          const step = cycle?.steps.find((s) => s.to === resolvedTarget);
          if (step) {
            rb.slotStates.forEach((slotState, idx) => {
              if (slotState !== 'met') return;
              const req = step.reqs[idx];
              if (!req) return;
              const reqRank = VARIANT_RANK[req.tier] ?? 1;
              const alreadyMet = state.inventory.some((item) => {
                if (item.droidId === req.droid && (VARIANT_RANK[item.variant] ?? 1) >= reqRank) return true;
                const covers = GAME_DATA.fusionShortcuts[item.droidId];
                return Boolean(covers?.includes(req.droid) && (VARIANT_RANK[item.variant] ?? 1) >= reqRank);
              });
              if (!alreadyMet) {
                addDroidFromScan(req.droid, req.tier, 'work', 'ocr-rebirth');
              }
            });
          }
        }

        if (rbKey !== lastRebirthKeyRef.current || isManual) {
          lastRebirthKeyRef.current = rbKey;
          pushDetection({
            type: 'rebirth_modal',
            summary: `Rebirth Screen: ${resolvedCycle} RB ${resolvedTarget} [${rb.slotStates.join('/') || 'detected'}]`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'upgrade_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        lastSuperKeyRef.current = null;
        const { droidId, fromVariant, toVariant, chipCost } = parsed.modal;
        const existing = state.inventory.find((i) => i.droidId === droidId);
        const resolvedFrom = fromVariant ?? existing?.variant ?? 'BASE';
        const resolvedTo = toVariant ?? getNextVariant(resolvedFrom) ?? 'GOLD';

        pendingUpgradeRef.current = {
          droidId,
          fromVariant: resolvedFrom,
          toVariant: resolvedTo,
        };

        pushDetection({
          type: 'upgrade_modal',
          summary: `Upgrade Screen: ${droidId} (${resolvedFrom} -> ${resolvedTo}${chipCost ? `, ${chipCost} chips` : ''})`,
          rawLines: parsed.rawSummary,
        });
      } else {
        // If upgrade modal just closed, promote droid if autoApplyUpgrades is enabled
        if (pendingUpgradeRef.current && state.autoApplyUpgrades) {
          const pending = pendingUpgradeRef.current;
          promoteDroidByNameAndVariant(pending.droidId, pending.fromVariant, pending.toVariant);
          pushDetection({
            type: 'upgrade_modal',
            summary: `Auto-Promoted: ${pending.droidId} -> ${pending.toVariant}`,
          });
        }
        pendingUpgradeRef.current = null;

        if (parsed.modal?.kind === 'droid_card') {
          const card = parsed.modal;
          const cardKey = `${card.droidId}:${card.variant ?? 'UNCLEAR'}`;

          if (typeof card.workUsed === 'number' && typeof card.workMax === 'number') {
            updateTelemetry({ workSlotsUsed: card.workUsed, workSlotsMax: card.workMax });
          }
          if (typeof card.loungeUsed === 'number' && typeof card.loungeMax === 'number') {
            updateTelemetry({ loungeSlotsUsed: card.loungeUsed, loungeSlotsMax: card.loungeMax });
          }

          if (card.variant === null) {
            if (isManual) {
              pushDetection({
                type: 'droid_card',
                summary: `Detected ${card.droidId} — tier unclear, hold card briefly`,
                rawLines: parsed.rawSummary,
              });
            }
          } else if (cardKey !== lastCardKeyRef.current || isManual) {
            lastCardKeyRef.current = cardKey;
            const alreadyInBase = state.inventory.some(
              (i) => i.droidId === card.droidId && i.variant === card.variant
            );
            if (state.autoApplyCardAdds && !alreadyInBase) {
              const wasAdded = addDroidFromScan(card.droidId, card.variant, 'work', 'ocr-card', card.kyberColor);
              if (wasAdded) {
                pushDetection({
                  type: 'droid_card',
                  summary: `Added from Card: ${card.droidId} [${card.variant}]`,
                  rawLines: parsed.rawSummary,
                });
              }
            } else if (isManual) {
              pushDetection({
                type: 'droid_card',
                summary: `Detected Card: ${card.droidId} [${card.variant}]`,
                rawLines: parsed.rawSummary,
              });
            }
          }
        } else {
          lastCardKeyRef.current = null;
          if (parsed.modal?.kind === 'sell_modal') {
            const sold = parsed.modal;
            const match = state.inventory.find(
              (i) => i.droidId === sold.droidId && (!sold.variant || i.variant === sold.variant)
            );
            if (match) {
              removeDroid(match.uid);
              pushDetection({
                type: 'sell_modal',
                summary: `Removed Sold Droid: ${sold.droidId}`,
                rawLines: parsed.rawSummary,
              });
            }
          } else if (isManual && parsed.rawSummary.length === 0) {
            const nonEmptyRois = Object.entries(res.rois ?? {})
              .filter(([, lines]) => Array.isArray(lines) && lines.length > 0)
              .slice(0, 4)
              .map(([k, lines]) => `${k}: ${lines.join(' ')}`);
            pushDetection({
              type: 'hud',
              summary: `Scanned (${res.elapsedMs ?? 0}ms, ${res.screenKind ?? 'hud'}) \u2022 No active Droid Card or Modal found`,
              ...(nonEmptyRois.length > 0 ? { rawLines: nonEmptyRois } : {}),
            });
          } else if (isManual && parsed.rawSummary.length > 0) {
            pushDetection({
              type: 'hud',
              summary: parsed.rawSummary.join(' \u2022 '),
            });
          }
        }
      }
    },
    [
      addDroidFromScan,
      promoteDroidByNameAndVariant,
      pushAlert,
      pushDetection,
      removeDroid,
      setCurrentRebirth,
      setCycleId,
      state.autoApplyCardAdds,
      state.autoApplyUpgrades,
      state.autoSyncRebirthScreen,
      state.currentRebirth,
      state.cycleId,
      state.inventory,
      upcomingNeeds,
      updateSuperRebirth,
      updateTelemetry,
    ]
  );

  const runLiveScan = useCallback(
    async (isManual = false) => {
      if (!window.droidHud?.scanScreen) {
        if (isManual) {
          pushDetection({
            type: 'hud',
            summary: 'Live Screen Watcher requires the Electron desktop overlay (npm run electron).',
          });
        }
        return;
      }
      if (scanInFlightRef.current) return;
      scanInFlightRef.current = true;
      setIsScanning(true);
      try {
        const res = await window.droidHud.scanScreen(state.selectedMonitor, isManual);
        processScanResult(res, isManual);
      } finally {
        scanInFlightRef.current = false;
        setIsScanning(false);
      }
    },
    [processScanResult, pushDetection, state.selectedMonitor]
  );

  const handleTestScreenshot = useCallback(async () => {
    if (!window.droidHud?.pickScreenshot || !window.droidHud?.scanFile) {
      pushDetection({
        type: 'error',
        summary: 'File screenshot test requires running inside Electron.',
      });
      return;
    }
    const filePath = await window.droidHud.pickScreenshot();
    if (!filePath) return;
    setIsScanning(true);
    try {
      const res = await window.droidHud.scanFile(filePath);
      processScanResult(res, true);
    } finally {
      setIsScanning(false);
    }
  }, [processScanResult, pushDetection]);

  // Electron IPC listeners & monitor list
  useEffect(() => {
    const bridge = window.droidHud;
    if (!bridge) return;
    bridge.getMonitors?.().then((m) => setMonitors(m));

    const offClick = bridge.onClickThroughChanged((val) => setIsClickThrough(val));
    const offScan = bridge.onTriggerScan(() => runLiveScan(true));
    const offMode = bridge.onToggleMode(() => handleToggleMode());

    return () => {
      offClick?.();
      offScan?.();
      offMode?.();
    };
  }, [handleToggleMode, runLiveScan]);

  // Auto-scan interval
  useEffect(() => {
    if (!state.autoScanEnabled) return;
    const timer = setInterval(() => {
      runLiveScan(false);
    }, Math.max(250, state.scanIntervalMs));
    return () => clearInterval(timer);
  }, [runLiveScan, state.autoScanEnabled, state.scanIntervalMs]);

  const handleSellAllSafe = useCallback(
    (uids: string[]) => {
      for (const uid of uids) {
        removeDroid(uid);
      }
    },
    [removeDroid]
  );

  if (mode === 'deck') {
    return (
      <div className="h-screen w-screen p-2">
        <CommandDeck
          state={state}
          verdicts={verdicts}
          activeTab={deckTab}
          isScanning={isScanning}
          monitors={monitors}
          onTabChange={setDeckTab}
          onToggleMode={handleToggleMode}
          onMinimize={() => window.droidHud?.minimize()}
          onClose={() => window.droidHud?.close()}
          onChangeCycle={setCycleId}
          onChangeRebirth={setCurrentRebirth}
          onUpdateSuperRebirth={updateSuperRebirth}
          onPerformSuperRebirth={performSuperRebirth}
          onAddDroid={(d, v, loc) => addDroid(d, v, loc, 'manual')}
          onUpdateVariant={(uid, v) => updateDroidVariant(uid, v, 'manual')}
          onUpdateLocation={updateDroidLocation}
          onUpgradeDroid={stepUpgradeDroid}
          onRemoveDroid={removeDroid}
          onSellAllSafe={handleSellAllSafe}
          onToggleDroidex={toggleDroidexVariant}
          onUpdateAdvisorOptions={updateAdvisorOptions}
          onScanNow={() => runLiveScan(true)}
          onTestScreenshot={handleTestScreenshot}
          onToggleAutoScan={() =>
            setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
          }
          onSetScannerConfig={setScannerConfig}
          onLoadDemo={loadDemoBase}
          onClearInventory={clearInventory}
        />
      </div>
    );
  }

  return (
    <div className="h-screen w-screen p-1.5">
      <CompactHud
        state={state}
        verdicts={verdicts}
        isClickThrough={isClickThrough}
        isScanning={isScanning}
        onToggleMode={handleToggleMode}
        onToggleClickThrough={handleToggleClickThrough}
        onScanNow={() => runLiveScan(true)}
        onToggleAutoScan={() =>
          setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
        }
        onChangeCycle={setCycleId}
        onChangeRebirth={setCurrentRebirth}
        onUpdateAdvisorOptions={updateAdvisorOptions}
        onAddDroid={(d, v) => addDroid(d, v, 'work', 'manual')}
        onUpgradeDroid={stepUpgradeDroid}
        onRemoveDroid={removeDroid}
        onMinimize={() => window.droidHud?.minimize()}
        onClose={() => window.droidHud?.close()}
      />
    </div>
  );
}

export default App;
