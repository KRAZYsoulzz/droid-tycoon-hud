import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../data';
import {
  buildMyFriendSnapshot,
  findFriendsNeedingDroid,
  generateShareCode,
  generateWriteSecret,
  hydrateFriendSyncConfig,
  isValidShareCode,
  normalizeShareCode,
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
