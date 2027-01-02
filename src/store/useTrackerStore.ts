import { useCallback, useEffect, useRef, useState } from 'react';
import { GAME_DATA, getNextVariant, normalizeKyberColor } from '../data';
import {
  DEFAULT_ADVISOR_OPTIONS,
  canReachRequirement,
  copyMeetsRequirement,
  copyStrengthRank,
} from '../lib/sellAdvisor';
import {
  generateShareCode,
  generateWriteSecret,
  hydrateFriendSyncConfig,
  isValidShareCode,
  normalizeShareCode,
} from '../lib/friendSync';
import type {
  AdvisorOptions,
  CycleId,
  DetectionEvent,
  DroidLocation,
  FriendSyncConfig,
  HudTelemetry,
  KyberColor,
  OwnedDroid,
  SandcrawlerAlert,
  SuperRebirthGoal,
  VariantId,
} from '../types/game';

export interface TrackerState {
  cycleId: CycleId;
  currentRebirth: number;
  superRebirth: SuperRebirthGoal;
  inventory: OwnedDroid[];
  droidex: Record<string, VariantId[]>;
  scourgedex: string[];
  scourgePrestige?: number;
  advisorOptions: AdvisorOptions;
  telemetry: HudTelemetry;
  alerts: SandcrawlerAlert[];
  detectionLog: DetectionEvent[];
  overlayOpacity: number;
  autoScanEnabled: boolean;
  streamFps: 60 | 30 | 15 | 0;
  inputTriggersEnabled: boolean;
  autoApplyCardAdds: boolean;
  autoApplyUpgrades: boolean;
  autoRemoveSold: boolean;
  autoSyncRebirthScreen: boolean;
  visitingMode: boolean;
  selectedMonitor: number;
  scannerPresetVersion?: number;
  hideFromCapture?: boolean;
  floatingCardToast?: boolean;
  sandcrawlerAlerts?: boolean;
  friendSync: FriendSyncConfig;
}

export type ScannerConfigPatch = Partial<
  Pick<
    TrackerState,
    | 'overlayOpacity'
    | 'autoScanEnabled'
    | 'streamFps'
    | 'inputTriggersEnabled'
    | 'autoApplyCardAdds'
    | 'autoApplyUpgrades'
    | 'autoRemoveSold'
    | 'autoSyncRebirthScreen'
    | 'visitingMode'
    | 'selectedMonitor'
    | 'hideFromCapture'
    | 'floatingCardToast'
    | 'sandcrawlerAlerts'
  >
>;

const STORAGE_KEY = 'droid-tycoon-hud-state-v1';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const DEFAULT_SUPER_REBIRTH: SuperRebirthGoal = {
  superRebirthRank: 33,
  requiredRebirthRank: 12,
  requiredVariant: 'RAINBOW',
  requiredRarity: 'LEGENDARY',
  novaReward: 2,
};

export function createDemoBaseInventory(): OwnedDroid[] {
  const now = Date.now();
  return [
    { uid: 'demo-bb8', droidId: 'BB-8', variant: 'BASE', location: 'companion', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-chopper', droidId: 'CHOPPER', variant: 'BASE', location: 'companion', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-groundmech', droidId: 'GROUNDMECH', variant: 'BASE', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-ampwalker', droidId: 'AMP WALKER', variant: 'BASE', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-j09', droidId: 'J09-4MN', variant: 'RAINBOW', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-r2', droidId: 'R2-D2', variant: 'BESKAR', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-mouse-1', droidId: 'MOUSE', variant: 'GOLD', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-mouse-2', droidId: 'MOUSE', variant: 'BASE', location: 'lounge', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-gonk', droidId: 'GONK', variant: 'GALACTIC', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-b1', droidId: 'B1 BATTLE', variant: 'DIAMOND', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-pit', droidId: 'PIT', variant: 'RAINBOW', location: 'lounge', addedAt: now, updatedAt: now, source: 'demo' },
    { uid: 'demo-arg', droidId: 'ARG', variant: 'GOLD', location: 'work', addedAt: now, updatedAt: now, source: 'demo' },
  ];
}

export function createInitialState(isDesktopOverride?: boolean): TrackerState {
  const isDesktopEnv =
    typeof isDesktopOverride === 'boolean'
      ? isDesktopOverride
      : typeof window !== 'undefined' && Boolean(window.droidHud?.isDesktop);

  return {
    cycleId: 'RBC1',
    currentRebirth: 0,
    superRebirth: DEFAULT_SUPER_REBIRTH,
    inventory: [],
    droidex: {},
    scourgedex: [],
    scourgePrestige: 0,
    advisorOptions: DEFAULT_ADVISOR_OPTIONS,
    telemetry: {
      creditsText: '—',
      upgradeChipsText: '—',
      kyberCrystalsText: '—',
      novaCrystalsText: '—',
      rebirthLevel: 0,
      workSlotsUsed: 0,
      workSlotsMax: 0,
      loungeSlotsUsed: 0,
      loungeSlotsMax: 0,
      companions: [],
      lastUpdatedAt: null,
    },
    alerts: [],
    detectionLog: [],
    overlayOpacity: 0.92,
    autoScanEnabled: isDesktopEnv,
    streamFps: 30,
    inputTriggersEnabled: true,
    autoApplyCardAdds: true,
    autoApplyUpgrades: true,
    autoRemoveSold: true,
    autoSyncRebirthScreen: true,
    visitingMode: false,
    selectedMonitor: -1,
    scannerPresetVersion: 10,
    hideFromCapture: false,
    floatingCardToast: true,
    sandcrawlerAlerts: true,
    friendSync: {
      enabled: false,
      shareCode: generateShareCode(),
      writeSecret: generateWriteSecret(),
      displayName: '',
      friends: [],
    },
  };
}

/**
 * Strips auto-seeded demo droids from older desktop saves (v1..v7) while keeping every
 * user-scanned or manually added droid untouched.
 */
export function stripLegacyDemoSeedOnDesktop(
  parsed: Partial<TrackerState>,
  isDesktopEnv: boolean
): Partial<TrackerState> {
  if (!isDesktopEnv || (parsed.scannerPresetVersion ?? 1) >= 8) return parsed;
  if (!Array.isArray(parsed.inventory)) return parsed;
  const hasAutoDemo = parsed.inventory.some((d) => d.source === 'demo' && d.uid.startsWith('demo-'));
  if (!hasAutoDemo) return parsed;
  const cleanedInv = parsed.inventory.filter((d) => !(d.source === 'demo' && d.uid.startsWith('demo-')));
  const isUntouchedDemoTelemetry = parsed.telemetry?.creditsText === '15.26T';
  return {
    ...parsed,
    inventory: cleanedInv,
    ...(cleanedInv.length === 0 ? { droidex: {} } : {}),
    ...(isUntouchedDemoTelemetry
      ? {
          currentRebirth: 0,
          telemetry: {
            creditsText: '—',
            upgradeChipsText: '—',
            kyberCrystalsText: '—',
            novaCrystalsText: '—',
            rebirthLevel: 0,
            workSlotsUsed: 0,
            workSlotsMax: 0,
            loungeSlotsUsed: 0,
            loungeSlotsMax: 0,
            companions: [],
            lastUpdatedAt: null,
          },
        }
      : {}),
  };
}

function mergeDroidex(
  droidex: Record<string, VariantId[]>,
  droidId: string,
  variant: VariantId
): Record<string, VariantId[]> {
  const existing = droidex[droidId] ?? [];
  if (existing.includes(variant)) return droidex;
  return {
    ...droidex,
    [droidId]: [...existing, variant],
  };
}

export interface ScanAddOptions {
  forceNewCopy?: boolean;
  isInactiveKyber?: boolean;
}

/**
 * Pure helper for `addDroidFromScan`:
 * - Includes `kyberColor` in deduplication checks for `KYBER` droids so multiple Kyber colors coexist.
 * - Only backfills `kyberColor` when `existing.kyberColor` is undefined (never overwrites a distinct color).
 * - Keeps explicitly inactive Kyber cards (`isInactiveKyber: true`) uncolored (`a32df1a`).
 */
export function applyScannedDroidToInventory(
  s: TrackerState,
  droidId: string,
  variant: VariantId,
  location: DroidLocation = 'work',
  source: 'ocr-card' | 'ocr-rebirth' = 'ocr-card',
  kyberColor?: KyberColor,
  options?: ScanAddOptions,
  now = Date.now(),
  createUid: () => string = uid
): TrackerState {
  const nextDroidex = mergeDroidex(s.droidex, droidId, variant);
  const normColor = variant === 'KYBER' ? (normalizeKyberColor(kyberColor) ?? undefined) : undefined;
  const forceNewCopy = Boolean(options?.forceNewCopy);
  const isInactiveKyber = Boolean(options?.isInactiveKyber);

  if (!forceNewCopy) {
    if (variant === 'KYBER') {
      // 1. Exact match on (droidId, KYBER, kyberColor) -> suppress duplicate
      const exactIdx = s.inventory.findIndex(
        (i) =>
          i.droidId === droidId &&
          i.variant === 'KYBER' &&
          (normalizeKyberColor(i.kyberColor) ?? undefined) === normColor
      );
      if (exactIdx !== -1) {
        return nextDroidex === s.droidex ? s : { ...s, droidex: nextDroidex };
      }

      // 2. If incoming has a concrete color, backfill an existing uncolored KYBER copy (never overwrite another color!)
      if (normColor) {
        const uncoloredIdx = s.inventory.findIndex(
          (i) => i.droidId === droidId && i.variant === 'KYBER' && i.kyberColor === undefined
        );
        if (uncoloredIdx !== -1) {
          const nextInventory = s.inventory.map((item, idx) =>
            idx === uncoloredIdx ? { ...item, kyberColor: normColor, updatedAt: now } : item
          );
          return {
            ...s,
            inventory: nextInventory,
            droidex: nextDroidex,
          };
        }
      } else if (!isInactiveKyber) {
        // Incoming color was not read (glare/partial OCR, not explicitly INACTIVE):
        // avoid creating a spurious uncolored duplicate if any KYBER copy already exists.
        const anyKyberIdx = s.inventory.findIndex(
          (i) => i.droidId === droidId && i.variant === 'KYBER'
        );
        if (anyKyberIdx !== -1) {
          return nextDroidex === s.droidex ? s : { ...s, droidex: nextDroidex };
        }
      }
    } else {
      const existingIdx = s.inventory.findIndex(
        (i) => i.droidId === droidId && i.variant === variant
      );
      if (existingIdx !== -1) {
        return nextDroidex === s.droidex ? s : { ...s, droidex: nextDroidex };
      }
    }
  }

  const nextItem: OwnedDroid = {
    uid: createUid(),
    droidId,
    variant,
    ...(normColor ? { kyberColor: normColor } : {}),
    location,
    addedAt: now,
    updatedAt: now,
    source,
  };
  return {
    ...s,
    inventory: [nextItem, ...s.inventory],
    droidex: nextDroidex,
  };
}

/**
 * Pure helper for `promoteDroidByNameAndVariant`:
 * - Matches strictly on `(droidId, fromVariant)` so upgrading a lower-tier copy never overwrites a higher-tier / Kyber copy.
 * - Clears `kyberColor` when promoting off `KYBER` (e.g. `KYBER -> SCOURGE`) and updates `scourgedex` on `SCOURGE`.
 */
export function applyPromoteDroidByNameAndVariant(
  state: TrackerState,
  droidId: string,
  fromVariant: VariantId,
  toVariant: VariantId,
  now = Date.now(),
  createUid: () => string = uid
): TrackerState {
  const idx = state.inventory.findIndex(
    (i) => i.droidId === droidId && i.variant === fromVariant
  );
  let inventory = [...state.inventory];
  if (idx !== -1) {
    inventory[idx] = {
      ...inventory[idx],
      variant: toVariant,
      kyberColor: toVariant === 'KYBER' ? inventory[idx].kyberColor : undefined,
      updatedAt: now,
      source: 'ocr-upgrade',
    };
  } else {
    inventory = [
      {
        uid: createUid(),
        droidId,
        variant: toVariant,
        location: 'work',
        addedAt: now,
        updatedAt: now,
        source: 'ocr-upgrade',
      },
      ...inventory,
    ];
  }
  const nextScourge =
    toVariant === 'SCOURGE' && !state.scourgedex.includes(droidId)
      ? [...state.scourgedex, droidId]
      : state.scourgedex;
  return {
    ...state,
    inventory,
    droidex: mergeDroidex(state.droidex, droidId, toVariant),
    scourgedex: nextScourge,
  };
}

function mergePreHydrationInventory(
  prevInv: OwnedDroid[],
  diskInv: OwnedDroid[]
): OwnedDroid[] {
  const byUid = new Map<string, OwnedDroid>();
  for (const item of prevInv) {
    byUid.set(item.uid, item);
  }
  const diskUids = new Set(diskInv.map((d) => d.uid));
  const freshPreKeys = new Set<string>();
  for (const item of prevInv) {
    if (!diskUids.has(item.uid)) {
      freshPreKeys.add(`${item.droidId}|${item.variant}|${item.kyberColor ?? ''}`);
    }
  }
  const result: OwnedDroid[] = [...prevInv];
  const consumedFreshKeys = new Set<string>();
  for (const diskItem of diskInv) {
    if (byUid.has(diskItem.uid)) continue;
    const key = `${diskItem.droidId}|${diskItem.variant}|${diskItem.kyberColor ?? ''}`;
    if (freshPreKeys.has(key) && !consumedFreshKeys.has(key)) {
      consumedFreshKeys.add(key);
      continue;
    }
    result.push(diskItem);
  }
  return result;
}

function mergePreHydrationDroidex(
  prevDroidex: Record<string, VariantId[]>,
  diskDroidex: Record<string, VariantId[]>
): Record<string, VariantId[]> {
  const merged: Record<string, VariantId[]> = { ...diskDroidex };
  for (const [droidId, variants] of Object.entries(prevDroidex)) {
    const existing = merged[droidId] ?? [];
    merged[droidId] = Array.from(new Set([...existing, ...variants]));
  }
  return merged;
}

export function mergeHydratedTrackerState(
  prev: TrackerState,
  rawParsed: Partial<TrackerState>,
  dirtyKeys?: ReadonlySet<keyof TrackerState>
): TrackerState {
  const parsed = stripLegacyDemoSeedOnDesktop(rawParsed, true);
  const needsPresetMigrate = (rawParsed.scannerPresetVersion ?? 1) < 8;
  const needsScourgeMigrate = (rawParsed.scannerPresetVersion ?? 1) < 9;
  const needsCompanionMigrate = (rawParsed.scannerPresetVersion ?? 1) < 10;
  const baseInv = parsed.inventory ?? prev.inventory;
  const migratedInv = needsCompanionMigrate
    ? baseInv.map((item) =>
        item.location === 'companion' &&
        item.source === 'ocr-card' &&
        GAME_DATA.droids[item.droidId]?.rarity !== 'ICONIC'
          ? { ...item, location: 'work' as const }
          : item
      )
    : baseInv;
  const cleanParsed = { ...(parsed as Record<string, unknown>) };
  delete cleanParsed['captureEngine'];
  delete cleanParsed['hudLayout'];
  const hydrated: TrackerState = {
    ...prev,
    ...(cleanParsed as Partial<TrackerState>),
    inventory: migratedInv,
    advisorOptions: {
      ...DEFAULT_ADVISOR_OPTIONS,
      ...prev.advisorOptions,
      ...(parsed.advisorOptions ?? {}),
      ...(needsScourgeMigrate ? { protectScourge: false } : {}),
    },
    superRebirth: { ...prev.superRebirth, ...(parsed.superRebirth ?? {}) },
    friendSync: hydrateFriendSyncConfig(parsed.friendSync, prev.friendSync),
    autoScanEnabled: needsPresetMigrate ? true : (parsed.autoScanEnabled ?? prev.autoScanEnabled),
    streamFps:
      parsed.streamFps === 60 || parsed.streamFps === 15 || parsed.streamFps === 0
        ? parsed.streamFps
        : 30,
    inputTriggersEnabled: parsed.inputTriggersEnabled ?? true,
    selectedMonitor:
      needsPresetMigrate && parsed.selectedMonitor === 0
        ? -1
        : (parsed.selectedMonitor ?? prev.selectedMonitor),
    visitingMode: false,
    scannerPresetVersion: 10,
  };

  if (!dirtyKeys || dirtyKeys.size === 0) {
    return hydrated;
  }

  const merged: TrackerState = { ...hydrated };
  for (const key of dirtyKeys) {
    if (key === 'inventory') {
      // Never wipe disk inventory if localStorage was empty and an early pre-hydration scan ran!
      merged.inventory = mergePreHydrationInventory(prev.inventory, hydrated.inventory);
    } else if (key === 'droidex') {
      merged.droidex = mergePreHydrationDroidex(prev.droidex, hydrated.droidex);
    } else if (key === 'scourgedex') {
      merged.scourgedex = Array.from(new Set([...hydrated.scourgedex, ...prev.scourgedex]));
    } else {
      (merged as unknown as Record<keyof TrackerState, unknown>)[key] = prev[key];
    }
  }
  return merged;
}

export interface StatePersistenceController {
  schedule: () => void;
  flush: () => Promise<boolean>;
  cancel: () => void;
  hasPendingTimer: () => boolean;
}

export function createStatePersistenceController(opts: {
  getState: () => TrackerState;
  shouldPersist: () => boolean;
  writeLocalStorage: (serialized: string) => void;
  saveRemote: () => ((state: TrackerState) => Promise<boolean> | boolean) | undefined;
  debounceMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
}): StatePersistenceController {
  const debounceMs = opts.debounceMs ?? 300;
  const setTimeoutFn = opts.setTimeoutFn ?? ((fn, ms) => window.setTimeout(fn, ms));
  const clearTimeoutFn = opts.clearTimeoutFn ?? ((id) => window.clearTimeout(id));
  let timerId: number | null = null;

  const cancel = () => {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  };

  const flush = async (): Promise<boolean> => {
    cancel();
    if (!opts.shouldPersist()) {
      return true;
    }
    const snapshot = opts.getState();
    try {
      opts.writeLocalStorage(JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
    const saveFn = opts.saveRemote();
    if (!saveFn) {
      return true;
    }
    try {
      return Boolean(await saveFn(snapshot));
    } catch {
      return false;
    }
  };

  const schedule = () => {
    cancel();
    timerId = setTimeoutFn(() => {
      timerId = null;
      void flush();
    }, debounceMs);
  };

  return {
    schedule,
    flush,
    cancel,
    hasPendingTimer: () => timerId !== null,
  };
}

export function useTrackerStore() {
  const [state, setRawState] = useState<TrackerState>(() => {
    const initial = createInitialState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const rawParsed = JSON.parse(raw) as Partial<TrackerState>;
        const isDesktopEnv = typeof window !== 'undefined' && Boolean(window.droidHud?.isDesktop);
        const parsed = stripLegacyDemoSeedOnDesktop(rawParsed, isDesktopEnv);
        const needsPresetMigrate = (rawParsed.scannerPresetVersion ?? 1) < 8;
        const needsScourgeMigrate = (rawParsed.scannerPresetVersion ?? 1) < 9;
        const needsCompanionMigrate = (rawParsed.scannerPresetVersion ?? 1) < 10;
        const baseInventory = parsed.inventory ?? initial.inventory;
        const migratedInventory = needsCompanionMigrate
          ? baseInventory.map((item) =>
              item.location === 'companion' &&
              item.source === 'ocr-card' &&
              GAME_DATA.droids[item.droidId]?.rarity !== 'ICONIC'
                ? { ...item, location: 'work' as const }
                : item
            )
          : baseInventory;
        const cleanParsed = { ...(parsed as Record<string, unknown>) };
        delete cleanParsed['captureEngine'];
        delete cleanParsed['hudLayout'];
        return {
          ...initial,
          ...(cleanParsed as Partial<TrackerState>),
          inventory: migratedInventory,
          advisorOptions: {
            ...DEFAULT_ADVISOR_OPTIONS,
            ...(parsed.advisorOptions ?? {}),
            ...(needsScourgeMigrate ? { protectScourge: false } : {}),
          },
          superRebirth: { ...DEFAULT_SUPER_REBIRTH, ...(parsed.superRebirth ?? {}) },
          friendSync: hydrateFriendSyncConfig(parsed.friendSync, initial.friendSync),
          autoScanEnabled: needsPresetMigrate && isDesktopEnv ? true : (parsed.autoScanEnabled ?? initial.autoScanEnabled),
          streamFps:
            parsed.streamFps === 60 || parsed.streamFps === 15 || parsed.streamFps === 0
              ? parsed.streamFps
              : 30,
          inputTriggersEnabled: parsed.inputTriggersEnabled ?? true,
          selectedMonitor:
            needsPresetMigrate && parsed.selectedMonitor === 0
              ? -1
              : (parsed.selectedMonitor ?? initial.selectedMonitor),
          visitingMode: false,
          scannerPresetVersion: 10,
        };
      }
    } catch {
      // ignore
    }
    return initial;
  });

  const [hydratedFromDesktop, setHydratedFromDesktop] = useState(false);
  const hydratedRef = useRef(false);
  const dirtyKeysBeforeHydrationRef = useRef<Set<keyof TrackerState>>(new Set());
  const stateRef = useRef(state);
  stateRef.current = state;

  const setState = useCallback(
    (updater: TrackerState | ((prev: TrackerState) => TrackerState)) => {
      setRawState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (next === prev) return prev;
        if (!hydratedRef.current) {
          for (const key of Object.keys(next) as Array<keyof TrackerState>) {
            if (!Object.is(prev[key], next[key])) {
              dirtyKeysBeforeHydrationRef.current.add(key);
            }
          }
        }
        return next;
      });
    },
    []
  );

  const persistenceRef = useRef<StatePersistenceController | null>(null);
  if (persistenceRef.current === null) {
    persistenceRef.current = createStatePersistenceController({
      getState: () => stateRef.current,
      shouldPersist: () => hydratedRef.current || dirtyKeysBeforeHydrationRef.current.size > 0,
      writeLocalStorage: (serialized) => {
        localStorage.setItem(STORAGE_KEY, serialized);
      },
      saveRemote: () => window.droidHud?.saveState,
      debounceMs: 300,
    });
  }

  const flushStateNow = useCallback(async (): Promise<boolean> => {
    return persistenceRef.current ? persistenceRef.current.flush() : true;
  }, []);

  // Hydrate from desktop userData file if available without overwriting pre-hydration mutations
  useEffect(() => {
    let active = true;
    const bridge = window.droidHud;
    if (!bridge?.loadState) {
      hydratedRef.current = true;
      setHydratedFromDesktop(true);
      return;
    }
    bridge
      .loadState()
      .then((saved) => {
        if (!active) return;
        if (saved && typeof saved === 'object') {
          const rawParsed = saved as Partial<TrackerState>;
          setRawState((prev) =>
            mergeHydratedTrackerState(prev, rawParsed, dirtyKeysBeforeHydrationRef.current)
          );
        }
        hydratedRef.current = true;
        setHydratedFromDesktop(true);
      })
      .catch(() => {
        if (!active) return;
        hydratedRef.current = true;
        setHydratedFromDesktop(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Flush state when the native shell requests a pre-close flush (e.g. WindowEvent::CloseRequested)
  useEffect(() => {
    const unsub = window.droidHud?.onFlushStateRequest?.(() => {
      void flushStateNow().finally(() => {
        void window.droidHud?.notifyFlushComplete?.().catch(() => {});
      });
    });
    return () => {
      unsub?.();
    };
  }, [flushStateNow]);

  // Debounced persistence so rapid live scanning never stalls UI/IPC with synchronous JSON writes
  useEffect(() => {
    if (!hydratedFromDesktop) return;
    const controller = persistenceRef.current;
    if (!controller) return;
    controller.schedule();
    const onBeforeUnload = () => {
      void controller.flush();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      controller.cancel();
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [state, hydratedFromDesktop]);

  const setCycleId = useCallback((cycleId: CycleId) => {
    setState((s) => ({ ...s, cycleId }));
  }, []);

  const setCurrentRebirth = useCallback((rb: number) => {
    const clamped = Math.max(0, Math.min(55, rb));
    setState((s) => ({
      ...s,
      currentRebirth: clamped,
      telemetry: { ...s.telemetry, rebirthLevel: clamped },
    }));
  }, []);

  const addDroid = useCallback(
    (
      droidId: string,
      variant: VariantId = 'BASE',
      location: DroidLocation = 'work',
      source: OwnedDroid['source'] = 'manual',
      kyberColor?: KyberColor
    ) => {
      const now = Date.now();
      setState((s) => {
        const nextItem: OwnedDroid = {
          uid: uid(),
          droidId,
          variant,
          kyberColor,
          location,
          addedAt: now,
          updatedAt: now,
          source,
        };
        const nextDroidex = mergeDroidex(s.droidex, droidId, variant);
        return {
          ...s,
          inventory: [nextItem, ...s.inventory],
          droidex: nextDroidex,
        };
      });
    },
    []
  );

  const addDroidFromScan = useCallback(
    (
      droidId: string,
      variant: VariantId,
      location: DroidLocation = 'work',
      source: 'ocr-card' | 'ocr-rebirth' = 'ocr-card',
      kyberColor?: KyberColor,
      options?: ScanAddOptions
    ): void => {
      const now = Date.now();
      setState((s) =>
        applyScannedDroidToInventory(s, droidId, variant, location, source, kyberColor, options, now)
      );
    },
    []
  );

  const updateDroidVariant = useCallback(
    (targetUid: string, variant: VariantId, source: OwnedDroid['source'] = 'manual') => {
      const now = Date.now();
      setState((s) => {
        let nextDroidex = s.droidex;
        let nextScourge = s.scourgedex;
        const inventory = s.inventory.map((item) => {
          if (item.uid !== targetUid) return item;
          nextDroidex = mergeDroidex(nextDroidex, item.droidId, variant);
          if (variant === 'SCOURGE' && !nextScourge.includes(item.droidId)) {
            nextScourge = [...nextScourge, item.droidId];
          }
          return {
            ...item,
            variant,
            kyberColor: variant === 'KYBER' ? item.kyberColor : undefined,
            updatedAt: now,
            source,
          };
        });
        return { ...s, inventory, droidex: nextDroidex, scourgedex: nextScourge };
      });
    },
    []
  );

  const stepUpgradeDroid = useCallback((targetUid: string) => {
    const now = Date.now();
    setState((s) => {
      let nextDroidex = s.droidex;
      const inventory = s.inventory.map((item) => {
        if (item.uid !== targetUid) return item;
        const nextVar = getNextVariant(item.variant);
        if (!nextVar) return item;
        nextDroidex = mergeDroidex(nextDroidex, item.droidId, nextVar);
        return { ...item, variant: nextVar, updatedAt: now };
      });
      return { ...s, inventory, droidex: nextDroidex };
    });
  }, []);

  const updateDroidLocation = useCallback((targetUid: string, location: DroidLocation) => {
    setState((s) => ({
      ...s,
      inventory: s.inventory.map((item) =>
        item.uid === targetUid ? { ...item, location, updatedAt: Date.now() } : item
      ),
    }));
  }, []);

  const removeDroid = useCallback((targetUid: string) => {
    setState((s) => ({
      ...s,
      inventory: s.inventory.filter((item) => item.uid !== targetUid),
    }));
  }, []);

  const restoreDroid = useCallback((item: OwnedDroid) => {
    setState((s) => {
      if (s.inventory.some((i) => i.uid === item.uid)) return s;
      return {
        ...s,
        inventory: [item, ...s.inventory],
      };
    });
  }, []);

  const restoreDroids = useCallback((items: OwnedDroid[]) => {
    if (items.length === 0) return;
    setState((s) => {
      const existingIds = new Set(s.inventory.map((i) => i.uid));
      const toAdd = items.filter((i) => !existingIds.has(i.uid));
      if (toAdd.length === 0) return s;
      return {
        ...s,
        inventory: [...toAdd, ...s.inventory],
      };
    });
  }, []);

  const promoteDroidByNameAndVariant = useCallback(
    (droidId: string, fromVariant: VariantId, toVariant: VariantId) => {
      const now = Date.now();
      setState((s) =>
        applyPromoteDroidByNameAndVariant(s, droidId, fromVariant, toVariant, now)
      );
    },
    []
  );

  const toggleDroidexVariant = useCallback((droidId: string, variant: VariantId) => {
    setState((s) => {
      const cur = s.droidex[droidId] ?? [];
      const has = cur.includes(variant);
      const nextList = has ? cur.filter((v) => v !== variant) : [...cur, variant];
      return {
        ...s,
        droidex: { ...s.droidex, [droidId]: nextList },
      };
    });
  }, []);

  const toggleScourgedex = useCallback((droidId: string) => {
    setState((s) => {
      const exists = s.scourgedex.includes(droidId);
      return {
        ...s,
        scourgedex: exists
          ? s.scourgedex.filter((id) => id !== droidId)
          : [...s.scourgedex, droidId],
      };
    });
  }, []);

  const resetScourgedexPrestige = useCallback(() => {
    setState((s) => ({
      ...s,
      scourgedex: [],
      scourgePrestige: (s.scourgePrestige ?? 0) + 1,
    }));
  }, []);

  const syncScourgedexPage = useCallback(
    (entries: Array<{ droidId: string; submitted: boolean }>) => {
      if (entries.length === 0) return;
      setState((s) => {
        const currentSet = new Set(s.scourgedex);
        let changed = false;
        for (const entry of entries) {
          if (entry.submitted && !currentSet.has(entry.droidId)) {
            currentSet.add(entry.droidId);
            changed = true;
          } else if (!entry.submitted && currentSet.has(entry.droidId)) {
            currentSet.delete(entry.droidId);
            changed = true;
          }
        }
        if (!changed) return s;
        return {
          ...s,
          scourgedex: Array.from(currentSet),
        };
      });
    },
    []
  );

  const syncDroidexPage = useCallback(
    (
      variant: VariantId,
      entries: Array<{ droidId: string; owned: boolean }>,
      options?: { additiveOnly?: boolean }
    ) => {
      if (entries.length === 0) return;
      const additiveOnly = Boolean(options?.additiveOnly);
      setState((s) => {
        let nextDroidex = s.droidex;
        let changed = false;
        for (const entry of entries) {
          const cur = nextDroidex[entry.droidId] ?? [];
          const has = cur.includes(variant);
          if (entry.owned && !has) {
            if (nextDroidex === s.droidex) nextDroidex = { ...s.droidex };
            nextDroidex[entry.droidId] = [...cur, variant];
            changed = true;
          } else if (!entry.owned && has && !additiveOnly) {
            if (nextDroidex === s.droidex) nextDroidex = { ...s.droidex };
            nextDroidex[entry.droidId] = cur.filter((v) => v !== variant);
            changed = true;
          }
        }
        if (!changed) return s;
        return {
          ...s,
          droidex: nextDroidex,
        };
      });
    },
    []
  );

  const updateAdvisorOptions = useCallback((patch: Partial<AdvisorOptions>) => {
    setState((s) => ({
      ...s,
      advisorOptions: { ...s.advisorOptions, ...patch },
    }));
  }, []);

  const updateTelemetry = useCallback((patch: Partial<HudTelemetry>) => {
    setState((s) => {
      const nextRebirth =
        typeof patch.rebirthLevel === 'number' && patch.rebirthLevel >= 0 && patch.rebirthLevel <= 55
          ? patch.rebirthLevel
          : s.currentRebirth;

      let changed = nextRebirth !== s.currentRebirth;
      if (!changed) {
        for (const key of Object.keys(patch) as Array<keyof HudTelemetry>) {
          const nextVal = patch[key];
          if (nextVal === undefined) continue;
          const prevVal = s.telemetry[key];
          if (key === 'companions') {
            const a = Array.isArray(prevVal) ? prevVal : [];
            const b = Array.isArray(nextVal) ? nextVal : [];
            if (a.length !== b.length || a.some((v, idx) => v !== b[idx])) {
              changed = true;
              break;
            }
          } else if (prevVal !== nextVal) {
            changed = true;
            break;
          }
        }
      }

      if (!changed) return s;

      return {
        ...s,
        telemetry: { ...s.telemetry, ...patch, lastUpdatedAt: Date.now() },
        currentRebirth: nextRebirth,
      };
    });
  }, []);

  const pushAlert = useCallback((alert: Omit<SandcrawlerAlert, 'id' | 'timestamp'>) => {
    setState((s) => {
      const duplicate = s.alerts.find(
        (a) => a.rawText === alert.rawText && Date.now() - a.timestamp < 30_000
      );
      if (duplicate) return s;
      return {
        ...s,
        alerts: [{ ...alert, id: uid(), timestamp: Date.now() }, ...s.alerts].slice(0, 15),
      };
    });
  }, []);

  const dismissAlert = useCallback((id?: string) => {
    setState((s) => ({
      ...s,
      alerts: id ? s.alerts.filter((a) => a.id !== id) : [],
    }));
  }, []);

  const pushDetection = useCallback((event: Omit<DetectionEvent, 'id' | 'timestamp'>) => {
    setState((s) => ({
      ...s,
      detectionLog: [{ ...event, id: uid(), timestamp: Date.now() }, ...s.detectionLog].slice(0, 40),
    }));
  }, []);

  const fulfillRebirthReq = useCallback(
    (droidId: string, requiredTier: VariantId, requiredColour?: string | null) => {
      const now = Date.now();
      const targetColor = requiredTier === 'KYBER' ? normalizeKyberColor(requiredColour) : null;
      setState((s) => {
        const ownedMatches = s.inventory
          .filter((i) => i.droidId === droidId)
          .sort(
            (a, b) =>
              (canReachRequirement(b.variant, b.kyberColor, requiredTier, targetColor) ? 1 : 0) -
                (canReachRequirement(a.variant, a.kyberColor, requiredTier, targetColor) ? 1 : 0) ||
              copyStrengthRank(b.variant, b.kyberColor) - copyStrengthRank(a.variant, a.kyberColor)
          );

        // Already satisfied (tier + Kyber minimum color + Scourge rule) -> no-op
        if (
          ownedMatches.some((i) =>
            copyMeetsRequirement(i.variant, i.kyberColor, requiredTier, targetColor)
          )
        ) {
          return s;
        }

        // Own a reachable lower tier / lower Kyber color -> promote it directly
        const reachable = ownedMatches.find((i) =>
          canReachRequirement(i.variant, i.kyberColor, requiredTier, targetColor)
        );
        if (reachable) {
          const inventory = s.inventory.map((i) =>
            i.uid === reachable.uid
              ? {
                  ...i,
                  variant: requiredTier,
                  kyberColor: requiredTier === 'KYBER' ? (targetColor ?? i.kyberColor) : undefined,
                  updatedAt: now,
                  source: 'manual' as const,
                }
              : i
          );
          return {
            ...s,
            inventory,
            droidex: mergeDroidex(s.droidex, droidId, requiredTier),
          };
        }

        // Not owned (or only non-upgradeable Scourge when colored Kyber is needed) -> add directly
        const nextItem: OwnedDroid = {
          uid: uid(),
          droidId,
          variant: requiredTier,
          ...(targetColor ? { kyberColor: targetColor } : {}),
          location: 'work',
          addedAt: now,
          updatedAt: now,
          source: 'manual',
        };
        return {
          ...s,
          inventory: [nextItem, ...s.inventory],
          droidex: mergeDroidex(s.droidex, droidId, requiredTier),
        };
      });
    },
    []
  );

  const setScannerConfig = useCallback((patch: ScannerConfigPatch) => {
    setState((s) => ({ ...s, ...patch }));
  }, []);

  const updateSuperRebirth = useCallback((patch: Partial<SuperRebirthGoal>) => {
    setState((s) => ({
      ...s,
      superRebirth: { ...s.superRebirth, ...patch },
    }));
  }, []);

  const performSuperRebirth = useCallback((nextCycleId?: CycleId) => {
    setState((s) => ({
      ...s,
      cycleId: nextCycleId ?? s.cycleId,
      currentRebirth: 0,
      inventory: [],
      superRebirth: {
        ...s.superRebirth,
        superRebirthRank: s.superRebirth.superRebirthRank + 1,
      },
      telemetry: {
        ...s.telemetry,
        rebirthLevel: 0,
        creditsText: '0',
      },
    }));
  }, []);

  const loadDemoBase = useCallback(() => {
    const demo = createDemoBaseInventory();
    const droidex: Record<string, VariantId[]> = {};
    for (const item of demo) droidex[item.droidId] = [item.variant];
    setState((s) => ({
      ...s,
      currentRebirth: 9,
      cycleId: 'RBC6',
      superRebirth: DEFAULT_SUPER_REBIRTH,
      inventory: demo,
      droidex,
    }));
  }, []);

  const clearInventory = useCallback(() => {
    setState((s) => ({ ...s, inventory: [] }));
  }, []);

  const updateFriendSync = useCallback(
    (patch: Partial<Pick<FriendSyncConfig, 'enabled' | 'displayName'>>) => {
      setState((s) => ({
        ...s,
        friendSync: { ...s.friendSync, ...patch },
      }));
    },
    []
  );

  const addFriendLink = useCallback((rawCode: string, nickname?: string) => {
    const code = normalizeShareCode(rawCode);
    if (!isValidShareCode(code)) return false;
    setState((s) => {
      if (code === s.friendSync.shareCode) return s;
      const existing = s.friendSync.friends.find((f) => f.code === code);
      const cleanNick = nickname?.trim().slice(0, 24) || undefined;
      if (existing) {
        if (!cleanNick || existing.nickname === cleanNick) return s;
        return {
          ...s,
          friendSync: {
            ...s.friendSync,
            friends: s.friendSync.friends.map((f) =>
              f.code === code ? { ...f, nickname: cleanNick } : f
            ),
          },
        };
      }
      return {
        ...s,
        friendSync: {
          ...s.friendSync,
          friends: [
            ...s.friendSync.friends,
            { code, ...(cleanNick ? { nickname: cleanNick } : {}), addedAt: Date.now() },
          ],
        },
      };
    });
    return true;
  }, []);

  const removeFriendLink = useCallback((rawCode: string) => {
    const code = normalizeShareCode(rawCode);
    setState((s) => ({
      ...s,
      friendSync: {
        ...s.friendSync,
        friends: s.friendSync.friends.filter((f) => f.code !== code),
      },
    }));
  }, []);

  const applyCloudSnapshot = useCallback((snap: Partial<TrackerState>) => {
    setState((s) => ({
      ...s,
      ...(snap.cycleId ? { cycleId: snap.cycleId } : {}),
      ...(typeof snap.currentRebirth === 'number'
        ? { currentRebirth: Math.max(0, Math.min(55, snap.currentRebirth)) }
        : {}),
      ...(Array.isArray(snap.inventory) ? { inventory: snap.inventory } : {}),
      ...(snap.droidex && typeof snap.droidex === 'object' ? { droidex: snap.droidex } : {}),
      ...(Array.isArray(snap.scourgedex) ? { scourgedex: snap.scourgedex } : {}),
      ...(typeof snap.scourgePrestige === 'number'
        ? { scourgePrestige: Math.max(0, Math.floor(snap.scourgePrestige)) }
        : {}),
      ...(snap.advisorOptions ? { advisorOptions: snap.advisorOptions } : {}),
      ...(snap.superRebirth ? { superRebirth: snap.superRebirth } : {}),
      ...(snap.telemetry ? { telemetry: snap.telemetry } : {}),
      ...(snap.friendSync ? { friendSync: snap.friendSync } : {}),
    }));
  }, []);

  return {
    state,
    hydratedFromDesktop,
    flushStateNow,
    applyCloudSnapshot,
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
    toggleScourgedex,
    resetScourgedexPrestige,
    syncScourgedexPage,
    syncDroidexPage,
    updateAdvisorOptions,
    updateTelemetry,
    pushAlert,
    dismissAlert,
    pushDetection,
    fulfillRebirthReq,
    setScannerConfig,
    updateSuperRebirth,
    performSuperRebirth,
    loadDemoBase,
    clearInventory,
    updateFriendSync,
    addFriendLink,
    removeFriendLink,
  };
}
