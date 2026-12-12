import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandDeck, type DeckTab } from './components/CommandDeck';
import { CompactHud } from './components/CompactHud';
import { GAME_DATA, VARIANT_RANK, VARIANT_STYLES, getNextVariant } from './data';
import { parseScannerFrame, type OcrScanOutput } from './lib/ocrParser';
import { evaluateInventory, getUpcomingNeeds } from './lib/sellAdvisor';
import { useTrackerStore } from './store/useTrackerStore';
import type { CycleId, DroidLocation, KyberColor, OwnedDroid, UndoableNotice, VariantId } from './types/game';

function getInitialMode(): 'hud' | 'deck' {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'deck') return 'deck';
    // In browser preview (outside Electron), default to full Command Deck on wide viewports
    if (!window.droidHud?.isElectron && window.innerWidth >= 900) return 'deck';
  }
  return 'hud';
}

export interface LastScanInfo {
  monitorLabel: string;
  screenKind: string;
  elapsedMs: number;
  at: number;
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
    restoreDroid,
    restoreDroids,
    promoteDroidByNameAndVariant,
    toggleDroidexVariant,
    updateAdvisorOptions,
    updateTelemetry,
    pushAlert,
    pushDetection,
    fulfillRebirthReq,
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
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [lastScanInfo, setLastScanInfo] = useState<LastScanInfo | null>(null);
  const [undoNotice, setUndoNotice] = useState<UndoableNotice | null>(null);

  const lastCardKeyRef = useRef<string | null>(null);
  const lastViewedCardRef = useRef<{ droidId: string; variant: VariantId | null; seenAt: number } | null>(null);
  const leftCardAtRef = useRef<number | null>(null);
  const lastRebirthKeyRef = useRef<string | null>(null);
  const lastSuperKeyRef = useRef<string | null>(null);
  const pendingHudRbRef = useRef<{ value: number; count: number } | null>(null);
  const pendingUpgradeRef = useRef<{ droidId: string; fromVariant: VariantId; toVariant: VariantId } | null>(null);
  const pendingSellRef = useRef<{ droidId: string | null; variant: VariantId | null; seenAt: number } | null>(null);
  const scanInFlightRef = useRef(false);
  const decisionInFlightRef = useRef(false);
  const lastHudOcrAtRef = useRef(0);
  const lastModalSeenAtRef = useRef(0);
  const lastDecisionHashRef = useRef<string | null>(null);

  // Auto-dismiss undo notice after 14 seconds
  useEffect(() => {
    if (!undoNotice) return;
    const timer = setTimeout(() => setUndoNotice(null), 14_000);
    return () => clearTimeout(timer);
  }, [undoNotice]);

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

  const findBestSellMatch = useCallback(
    (droidId: string, variant: VariantId | null): OwnedDroid | undefined => {
      if (variant) {
        const exact = state.inventory.find((i) => i.droidId === droidId && i.variant === variant);
        if (exact) return exact;
      }
      const sameDroid = state.inventory.filter((i) => i.droidId === droidId);
      if (sameDroid.length <= 1) return sameDroid[0];
      // When variant is unclear and multiple copies exist, prefer SAFE_TO_SELL copies first, then lowest variant tier
      return [...sameDroid].sort((a, b) => {
        const aSafe = verdicts[a.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
        const bSafe = verdicts[b.uid]?.kind === 'SAFE_TO_SELL' ? 0 : 1;
        if (aSafe !== bSafe) return aSafe - bSafe;
        return (VARIANT_RANK[a.variant] ?? 1) - (VARIANT_RANK[b.variant] ?? 1);
      })[0];
    },
    [state.inventory, verdicts]
  );

  const handleUndoNotice = useCallback(() => {
    if (!undoNotice) return;
    if (undoNotice.kind === 'removed' && undoNotice.removedItem) {
      restoreDroid(undoNotice.removedItem);
    } else if (undoNotice.kind === 'removed_bulk' && undoNotice.removedItems) {
      restoreDroids(undoNotice.removedItems);
    } else if (undoNotice.kind === 'added' && undoNotice.droidId && undoNotice.variant) {
      const match = state.inventory.find(
        (i) => i.droidId === undoNotice.droidId && i.variant === undoNotice.variant
      );
      if (match) removeDroid(match.uid);
    } else if (undoNotice.kind === 'upgraded' && undoNotice.prevVariant && undoNotice.droidId && undoNotice.variant) {
      const match = state.inventory.find(
        (i) => i.droidId === undoNotice.droidId && i.variant === undoNotice.variant
      );
      if (match) updateDroidVariant(match.uid, undoNotice.prevVariant, 'manual');
    } else if (undoNotice.kind === 'rebirth' && typeof undoNotice.prevRebirth === 'number') {
      setCurrentRebirth(undoNotice.prevRebirth);
    }
    setUndoNotice(null);
  }, [undoNotice, restoreDroid, restoreDroids, state.inventory, removeDroid, updateDroidVariant, setCurrentRebirth]);

  const handleRemoveWithUndo = useCallback(
    (uid: string) => {
      const item = state.inventory.find((i) => i.uid === uid);
      removeDroid(uid);
      if (item) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed',
          message: `Removed ${item.droidId} (${VARIANT_STYLES[item.variant].label})`,
          droidId: item.droidId,
          variant: item.variant,
          removedItem: item,
          timestamp: Date.now(),
        });
      }
    },
    [state.inventory, removeDroid]
  );

  const handleFulfillRebirthReq = useCallback(
    (droidId: string, requiredTier: VariantId) => {
      const owned = state.inventory
        .filter((i) => i.droidId === droidId)
        .sort((a, b) => (VARIANT_RANK[b.variant] ?? 1) - (VARIANT_RANK[a.variant] ?? 1))[0];
      const reqRank = VARIANT_RANK[requiredTier] ?? 1;
      if (owned && (VARIANT_RANK[owned.variant] ?? 1) >= reqRank) return;

      fulfillRebirthReq(droidId, requiredTier);
      if (owned) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'upgraded',
          message: `Upgraded ${droidId} (${VARIANT_STYLES[owned.variant].label} → ${VARIANT_STYLES[requiredTier].label})`,
          droidId,
          variant: requiredTier,
          prevVariant: owned.variant,
          timestamp: Date.now(),
        });
      } else {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'added',
          message: `Added ${droidId} (${VARIANT_STYLES[requiredTier].label})`,
          droidId,
          variant: requiredTier,
          timestamp: Date.now(),
        });
      }
    },
    [fulfillRebirthReq, state.inventory]
  );

  const commitDetectedCard = useCallback(
    (
      droidId: string,
      variant: VariantId,
      hasOwnerControls: boolean,
      isManual: boolean,
      sourceLabel: string,
      rawSummary?: string[],
      kyberColor?: KyberColor,
      detectedLocation: DroidLocation = 'work'
    ) => {
      leftCardAtRef.current = null;
      lastViewedCardRef.current = {
        droidId,
        variant,
        seenAt: Date.now(),
      };

      const cardKey = `${droidId}:${variant}`;
      if (cardKey === lastCardKeyRef.current && !isManual) return;
      lastCardKeyRef.current = cardKey;

      if (state.visitingMode) {
        if (isManual) {
          pushDetection({
            type: 'droid_card',
            summary: `Visiting Mode active — skipped logging ${droidId} [${variant}]`,
            rawLines: rawSummary,
          });
        }
        return;
      }

      const alreadyInBase = state.inventory.some(
        (i) => i.droidId === droidId && i.variant === variant
      );

      if (state.autoApplyCardAdds && hasOwnerControls && !alreadyInBase) {
        addDroidFromScan(droidId, variant, detectedLocation, 'ocr-card', kyberColor);
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'added',
          message: `Logged ${droidId} (${VARIANT_STYLES[variant].label})`,
          droidId,
          variant,
          timestamp: Date.now(),
        });
        pushDetection({
          type: 'droid_card',
          summary: `${sourceLabel}: ${droidId} [${variant}]`,
          rawLines: rawSummary,
        });
      } else if (isManual) {
        pushDetection({
          type: 'droid_card',
          summary: alreadyInBase
            ? `In Base (${sourceLabel}): ${droidId} [${variant}]`
            : `Detected Card (${sourceLabel}): ${droidId} [${variant}]`,
          rawLines: rawSummary,
        });
      }
    },
    [addDroidFromScan, pushDetection, state.autoApplyCardAdds, state.inventory, state.visitingMode]
  );

  const processScanResult = useCallback(
    (res: OcrScanOutput, isManual: boolean): { needsDecisionFallback: boolean } => {
      if (!res.ok) {
        if (isManual && res.error) {
          pushDetection({ type: 'error', summary: `Scan failed: ${res.error}` });
        }
        return { needsDecisionFallback: false };
      }

      setLastScanInfo({
        monitorLabel: res.monitorLabel || 'Primary Display',
        screenKind: res.screenKind || 'hud',
        elapsedMs: res.elapsedMs ?? 0,
        at: Date.now(),
      });

      // Fast-path: modal frame is unchanged (~18ms) — keep active modal refs alive without re-running OCR!
      if (res.unchanged && !isManual) {
        if (res.screenKind === 'droid_card' && lastViewedCardRef.current) {
          lastViewedCardRef.current.seenAt = Date.now();
        } else if (res.screenKind === 'sell_modal' && pendingSellRef.current) {
          pendingSellRef.current.seenAt = Date.now();
        }
        return { needsDecisionFallback: false };
      }

      const parsed = parseScannerFrame(res);

      // Update live HUD numbers immediately (Credits tick continuously every second, so never require 2 identical values!)
      if (
        parsed.hud.creditsText ||
        parsed.hud.upgradeChipsText ||
        parsed.hud.novaCrystalsText ||
        parsed.hud.kyberCrystalsText ||
        parsed.hud.companions.length > 0
      ) {
        updateTelemetry({
          ...(parsed.hud.creditsText ? { creditsText: parsed.hud.creditsText } : {}),
          ...(parsed.hud.upgradeChipsText ? { upgradeChipsText: parsed.hud.upgradeChipsText } : {}),
          ...(parsed.hud.novaCrystalsText ? { novaCrystalsText: parsed.hud.novaCrystalsText } : {}),
          ...(parsed.hud.kyberCrystalsText ? { kyberCrystalsText: parsed.hud.kyberCrystalsText } : {}),
          ...(parsed.hud.companions.length > 0 ? { companions: parsed.hud.companions } : {}),
        });
      }

      // Keep 2-frame debounce ONLY on HUD rebirth rank so a single OCR glitch can't jump RB level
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

      // Commit or cancel a pending Sell Confirmation when the modal closes
      if (pendingSellRef.current && parsed.modal?.kind !== 'sell_modal') {
        const pendingSell = pendingSellRef.current;
        pendingSellRef.current = null;

        const returnedToSameCard =
          parsed.modal?.kind === 'droid_card' &&
          pendingSell.droidId &&
          parsed.modal.droidId === pendingSell.droidId &&
          (!pendingSell.variant || !parsed.modal.variant || parsed.modal.variant === pendingSell.variant);

        if (returnedToSameCard) {
          pushDetection({
            type: 'sell_modal',
            summary: `Sell cancelled: kept ${pendingSell.droidId}`,
          });
        } else if (state.autoRemoveSold && pendingSell.droidId) {
          const match = findBestSellMatch(pendingSell.droidId, pendingSell.variant);

          if (match) {
            removeDroid(match.uid);
            lastViewedCardRef.current = null;
            leftCardAtRef.current = null;
            lastCardKeyRef.current = null;
            setUndoNotice({
              id: `${Date.now()}`,
              kind: 'removed',
              message: `Sold & removed ${match.droidId} (${VARIANT_STYLES[match.variant].label})`,
              droidId: match.droidId,
              variant: match.variant,
              removedItem: match,
              timestamp: Date.now(),
            });
            pushDetection({
              type: 'sell_modal',
              summary: `Sold & Removed: ${match.droidId} [${match.variant}]`,
            });
          }
        }
      }

      // Commit or cancel a pending Upgrade when the modal closes
      if (pendingUpgradeRef.current && parsed.modal?.kind !== 'upgrade_modal') {
        const pending = pendingUpgradeRef.current;
        pendingUpgradeRef.current = null;

        const returnedToUnupgradedCard =
          parsed.modal?.kind === 'droid_card' &&
          parsed.modal.droidId === pending.droidId &&
          parsed.modal.variant === pending.fromVariant;

        if (!returnedToUnupgradedCard && state.autoApplyUpgrades) {
          promoteDroidByNameAndVariant(pending.droidId, pending.fromVariant, pending.toVariant);
          setUndoNotice({
            id: `${Date.now()}`,
            kind: 'upgraded',
            message: `Upgraded ${pending.droidId} to ${VARIANT_STYLES[pending.toVariant].label}`,
            droidId: pending.droidId,
            variant: pending.toVariant,
            prevVariant: pending.fromVariant,
            timestamp: Date.now(),
          });
          pushDetection({
            type: 'upgrade_modal',
            summary: `Auto-Promoted: ${pending.droidId} -> ${pending.toVariant}`,
          });
        }
      }

      // Modal handling
      if (parsed.modal?.kind === 'super_rebirth_modal') {
        lastCardKeyRef.current = null;
        lastViewedCardRef.current = null;
        leftCardAtRef.current = null;
        lastRebirthKeyRef.current = null;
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
            summary: `Super Rebirth #${srb.superRebirthRank ?? '?'} · Req RB ${srb.requiredRebirthRank ?? '?'} & ${srb.requiredVariant ?? '?'} ${srb.requiredRarity ?? '?'}`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'rebirth_modal') {
        lastCardKeyRef.current = null;
        lastViewedCardRef.current = null;
        leftCardAtRef.current = null;
        lastSuperKeyRef.current = null;
        const rb = parsed.modal;
        const resolvedCycle = rb.cycleId ?? state.cycleId;
        const resolvedTarget = rb.targetRank ?? state.currentRebirth + 1;
        const rbKey = `${resolvedCycle}:${resolvedTarget}:${rb.slotStates.join(',')}`;

        if (state.autoSyncRebirthScreen) {
          if (rb.cycleId) setCycleId(rb.cycleId);
          if (typeof rb.targetRank === 'number' && rb.targetRank >= 1) {
            setCurrentRebirth(rb.targetRank - 1);
          }

          if (!state.visitingMode) {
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
        }

        if (rbKey !== lastRebirthKeyRef.current || isManual) {
          lastRebirthKeyRef.current = rbKey;
          pushDetection({
            type: 'rebirth_modal',
            summary: `Rebirth Screen: ${resolvedCycle} RB ${resolvedTarget} [${rb.slotStates.join('/') || 'detected'}]`,
            rawLines: parsed.rawSummary,
          });
        }
      } else if (parsed.modal?.kind === 'sell_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        lastSuperKeyRef.current = null;

        const sold = parsed.modal;
        const recentCard =
          lastViewedCardRef.current && Date.now() - lastViewedCardRef.current.seenAt < 45_000
            ? lastViewedCardRef.current
            : null;
        const targetDroidId = recentCard?.droidId ?? sold.droidId ?? null;
        const targetVariant = recentCard?.variant ?? sold.variant ?? null;

        if (isManual && targetDroidId && state.autoRemoveSold) {
          const match = findBestSellMatch(targetDroidId, targetVariant);
          if (match) {
            removeDroid(match.uid);
            lastViewedCardRef.current = null;
            leftCardAtRef.current = null;
            setUndoNotice({
              id: `${Date.now()}`,
              kind: 'removed',
              message: `Sold & removed ${match.droidId} (${VARIANT_STYLES[match.variant].label})`,
              droidId: match.droidId,
              variant: match.variant,
              removedItem: match,
              timestamp: Date.now(),
            });
            pushDetection({
              type: 'sell_modal',
              summary: `Sold & Removed: ${match.droidId} [${match.variant}]`,
              rawLines: parsed.rawSummary,
            });
          } else {
            pushDetection({
              type: 'sell_modal',
              summary: `Sell Screen detected (${targetDroidId} not in base log)`,
              rawLines: parsed.rawSummary,
            });
          }
        } else {
          if (!pendingSellRef.current) {
            pushDetection({
              type: 'sell_modal',
              summary: targetDroidId
                ? `Sell armed: ${targetDroidId}${targetVariant ? ` [${targetVariant}]` : ''}`
                : 'Sell Confirmation detected — awaiting confirmation',
              rawLines: parsed.rawSummary,
            });
          }
          pendingSellRef.current = {
            droidId: targetDroidId,
            variant: targetVariant,
            seenAt: Date.now(),
          };
        }
      } else if (parsed.modal?.kind === 'upgrade_modal') {
        lastCardKeyRef.current = null;
        lastRebirthKeyRef.current = null;
        lastSuperKeyRef.current = null;
        const { droidId, fromVariant, toVariant, chipCost } = parsed.modal;
        const viewedVariant =
          lastViewedCardRef.current?.droidId === droidId ? lastViewedCardRef.current.variant : null;
        const existing = state.inventory.find((i) => i.droidId === droidId);
        const resolvedFrom = fromVariant ?? viewedVariant ?? existing?.variant ?? 'BASE';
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
      } else if (parsed.modal?.kind === 'droid_card') {
        const card = parsed.modal;
        leftCardAtRef.current = null;

        if (typeof card.workUsed === 'number' && typeof card.workMax === 'number') {
          updateTelemetry({ workSlotsUsed: card.workUsed, workSlotsMax: card.workMax });
        }
        if (typeof card.loungeUsed === 'number' && typeof card.loungeMax === 'number') {
          updateTelemetry({ loungeSlotsUsed: card.loungeUsed, loungeSlotsMax: card.loungeMax });
        }

        if (card.variant === null) {
          // Record active card even if variant is unclear so clicking SELL never deletes a stale older droid
          lastViewedCardRef.current = {
            droidId: card.droidId,
            variant: null,
            seenAt: Date.now(),
          };
          if (isManual) {
            pushDetection({
              type: 'droid_card',
              summary: `Detected ${card.droidId} — variant unclear`,
              rawLines: parsed.rawSummary,
            });
          }
          return { needsDecisionFallback: true };
        }

        commitDetectedCard(
          card.droidId,
          card.variant,
          Boolean(card.hasOwnerControls),
          isManual,
          'Card Logged',
          parsed.rawSummary,
          card.kyberColor,
          card.detectedLocation ?? 'work'
        );
      } else {
        lastCardKeyRef.current = null;
        if (res.screenKind === 'droid_card') {
          // Pixel detector saw a Droid Card, but OCR couldn't resolve it — allow Gemini Decision 1 fallback if enabled
          return { needsDecisionFallback: true };
        }
        // Clear stale lastViewedCardRef after returning to HUD for >4s so old cards never affect a future Sell modal
        if (lastViewedCardRef.current) {
          if (leftCardAtRef.current === null) {
            leftCardAtRef.current = Date.now();
          } else if (Date.now() - leftCardAtRef.current > 4_000) {
            lastViewedCardRef.current = null;
            leftCardAtRef.current = null;
          }
        }
        if (isManual && parsed.rawSummary.length === 0) {
          const nonEmptyRois = Object.entries(res.rois ?? {})
            .filter(([, lines]) => Array.isArray(lines) && lines.length > 0)
            .slice(0, 4)
            .map(([k, lines]) => `${k}: ${lines.join(' ')}`);
          pushDetection({
            type: 'hud',
            summary: `Scanned (${res.elapsedMs ?? 0}ms, ${res.screenKind ?? 'hud'}, ${res.monitorLabel ?? 'Display'}) · No active modal`,
            ...(nonEmptyRois.length > 0 ? { rawLines: nonEmptyRois } : {}),
          });
        } else if (isManual && parsed.rawSummary.length > 0) {
          pushDetection({
            type: 'hud',
            summary: parsed.rawSummary.join(' · '),
          });
        }
      }

      return { needsDecisionFallback: false };
    },
    [
      addDroidFromScan,
      commitDetectedCard,
      findBestSellMatch,
      promoteDroidByNameAndVariant,
      pushAlert,
      pushDetection,
      removeDroid,
      setCurrentRebirth,
      setCycleId,
      state.autoApplyUpgrades,
      state.autoRemoveSold,
      state.autoSyncRebirthScreen,
      state.currentRebirth,
      state.cycleId,
      state.inventory,
      state.visitingMode,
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
            summary: 'Live Screen Watcher requires the Electron desktop app (npm run electron).',
          });
        }
        return;
      }
      if (scanInFlightRef.current) return;
      scanInFlightRef.current = true;
      setIsScanning(true);
      try {
        const now = Date.now();
        // Keep HUD OCR out of the way right after closing a modal so fast Droid Card -> Sell chains NEVER stall!
        const modalCooldownActive = now - lastModalSeenAtRef.current < 2500;
        const shouldRefreshHud = isManual || (!modalCooldownActive && now - lastHudOcrAtRef.current >= 3500);
        const skipHudOcr = !shouldRefreshHud;
        const wantFallbackImage = Boolean(state.geminiDecisionEnabled && hasGeminiKey);

        const res = await window.droidHud.scanScreen(
          state.selectedMonitor,
          isManual,
          wantFallbackImage,
          skipHudOcr
        );

        if (res.ok && res.screenKind && res.screenKind !== 'hud') {
          lastModalSeenAtRef.current = Date.now();
        }
        if (res.ok && res.screenKind === 'hud' && !skipHudOcr) {
          lastHudOcrAtRef.current = Date.now();
        }

        // Always run ultra-fast local 1-pass composite OCR parser FIRST (~70-100ms total, zero network lag)
        const { needsDecisionFallback } = processScanResult(res, isManual);

        // Fire Gemini Decision 1 NON-BLOCKING in the background so local 70ms modal & sell watching NEVER stalls!
        if (
          needsDecisionFallback &&
          !decisionInFlightRef.current &&
          res.ok &&
          res.screenKind === 'droid_card' &&
          res.cardImageBase64 &&
          wantFallbackImage &&
          window.droidHud?.decideCard &&
          (isManual || !res.frameHash || res.frameHash !== lastDecisionHashRef.current)
        ) {
          lastDecisionHashRef.current = res.frameHash ?? null;
          decisionInFlightRef.current = true;
          const imgB64 = res.cardImageBase64;
          void window.droidHud
            .decideCard({
              imageBase64: imgB64,
              droidIds: Object.keys(GAME_DATA.droids),
            })
            .then((dec) => {
              if (dec.ok && dec.isOwnedCard !== false && dec.droidId && dec.variant) {
                // If user already clicked SELL while Gemini was resolving, backfill pendingSellRef too!
                if (pendingSellRef.current && !pendingSellRef.current.droidId) {
                  pendingSellRef.current.droidId = dec.droidId;
                  pendingSellRef.current.variant = dec.variant as VariantId;
                }
                commitDetectedCard(
                  dec.droidId,
                  dec.variant as VariantId,
                  true,
                  isManual,
                  `Gemini Decision (${Math.round((dec.variantConfidence ?? 0) * 100)}%)`,
                  undefined,
                  dec.kyberColor as KyberColor | undefined
                );
              } else if (!dec.ok && dec.error) {
                pushDetection({
                  type: 'error',
                  summary: `Gemini Decision fallback failed: ${dec.error}`,
                });
              }
            })
            .finally(() => {
              decisionInFlightRef.current = false;
            });
        }
      } finally {
        scanInFlightRef.current = false;
        setIsScanning(false);
      }
    },
    [
      commitDetectedCard,
      hasGeminiKey,
      processScanResult,
      pushDetection,
      state.geminiDecisionEnabled,
      state.selectedMonitor,
    ]
  );

  const runLiveScanRef = useRef(runLiveScan);
  runLiveScanRef.current = runLiveScan;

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

  // Electron IPC listeners, monitor list, & server-side Gemini env check
  useEffect(() => {
    const bridge = window.droidHud;
    if (!bridge) return;
    bridge.getMonitors?.().then((m) => setMonitors(m));
    bridge.hasGeminiKey?.().then((ok) => setHasGeminiKey(Boolean(ok)));

    const offClick = bridge.onClickThroughChanged((val) => setIsClickThrough(val));
    const offScan = bridge.onTriggerScan(() => runLiveScanRef.current(true));
    const offMode = bridge.onToggleMode(() => handleToggleMode());

    return () => {
      offClick?.();
      offScan?.();
      offMode?.();
    };
  }, [handleToggleMode]);

  // Non-overlapping self-scheduling watcher loop (ultra-responsive 45ms+ cadence for instant Sell/Card capture)
  useEffect(() => {
    if (!state.autoScanEnabled) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (cancelled) return;
      await runLiveScanRef.current(false);
      if (cancelled) return;
      timerId = setTimeout(tick, Math.max(45, state.scanIntervalMs));
    };

    timerId = setTimeout(tick, 45);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [state.autoScanEnabled, state.scanIntervalMs]);

  const handleSellAllSafe = useCallback(
    (uids: string[]) => {
      if (uids.length === 0) return;
      const uidSet = new Set(uids);
      const removedItems = state.inventory.filter((i) => uidSet.has(i.uid));
      for (const uid of uids) {
        removeDroid(uid);
      }
      if (removedItems.length > 0) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'removed_bulk',
          message: `Removed ${removedItems.length} safe-to-sell droid${removedItems.length === 1 ? '' : 's'}`,
          removedItems,
          timestamp: Date.now(),
        });
      }
    },
    [removeDroid, state.inventory]
  );

  const handleClearInventoryWithUndo = useCallback(() => {
    if (state.inventory.length === 0) return;
    const removedItems = [...state.inventory];
    clearInventory();
    setUndoNotice({
      id: `${Date.now()}`,
      kind: 'removed_bulk',
      message: `Cleared all ${removedItems.length} droids from base log`,
      removedItems,
      timestamp: Date.now(),
    });
  }, [clearInventory, state.inventory]);

  const handleCompleteRebirth = useCallback(
    (nextRb: number) => {
      const prev = state.currentRebirth;
      setCurrentRebirth(nextRb);
      if (nextRb !== prev) {
        setUndoNotice({
          id: `${Date.now()}`,
          kind: 'rebirth',
          message: `Completed Rebirth · Advanced RB ${prev} → RB ${nextRb}`,
          prevRebirth: prev,
          timestamp: Date.now(),
        });
      }
    },
    [setCurrentRebirth, state.currentRebirth]
  );

  const handlePerformSuperRebirth = useCallback(
    (nextCycleId?: CycleId) => {
      lastCardKeyRef.current = null;
      lastViewedCardRef.current = null;
      leftCardAtRef.current = null;
      lastRebirthKeyRef.current = null;
      lastSuperKeyRef.current = null;
      pendingSellRef.current = null;
      pendingUpgradeRef.current = null;
      performSuperRebirth(nextCycleId);
    },
    [performSuperRebirth]
  );

  if (mode === 'deck') {
    return (
      <div className="h-screen w-screen p-1.5">
        <CommandDeck
          state={state}
          verdicts={verdicts}
          activeTab={deckTab}
          isScanning={isScanning}
          monitors={monitors}
          hasGeminiKey={hasGeminiKey}
          lastScanInfo={lastScanInfo}
          undoNotice={undoNotice}
          onUndoNotice={handleUndoNotice}
          onDismissUndo={() => setUndoNotice(null)}
          onTabChange={setDeckTab}
          onToggleMode={handleToggleMode}
          onMinimize={() => window.droidHud?.minimize()}
          onClose={() => window.droidHud?.close()}
          onChangeCycle={setCycleId}
          onChangeRebirth={setCurrentRebirth}
          onCompleteRebirth={handleCompleteRebirth}
          onUpdateSuperRebirth={updateSuperRebirth}
          onPerformSuperRebirth={handlePerformSuperRebirth}
          onAddDroid={(d, v, loc) => addDroid(d, v, loc, 'manual')}
          onFulfillRebirthReq={handleFulfillRebirthReq}
          onUpdateVariant={(uid, v) => updateDroidVariant(uid, v, 'manual')}
          onUpdateLocation={updateDroidLocation}
          onUpgradeDroid={stepUpgradeDroid}
          onRemoveDroid={handleRemoveWithUndo}
          onSellAllSafe={handleSellAllSafe}
          onToggleDroidex={toggleDroidexVariant}
          onUpdateAdvisorOptions={updateAdvisorOptions}
          onScanNow={() => runLiveScan(true)}
          onTestScreenshot={handleTestScreenshot}
          onToggleAutoScan={() =>
            setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
          }
          onToggleVisitingMode={() =>
            setScannerConfig({ visitingMode: !state.visitingMode })
          }
          onSetScannerConfig={setScannerConfig}
          onLoadDemo={loadDemoBase}
          onClearInventory={handleClearInventoryWithUndo}
        />
      </div>
    );
  }

  return (
    <div className="h-screen w-screen p-1">
      <CompactHud
        state={state}
        verdicts={verdicts}
        isClickThrough={isClickThrough}
        isScanning={isScanning}
        lastScanInfo={lastScanInfo}
        undoNotice={undoNotice}
        onUndoNotice={handleUndoNotice}
        onDismissUndo={() => setUndoNotice(null)}
        onToggleMode={handleToggleMode}
        onToggleClickThrough={handleToggleClickThrough}
        onScanNow={() => runLiveScan(true)}
        onToggleAutoScan={() =>
          setScannerConfig({ autoScanEnabled: !state.autoScanEnabled })
        }
        onToggleVisitingMode={() =>
          setScannerConfig({ visitingMode: !state.visitingMode })
        }
        onChangeCycle={setCycleId}
        onChangeRebirth={setCurrentRebirth}
        onCompleteRebirth={handleCompleteRebirth}
        onUpdateAdvisorOptions={updateAdvisorOptions}
        onAddDroid={(d, v) => addDroid(d, v, 'work', 'manual')}
        onFulfillRebirthReq={handleFulfillRebirthReq}
        onUpgradeDroid={stepUpgradeDroid}
        onRemoveDroid={handleRemoveWithUndo}
        onSellAllSafe={handleSellAllSafe}
        onMinimize={() => window.droidHud?.minimize()}
        onClose={() => window.droidHud?.close()}
      />
    </div>
  );
}

export default App;
