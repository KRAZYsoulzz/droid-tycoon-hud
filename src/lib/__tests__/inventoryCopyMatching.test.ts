import { describe, expect, it } from 'vitest';
import {
  applyPromoteDroidByNameAndVariant,
  applyScannedDroidToInventory,
  createInitialState,
  type TrackerState,
} from '../../store/useTrackerStore';

describe('Multi-copy Kyber inventory tracking (#14 cherry-pick)', () => {
  it('stores distinct Kyber colors as separate copies instead of overwriting an existing color', () => {
    let state: TrackerState = createInitialState(true);
    state = applyScannedDroidToInventory(
      state,
      'GONK',
      'KYBER',
      'work',
      'ocr-card',
      'GREEN',
      undefined,
      1000,
      () => 'gonk-green'
    );
    state = applyScannedDroidToInventory(
      state,
      'GONK',
      'KYBER',
      'work',
      'ocr-card',
      'RED',
      undefined,
      2000,
      () => 'gonk-red'
    );

    expect(state.inventory).toHaveLength(2);
    expect(state.inventory.map((i) => i.kyberColor).sort()).toEqual(['GREEN', 'RED']);
    expect(state.droidex.GONK).toEqual(['KYBER']);
  });

  it('backfills an existing uncolored Kyber copy when a concrete color is scanned without creating a duplicate', () => {
    let state: TrackerState = createInitialState(true);
    state = applyScannedDroidToInventory(
      state,
      'R7',
      'KYBER',
      'work',
      'ocr-card',
      undefined,
      { isInactiveKyber: true },
      1000,
      () => 'r7-unact'
    );
    expect(state.inventory).toHaveLength(1);
    expect(state.inventory[0].kyberColor).toBeUndefined();

    state = applyScannedDroidToInventory(
      state,
      'R7',
      'KYBER',
      'work',
      'ocr-card',
      'PURPLE',
      undefined,
      2000,
      () => 'r7-purple'
    );
    expect(state.inventory).toHaveLength(1);
    expect(state.inventory[0].uid).toBe('r7-unact');
    expect(state.inventory[0].kyberColor).toBe('PURPLE');
  });

  it('keeps explicitly inactive Kyber cards uncolored even when another colored Kyber copy is owned (a32df1a)', () => {
    let state: TrackerState = createInitialState(true);
    state = applyScannedDroidToInventory(
      state,
      'GONK',
      'KYBER',
      'work',
      'ocr-card',
      'BLUE',
      undefined,
      1000,
      () => 'gonk-blue'
    );
    // Explicitly INACTIVE Kyber card should be stored as a distinct uncolored copy
    state = applyScannedDroidToInventory(
      state,
      'GONK',
      'KYBER',
      'work',
      'ocr-card',
      undefined,
      { isInactiveKyber: true },
      2000,
      () => 'gonk-inactive'
    );
    expect(state.inventory).toHaveLength(2);
    expect(state.inventory.find((i) => i.uid === 'gonk-blue')?.kyberColor).toBe('BLUE');
    expect(state.inventory.find((i) => i.uid === 'gonk-inactive')?.kyberColor).toBeUndefined();

    // Glare/partial OCR read (not explicitly inactive) does not add a 3rd spurious duplicate
    const afterGlare = applyScannedDroidToInventory(
      state,
      'GONK',
      'KYBER',
      'work',
      'ocr-card',
      undefined,
      { isInactiveKyber: false },
      3000,
      () => 'gonk-glare'
    );
    expect(afterGlare.inventory).toHaveLength(2);
  });
});

describe('Strict copy matching on upgrade promotion (#1 cherry-pick)', () => {
  it('promotes only the exact matching fromVariant copy and preserves higher-tier Kyber copies', () => {
    let state: TrackerState = {
      ...createInitialState(true),
      inventory: [
        {
          uid: 'gonk-kyber',
          droidId: 'GONK',
          variant: 'KYBER',
          kyberColor: 'RED',
          location: 'work',
          addedAt: 100,
          updatedAt: 100,
          source: 'ocr-card',
        },
        {
          uid: 'gonk-base',
          droidId: 'GONK',
          variant: 'BASE',
          location: 'work',
          addedAt: 200,
          updatedAt: 200,
          source: 'ocr-card',
        },
      ],
    };

    state = applyPromoteDroidByNameAndVariant(state, 'GONK', 'BASE', 'GOLD', 500, () => 'new-uid');
    expect(state.inventory).toHaveLength(2);
    expect(state.inventory.find((i) => i.uid === 'gonk-kyber')).toMatchObject({
      variant: 'KYBER',
      kyberColor: 'RED',
    });
    expect(state.inventory.find((i) => i.uid === 'gonk-base')).toMatchObject({
      variant: 'GOLD',
      source: 'ocr-upgrade',
    });
    expect(state.droidex.GONK).toContain('GOLD');
  });

  it('inserts a new upgraded copy instead of overwriting a different tier when fromVariant is absent', () => {
    let state: TrackerState = {
      ...createInitialState(true),
      inventory: [
        {
          uid: 'gonk-kyber',
          droidId: 'GONK',
          variant: 'KYBER',
          kyberColor: 'YELLOW',
          location: 'work',
          addedAt: 100,
          updatedAt: 100,
          source: 'ocr-card',
        },
      ],
    };

    state = applyPromoteDroidByNameAndVariant(state, 'GONK', 'BASE', 'GOLD', 500, () => 'inserted-gold');
    expect(state.inventory).toHaveLength(2);
    expect(state.inventory.find((i) => i.uid === 'gonk-kyber')).toMatchObject({
      variant: 'KYBER',
      kyberColor: 'YELLOW',
    });
    expect(state.inventory.find((i) => i.uid === 'inserted-gold')).toMatchObject({
      droidId: 'GONK',
      variant: 'GOLD',
      source: 'ocr-upgrade',
    });
  });

  it('clears kyberColor and records scourgedex when promoting KYBER -> SCOURGE', () => {
    let state: TrackerState = {
      ...createInitialState(true),
      inventory: [
        {
          uid: 'r7-kyber',
          droidId: 'R7',
          variant: 'KYBER',
          kyberColor: 'PURPLE',
          location: 'work',
          addedAt: 100,
          updatedAt: 100,
          source: 'ocr-card',
        },
      ],
    };

    state = applyPromoteDroidByNameAndVariant(state, 'R7', 'KYBER', 'SCOURGE', 600);
    expect(state.inventory).toHaveLength(1);
    expect(state.inventory[0].variant).toBe('SCOURGE');
    expect(state.inventory[0].kyberColor).toBeUndefined();
    expect(state.scourgedex).toContain('R7');
    expect(state.droidex.R7).toContain('SCOURGE');
  });
});
