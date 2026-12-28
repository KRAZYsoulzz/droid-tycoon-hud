import { describe, expect, it } from 'vitest';
import { parseScannerFrame } from '../ocrParser';
import { evaluateInventory, findBestMatchForReq } from '../sellAdvisor';
import { parseTextFirstFrame, type OcrTextBox } from '../textFirstParser';
import {
  createInitialTradeFusionState,
  onFusionModalFrame,
  onTradeModalFrame,
  pruneExpiredTradeFusion,
} from '../tradeFusionStateMachine';
import {
  applyFusionToState,
  applyScannedDroidToInventory,
  applyTradeToState,
  createInitialState,
  revertInventoryDeltaInState,
} from '../../store/useTrackerStore';
import type { OwnedDroid } from '../../types/game';

function box(x0: number, y0: number, x1: number, y1: number, text: string, mean = 0.96): OcrTextBox {
  return {
    text,
    mean,
    box: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
  };
}

function makeOwned(
  uid: string,
  droidId: string,
  variant: OwnedDroid['variant'],
  kyberColor?: OwnedDroid['kyberColor']
): OwnedDroid {
  return {
    uid,
    droidId,
    variant,
    ...(kyberColor ? { kyberColor } : {}),
    location: 'work',
    addedAt: 1000,
    updatedAt: 1000,
    source: 'ocr-card',
  };
}

describe('Trade & Fusion OCR Parsing', () => {
  const W = 640;
  const H = 360;

  it('classifies Fusion Station modal, extracts target + ingredients, and verifies against GAME_DATA.fusionRecipes', () => {
    const boxes: OcrTextBox[] = [
      box(220, 24, 420, 48, 'FUSION STATION'),
      box(80, 76, 220, 96, 'INGREDIENTS'),
      box(80, 110, 200, 134, 'MOUSE'),
      box(80, 140, 170, 158, 'GOLD'),
      box(80, 172, 200, 196, 'MOUSE'),
      box(80, 202, 170, 220, 'GOLD'),
      box(80, 234, 200, 258, 'ID10'),
      box(80, 264, 170, 282, 'GOLD'),
      box(400, 110, 560, 138, 'ION PROBE'),
      box(400, 144, 510, 164, 'GOLD'),
      box(250, 300, 390, 326, 'FUSE'),
    ];

    const built = parseTextFirstFrame(boxes, W, H, { frameHash: 'fusion-open-1' });
    expect(built.screenKind).toBe('fusion_modal');
    expect(built.parsed.modal?.kind).toBe('fusion_modal');
    if (built.parsed.modal?.kind === 'fusion_modal') {
      expect(built.parsed.modal.targetDroidId).toBe('ION PROBE');
      expect(built.parsed.modal.targetVariant).toBe('GOLD');
      expect(built.parsed.modal.recipeVerified).toBe(true);
      expect(built.parsed.modal.completed).toBe(false);
      expect(built.parsed.modal.ingredients).toEqual([
        { droidId: 'MOUSE', variant: 'GOLD' },
        { droidId: 'MOUSE', variant: 'GOLD' },
        { droidId: 'ID10', variant: 'GOLD' },
      ]);
    }
  });

  it('expands quantity notation and infers fusion target from GAME_DATA.fusionRecipes when target title is missing', () => {
    const qtyBoxes: OcrTextBox[] = [
      box(220, 24, 420, 48, 'FUSION STATION'),
      box(90, 110, 230, 136, '2x MOUSE'),
      box(90, 150, 230, 176, 'ID10'),
      box(400, 120, 540, 146, 'ION PROBE'),
      box(260, 290, 380, 316, 'CRAFT'),
    ];
    const qtyBuilt = parseTextFirstFrame(qtyBoxes, W, H);
    expect(qtyBuilt.screenKind).toBe('fusion_modal');
    if (qtyBuilt.parsed.modal?.kind === 'fusion_modal') {
      expect(qtyBuilt.parsed.modal.targetDroidId).toBe('ION PROBE');
      expect(qtyBuilt.parsed.modal.ingredients).toHaveLength(3);
      expect(qtyBuilt.parsed.modal.recipeVerified).toBe(true);
    }

    // Target title occluded: RIC + IG + KX uniquely matches RIV-3T in GAME_DATA.fusionRecipes
    const inferredBoxes: OcrTextBox[] = [
      box(220, 24, 420, 48, 'FUSION CHAMBER'),
      box(90, 110, 220, 134, 'RIC'),
      box(90, 150, 220, 174, 'IG'),
      box(90, 190, 220, 214, 'KX'),
      box(250, 290, 390, 316, 'FUSE'),
    ];
    const inferredBuilt = parseTextFirstFrame(inferredBoxes, W, H);
    expect(inferredBuilt.screenKind).toBe('fusion_modal');
    if (inferredBuilt.parsed.modal?.kind === 'fusion_modal') {
      expect(inferredBuilt.parsed.modal.targetDroidId).toBe('RIV-3T');
      expect(inferredBuilt.parsed.modal.recipeVerified).toBe(true);
      expect(inferredBuilt.parsed.modal.ingredients.map((i) => i.droidId)).toEqual(['RIC', 'IG', 'KX']);
    }
  });

  it('classifies Fusion Complete banner and does not false-trigger on Droid Cards or Workshop menus', () => {
    const completeBuilt = parseTextFirstFrame(
      [
        box(180, 80, 460, 112, 'FUSION COMPLETE!'),
        box(220, 130, 420, 160, 'DIAMOND RIV-3T'),
      ],
      W,
      H
    );
    expect(completeBuilt.screenKind).toBe('fusion_modal');
    if (completeBuilt.parsed.modal?.kind === 'fusion_modal') {
      expect(completeBuilt.parsed.modal.completed).toBe(true);
      expect(completeBuilt.parsed.modal.targetDroidId).toBe('RIV-3T');
      expect(completeBuilt.parsed.modal.targetVariant).toBe('DIAMOND');
    }

    // Owned Droid Card with FUSION 1/3 button must still classify as droid_card
    const cardBuilt = parseTextFirstFrame(
      [
        box(360, 42, 540, 68, 'WORK 18/25'),
        box(80, 72, 260, 108, 'GONK'),
        box(80, 112, 230, 134, 'GALACTIC LEGENDARY'),
        box(360, 118, 535, 144, 'FUSION 1/3'),
        box(360, 158, 535, 184, 'LOUNGE 3/9'),
        box(360, 238, 445, 264, 'SELL 2.45M'),
        box(360, 278, 535, 304, 'CLOSE'),
      ],
      W,
      H
    );
    expect(cardBuilt.screenKind).toBe('droid_card');

    // Workshop / Shop FUSION SPEED menu must still classify as hud
    const shopBuilt = parseTextFirstFrame(
      [
        box(200, 40, 440, 68, 'CORE UPGRADES'),
        box(120, 120, 300, 148, 'FUSION SPEED'),
        box(360, 278, 535, 304, 'CLOSE'),
      ],
      W,
      H
    );
    expect(shopBuilt.screenKind).toBe('hud');
  });

  it('classifies Trade modal, parses offered vs received droids with Kyber colors, and detects completion/cancellation', () => {
    const openTrade = parseTextFirstFrame(
      [
        box(260, 22, 380, 44, 'TRADE OFFER'),
        box(90, 64, 230, 86, 'YOUR OFFER'),
        box(410, 64, 550, 86, 'THEIR OFFER'),
        box(90, 110, 240, 134, 'GOLD GONK'),
        box(90, 156, 240, 180, 'R2'),
        box(90, 184, 220, 202, 'GREEN KYBER'),
        box(410, 110, 560, 134, 'DIAMOND BB9'),
        box(410, 156, 560, 180, 'RED KYBER R2'),
        box(220, 300, 310, 326, 'ACCEPT'),
        box(340, 300, 430, 326, 'DECLINE'),
      ],
      W,
      H
    );

    expect(openTrade.screenKind).toBe('trade_modal');
    expect(openTrade.parsed.modal?.kind).toBe('trade_modal');
    if (openTrade.parsed.modal?.kind === 'trade_modal') {
      expect(openTrade.parsed.modal.completed).toBe(false);
      expect(openTrade.parsed.modal.cancelled).toBeUndefined();
      expect(openTrade.parsed.modal.offered).toEqual([
        { droidId: 'GONK', variant: 'GOLD' },
        { droidId: 'R2', variant: 'KYBER', kyberColor: 'GREEN' },
      ]);
      expect(openTrade.parsed.modal.received).toEqual([
        { droidId: 'BB9', variant: 'DIAMOND' },
        { droidId: 'R2', variant: 'KYBER', kyberColor: 'RED' },
      ]);
    }

    const doneTrade = parseTextFirstFrame(
      [box(200, 140, 440, 174, 'TRADE COMPLETE!')],
      W,
      H
    );
    expect(doneTrade.screenKind).toBe('trade_modal');
    if (doneTrade.parsed.modal?.kind === 'trade_modal') {
      expect(doneTrade.parsed.modal.completed).toBe(true);
      expect(doneTrade.parsed.modal.cancelled).toBeUndefined();
    }

    const cancelledTrade = parseTextFirstFrame(
      [box(200, 140, 440, 174, 'TRADE CANCELLED')],
      W,
      H
    );
    expect(cancelledTrade.screenKind).toBe('trade_modal');
    if (cancelledTrade.parsed.modal?.kind === 'trade_modal') {
      expect(cancelledTrade.parsed.modal.completed).toBe(false);
      expect(cancelledTrade.parsed.modal.cancelled).toBe(true);
    }
  });

  it('supports ROI-based parseScannerFrame fallback for fusion_modal and trade_modal', () => {
    const fusionRes = parseScannerFrame({
      ok: true,
      screenKind: 'fusion_modal',
      rois: {
        fusion_header: ['FUSION COMPLETE!'],
        fusion_target: ['GOLD ION PROBE'],
        fusion_ingredients: ['2x GOLD MOUSE', 'GOLD ID10'],
      },
    });
    expect(fusionRes.modal?.kind).toBe('fusion_modal');
    if (fusionRes.modal?.kind === 'fusion_modal') {
      expect(fusionRes.modal.completed).toBe(true);
      expect(fusionRes.modal.targetDroidId).toBe('ION PROBE');
      expect(fusionRes.modal.recipeVerified).toBe(true);
      expect(fusionRes.modal.ingredients).toHaveLength(3);
    }

    const tradeRes = parseScannerFrame({
      ok: true,
      screenKind: 'trade_modal',
      rois: {
        trade_header: ['TRADE COMPLETED'],
        trade_offered: ['GOLD MOUSE'],
        trade_received: ['BESKAR GONK'],
      },
    });
    expect(tradeRes.modal?.kind).toBe('trade_modal');
    if (tradeRes.modal?.kind === 'trade_modal') {
      expect(tradeRes.modal.completed).toBe(true);
      expect(tradeRes.modal.offered).toEqual([{ droidId: 'MOUSE', variant: 'GOLD' }]);
      expect(tradeRes.modal.received).toEqual([{ droidId: 'GONK', variant: 'BESKAR' }]);
    }
  });
});

describe('Trade & Fusion State Machine', () => {
  it('never commits fusion on modal open alone, commits once on completion banner, and blocks duplicate banners', () => {
    let sm = createInitialTradeFusionState();

    // Open fusion modal -> armed only, no commit
    const open = onFusionModalFrame(
      sm,
      {
        kind: 'fusion_modal',
        targetDroidId: 'ION PROBE',
        targetVariant: 'BASE',
        ingredients: [
          { droidId: 'MOUSE', variant: 'BASE' },
          { droidId: 'MOUSE', variant: 'BASE' },
          { droidId: 'ID10', variant: 'BASE' },
        ],
        recipeVerified: true,
        completed: false,
      },
      1000
    );
    sm = open.next;
    expect(open.action.type).toBe('fusion_armed');

    // Completion banner (even without repeating ingredient slots) -> commits using staged ingredients
    const done = onFusionModalFrame(
      sm,
      {
        kind: 'fusion_modal',
        targetDroidId: 'ION PROBE',
        targetVariant: null,
        ingredients: [],
        recipeVerified: true,
        completed: true,
      },
      2000
    );
    sm = done.next;
    expect(done.action.type).toBe('commit_fusion');
    if (done.action.type === 'commit_fusion') {
      expect(done.action.target).toEqual({ droidId: 'ION PROBE', variant: 'BASE' });
      expect(done.action.ingredients).toHaveLength(3);
    }

    // Repeated completion banner frame 500ms later -> blocked by lockout
    const dup = onFusionModalFrame(
      sm,
      {
        kind: 'fusion_modal',
        targetDroidId: 'ION PROBE',
        targetVariant: 'BASE',
        ingredients: [],
        recipeVerified: true,
        completed: true,
      },
      2500
    );
    expect(dup.action.type).toBe('none');
  });

  it('never commits trade on modal open alone, commits on completion banner, and clears on cancel/expiry', () => {
    let sm = createInitialTradeFusionState();

    const open = onTradeModalFrame(
      sm,
      {
        kind: 'trade_modal',
        offered: [{ droidId: 'GONK', variant: 'GOLD' }],
        received: [{ droidId: 'R2', variant: 'KYBER', kyberColor: 'BLUE' }],
        completed: false,
      },
      1000
    );
    sm = open.next;
    expect(open.action.type).toBe('trade_armed');

    // Cancelled trade clears pending without committing
    const cancel = onTradeModalFrame(
      sm,
      { kind: 'trade_modal', offered: [], received: [], completed: false, cancelled: true },
      1500
    );
    sm = cancel.next;
    expect(cancel.action.type).toBe('trade_cancelled');
    expect(sm.pendingTrade).toBeNull();

    // Re-open and complete
    sm = onTradeModalFrame(
      sm,
      {
        kind: 'trade_modal',
        offered: [{ droidId: 'GONK', variant: 'GOLD' }],
        received: [{ droidId: 'R2', variant: 'KYBER', kyberColor: 'BLUE' }],
        completed: false,
      },
      5000
    ).next;

    const done = onTradeModalFrame(
      sm,
      { kind: 'trade_modal', offered: [], received: [], completed: true },
      6000
    );
    sm = done.next;
    expect(done.action.type).toBe('commit_trade');
    if (done.action.type === 'commit_trade') {
      expect(done.action.offered).toEqual([{ droidId: 'GONK', variant: 'GOLD' }]);
      expect(done.action.received).toEqual([{ droidId: 'R2', variant: 'KYBER', kyberColor: 'BLUE' }]);
    }

    // Expired pending modal is pruned cleanly without committing
    sm = onTradeModalFrame(
      sm,
      {
        kind: 'trade_modal',
        offered: [{ droidId: 'MOUSE', variant: 'BASE' }],
        received: [{ droidId: 'PIT', variant: 'BASE' }],
        completed: false,
      },
      20_000
    ).next;
    sm = pruneExpiredTradeFusion(sm, 40_000);
    expect(sm.pendingTrade).toBeNull();
  });
});

describe('Multi-Copy Kyber Inventory, Fusion Coverage & Reversible Undo', () => {
  it('stores separate entries for distinct Kyber colors and only backfills when existing.kyberColor is undefined', () => {
    let state = createInitialState(false);

    // 1. Scan uncolored Kyber copy -> 1 entry with undefined kyberColor
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', undefined);
    expect(state.inventory).toHaveLength(1);
    expect(state.inventory[0].kyberColor).toBeUndefined();

    // 2. Scan GREEN Kyber -> backfills the undefined entry in place (still 1 entry)
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', 'GREEN');
    expect(state.inventory).toHaveLength(1);
    expect(state.inventory[0].kyberColor).toBe('GREEN');

    // 3. Scan GREEN Kyber again -> suppressed duplicate (still 1 entry)
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', 'GREEN');
    expect(state.inventory).toHaveLength(1);

    // 4. Scan RED Kyber -> creates a SECOND inventory entry instead of overwriting GREEN!
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', 'RED');
    expect(state.inventory).toHaveLength(2);
    const colors = state.inventory.map((i) => i.kyberColor).sort();
    expect(colors).toEqual(['GREEN', 'RED']);

    // 5. Noisy frame missing color (not explicitly inactive) does not add a 3rd ghost entry
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', undefined);
    expect(state.inventory).toHaveLength(2);

    // 6. Explicitly INACTIVE Kyber card adds a separate unactivated copy
    state = applyScannedDroidToInventory(state, 'GONK', 'KYBER', 'work', 'ocr-card', undefined, {
      isInactiveKyber: true,
    });
    expect(state.inventory).toHaveLength(3);
  });

  it('supports distinct physical duplicates via forceNewCopy while suppressing repeated scans of one card', () => {
    let state = createInitialState(false);

    state = applyScannedDroidToInventory(state, 'MOUSE', 'BASE', 'work', 'ocr-card');
    expect(state.inventory).toHaveLength(1);

    // Repeated scan without forceNewCopy -> suppressed
    state = applyScannedDroidToInventory(state, 'MOUSE', 'BASE', 'work', 'ocr-card');
    expect(state.inventory).toHaveLength(1);

    // Explicit new physical copy -> inserted with distinct uid
    state = applyScannedDroidToInventory(state, 'MOUSE', 'BASE', 'work', 'ocr-card', undefined, {
      forceNewCopy: true,
    });
    expect(state.inventory).toHaveLength(2);
    expect(state.inventory[0].uid).not.toBe(state.inventory[1].uid);
  });

  it('completes a fusion by removing one copy per ingredient, adding the fusion droid, and updating sellAdvisor FUSION_COVERAGE immediately', () => {
    const base = createInitialState(false);
    const initialInventory: OwnedDroid[] = [
      makeOwned('u-mouse-1', 'MOUSE', 'BASE'),
      makeOwned('u-mouse-2', 'MOUSE', 'BASE'),
      makeOwned('u-mouse-3', 'MOUSE', 'GOLD'),
      makeOwned('u-id10-1', 'ID10', 'BASE'),
    ];
    const startState = { ...base, inventory: initialInventory };

    const { nextState, removedItems, addedItems } = applyFusionToState(
      startState,
      { droidId: 'ION PROBE', variant: 'BASE' },
      [
        { droidId: 'MOUSE', variant: 'BASE' },
        { droidId: 'MOUSE', variant: 'BASE' },
        { droidId: 'ID10', variant: 'BASE' },
      ]
    );

    // Removed exact 2 BASE MOUSE + 1 BASE ID10; kept GOLD MOUSE; added ION PROBE
    expect(removedItems.map((i) => i.uid).sort()).toEqual(['u-id10-1', 'u-mouse-1', 'u-mouse-2']);
    expect(addedItems).toHaveLength(1);
    expect(addedItems[0].droidId).toBe('ION PROBE');
    expect(addedItems[0].source).toBe('ocr-fusion');
    expect(nextState.inventory.map((i) => i.droidId).sort()).toEqual(['ION PROBE', 'MOUSE']);

    // sellAdvisor immediately evaluates without ghost ingredients and recognizes ION PROBE fusion coverage
    const verdicts = evaluateInventory(nextState.inventory, 'RBC1', 0, nextState.advisorOptions);
    expect(Object.keys(verdicts)).toHaveLength(2);
    // ID10 was consumed (no ghost copy left), yet ION PROBE immediately satisfies ID10 via FUSION_COVERAGE
    expect(nextState.inventory.some((i) => i.droidId === 'ID10')).toBe(false);
    const id10Match = findBestMatchForReq(nextState.inventory, 'ID10', 'BASE');
    expect(id10Match.metBy?.droidId).toBe('ION PROBE');
    expect(id10Match.shortcutBy).toBe('ION PROBE');

    // Clicking Undo restores the exact prior inventory state
    const undone = revertInventoryDeltaInState(
      nextState,
      addedItems.map((i) => i.uid),
      removedItems
    );
    expect(undone.inventory.map((i) => i.uid).sort()).toEqual(
      initialInventory.map((i) => i.uid).sort()
    );
  });

  it('completes a trade by removing offered copies, adding received copies, and Undo restores exact prior inventory', () => {
    const base = createInitialState(false);
    const initialInventory: OwnedDroid[] = [
      makeOwned('u-gonk-green', 'GONK', 'KYBER', 'GREEN'),
      makeOwned('u-gonk-red', 'GONK', 'KYBER', 'RED'),
      makeOwned('u-pit', 'PIT', 'GOLD'),
    ];
    const startState = { ...base, inventory: initialInventory };

    const { nextState, removedItems, addedItems } = applyTradeToState(
      startState,
      [{ droidId: 'GONK', variant: 'KYBER', kyberColor: 'GREEN' }],
      [
        { droidId: 'R2', variant: 'KYBER', kyberColor: 'PURPLE' },
        { droidId: 'BB9', variant: 'BESKAR' },
      ]
    );

    // Removed ONLY the GREEN Kyber GONK; kept RED Kyber GONK and GOLD PIT; added R2 (PURPLE KYBER) + BB9 (BESKAR)
    expect(removedItems.map((i) => i.uid)).toEqual(['u-gonk-green']);
    expect(addedItems).toHaveLength(2);
    expect(addedItems.every((i) => i.source === 'ocr-trade')).toBe(true);
    expect(nextState.inventory.some((i) => i.uid === 'u-gonk-red')).toBe(true);
    expect(nextState.inventory.some((i) => i.uid === 'u-gonk-green')).toBe(false);
    expect(
      nextState.inventory.some(
        (i) => i.droidId === 'R2' && i.variant === 'KYBER' && i.kyberColor === 'PURPLE'
      )
    ).toBe(true);

    // Undo restores exact prior inventory
    const undone = revertInventoryDeltaInState(
      nextState,
      addedItems.map((i) => i.uid),
      removedItems
    );
    expect(undone.inventory.map((i) => i.uid).sort()).toEqual(
      initialInventory.map((i) => i.uid).sort()
    );
    expect(
      undone.inventory.find((i) => i.uid === 'u-gonk-green')?.kyberColor
    ).toBe('GREEN');
  });
});
