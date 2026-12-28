import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HudWindowControls } from '../../components/HudWindowControls';
import { getVariantLabel, getVariantTextClass } from '../../data';
import { createDemoBaseInventory, createInitialState } from '../../store/useTrackerStore';
import type { RebirthSlotStatus } from '../../types/game';
import {
  deriveRebirthSlotView,
  formatGoalRbLabel,
  useRebirthDerivedState,
} from '../hudRebirth';
import * as sellAdvisor from '../sellAdvisor';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('formatGoalRbLabel', () => {
  it('returns RB 50 for the all scope regardless of current or target rebirth', () => {
    expect(formatGoalRbLabel('all', 12, 0)).toBe('RB 50');
    expect(formatGoalRbLabel('all', 30, 48)).toBe('RB 50');
  });

  it('adds 5 and clamps at RB 50 for the next5 scope', () => {
    expect(formatGoalRbLabel('next5', 20, 10)).toBe('RB 15');
    expect(formatGoalRbLabel('next5', 20, 47)).toBe('RB 50');
  });

  it('adds 10 and clamps at RB 50 for the next10 scope', () => {
    expect(formatGoalRbLabel('next10', 20, 10)).toBe('RB 20');
    expect(formatGoalRbLabel('next10', 20, 45)).toBe('RB 50');
  });

  it('clamps target scope between currentRebirth + 1 and RB 50', () => {
    expect(formatGoalRbLabel('target', 35, 20)).toBe('RB 35');
    expect(formatGoalRbLabel('target', 15, 20)).toBe('RB 21');
    expect(formatGoalRbLabel('target', 99, 20)).toBe('RB 50');
  });
});

describe('deriveRebirthSlotView', () => {
  it('derives ready state and variant label/class for MET slots', () => {
    const slot: RebirthSlotStatus = {
      droid: 'R7',
      requiredTier: 'KYBER',
      requiredColour: 'PURPLE',
      status: 'MET',
    };

    const view = deriveRebirthSlotView(slot);
    expect(view).toEqual({
      needLabel: getVariantLabel('KYBER', 'PURPLE'),
      needText: getVariantTextClass('KYBER', 'PURPLE'),
      isReady: true,
      isUpgrade: false,
      fulfillTargetId: 'R7',
    });
  });

  it('targets the slot droid for UPGRADE_OWNED without fulfilledViaShortcut', () => {
    const slot: RebirthSlotStatus = {
      droid: 'IG-88',
      requiredTier: 'RAINBOW',
      requiredColour: null,
      status: 'UPGRADE_OWNED',
      upgradeChipsNeeded: 2500,
    };

    const view = deriveRebirthSlotView(slot);
    expect(view).toEqual({
      needLabel: getVariantLabel('RAINBOW', null),
      needText: getVariantTextClass('RAINBOW', null),
      isReady: false,
      isUpgrade: true,
      fulfillTargetId: 'IG-88',
    });
  });

  it('targets fulfilledViaShortcut for UPGRADE_OWNED with a fusion shortcut', () => {
    const slot: RebirthSlotStatus = {
      droid: 'KX',
      requiredTier: 'BESKAR',
      requiredColour: null,
      status: 'UPGRADE_OWNED',
      fulfilledViaShortcut: 'RIV-3T',
      upgradeChipsNeeded: 1200,
    };

    const view = deriveRebirthSlotView(slot);
    expect(view).toEqual({
      needLabel: getVariantLabel('BESKAR', null),
      needText: getVariantTextClass('BESKAR', null),
      isReady: false,
      isUpgrade: true,
      fulfillTargetId: 'RIV-3T',
    });
  });

  it('derives non-ready, non-upgrade view targeting slot droid for MISSING slots', () => {
    const slot: RebirthSlotStatus = {
      droid: 'BB-8',
      requiredTier: 'GOLD',
      requiredColour: null,
      status: 'MISSING',
      fulfilledViaShortcut: 'RIV-3T',
    };

    const view = deriveRebirthSlotView(slot);
    expect(view).toEqual({
      needLabel: getVariantLabel('GOLD', null),
      needText: getVariantTextClass('GOLD', null),
      isReady: false,
      isUpgrade: false,
      fulfillTargetId: 'BB-8',
    });
  });
});

describe('HudWindowControls', () => {
  const noop = () => {};

  it('renders sm subtle controls for MiniHud style', () => {
    const html = renderToStaticMarkup(
      React.createElement(HudWindowControls, {
        isClickThrough: false,
        onToggleClickThrough: noop,
        onToggleMode: noop,
        onMinimize: noop,
        onClose: noop,
        size: 'sm',
        unlockedVariant: 'subtle',
        modeHoverTone: 'sky',
        className: 'gap-0.5',
      })
    );

    expect(html).toContain('title="Click-through lock (F8)"');
    expect(html).toContain('title="Cycle Mode: HUD → Mini → Bar → Deck (F10)"');
    expect(html).toContain('title="Minimize"');
    expect(html).toContain('title="Close"');
    expect(html).toContain('rounded p-0.5');
    expect(html).toContain('h-3 w-3');
    expect(html).toContain('hover:text-sky-200');
  });

  it('renders md amber unlocked controls with leadingActions for CompactHud and downstream extensions', () => {
    const unlockedHtml = renderToStaticMarkup(
      React.createElement(HudWindowControls, {
        isClickThrough: false,
        onToggleClickThrough: noop,
        onToggleMode: noop,
        onMinimize: noop,
        onClose: noop,
        size: 'md',
        unlockedVariant: 'amber',
        modeHoverTone: 'white',
        className: 'gap-0',
        leadingActions: React.createElement('button', { type: 'button', title: 'Custom Leading' }, 'Lead'),
      })
    );

    expect(unlockedHtml).toContain('title="Custom Leading"');
    expect(unlockedHtml).toContain('title="Unlocked — press F8 to lock click-through"');
    expect(unlockedHtml).toContain('border-amber-400/30');
    expect(unlockedHtml).toContain('rounded-lg p-1');
    expect(unlockedHtml).toContain('h-3.5 w-3.5');
    expect(unlockedHtml).toContain('hover:text-white');

    const lockedHtml = renderToStaticMarkup(
      React.createElement(HudWindowControls, {
        isClickThrough: true,
        onToggleClickThrough: noop,
        onToggleMode: noop,
        onMinimize: noop,
        onClose: noop,
        size: 'md',
        unlockedVariant: 'amber',
        modeHoverTone: 'white',
      })
    );

    expect(lockedHtml).toContain('title="Locked (click-through) · F8 to Unlock"');
    expect(lockedHtml).toContain('bg-sky-400/20 text-sky-200');
  });
});

describe('useRebirthDerivedState precomputed prop reuse (#6 + #3)', () => {
  it('reuses precomputed nextRbProgress and upcomingNeeds without calling advisor functions', () => {
    const state = {
      ...createInitialState(true),
      inventory: createDemoBaseInventory(),
    };
    const preNext = sellAdvisor.getNextRebirthProgress(
      state.inventory,
      state.cycleId,
      state.currentRebirth
    );
    const preNeeds = sellAdvisor.getUpcomingNeeds(
      state.inventory,
      state.cycleId,
      state.currentRebirth,
      state.advisorOptions.lookaheadScope,
      state.advisorOptions.targetRebirth
    );

    const nextSpy = vi.spyOn(sellAdvisor, 'getNextRebirthProgress');
    const needsSpy = vi.spyOn(sellAdvisor, 'getUpcomingNeeds');

    let observedPendingCount = -1;
    let observedGoalLabel = '';
    const Probe: React.FC = () => {
      const derived = useRebirthDerivedState(state, {
        nextRbProgress: preNext,
        upcomingNeeds: preNeeds,
      });
      observedPendingCount = derived.pendingNeeds.length;
      observedGoalLabel = derived.goalRbLabel;
      return React.createElement('div', null, `${derived.nextRb.metCount}:${derived.pendingNeeds.length}`);
    };

    renderToStaticMarkup(React.createElement(Probe));
    expect(nextSpy).not.toHaveBeenCalled();
    expect(needsSpy).not.toHaveBeenCalled();
    expect(observedPendingCount).toBe(preNeeds.filter((n) => n.status !== 'READY').length);
    expect(observedGoalLabel).toBe('RB 50');
  });
});
