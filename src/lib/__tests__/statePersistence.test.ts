import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialState,
  createStatePersistenceController,
  mergeHydratedTrackerState,
  type TrackerState,
} from '../../store/useTrackerStore';
import { createInitialSellMachineState } from '../sellStateMachine';
import { resetSuperRebirthTransientRefs } from '../superRebirthReset';

afterEach(() => {
  vi.useRealTimers();
});

describe('Pre-hydration mutation preservation', () => {
  it('preserves mutated fields when async disk hydration resolves while still hydrating untouched fields', () => {
    const initial = createInitialState(true);
    const earlyDroid = {
      uid: 'early-r2',
      droidId: 'R2-D2',
      variant: 'GOLD' as const,
      location: 'work' as const,
      addedAt: 1000,
      updatedAt: 1000,
      source: 'ocr-card' as const,
    };
    const mutatedBeforeHydration: TrackerState = {
      ...initial,
      currentRebirth: 18,
      telemetry: { ...initial.telemetry, rebirthLevel: 18 },
      inventory: [earlyDroid],
      droidex: { 'R2-D2': ['GOLD'] },
    };
    const dirtyKeys = new Set<keyof TrackerState>([
      'currentRebirth',
      'telemetry',
      'inventory',
      'droidex',
    ]);

    const diskSaved: Partial<TrackerState> = {
      cycleId: 'RBC4',
      currentRebirth: 7,
      inventory: [
        {
          uid: 'disk-bb8',
          droidId: 'BB-8',
          variant: 'BASE',
          location: 'work',
          addedAt: 500,
          updatedAt: 500,
          source: 'manual',
        },
      ],
      droidex: { 'BB-8': ['BASE'] },
      overlayOpacity: 0.77,
      scannerPresetVersion: 10,
    };

    const merged = mergeHydratedTrackerState(mutatedBeforeHydration, diskSaved, dirtyKeys);

    // Pre-hydration mutations must be preserved while union-merging disk inventory & droidex
    // so an empty localStorage + early pre-hydration scan NEVER wipes existing disk droids!
    expect(merged.currentRebirth).toBe(18);
    expect(merged.telemetry.rebirthLevel).toBe(18);
    expect(merged.inventory.map((d) => d.uid)).toEqual(['early-r2', 'disk-bb8']);
    expect(merged.droidex).toEqual({
      'BB-8': ['BASE'],
      'R2-D2': ['GOLD'],
    });

    // Untouched keys must still hydrate from disk
    expect(merged.cycleId).toBe('RBC4');
    expect(merged.overlayOpacity).toBe(0.77);
  });

  it('preserves full disk inventory when localStorage was empty and an early scan triggers before hydration', () => {
    const emptyInitial = createInitialState(true);
    const earlyScanDroid = {
      uid: 'fresh-scan-r2',
      droidId: 'R2-D2',
      variant: 'GOLD' as const,
      location: 'work' as const,
      addedAt: 2000,
      updatedAt: 2000,
      source: 'ocr-card' as const,
    };
    const prevWithEarlyScan: TrackerState = {
      ...emptyInitial,
      inventory: [earlyScanDroid],
      droidex: { 'R2-D2': ['GOLD'] },
      scourgedex: ['GONK'],
    };
    const diskInventory = [
      {
        uid: 'disk-r2-dup',
        droidId: 'R2-D2',
        variant: 'GOLD' as const,
        location: 'work' as const,
        addedAt: 500,
        updatedAt: 500,
        source: 'ocr-card' as const,
      },
      {
        uid: 'disk-r2-second-copy',
        droidId: 'R2-D2',
        variant: 'GOLD' as const,
        location: 'work' as const,
        addedAt: 501,
        updatedAt: 501,
        source: 'ocr-card' as const,
      },
      {
        uid: 'disk-kyber-green',
        droidId: 'GONK',
        variant: 'KYBER' as const,
        kyberColor: 'GREEN' as const,
        location: 'work' as const,
        addedAt: 502,
        updatedAt: 502,
        source: 'ocr-card' as const,
      },
      ...Array.from({ length: 10 }, (_, idx) => ({
        uid: `disk-base-${idx}`,
        droidId: 'BB-8',
        variant: 'BASE' as const,
        location: 'work' as const,
        addedAt: 600 + idx,
        updatedAt: 600 + idx,
        source: 'manual' as const,
      })),
    ];
    const diskSaved: Partial<TrackerState> = {
      inventory: diskInventory,
      droidex: { 'R2-D2': ['BASE', 'GOLD'], GONK: ['KYBER'], 'BB-8': ['BASE'] },
      scourgedex: ['BB-8'],
      scannerPresetVersion: 10,
    };

    const merged = mergeHydratedTrackerState(
      prevWithEarlyScan,
      diskSaved,
      new Set<keyof TrackerState>(['inventory', 'droidex', 'scourgedex'])
    );

    // 1 fresh R2-D2 GOLD deduplicates against 1 disk R2-D2 GOLD while keeping the 2nd copy + all 11 other disk droids
    expect(merged.inventory).toHaveLength(13);
    expect(merged.inventory.map((d) => d.uid)).toContain('fresh-scan-r2');
    expect(merged.inventory.map((d) => d.uid)).toContain('disk-r2-second-copy');
    expect(merged.inventory.map((d) => d.uid)).toContain('disk-kyber-green');
    expect(merged.inventory.map((d) => d.uid)).toContain('disk-base-9');
    expect(merged.droidex['R2-D2']).toEqual(['BASE', 'GOLD']);
    expect(merged.droidex.GONK).toEqual(['KYBER']);
    expect(merged.droidex['BB-8']).toEqual(['BASE']);
    expect(merged.scourgedex.sort()).toEqual(['BB-8', 'GONK']);
  });

  it('hydrates all disk fields normally when no pre-hydration mutations occurred', () => {
    const initial = createInitialState(true);
    const diskSaved: Partial<TrackerState> = {
      cycleId: 'RBC3',
      currentRebirth: 22,
      inventory: [
        {
          uid: 'disk-gonk',
          droidId: 'GONK',
          variant: 'RAINBOW',
          location: 'work',
          addedAt: 123,
          updatedAt: 123,
          source: 'ocr-card',
        },
      ],
      scannerPresetVersion: 10,
    };

    const merged = mergeHydratedTrackerState(initial, diskSaved, new Set());
    expect(merged.cycleId).toBe('RBC3');
    expect(merged.currentRebirth).toBe(22);
    expect(merged.inventory).toHaveLength(1);
    expect(merged.inventory[0].droidId).toBe('GONK');
  });
});

describe('Close flush & debounced state persistence', () => {
  it('clears the 300ms debounce timer and awaits remote saveState before closing', async () => {
    vi.useFakeTimers();

    const state: TrackerState = {
      ...createInitialState(true),
      currentRebirth: 11,
    };
    const localWrites: string[] = [];
    const callOrder: string[] = [];

    let resolveSave!: (ok: boolean) => void;
    const saveStateMock = vi.fn(
      (_snapshot: TrackerState) =>
        new Promise<boolean>((resolve) => {
          callOrder.push('saveState:start');
          resolveSave = (ok) => {
            callOrder.push('saveState:done');
            resolve(ok);
          };
        })
    );
    const closeWindowMock = vi.fn(() => {
      callOrder.push('window:close');
    });

    const controller = createStatePersistenceController({
      getState: () => state,
      shouldPersist: () => true,
      writeLocalStorage: (serialized) => {
        localWrites.push(serialized);
      },
      saveRemote: () => saveStateMock,
      debounceMs: 300,
      setTimeoutFn: (fn, ms) => Number(globalThis.setTimeout(fn, ms)),
      clearTimeoutFn: (id) => globalThis.clearTimeout(id),
    });

    // Trigger a debounced save (pending for 300ms)
    controller.schedule();
    expect(controller.hasPendingTimer()).toBe(true);
    expect(saveStateMock).not.toHaveBeenCalled();

    // User clicks close immediately (before 300ms elapses)
    const closeFlow = (async () => {
      await controller.flush();
      closeWindowMock();
    })();

    // Timer must be cancelled immediately and saveState invoked once
    expect(controller.hasPendingTimer()).toBe(false);
    expect(saveStateMock).toHaveBeenCalledTimes(1);
    expect(localWrites).toHaveLength(1);
    expect(JSON.parse(localWrites[0]).currentRebirth).toBe(11);
    expect(closeWindowMock).not.toHaveBeenCalled();

    // Advancing timers must not trigger a duplicate debounced save
    vi.advanceTimersByTime(500);
    expect(saveStateMock).toHaveBeenCalledTimes(1);

    // Resolving saveState allows closeWindowMock to proceed strictly afterwards
    resolveSave(true);
    await closeFlow;
    expect(callOrder).toEqual(['saveState:start', 'saveState:done', 'window:close']);
  });

  it('skips overwriting disk when not yet hydrated and no pre-hydration mutations exist', async () => {
    const state = createInitialState(true);
    const localWrites: string[] = [];
    const saveStateMock = vi.fn(async () => true);

    const controller = createStatePersistenceController({
      getState: () => state,
      shouldPersist: () => false,
      writeLocalStorage: (serialized) => localWrites.push(serialized),
      saveRemote: () => saveStateMock,
    });

    const ok = await controller.flush();
    expect(ok).toBe(true);
    expect(localWrites).toHaveLength(0);
    expect(saveStateMock).not.toHaveBeenCalled();
  });
});

describe('Super Rebirth transient ref & timer cleanup', () => {
  it('clears pendingUpgrade fallbackTimerId and resets all transient scan refs to null', () => {
    const clearedTimers: number[] = [];
    const refs = {
      sellMachineRef: {
        current: {
          ...createInitialSellMachineState(),
          phase: 'sell_modal_open' as const,
          activeCard: {
            droidId: 'R2-D2',
            variant: 'GOLD' as const,
            frameHash: 'abc',
            seenAt: 1000,
          },
        },
      },
      lastCardKeyRef: { current: 'R2-D2:GOLD' },
      lastRebirthKeyRef: { current: 'rb-12' },
      lastSuperKeyRef: { current: 'sr-33' },
      pendingUpgradeRef: {
        current: {
          droidId: 'R2-D2',
          fromVariant: 'GOLD',
          toVariant: 'DIAMOND',
          chipCost: 100,
          preChips: 500,
          closedAt: 1200,
          fallbackTimerId: 42,
        },
      },
      pendingCardAddRef: { current: { key: 'R2-D2:GOLD', count: 1, ts: 1000 } },
      pendingTurnInRef: { current: { droidId: 'BB-8', variant: 'RAINBOW', ts: 1000 } },
      rbPeakCreditsRef: { current: { rb: 12, peak: 9999 } },
      openCardLockedVariantRef: { current: { droidId: 'R2-D2', variant: 'GOLD' } },
      recentCardVariantRef: { current: { droidId: 'R2-D2', variant: 'GOLD', ts: 1000 } },
      lastUpgradeLogKeyRef: { current: 'R2-D2:GOLD->DIAMOND' },
    };

    resetSuperRebirthTransientRefs(refs, (id) => {
      clearedTimers.push(id);
    });

    expect(clearedTimers).toEqual([42]);
    expect(refs.sellMachineRef.current).toEqual(createInitialSellMachineState());
    expect(refs.lastCardKeyRef.current).toBeNull();
    expect(refs.lastRebirthKeyRef.current).toBeNull();
    expect(refs.lastSuperKeyRef.current).toBeNull();
    expect(refs.pendingUpgradeRef.current).toBeNull();
    expect(refs.pendingCardAddRef.current).toBeNull();
    expect(refs.pendingTurnInRef.current).toBeNull();
    expect(refs.rbPeakCreditsRef.current).toBeNull();
    expect(refs.openCardLockedVariantRef.current).toBeNull();
    expect(refs.recentCardVariantRef.current).toBeNull();
    expect(refs.lastUpgradeLogKeyRef.current).toBeNull();
  });

  it('handles missing fallbackTimerId safely without calling clearTimeout', () => {
    const clearTimeoutSpy = vi.fn();
    const refs = {
      sellMachineRef: { current: createInitialSellMachineState() },
      lastCardKeyRef: { current: null },
      lastRebirthKeyRef: { current: null },
      lastSuperKeyRef: { current: null },
      pendingUpgradeRef: { current: null },
      pendingCardAddRef: { current: null },
      pendingTurnInRef: { current: null },
      rbPeakCreditsRef: { current: null },
      openCardLockedVariantRef: { current: null },
      recentCardVariantRef: { current: null },
      lastUpgradeLogKeyRef: { current: null },
    };

    resetSuperRebirthTransientRefs(refs, clearTimeoutSpy);
    expect(clearTimeoutSpy).not.toHaveBeenCalled();
  });
});
