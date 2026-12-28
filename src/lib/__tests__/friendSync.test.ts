import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_DATA } from '../../data';

const mockRealtimeState = vi.hoisted(() => ({
  statusCallback: null as ((status: string) => void) | null,
  postgresCallback: null as ((payload: { new?: unknown }) => void) | null,
  removeChannel: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    channel: vi.fn(() => {
      const channelObj = {
        on: vi.fn((_event: string, _filter: unknown, cb: (payload: { new?: unknown }) => void) => {
          mockRealtimeState.postgresCallback = cb;
          return channelObj;
        }),
        subscribe: vi.fn((cb?: (status: string) => void) => {
          mockRealtimeState.statusCallback = cb ?? null;
          return channelObj;
        }),
      };
      return channelObj;
    }),
    removeChannel: mockRealtimeState.removeChannel,
  })),
}));

import {
  FRIEND_POLL_BACKOFF_MS,
  FRIEND_PUBLISH_DEBOUNCE_MS,
  buildMyFriendSnapshot,
  findFriendsNeedingDroid,
  generateShareCode,
  generateWriteSecret,
  hydrateFriendSyncConfig,
  isValidShareCode,
  mergeFriendProfilesIfChanged,
  normalizeShareCode,
  scheduleFriendSnapshotPublish,
  serializeFriendSnapshotDedupeKey,
  startFriendSyncController,
  subscribeFriendProfiles,
  type FriendRealtimeStatus,
} from '../friendSync';
import { DEFAULT_ADVISOR_OPTIONS, getNextRebirthProgress, getUpcomingNeeds } from '../sellAdvisor';
import type { TrackerState } from '../../store/useTrackerStore';
import type { FriendLink, FriendProfileSnapshot } from '../../types/game';

function makeBaseState(overrides?: Partial<TrackerState>): TrackerState {
  return {
    cycleId: 'RBC1',
    currentRebirth: 0,
    superRebirth: {
      superRebirthRank: 1,
      requiredRebirthRank: 30,
      requiredVariant: null,
      requiredRarity: null,
      novaReward: null,
    },
    inventory: [
      {
        uid: 'own-1',
        droidId: 'GNK',
        variant: 'BASE',
        location: 'work',
        addedAt: 1000,
        updatedAt: 1000,
        source: 'manual',
      },
    ],
    droidex: {},
    scourgedex: [],
    advisorOptions: DEFAULT_ADVISOR_OPTIONS,
    telemetry: {
      creditsText: '0',
      upgradeChipsText: '0',
      kyberCrystalsText: '0',
      novaCrystalsText: '0',
      rebirthLevel: 0,
      companions: [],
      lastUpdatedAt: null,
    },
    alerts: [],
    detectionLog: [],
    overlayOpacity: 0.9,
    autoScanEnabled: false,
    scanIntervalMs: 300,
    streamFps: 30,
    captureEngine: 'wgc',
    inputTriggersEnabled: true,
    autoApplyCardAdds: true,
    autoApplyUpgrades: true,
    autoRemoveSold: true,
    autoSyncRebirthScreen: true,
    visitingMode: false,
    selectedMonitor: 0,
    geminiDecisionEnabled: false,
    friendSync: {
      enabled: true,
      shareCode: 'DT-GAGE11',
      writeSecret: 'SECRET_TOKEN_THAT_MUST_NOT_LEAK_OUT',
      displayName: 'Gage',
      friends: [],
    },
    ...overrides,
  };
}

describe('friendSync helpers', () => {
  it('normalizes and validates share codes cleanly', () => {
    expect(normalizeShareCode('  dt-dak99! ')).toBe('DT-DAK99');
    expect(isValidShareCode('DT-DAK99')).toBe(true);
    expect(isValidShareCode('bad')).toBe(false);
    expect(isValidShareCode(generateShareCode())).toBe(true);
    expect(generateWriteSecret().length).toBe(32);
  });

  it('hydrates friendSync config without trusting bad entries and preserves valid fallback secrets', () => {
    const fallback = {
      enabled: true,
      shareCode: 'DT-FALLB1',
      writeSecret: 'FALLBACK_SECRET_12345678',
      displayName: '',
      friends: [],
    };
    const hydrated = hydrateFriendSyncConfig(
      {
        enabled: false,
        shareCode: '!!',
        writeSecret: 'short',
        displayName: '  Dakota  ',
        friends: [
          { code: ' dt-abc123 ', nickname: 'Dak', addedAt: 42 },
          { code: 'x', addedAt: 10 },
        ],
      },
      fallback
    );

    expect(hydrated.enabled).toBe(false);
    expect(hydrated.shareCode).toBe('DT-FALLB1');
    expect(hydrated.writeSecret).toBe('FALLBACK_SECRET_12345678');
    expect(hydrated.displayName).toBe('  Dakota  ');
    expect(hydrated.friends).toEqual([{ code: 'DT-ABC123', nickname: 'Dak', addedAt: 42 }]);
  });

  it('builds a clean snapshot without leaking writeSecret or mutating local inventory', () => {
    const state = makeBaseState();
    const inventoryBefore = JSON.stringify(state.inventory);
    const nextRb = getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth);
    const needs = getUpcomingNeeds(
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth
    );

    const snapshot = buildMyFriendSnapshot(state, nextRb, needs);

    expect(snapshot.share_code).toBe('DT-GAGE11');
    expect(snapshot.display_name).toBe('Gage');
    expect(snapshot.cycle_id).toBe('RBC1');
    expect(snapshot.current_rebirth).toBe(0);
    expect(snapshot.inventory_count).toBe(1);
    expect(Object.values(snapshot)).not.toContain('SECRET_TOKEN_THAT_MUST_NOT_LEAK_OUT');
    expect((snapshot.upcoming_needs ?? []).every((n) => n.status !== 'READY')).toBe(true);
    expect(JSON.stringify(state.inventory)).toBe(inventoryBefore);
  });

  it('finds friends needing a droid directly or via fusion shortcut without false positives', () => {
    const [shortcutSource, shortcutTargets] = Object.entries(GAME_DATA.fusionShortcuts).find(
      ([, covered]) => covered.length > 0
    )!;
    const shortcutTarget = shortcutTargets[0];

    const friends: FriendLink[] = [
      { code: 'DT-DAK111', nickname: 'Dak', addedAt: 100 },
      { code: 'DT-BOB222', nickname: 'Bob', addedAt: 200 },
    ];

    const profiles: Record<string, FriendProfileSnapshot> = {
      'DT-DAK111': {
        shareCode: 'DT-DAK111',
        displayName: 'Dakota',
        cycleId: 'RBC1',
        currentRebirth: 5,
        lookaheadScope: 'all',
        targetRebirth: 12,
        nextRebirth: { to: 6, credits: '10M', metCount: 1, slots: [] },
        upcomingNeeds: [
          {
            droidId: 'B2 SUPER',
            nextRequiredVariant: 'GOLD',
            maxRequiredVariant: 'GOLD',
            firstNeededRb: 6,
            forFusionOf: [],
            bestOwnedVariant: 'BASE',
            status: 'NEEDS_UPGRADE',
          },
          {
            droidId: shortcutTarget,
            nextRequiredVariant: 'DIAMOND',
            maxRequiredVariant: 'DIAMOND',
            firstNeededRb: 10,
            forFusionOf: [],
            bestOwnedVariant: null,
            status: 'MISSING',
          },
        ],
        inventoryCount: 12,
        updatedAt: '2026-12-15T16:00:00.000Z',
      },
      'DT-BOB222': {
        shareCode: 'DT-BOB222',
        displayName: 'Bob',
        cycleId: 'RBC1',
        currentRebirth: 2,
        lookaheadScope: 'all',
        targetRebirth: 12,
        nextRebirth: { to: 3, credits: '1M', metCount: 0, slots: [] },
        upcomingNeeds: [
          {
            droidId: 'B2 SUPER',
            nextRequiredVariant: 'BASE',
            maxRequiredVariant: 'GOLD',
            firstNeededRb: 3,
            forFusionOf: [],
            bestOwnedVariant: 'GOLD',
            status: 'NEEDS_UPGRADE',
          },
        ],
        inventoryCount: 5,
        updatedAt: '2026-12-15T16:00:00.000Z',
      },
    };

    // GOLD beats Dak's BASE B2 SUPER, while Bob already owns GOLD -> only Dak matches
    const directMatches = findFriendsNeedingDroid('B2 SUPER', 'GOLD', friends, profiles);
    expect(directMatches).toEqual([
      {
        shareCode: 'DT-DAK111',
        name: 'Dak',
        firstNeededRb: 6,
        requiredTier: 'GOLD',
      },
    ]);

    // BASE does NOT upgrade Dak's BASE when NEEDS_UPGRADE
    expect(findFriendsNeedingDroid('B2 SUPER', 'BASE', friends, profiles)).toEqual([]);

    // Fusion shortcut match: shortcutSource covers shortcutTarget (missing for Dak)
    const shortcutMatches = findFriendsNeedingDroid(shortcutSource, 'BASE', friends, profiles);
    expect(shortcutMatches).toEqual([
      {
        shareCode: 'DT-DAK111',
        name: 'Dak',
        firstNeededRb: 10,
        requiredTier: 'DIAMOND',
        viaShortcutFor: shortcutTarget,
      },
    ]);

    // Full fusion recipe coverage: LOW-MO covers LOADLIFTER when a friend needs LOADLIFTER
    profiles['DT-BOB222'].upcomingNeeds.push({
      droidId: 'LOADLIFTER',
      nextRequiredVariant: 'GALACTIC',
      maxRequiredVariant: 'GALACTIC',
      firstNeededRb: 33,
      forFusionOf: [],
      bestOwnedVariant: null,
      status: 'MISSING',
    });
    expect(findFriendsNeedingDroid('LOW-MO', 'BESKAR', friends, profiles)).toEqual([
      {
        shareCode: 'DT-BOB222',
        name: 'Bob',
        firstNeededRb: 33,
        requiredTier: 'GALACTIC',
        viaShortcutFor: 'LOADLIFTER',
      },
    ]);

    // Iconic droids never trigger friend rebirth alerts
    expect(findFriendsNeedingDroid('BB-8', 'BASE', friends, profiles)).toEqual([]);
  });
});

function makeProfile(shareCode: string, updatedAt: string, currentRebirth = 5): FriendProfileSnapshot {
  return {
    shareCode,
    displayName: shareCode,
    cycleId: 'RBC1',
    currentRebirth,
    lookaheadScope: 'all',
    targetRebirth: 12,
    nextRebirth: { to: currentRebirth + 1, credits: '10M', metCount: 1, slots: [] },
    upcomingNeeds: [],
    inventoryCount: 10,
    updatedAt,
  };
}

describe('friendSync polling, diffing, and deferred publish', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockRealtimeState.statusCallback = null;
    mockRealtimeState.postgresCallback = null;
    mockRealtimeState.removeChannel.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('mergeFriendProfilesIfChanged preserves reference stability when keys and updatedAt match', () => {
    const initial: Record<string, FriendProfileSnapshot> = {
      'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z'),
      'DT-BOB222': makeProfile('DT-BOB222', '2026-12-15T16:05:00.000Z'),
    };
    const identicalClone: Record<string, FriendProfileSnapshot> = {
      'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z'),
      'DT-BOB222': makeProfile('DT-BOB222', '2026-12-15T16:05:00.000Z'),
    };

    // Full map unchanged -> exact same reference
    expect(mergeFriendProfilesIfChanged(initial, identicalClone)).toBe(initial);

    // Changed updatedAt -> returns next map
    const updatedMap: Record<string, FriendProfileSnapshot> = {
      ...identicalClone,
      'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:10:00.000Z', 6),
    };
    const afterUpdate = mergeFriendProfilesIfChanged(initial, updatedMap);
    expect(afterUpdate).toBe(updatedMap);
    expect(afterUpdate).not.toBe(initial);

    // Removed friend row -> returns next map
    const removedMap: Record<string, FriendProfileSnapshot> = {
      'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z'),
    };
    expect(mergeFriendProfilesIfChanged(initial, removedMap)).toBe(removedMap);

    // Added friend row -> returns next map
    const addedMap: Record<string, FriendProfileSnapshot> = {
      ...identicalClone,
      'DT-NEW333': makeProfile('DT-NEW333', '2026-12-15T16:06:00.000Z'),
    };
    expect(mergeFriendProfilesIfChanged(initial, addedMap)).toBe(addedMap);

    // Single-profile Realtime update with unchanged updatedAt -> exact same reference
    const sameProfile = makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z');
    expect(mergeFriendProfilesIfChanged(initial, sameProfile)).toBe(initial);

    // Single-profile Realtime update with newer updatedAt -> new object with updated profile
    const newerProfile = makeProfile('DT-DAK111', '2026-12-15T16:15:00.000Z', 7);
    const mergedSingle = mergeFriendProfilesIfChanged(initial, newerProfile);
    expect(mergedSingle).not.toBe(initial);
    expect(mergedSingle['DT-DAK111']).toBe(newerProfile);
    expect(mergedSingle['DT-BOB222']).toBe(initial['DT-BOB222']);
  });

  it('forwards Supabase Realtime status transitions via subscribeFriendProfiles onStatusChange', () => {
    const statuses: FriendRealtimeStatus[] = [];
    const profiles: FriendProfileSnapshot[] = [];

    const unsubscribe = subscribeFriendProfiles(
      ['DT-DAK111'],
      (p) => profiles.push(p),
      (status) => statuses.push(status)
    );

    expect(mockRealtimeState.statusCallback).not.toBeNull();
    mockRealtimeState.statusCallback?.('SUBSCRIBED');
    mockRealtimeState.statusCallback?.('TIMED_OUT');
    mockRealtimeState.statusCallback?.('CHANNEL_ERROR');
    mockRealtimeState.statusCallback?.('CLOSED');

    expect(statuses).toEqual(['SUBSCRIBED', 'TIMED_OUT', 'CHANNEL_ERROR', 'CLOSED']);

    unsubscribe();
    expect(mockRealtimeState.removeChannel).toHaveBeenCalledTimes(1);
  });

  it('pauses fallback polling while SUBSCRIBED, backs off when disconnected, and pauses while hidden', () => {
    const hooks: {
      emitStatus: ((status: FriendRealtimeStatus) => void) | null;
      visibilityListener: (() => void) | null;
    } = {
      emitStatus: null,
      visibilityListener: null,
    };
    let visibility: DocumentVisibilityState = 'visible';
    const refresh = vi.fn();

    const stop = startFriendSyncController({
      shareCodes: ['DT-DAK111'],
      refresh,
      onProfileUpdate: vi.fn(),
      subscribe: (_codes, _onProfile, onStatus) => {
        hooks.emitStatus = onStatus ?? null;
        return () => {};
      },
      getVisibilityState: () => visibility,
      onVisibilityChange: (listener) => {
        hooks.visibilityListener = listener;
        return () => {
          hooks.visibilityListener = null;
        };
      },
    });

    // 1 initial fetch on start
    expect(refresh).toHaveBeenCalledTimes(1);

    // Connected Realtime: zero fallback polls for 5 minutes
    hooks.emitStatus?.('SUBSCRIBED');
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(1);

    // Disconnect -> backoff polls at 30s, 60s, 120s, 300s, 300s
    hooks.emitStatus?.('CHANNEL_ERROR');
    vi.advanceTimersByTime(FRIEND_POLL_BACKOFF_MS[0] - 1);
    expect(refresh).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1); // +30s
    expect(refresh).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(FRIEND_POLL_BACKOFF_MS[1]); // +60s
    expect(refresh).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(FRIEND_POLL_BACKOFF_MS[2]); // +120s
    expect(refresh).toHaveBeenCalledTimes(4);

    vi.advanceTimersByTime(FRIEND_POLL_BACKOFF_MS[3]); // +300s (cap)
    expect(refresh).toHaveBeenCalledTimes(5);

    vi.advanceTimersByTime(FRIEND_POLL_BACKOFF_MS[3]); // +300s (remains capped)
    expect(refresh).toHaveBeenCalledTimes(6);

    // Hide tab while disconnected -> fallback polls pause completely
    visibility = 'hidden';
    hooks.visibilityListener?.();
    vi.advanceTimersByTime(10 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(6);

    // Return to visible -> one immediate catch-up refresh, then resume polling
    visibility = 'visible';
    hooks.visibilityListener?.();
    expect(refresh).toHaveBeenCalledTimes(7);

    // Reconnect to SUBSCRIBED -> one catch-up refresh and fallback polling stops again
    hooks.emitStatus?.('SUBSCRIBED');
    expect(refresh).toHaveBeenCalledTimes(8);

    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(8);

    stop();
  });

  it('defers buildMyFriendSnapshot and JSON.stringify inside the 900 ms debounce and skips unchanged dedupe keys', async () => {
    const state = makeBaseState();
    const nextRb = getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth);
    const needs = getUpcomingNeeds(
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth
    );

    let lastDedupeKey = '';
    const statuses: string[] = [];
    const push = vi.fn().mockResolvedValue({ ok: true });
    const stringifySpy = vi.spyOn(JSON, 'stringify');

    // First publish schedules and executes after 900ms
    const cancel1 = scheduleFriendSnapshotPublish({
      buildSnapshot: () => buildMyFriendSnapshot(state, nextRb, needs),
      getLastDedupeKey: () => lastDedupeKey,
      setLastDedupeKey: (key) => {
        lastDedupeKey = key;
      },
      writeSecret: state.friendSync.writeSecret,
      onStatusChange: (s) => statuses.push(s),
      onError: vi.fn(),
      push,
    });

    // Before 900ms, JSON.stringify has not been called at all
    expect(stringifySpy).toHaveBeenCalledTimes(0);
    expect(push).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(FRIEND_PUBLISH_DEBOUNCE_MS);
    expect(stringifySpy).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['syncing', 'synced']);
    cancel1();

    // Second publish with identical state (only updated_at differs) -> skipped
    const snapA = buildMyFriendSnapshot(state, nextRb, needs);
    vi.advanceTimersByTime(5000);
    const snapB = buildMyFriendSnapshot(state, nextRb, needs);
    expect(snapA.updated_at).not.toBe(snapB.updated_at);
    expect(serializeFriendSnapshotDedupeKey(snapA)).toBe(serializeFriendSnapshotDedupeKey(snapB));

    const cancel2 = scheduleFriendSnapshotPublish({
      buildSnapshot: () => buildMyFriendSnapshot(state, nextRb, needs),
      getLastDedupeKey: () => lastDedupeKey,
      setLastDedupeKey: (key) => {
        lastDedupeKey = key;
      },
      writeSecret: state.friendSync.writeSecret,
      onStatusChange: (s) => statuses.push(s),
      onError: vi.fn(),
      push,
    });

    await vi.advanceTimersByTimeAsync(FRIEND_PUBLISH_DEBOUNCE_MS);
    expect(push).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['syncing', 'synced']);
    cancel2();
  });

  it('benchmark: 5 min connected Realtime has 0 fallback polls & 0 state replacements, and 20-update burst runs 1 JSON.stringify', async () => {
    // --- Part 1: 5 simulated minutes of connected Realtime ---
    const fiveMinutesMs = 5 * 60_000;
    const serverPayload: Record<string, FriendProfileSnapshot> = {
      'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z'),
    };

    // Baseline (before): unconditional 30s setInterval + unconditional setFriendProfiles replacement
    let legacyFallbackPolls = 0;
    let legacyUnchangedReplacements = 0;
    let legacyState: Record<string, FriendProfileSnapshot> = serverPayload;
    const legacyTimer = setInterval(() => {
      legacyFallbackPolls += 1;
      const cloned = { 'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z') };
      if (cloned !== legacyState) {
        legacyUnchangedReplacements += 1;
        legacyState = cloned;
      }
    }, 30_000);

    // Optimized (after): status-gated controller + mergeFriendProfilesIfChanged
    let newFallbackPolls = 0;
    let newUnchangedReplacements = 0;
    let newState: Record<string, FriendProfileSnapshot> = serverPayload;
    let initialFetchSeen = false;
    const hooks: {
      emitStatus: ((status: FriendRealtimeStatus) => void) | null;
      emitProfile: ((profile: FriendProfileSnapshot) => void) | null;
    } = {
      emitStatus: null,
      emitProfile: null,
    };

    const stop = startFriendSyncController({
      shareCodes: ['DT-DAK111'],
      refresh: () => {
        if (initialFetchSeen) {
          newFallbackPolls += 1;
        }
        initialFetchSeen = true;
        const cloned = { 'DT-DAK111': makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z') };
        const next = mergeFriendProfilesIfChanged(newState, cloned);
        if (next !== newState) {
          newUnchangedReplacements += 1;
          newState = next;
        }
      },
      onProfileUpdate: (profile) => {
        const next = mergeFriendProfilesIfChanged(newState, profile);
        if (next !== newState) {
          newUnchangedReplacements += 1;
          newState = next;
        }
      },
      subscribe: (_codes, onProfile, onStatus) => {
        hooks.emitProfile = onProfile;
        hooks.emitStatus = onStatus ?? null;
        return () => {};
      },
    });

    hooks.emitStatus?.('SUBSCRIBED');
    // Also simulate duplicate Realtime payload with unchanged updatedAt
    hooks.emitProfile?.(makeProfile('DT-DAK111', '2026-12-15T16:00:00.000Z'));

    vi.advanceTimersByTime(fiveMinutesMs);
    clearInterval(legacyTimer);
    stop();

    expect(legacyFallbackPolls).toBe(10);
    expect(legacyUnchangedReplacements).toBe(10);
    expect(newFallbackPolls).toBe(0);
    expect(newUnchangedReplacements).toBe(0);

    // --- Part 2: 20-update burst within 900 ms ---
    const state = makeBaseState();
    const nextRb = getNextRebirthProgress(state.inventory, state.cycleId, state.currentRebirth);
    const needs = getUpcomingNeeds(
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth
    );

    // Baseline (before): synchronous JSON.stringify before debounce timer
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    let legacyDebounce: ReturnType<typeof setTimeout> | null = null;
    for (let i = 0; i < 20; i++) {
      const snap = buildMyFriendSnapshot(
        { ...state, currentRebirth: i },
        nextRb,
        needs
      );
      serializeFriendSnapshotDedupeKey(snap);
      if (legacyDebounce) clearTimeout(legacyDebounce);
      legacyDebounce = setTimeout(() => {}, FRIEND_PUBLISH_DEBOUNCE_MS);
      vi.advanceTimersByTime(25);
    }
    if (legacyDebounce) clearTimeout(legacyDebounce);
    const legacyStringifyCount = stringifySpy.mock.calls.length;
    expect(legacyStringifyCount).toBe(20);

    // Optimized (after): deferred serialization inside 900 ms debounce timer
    stringifySpy.mockClear();
    let lastKey = '';
    const push = vi.fn().mockResolvedValue({ ok: true });
    let cancelPending: (() => void) | null = null;

    for (let i = 0; i < 20; i++) {
      cancelPending?.();
      const burstState = { ...state, currentRebirth: i };
      cancelPending = scheduleFriendSnapshotPublish({
        buildSnapshot: () => buildMyFriendSnapshot(burstState, nextRb, needs),
        getLastDedupeKey: () => lastKey,
        setLastDedupeKey: (k) => {
          lastKey = k;
        },
        writeSecret: state.friendSync.writeSecret,
        onStatusChange: vi.fn(),
        onError: vi.fn(),
        push,
      });
      vi.advanceTimersByTime(25);
    }

    // Zero serializations during the burst itself
    expect(stringifySpy).toHaveBeenCalledTimes(0);

    // Settle the final 900 ms debounce timer
    await vi.advanceTimersByTimeAsync(FRIEND_PUBLISH_DEBOUNCE_MS);
    expect(stringifySpy).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
    cancelPending?.();
  });
});
