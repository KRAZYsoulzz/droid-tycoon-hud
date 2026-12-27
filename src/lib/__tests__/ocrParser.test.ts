import { describe, expect, it } from 'vitest';
import {
  extractFormattedMetric,
  extractRarityFromLines,
  extractSellChipCandidates,
  extractSellCreditCandidates,
  extractVariantFromLines,
  matchDroidName,
  matchScourgedexDroidName,
  parseScannerFrame,
} from '../ocrParser';

describe('ocrParser', () => {
  it('fuzzy-matches OCR artifacts for BB-8 and J09-4MN', () => {
    expect(matchDroidName(["'09-4MN"])).toBe('J09-4MN');
    expect(matchDroidName(["'09-4M\""])).toBe('J09-4MN');
    expect(matchDroidName(['BB-8'])).toBe('BB-8');
    expect(matchDroidName(['BB8'])).toBe('BB-8');
    expect(matchDroidName(['CHOPPER'])).toBe('CHOPPER');
  });

  it('parses the Upgrade Modal from WinRT OCR output', () => {
    const res = parseScannerFrame({
      ok: true,
      rois: {
        upgrade_header: ['UPGRADEuR01D?'],
        upgrade_left: ['J09-4MN'],
        upgrade_right: ['J09-4MN'],
        upgrade_left_meta: ['RAINBOW LEGENDARY'],
        upgrade_right_meta: ['BESKAR LEGENDARY'],
        upgrade_cost: ['6000'],
        upgrade_cost_raw: ['UPGRADE'],
      },
    });
    expect(res.modal?.kind).toBe('upgrade_modal');
    if (res.modal?.kind === 'upgrade_modal') {
      expect(res.modal.droidId).toBe('J09-4MN');
      expect(res.modal.fromVariant).toBe('RAINBOW');
      expect(res.modal.toVariant).toBe('BESKAR');
      expect(res.modal.chipCost).toBe(6000);
    }
  });

  it('parses the BB-8 Droid Card from WinRT OCR output', () => {
    const res = parseScannerFrame({
      ok: true,
      rois: {
        droid_card_name: ['BB-8'],
        droid_card_meta: ['DEFAULT', 'ICONIC', '2x Upgrade Chips', 'Astromech'],
        droid_card_actions: ['11/18', 'C LOUNGE', 'LOUNGE 3/9', 'RETURN', 'CLOSE'],
      },
    });
    expect(res.modal?.kind).toBe('droid_card');
    if (res.modal?.kind === 'droid_card') {
      expect(res.modal.droidId).toBe('BB-8');
      expect(res.modal.variant).toBe('BASE');
      expect(res.modal.rarity).toBe('ICONIC');
      expect(res.modal.loungeUsed).toBe(3);
      expect(res.modal.loungeMax).toBe(9);
    }
  });

  it('parses HUD telemetry and Sandcrawler spawn feed lines', () => {
    const res = parseScannerFrame({
      ok: true,
      rois: {
        hud_numbers: ['218.83B', '17.73K', '3.13K'],
        hud_bottom_left: ['CHOPPER', 'BB-8'],
        sandcrawler_feed: ['Beskar Droid (Rare) spawned at the Sandcrawler'],
      },
    });
    expect(res.hud.creditsText).toBe('218.83B');
    expect(res.hud.upgradeChipsText).toBe('17.73K');
    expect(res.hud.kyberCrystalsText).toBe('3.13K');
    expect(res.hud.companions).toEqual(['CHOPPER', 'BB-8']);
    expect(res.sandcrawlerSpawns).toHaveLength(1);
    expect(res.sandcrawlerSpawns[0].variant).toBe('BESKAR');
    expect(res.sandcrawlerSpawns[0].rarity).toBe('RARE');
  });

  it('parses the Rebirth screen with PATH 6, Rank 10, and NEED checkmarks', () => {
    const res = parseScannerFrame({
      ok: true,
      rois: {
        rebirth_header: ['REBIRTH'],
        rebirth_rank: ['Rank 10'],
        rebirth_path: ['PATH 6'],
      },
      badges: {
        rebirthNeed: ['met', 'met', 'missing', 'met'],
      },
    });
    expect(res.modal?.kind).toBe('rebirth_modal');
    if (res.modal?.kind === 'rebirth_modal') {
      expect(res.modal.cycleId).toBe('RBC6');
      expect(res.modal.targetRank).toBe(10);
      expect(res.modal.creditsMet).toBe(true);
      expect(res.modal.slotStates).toEqual(['met', 'missing', 'met']);
    }
  });

  it('parses the Super Rebirth screen with Rank 33, RB 12, Rainbow Legendary, and Nova x2', () => {
    const res = parseScannerFrame({
      ok: true,
      rois: {
        upgrade_header: ['SUPER', 'REBIRTH'],
        droid_card_meta: ['REQUIREMENTS', 'REBIRTH', 'RANK', 'RAINBOW', 'LEGENDARY'],
        super_workshop: ['33'],
        super_reqs_inv: ['RANK 12'],
        super_gain: ['GAIN', 'NOVA', 'CRYSTALS', 'x2'],
      },
    });
    expect(res.modal?.kind).toBe('super_rebirth_modal');
    if (res.modal?.kind === 'super_rebirth_modal') {
      expect(res.modal.superRebirthRank).toBe(33);
      expect(res.modal.requiredRebirthRank).toBe(12);
      expect(res.modal.requiredVariant).toBe('RAINBOW');
      expect(res.modal.requiredRarity).toBe('LEGENDARY');
      expect(res.modal.novaReward).toBe(2);
    }
  });

  it('fuzzy-matches Kyber and noisy variant OCR tokens and never defaults unclear Droid Card tier to BASE', () => {
    expect(extractVariantFromLines(['KY8ER EPIC'])).toBe('KYBER');
    expect(extractVariantFromLines(['KVBER'])).toBe('KYBER');
    expect(extractVariantFromLines(['BLUE KYBER EPIC'])).toBe('KYBER');
    expect(extractVariantFromLines(['RAlNBOW'])).toBe('RAINBOW');
    expect(extractVariantFromLines(['BE5KAR'])).toBe('BESKAR');
    expect(extractVariantFromLines(['GALACT1C'])).toBe('GALACTIC');
    expect(matchDroidName(['SENTRI'])).toBe('SEN-TRI');
    expect(matchDroidName(['SEN-TRI'])).toBe('SEN-TRI');

    const unclearCard = parseScannerFrame({
      ok: true,
      rois: {
        droid_card_name: ['SEN-TRI'],
        droid_card_meta: ['EPIC', 'LOUNGE 3/9', 'WORK 11/18'],
        droid_card_actions: ['WORK 11/18', 'LOUNGE 3/9'],
      },
    });
    expect(unclearCard.modal?.kind).toBe('droid_card');
    if (unclearCard.modal?.kind === 'droid_card') {
      expect(unclearCard.modal.droidId).toBe('SEN-TRI');
      expect(unclearCard.modal.variant).toBeNull();
    }

    const hudRb = parseScannerFrame({
      ok: true,
      rois: {
        hud_rebirth: ['RANK 9'],
        hud_numbers: ['218.83B', '17.73K', '3.13K'],
      },
    });
    expect(hudRb.hud.rebirthLevel).toBe(9);
  });

  it('rejects noisy numbers in extractFormattedMetric and solves IG, R9, and SEN-TRI via Stat-Fingerprint', () => {
    expect(extractFormattedMetric(['26060T'])).toBeUndefined();
    expect(extractFormattedMetric(['550.6iT'])).toBeUndefined();
    expect(extractFormattedMetric(['1BB'])).toBeUndefined();
    expect(extractFormattedMetric(['218.83B'])).toBe('218.83B');
    expect(extractFormattedMetric(['17.73K'])).toBe('17.73K');
    expect(extractFormattedMetric(['3.13K'])).toBe('3.13K');

    // Dedicated HUD ROIs
    const hudFrame = parseScannerFrame({
      ok: true,
      rois: {
        hud_credits: ['218.83B'],
        hud_chips: ['17.73K'],
        hud_kyber: ['3.13K'],
      },
    });
    expect(hudFrame.hud.creditsText).toBe('218.83B');
    expect(hudFrame.hud.upgradeChipsText).toBe('17.73K');
    expect(hudFrame.hud.kyberCrystalsText).toBe('3.13K');

    // IG Galactic Mythic (name dropped by OCR, decimal dot dropped in 25520K/s)
    const igCard = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: [],
        droid_card_meta: ['MYTHIC', '+300 Max Health', '25520K/s', 'Battle'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(igCard.modal?.kind).toBe('droid_card');
    if (igCard.modal?.kind === 'droid_card') {
      expect(igCard.modal.droidId).toBe('IG');
      expect(igCard.modal.variant).toBe('GALACTIC');
    }

    // R9 Galactic Rare (name dropped by OCR, decimal dot dropped in 129K/s)
    const r9Card = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: [],
        droid_card_meta: ['RARE', '7 Pickaxe Level', '129K/s', 'Astromech'],
        droid_card_actions: ['WORK 30/33', 'FUSION 1/3'],
      },
    });
    expect(r9Card.modal?.kind).toBe('droid_card');
    if (r9Card.modal?.kind === 'droid_card') {
      expect(r9Card.modal.droidId).toBe('R9');
      expect(r9Card.modal.variant).toBe('GALACTIC');
    }

    // SEN-TRI Kyber (44.88K/s resolves KYBER even when glowing tier text failed OCR)
    const sentriCard = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['SEN-TRI'],
        droid_card_meta: ['EPIC', '44.88K/s', 'Worker'],
        droid_card_actions: ['WORK 30/33'],
      },
    });
    expect(sentriCard.modal?.kind).toBe('droid_card');
    if (sentriCard.modal?.kind === 'droid_card') {
      expect(sentriCard.modal.droidId).toBe('SEN-TRI');
      expect(sentriCard.modal.variant).toBe('KYBER');
    }
  });

  it('parses all 5 anchored HUD values (Credits, Chips, Nova, Kyber, and Rebirth)', () => {
    const res = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: ['15.26T'],
        hud_chips: ['74.02K'],
        hud_nova: ['VAL', '895'],
        hud_kyber: ['VAL', '21'],
        hud_rebirth: ['RANK 27'],
      },
    });
    expect(res.hud.creditsText).toBe('15.26T');
    expect(res.hud.upgradeChipsText).toBe('74.02K');
    expect(res.hud.novaCrystalsText).toBe('895');
    expect(res.hud.kyberCrystalsText).toBe('21');
    expect(res.hud.rebirthLevel).toBe(27);
  });

  it('handles /5 income typos, bare droid_card_income crops (Stellar Legendary & Galactic Epic), and sellUpgradeChips fallback', () => {
    // 1. /5 OCR typo on STRIKE-ORB Galactic Epic
    const strikeSlash5 = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['STRIKE-ORB'],
        droid_card_meta: ['EPIC', '28.08K/5', 'Battle'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(strikeSlash5.modal?.kind).toBe('droid_card');
    if (strikeSlash5.modal?.kind === 'droid_card') {
      expect(strikeSlash5.modal.droidId).toBe('STRIKE-ORB');
      expect(strikeSlash5.modal.variant).toBe('GALACTIC');
    }

    // 2. Clipped /s in dedicated droid_card_income on AMP WALKER Galactic Epic
    const ampClipped = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['AMP WALKER'],
        droid_card_income: ['29.64K'],
        droid_card_meta: ['EPIC', 'Worker'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(ampClipped.modal?.kind).toBe('droid_card');
    if (ampClipped.modal?.kind === 'droid_card') {
      expect(ampClipped.modal.droidId).toBe('AMP WALKER');
      expect(ampClipped.modal.variant).toBe('GALACTIC');
    }

    // 3. Clipped /s in dedicated droid_card_income on CYCLO-GRAV Stellar Legendary
    const cycloStellar = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['CYCLO-GRAV'],
        droid_card_income: ['189.00K'],
        droid_card_meta: ['LEGENDARY', 'Battle'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(cycloStellar.modal?.kind).toBe('droid_card');
    if (cycloStellar.modal?.kind === 'droid_card') {
      expect(cycloStellar.modal.droidId).toBe('CYCLO-GRAV');
      expect(cycloStellar.modal.variant).toBe('STELLAR');
    }

    // 4. sellUpgradeChips fallback when tier text and income/s are both missing
    const optiSellFallback = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['OPTI-POD'],
        droid_card_meta: ['EPIC', 'Worker'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'SELL 1.07B 42'],
      },
    });
    expect(optiSellFallback.modal?.kind).toBe('droid_card');
    if (optiSellFallback.modal?.kind === 'droid_card') {
      expect(optiSellFallback.modal.droidId).toBe('OPTI-POD');
      expect(optiSellFallback.modal.variant).toBe('GALACTIC');
    }
  });

  it('rejects buddy base crafting pods and world text that lack owner Droid Card buttons', () => {
    const buddyCrafting = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['OPTI-STRK'],
        droid_card_meta: ['DROID COMPLETE!', 'GALACTIC', 'EPIC', '3.60K/s', 'Battle'],
        droid_card_actions: [],
      },
    });
    expect(buddyCrafting.modal).toBeNull();

    const floatingWorldText = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R9'],
        droid_card_meta: ['RARE', '1.29K/s', 'Astromech'],
        droid_card_actions: ['INTERACT'],
      },
    });
    expect(floatingWorldText.modal).toBeNull();
  });

  it('never logs phantom IG from cowboy-hat CUSTOMIZE or income OCR noise', () => {
    const b2emoWithHatNoise = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['B2EMO', 'DEFAULT ICONIC COMPANION 2/2', '15%/s Worker'],
        droid_card_meta: ['B2EMO', 'IG', 'IG CUSTOMIZE', 'CLOSE'],
        droid_card_actions: ['WORK 10/13', 'LOUNGE 6/7', 'IG CUSTOMIZE', 'CLOSE'],
      },
    });
    expect(b2emoWithHatNoise.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'B2EMO',
      variant: 'BASE',
      rarity: 'ICONIC',
      isIconic: true,
    });

    const beskarWithIncomeHatNoise = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['92.80K/S IG', 'BESKAR MYTHIC SWAP2/2', 'CUSTOMNZE'],
        droid_card_meta: ['BESKAR MYTHIC SWAP2/2', '92.80K/S IG'],
        droid_card_actions: ['WORK 13/15', 'SELL', 'CLOSE'],
      },
    });
    expect(beskarWithIncomeHatNoise.modal).toBeNull();
  });

  it('prefers explicit header tier over noisy income stat guesses and strips spawn banners from card names', () => {
    const r8Stellar = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R8', 'STELLAR COMMON SWAP2/2', '+7 piekaxe tovel 777', '128/s Astremech'],
        droid_card_meta: ['R8', 'STELLAR COMMON SWAP2/2', '128/s Astremech'],
        droid_card_actions: ['WORK 16/18', 'CUSTOMIZE', 'SELL', 'CLOSE'],
        droid_card_income: ['WORK16/S', '128/s Astremech'],
      },
    });
    expect(r8Stellar.modal?.kind).toBe('droid_card');
    if (r8Stellar.modal?.kind === 'droid_card') {
      expect(r8Stellar.modal.droidId).toBe('R8');
      expect(r8Stellar.modal.variant).toBe('STELLAR');
    }

    const r9WithSpawnBanner = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['Beskar Droid (Rare] spawned at the Sa VECT-ARM', 'R9', 'GALACTIC RARE'],
        droid_card_meta: ['R9', 'GALACTIC RARE', 'SAFE TO SELL'],
        droid_card_actions: ['SAFE TO SELL', 'WORK 9/15', 'SELL', 'CLOSE'],
      },
    });
    expect(r9WithSpawnBanner.modal?.kind).toBe('droid_card');
    if (r9WithSpawnBanner.modal?.kind === 'droid_card') {
      expect(r9WithSpawnBanner.modal.droidId).toBe('R9');
      expect(r9WithSpawnBanner.modal.variant).toBe('GALACTIC');
    }
  });

  it('parses the nameless SELL DROID? confirmation modal and fixes C-3P0 / OCR skeleton droid matching', () => {
    const sellConfirm = parseScannerFrame({
      ok: true,
      screenKind: 'sell_modal',
      rois: {
        sell_header: ['SELL DROID?', 'Are you sure you want to sell this Droid?'],
        sell_buttons: ['B CLOSE', 'SELL'],
      },
    });
    expect(sellConfirm.modal?.kind).toBe('sell_modal');
    if (sellConfirm.modal?.kind === 'sell_modal') {
      expect(sellConfirm.modal.droidId).toBeNull();
    }

    expect(matchDroidName(['C-3PO'])).toBe('C-3P0');
    expect(matchDroidName(['C3P0'])).toBe('C-3P0');
    expect(matchDroidName(['D-O'])).toBe('D-0');
    expect(matchDroidName(['STRIKE ORB'])).toBe('STRIKE-ORB');
    expect(matchDroidName(['81 BATTLE'])).toBe('B1 BATTLE');

    // Solve droid + variant purely from sell_btn credits + chips + rarity/type when name & income fail OCR
    const sellBtnSolved = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: [],
        droid_card_meta: ['MYTHIC', 'Battle'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['750.12B', '204'],
      },
    });
    expect(sellBtnSolved.modal?.kind).toBe('droid_card');
    if (sellBtnSolved.modal?.kind === 'droid_card') {
      expect(sellBtnSolved.modal.droidId).toBe('IG');
      expect(sellBtnSolved.modal.variant).toBe('GALACTIC');
    }
  });

  it('prevents perk text containing BASE from overriding sell-button variant fingerprinting and detects companion location', () => {
    const perkWithBase = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['IG'],
        droid_card_meta: ['MYTHIC', 'Battle', '+15% Base Speed'],
        droid_card_actions: ['SWAP', 'CUSTOMIZE', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['750.12B', '204'],
      },
    });
    expect(perkWithBase.modal?.kind).toBe('droid_card');
    if (perkWithBase.modal?.kind === 'droid_card') {
      expect(perkWithBase.modal.droidId).toBe('IG');
      expect(perkWithBase.modal.variant).toBe('GALACTIC');
      // SWAP alone must NOT mark normal droids as companions (every base droid has SWAP 2/2)
      expect(perkWithBase.modal.detectedLocation).toBe('work');
    }

    const equippedCompanion = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['BB-8'],
        droid_card_meta: ['DEFAULT ICONIC'],
        droid_card_actions: ['UNEQUIP', 'CLOSE'],
      },
    });
    if (equippedCompanion.modal?.kind === 'droid_card') {
      expect(equippedCompanion.modal.detectedLocation).toBe('companion');
    }

    // Comma-formatted chip counts in SELL button still parse cleanly
    const commaSell = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['J09-4MN'],
        droid_card_meta: ['MYTHIC', 'Worker'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['1,250'],
      },
    });
    expect(commaSell.modal?.kind).toBe('droid_card');
    if (commaSell.modal?.kind === 'droid_card') {
      expect(commaSell.modal.droidId).toBe('J09-4MN');
      expect(commaSell.modal.detectedLocation).toBe('work');
    }
  });

  it('parses 1-call composite ROI outputs for R9, IG, STRIKE-ORB, BB-8, and zero-OCR sell_modal', () => {
    // 1. R9 Galactic Rare (6-button card with FUSION + SELL at ry=0.69..0.75)
    const r9Composite = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R9'],
        droid_card_meta: ['GALACTIC', 'RARE', '+7 Pickaxe Level', '1.29K/s Astromech'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'CUSTOMIZE', 'FUSION 1/3', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['SELL 1.68M 18', '1.68M'],
      },
    });
    expect(r9Composite.modal?.kind).toBe('droid_card');
    if (r9Composite.modal?.kind === 'droid_card') {
      expect(r9Composite.modal.droidId).toBe('R9');
      expect(r9Composite.modal.variant).toBe('GALACTIC');
      expect(r9Composite.modal.hasOwnerControls).toBe(true);
    }

    // 2. IG Galactic Mythic (variant text faded out by glow, solved cleanly via cyan sell credits + chips!)
    const igComposite = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['IG'],
        droid_card_meta: ['MYTHIC', '+300 Max Health', '255.20K/s Battle'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'CUSTOMIZE', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['SELL 750.12B 204', '750.12B'],
      },
    });
    expect(igComposite.modal?.kind).toBe('droid_card');
    if (igComposite.modal?.kind === 'droid_card') {
      expect(igComposite.modal.droidId).toBe('IG');
      expect(igComposite.modal.variant).toBe('GALACTIC');
    }

    // 3. STRIKE-ORB Galactic Epic (5-button card, SELL at ry=0.61..0.68)
    const strikeComposite = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['STRIKE-ORB'],
        droid_card_meta: ['EPIC', '+25% Droid Health', '28.08K/s Battle'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 5/11', 'CUSTOMIZE', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['SELL 1.07B 42', '1.07B'],
      },
    });
    expect(strikeComposite.modal?.kind).toBe('droid_card');
    if (strikeComposite.modal?.kind === 'droid_card') {
      expect(strikeComposite.modal.droidId).toBe('STRIKE-ORB');
      expect(strikeComposite.modal.variant).toBe('GALACTIC');
    }

    // 4. Zero-OCR 12ms sell_modal payload from scanner-worker.ps1
    const zeroOcrSell = parseScannerFrame({
      ok: true,
      screenKind: 'sell_modal',
      rois: {
        sell_header: ['SELL DROID?'],
        sell_buttons: ['CLOSE', 'SELL'],
      },
    });
    expect(zeroOcrSell.modal?.kind).toBe('sell_modal');
  });

  it('parses MOUSE DEFAULT COMMON with +0.2/sec Droid Crafting perk, 2/s income, unsuffixed SELL 665, and visualVariant hint', () => {
    const mouseCard = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MOUSE'],
        droid_card_meta: ['DEFAULT COMMON', 'DROID PERK', '+0.2 / sec Droid Crafting', 'Visit Scanner', '2/s Worker'],
        droid_card_actions: ['C WORK 29/33', 'SWAP 2/2', 'V FUSION 0/3', 'X LOUNGE 4/11', 'CUSTOMIZE', 'F SELL 665', 'ESC CLOSE'],
        droid_card_sell_btn: ['SELL', '665'],
      },
    });
    expect(mouseCard.modal?.kind).toBe('droid_card');
    if (mouseCard.modal?.kind === 'droid_card') {
      expect(mouseCard.modal.droidId).toBe('MOUSE');
      expect(mouseCard.modal.variant).toBe('BASE');
      expect(mouseCard.modal.rarity).toBe('COMMON');
      expect(mouseCard.modal.hasOwnerControls).toBe(true);
      expect(mouseCard.modal.workUsed).toBe(29);
      expect(mouseCard.modal.workMax).toBe(33);
      expect(mouseCard.modal.loungeUsed).toBe(4);
      expect(mouseCard.modal.loungeMax).toBe(11);
    }

    // Even if tier text & income fail OCR, unsuffixed 665 sell credits still resolves MOUSE DEFAULT (BASE)
    const mouseSellOnly = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MOUSE'],
        droid_card_meta: ['COMMON', '+0.2/sec Droid Crafting', 'Worker'],
        droid_card_actions: ['WORK 29/33', 'SELL', 'CLOSE'],
        droid_card_sell_btn: ['665'],
      },
    });
    expect(mouseSellOnly.modal?.kind).toBe('droid_card');
    if (mouseSellOnly.modal?.kind === 'droid_card') {
      expect(mouseSellOnly.modal.droidId).toBe('MOUSE');
      expect(mouseSellOnly.modal.variant).toBe('BASE');
    }

    // Visual variant hint acts as tie-breaker when glowing tier word and income are both absent
    const visualFallback = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      visualVariant: 'GALACTIC',
      rois: {
        droid_card_name: ['SEN-TRI'],
        droid_card_meta: ['EPIC', 'Worker'],
        droid_card_actions: ['WORK 29/33', 'SELL', 'CLOSE'],
      },
    });
    expect(visualFallback.modal?.kind).toBe('droid_card');
    if (visualFallback.modal?.kind === 'droid_card') {
      expect(visualFallback.modal.droidId).toBe('SEN-TRI');
      expect(visualFallback.modal.variant).toBe('GALACTIC');
    }
  });

  it('parses wide HUD currency rows regardless of horizontal shift from Credits width', () => {
    const res = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: ['42-88B'],
        hud_row_top: ['160.39K', "915'"],
        hud_row_bot: ['28 0 57'],
      },
    });
    expect(res.hud.creditsText).toBe('42.88B');
    expect(res.hud.upgradeChipsText).toBe('160.39K');
    expect(res.hud.novaCrystalsText).toBe('915');
    expect(res.hud.rebirthLevel).toBe(28);
    expect(res.hud.kyberCrystalsText).toBe('57');
  });

  it('resolves complete owned Droid Cards from Stage 1 Fast Pass slim 4-band output alone', () => {
    // Stage 1 Fast Pass sends only: droid_card_name, droid_card_tier_raw, slim WORK top button, and SELL button
    const fastMouse = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MOUSE'],
        droid_card_tier_raw: ['DEFAULT COMMON'],
        droid_card_actions: ['C WORK 29/33'],
        droid_card_sell_btn: ['SELL', '665'],
      },
    });
    expect(fastMouse.modal?.kind).toBe('droid_card');
    if (fastMouse.modal?.kind === 'droid_card') {
      expect(fastMouse.modal.droidId).toBe('MOUSE');
      expect(fastMouse.modal.variant).toBe('BASE');
      expect(fastMouse.modal.rarity).toBe('COMMON');
      expect(fastMouse.modal.hasOwnerControls).toBe(true);
      expect(fastMouse.modal.workUsed).toBe(29);
      expect(fastMouse.modal.workMax).toBe(33);
    }

    // Even when glowing tier text misses on Stage 1, cyan sell credits + chips still resolve variant immediately!
    const fastIg = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['IG'],
        droid_card_tier_raw: ['MYTHIC'],
        droid_card_actions: ['WORK 30/33'],
        droid_card_sell_btn: ['750.12B', '204'],
      },
    });
    expect(fastIg.modal?.kind).toBe('droid_card');
    if (fastIg.modal?.kind === 'droid_card') {
      expect(fastIg.modal.droidId).toBe('IG');
      expect(fastIg.modal.variant).toBe('GALACTIC');
      expect(fastIg.modal.hasOwnerControls).toBe(true);
    }
  });

  it('normalizes OCR digit glitches like I. OOK to 1.00K in hud_row_top', () => {
    const res = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: ['465.03T'],
        hud_row_top: ['-277.43K', 'I. OOK'],
        hud_row_bot: ['33', '107'],
      },
    });
    expect(res.hud.creditsText).toBe('465.03T');
    expect(res.hud.upgradeChipsText).toBe('277.43K');
    expect(res.hud.novaCrystalsText).toBe('1.00K');
    expect(res.hud.rebirthLevel).toBe(33);
    expect(res.hud.kyberCrystalsText).toBe('107');
  });

  it('falls back to 100% HUD scale bands only when primary 80% bands are empty', () => {
    const res100 = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: [],
        hud_row_top: [],
        hud_row_bot: [],
        hud_s100_credits: ['18.42B'],
        hud_s100_row_top: ['12.50K', '420'],
        hud_s100_row_bot: ['19', '14'],
      },
    });
    expect(res100.hud.creditsText).toBe('18.42B');
    expect(res100.hud.upgradeChipsText).toBe('12.50K');
    expect(res100.hud.novaCrystalsText).toBe('420');
    expect(res100.hud.rebirthLevel).toBe(19);
    expect(res100.hud.kyberCrystalsText).toBe('14');
  });

  it('reports exact cardDiagnostic failure reasons and handles OCR digit-letter swaps in owner controls', () => {
    // 1. Missing owner controls -> explicit cardDiagnostic
    const noControls = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MOUSE'],
        droid_card_meta: ['DEFAULT COMMON'],
        droid_card_actions: ['GARBAGE'],
      },
    });
    expect(noControls.modal).toBeNull();
    expect(noControls.cardDiagnostic).toContain('no_owner_controls');

    // 2. Owner controls present but unrecognized droid name -> explicit cardDiagnostic
    const badName = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['XYZ-UNKNOWN'],
        droid_card_meta: ['COMMON'],
        droid_card_actions: ['WORK 10/33', 'SELL', 'CLOSE'],
      },
    });
    expect(badName.modal).toBeNull();
    expect(badName.cardDiagnostic).toContain('no_droid_name_match');

    // 3. Digit-letter swapped owner buttons (W0RK / 5ELL / CL0SE) still pass owner control check!
    const ocrTypoControls = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MOUSE'],
        droid_card_tier_raw: ['DEFAULT COMMON'],
        droid_card_actions: ['C W0RK 29/33', '5ELL', 'CL0SE'],
        droid_card_sell_btn: ['665'],
      },
    });
    expect(ocrTypoControls.modal?.kind).toBe('droid_card');
    if (ocrTypoControls.modal?.kind === 'droid_card') {
      expect(ocrTypoControls.modal.droidId).toBe('MOUSE');
      expect(ocrTypoControls.modal.variant).toBe('BASE');
      expect(ocrTypoControls.modal.hasOwnerControls).toBe(true);
    }
    expect(ocrTypoControls.cardDiagnostic ?? null).toBeNull();
  });

  it('uses dual-pass hud_row_top_inv / hud_row_bot_inv and prevents Credits from bleeding into Chips', () => {
    const res = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: ['42.88B'],
        // Bright background caused raw pass to miss chips, but inverted pass caught it AND clipped Credits prefix
        hud_row_top: [],
        hud_row_top_inv: ['42.8B', '160.39K', '915'],
        hud_row_bot: [],
        hud_row_bot_inv: ['28', '57'],
      },
    });
    expect(res.hud.creditsText).toBe('42.88B');
    expect(res.hud.upgradeChipsText).toBe('160.39K');
    expect(res.hud.novaCrystalsText).toBe('915');
    expect(res.hud.rebirthLevel).toBe(28);
    expect(res.hud.kyberCrystalsText).toBe('57');
  });

  it('treats a lone bottom-row HUD token as Kyber and never overwrites rebirthLevel', () => {
    const res = parseScannerFrame({
      ok: true,
      screenKind: 'hud',
      rois: {
        hud_credits: ['2.06T'],
        hud_row_top: ['14.83K', '2.02K'],
        hud_row_bot: ['20'],
      },
    });
    expect(res.hud.kyberCrystalsText).toBe('20');
    expect(res.hud.rebirthLevel).toBeUndefined();
  });

  it('parses Scourge OCR aliases directly and never guesses Scourge from income or overrides Scourge with income', () => {
    expect(extractVariantFromLines(['SGOUPOE MYTHIC'])).toBe('SCOURGE');
    expect(extractVariantFromLines(['SCOURGI'])).toBe('SCOURGE');
    expect(extractVariantFromLines(['SCOLAGE LEGENDARY'])).toBe('SCOURGE');

    // Explicit Scourge card with weird Hive-Mind-boosted income must stay SCOURGE (skip money checks)
    const scourgeLowMo = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['LOW-MO'],
        droid_card_meta: ['SGOUPOE MYTHIC', '+2.4/sec Droid Crafting', '1.31M/s', 'Worker'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 2/11', 'SELL'],
      },
    });
    expect(scourgeLowMo.modal?.kind).toBe('droid_card');
    if (scourgeLowMo.modal?.kind === 'droid_card') {
      expect(scourgeLowMo.modal.droidId).toBe('LOW-MO');
      expect(scourgeLowMo.modal.variant).toBe('SCOURGE');
    }

    // Even if SCOURGE income happens to match another tier (e.g. BESKAR or GALACTIC), explicit SCOURGE wins
    const scourgeCollision = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['RO-TOR'],
        droid_card_meta: ['LEGENDARY', 'Worker', '303.75K/s', 'SCOURGI'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(scourgeCollision.modal?.kind).toBe('droid_card');
    if (scourgeCollision.modal?.kind === 'droid_card') {
      expect(scourgeCollision.modal.droidId).toBe('RO-TOR');
      expect(scourgeCollision.modal.variant).toBe('SCOURGE');
    }

    // Without explicit SCOURGE text, weird income alone must never falsely guess SCOURGE
    const noTextScourge = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['LOW-MO'],
        droid_card_meta: ['MYTHIC', '1.31M/s', 'Worker'],
        droid_card_actions: ['WORK 30/33', 'SELL'],
      },
    });
    expect(noTextScourge.modal?.kind).toBe('droid_card');
    if (noTextScourge.modal?.kind === 'droid_card') {
      expect(noTextScourge.modal.variant).not.toBe('SCOURGE');
    }
  });

  it('recovers glued tier+rarity tokens, MISSION prefixes, 2-char title badges, and suppresses Rebirth/B2EMO false errors', () => {
    expect(extractVariantFromLines(['DEFAULTICONIC'])).toBe('BASE');
    expect(extractVariantFromLines(['RAINBOWMYTHIC'])).toBe('RAINBOW');
    expect(extractVariantFromLines(['STELLARLEGENDARY'])).toBe('STELLAR');

    const r6Badge = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R6 AA', 'BESKAR EPN'],
        droid_card_meta: ['10.20K/S', 'R6 AA', 'BESKAR EPN'],
        droid_card_actions: ['WORK 28/30', 'SWAP 2/2', 'F SELL 04:03'],
      },
    });
    expect(r6Badge.modal?.kind).toBe('droid_card');
    if (r6Badge.modal?.kind === 'droid_card') {
      expect(r6Badge.modal.droidId).toBe('R6');
      expect(r6Badge.modal.variant).toBe('BESKAR');
    }

    const missionLo = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MISSION LO', 'IN PROGRESS 2/2'],
        droid_card_meta: ['MISSION LO', 'IN PROGRESS 2/2', 'BESKAR EPIC'],
        droid_card_actions: ['WORK 23/30', 'SELL 04:19'],
      },
    });
    expect(missionLo.modal?.kind).toBe('droid_card');
    if (missionLo.modal?.kind === 'droid_card') {
      expect(missionLo.modal.droidId).toBe('LO');
      expect(missionLo.modal.variant).toBe('BESKAR');
    }

    const rebirthMisclassified = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: [],
        droid_card_meta: ['CREDITS MULTIPLIER EXP SLOT OFFLINE 240K +80% NEED Your Credits will reset.'],
        droid_card_actions: ['WORK 30/33', 'LOUNGE 2/11'],
      },
    });
    expect(rebirthMisclassified.modal).toBeNull();
    expect(rebirthMisclassified.cardDiagnostic).toBeUndefined();

    const b2emoCompanion = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['B2EMO', '2x Scrap Credits'],
        droid_card_meta: ['B2EMO', 'DEFAULTICONIC', 'DROID PERR'],
        droid_card_actions: ['WORK 29/31', 'SWAP 2/2', 'RETURN', 'CLOSE'],
      },
    });
    expect(b2emoCompanion.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'B2EMO',
      variant: 'BASE',
      rarity: 'ICONIC',
      isIconic: true,
    });
    expect(b2emoCompanion.cardDiagnostic).toBeUndefined();
  });

  it('prevents B2EMO with background PITA text from matching PIT, resolves 2-char IG [BESKAR] via fuzzy stats, and rejects SWAP 2/2 & LOUNGE 8/1 slot corruption', () => {
    // 1. Exact B2EMO + background "PITA" / "LO PITU" + "SWAP 2/2" + "LOUNGE 6/1" from live diagnostic.log:
    const b2emoWithBgPita = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_actions: [
          'WORK S1/Sr',
          'DEFAULTICONIC AA SWAP 2/2',
          '2x Senp Credi x LOUNGE 6/1',
          'F RETURN',
          'CLOSE',
        ],
        droid_card_meta: [
          'S1/Sr',
          'B2EMO',
          'DEFAULTICONIC AA',
          'PITA',
          '2x Senp Credi',
          '+30% orticat Amount',
          'CUSTOMNZE',
          '15%/s Worker',
        ],
        droid_card_name: ['PITA', 'B2EMO', 'DEFAULTICONIC AA'],
      },
    });
    expect(b2emoWithBgPita.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'B2EMO',
      variant: 'BASE',
      rarity: 'ICONIC',
      isIconic: true,
      workUsed: undefined,
      workMax: undefined,
      loungeUsed: undefined,
      loungeMax: undefined,
    });

    // 2. Valid OCR digit normalization on slots ("WAORK 31/SI" -> 31/51, "LOUNGE 5/I1" -> 5/11)
    const validFuzzySlots = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['LOADLIFTER'],
        droid_card_meta: ['KYBER MVTHIC', 'FUSHON1/3', '+2.6/sec Droid orafting', '4.15M/S Worker'],
        droid_card_actions: ['WAORK 31/SI', 'SWAP 2/2', 'LOUNGE 5/I1', '+10% CUSTOMNZE', 'SELL', 'CLOSE'],
      },
    });
    expect(validFuzzySlots.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'LOADLIFTER',
      variant: 'KYBER',
      rarity: 'MYTHIC',
      workUsed: 31,
      workMax: 51,
      loungeUsed: 5,
      loungeMax: 11,
    });

    // 3. 2-char "IG" title missed by OCR, with fuzzy "BESKAR MVTHIC" + "+260 Max Healtt" + "92.80K/s Bgttle"
    const igBeskarFuzzy = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['+260 Max Healtt', '92.80K/s Bgttle'],
        droid_card_income: ['92.80K/s Bgttle'],
        droid_card_meta: ['BESKAR MVTHIC', '+260 Max Healtt', '92.80K/s Bgttle'],
        droid_card_actions: ['WORK 32/33', 'LOUNGE 5/11', 'CUSTOMNZE', 'SELL', 'CLOSE'],
      },
    });
    expect(igBeskarFuzzy.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'IG',
      variant: 'BESKAR',
      rarity: 'MYTHIC',
    });
  });

  it('logs 2-char Purple Kyber R7 cards even when ASWAP/SWAP merges onto the title or KYBER clips to PURPLE LEGENDARY', () => {
    // 1. Clean R7 + PURPLE KYBER LEGENDARY (even with unrecorded Purple Kyber income ~896K/s)
    const purpleKyberR7 = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R7'],
        droid_card_meta: ['PURPLE KYBER LEGENDARY', '+11 Pickaxe Level', '896.00K/s Astromech'],
        droid_card_actions: ['WORK 15/27', 'SWAP 2/2', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(purpleKyberR7.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'R7',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      rarity: 'LEGENDARY',
    });

    // 2. R7 merged with controller button text ("R7 ASWAP 2/2") + "PURPLE LEGENDARY" (clipped KYBER)
    const clippedPurpleR7 = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R7 ASWAP 2/2'],
        droid_card_meta: ['PURPLE LEGENDARY', '+11 Pickaxe Level', '896.00K/s Astromech'],
        droid_card_actions: ['RT WORK 15/27', 'R7 ASWAP 2/2', 'CUSTOMIZE', 'SELL', '0 CLOSE'],
      },
    });
    expect(clippedPurpleR7.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'R7',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      rarity: 'LEGENDARY',
    });
  });

  it('strips spawn banners and Stellar Surge noise so R2 [KYBER] and MPH [SCOURGE] never misread as RAINBOW/STELLAR/ARG', () => {
    const r2Res = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R2 COMPANON', '1 Rainbow Droid (common) spawned at X 11/11'],
        droid_card_meta: ['KYBER EPIC', '1 Rainbow Droid (common) spawned at X 11/11', '137.28K/s Astromech'],
        droid_card_actions: ['WORK 30/33', 'FUSION 0/3', 'LOUNGE 11/11', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(r2Res.modal?.kind).toBe('droid_card');
    if (r2Res.modal?.kind === 'droid_card') {
      expect(r2Res.modal.droidId).toBe('R2');
      expect(r2Res.modal.variant).toBe('KYBER');
    }

    const mphRes = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['MPH', 'STELLAR SURGE 01:27 ARG * Kyber'],
        droid_card_meta: ['SCOURGE EPIC', 'STELLAR SURGE 01:27 ARG * Kyber', '49.68K/s'],
        droid_card_actions: ['WORK 16/18', 'SWAP 2/2', 'LOUNGE 3/7', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(mphRes.modal?.kind).toBe('droid_card');
    if (mphRes.modal?.kind === 'droid_card') {
      expect(mphRes.modal.droidId).toBe('MPH');
      expect(mphRes.modal.variant).toBe('SCOURGE');
    }
  });

  it('infers exact upgrade step from chipCost (including K/M suffixes) when glowing tier text drops out', () => {
    const upgK = parseScannerFrame({
      ok: true,
      screenKind: 'upgrade_modal',
      rois: {
        upgrade_header: ['UPGRADE DROID?'],
        upgrade_left: ['J09-4MN'],
        upgrade_right: ['J09-4MN'],
        upgrade_left_meta: ['LEGENDARY'],
        upgrade_right_meta: ['LEGENDARY'],
        upgrade_cost: ['RB 25', '04:21', '16K', 'UPGRADE'],
      },
    });
    expect(upgK.modal?.kind).toBe('upgrade_modal');
    if (upgK.modal?.kind === 'upgrade_modal') {
      expect(upgK.modal.droidId).toBe('J09-4MN');
      expect(upgK.modal.chipCost).toBe(16000);
      expect(upgK.modal.fromVariant).toBe('BESKAR');
      expect(upgK.modal.toVariant).toBe('GALACTIC');
    }
  });

  it('prefers exact chip-cost match over noisy HUD digits in upgrade_cost', () => {
    const upgNoisy = parseScannerFrame({
      ok: true,
      screenKind: 'upgrade_modal',
      rois: {
        upgrade_header: ['UPGRADE DROID?'],
        upgrade_left: ['SEN-TRI'],
        upgrade_right: ['SEN-TRI'],
        upgrade_left_meta: ['EPIC'],
        upgrade_right_meta: ['EPIC'],
        upgrade_cost: ['263', '2/2', '5,000', 'UPGRADE'],
      },
    });
    expect(upgNoisy.modal?.kind).toBe('upgrade_modal');
    if (upgNoisy.modal?.kind === 'upgrade_modal') {
      expect(upgNoisy.modal.droidId).toBe('SEN-TRI');
      expect(upgNoisy.modal.chipCost).toBe(5000);
      expect(upgNoisy.modal.fromVariant).toBe('BESKAR');
      expect(upgNoisy.modal.toVariant).toBe('GALACTIC');
    }
  });

  it('requires word boundaries in extractRarityFromLines and never lets stray ICONIC tokens override a non-ICONIC Kyber card', () => {
    expect(extractRarityFromLines(['BIONICICONICAL'])).toBeNull();
    expect(extractRarityFromLines(['UNCOMMONLY'])).toBeNull();
    expect(extractRarityFromLines(['DEFAULTICONIC AA'])).toBe('ICONIC');
    expect(extractRarityFromLines(['PURPLE KYBER LEGENDARY'])).toBe('LEGENDARY');

    // Non-activated Kyber card with stray ICONIC / ICONNC noise in actions or lower meta lines
    // must resolve to the real droid + KYBER + kyberColor and NEVER set isIconic: true!
    const nonActivatedKyber = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['R7'],
        droid_card_meta: [
          'PURPLE KYBER LEGENDARY',
          '+11 Pickaxe Level',
          '896.00K/s Astromech',
          'NOT ACTIVATED · ICONIC DROIDS',
          '1CONIC',
        ],
        droid_card_actions: ['WORK 0/27', 'ICONNC', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(nonActivatedKyber.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'R7',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      rarity: 'LEGENDARY',
    });
    if (nonActivatedKyber.modal?.kind === 'droid_card') {
      expect(nonActivatedKyber.modal.isIconic).toBeUndefined();
    }

    // Even if header rarity glitched to ICONIC on a colored/plain Kyber card for a known non-ICONIC droid,
    // canonical rarity wins and isIconic stays falsy.
    const glitchedHeaderKyber = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['LOADLIFTER'],
        droid_card_meta: ['BLUE KYBER ICONIC', '4.15M/s Worker'],
        droid_card_actions: ['WORK 12/30', 'SELL', 'CLOSE'],
      },
    });
    expect(glitchedHeaderKyber.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'LOADLIFTER',
      variant: 'KYBER',
      kyberColor: 'BLUE',
      rarity: 'MYTHIC',
    });
    if (glitchedHeaderKyber.modal?.kind === 'droid_card') {
      expect(glitchedHeaderKyber.modal.isIconic).toBeUndefined();
    }
  });

  it('prevents deactivated Kyber IG cards from misreading as D-0 (Iconic) or MO-TRAK', () => {
    // D-0 requires an explicit dash; "D 0", "D0", and "DEACTIVATED 0" must never match D-0
    expect(matchDroidName('D-0')).toBe('D-0');
    expect(matchDroidName('D 0')).toBeNull();
    expect(matchDroidName('D0')).toBeNull();
    expect(matchDroidName('DEACTIVATED 0')).toBeNull();
    expect(matchDroidName('IG DEACTIVATED')).toBe('IG');
    expect(matchDroidName('IG ACTIVATE')).toBe('IG');
    expect(matchDroidName('IG PURPLE KYBER')).toBe('IG');
    expect(matchScourgedexDroidName('EXPLORER BDX')).toBe('BDX EXPLORER');

    // Full deactivated Kyber IG card with "DEACTIVATED 0" + colored-Kyber ~990K/s income (near MO-TRAK's 990K/s)
    const deactivatedKyberIg = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['IG DEACTIVATED'],
        droid_card_meta: [
          'PURPLE KYBER MYTHIC',
          'DEACTIVATED 0',
          '+380 Max Health',
          '996.88K/s Battle',
        ],
        droid_card_actions: ['WORK 0/33', 'LOUNGE 5/11', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(deactivatedKyberIg.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'IG',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      rarity: 'MYTHIC',
    });
    if (deactivatedKyberIg.modal?.kind === 'droid_card') {
      expect(deactivatedKyberIg.modal.isIconic).toBeUndefined();
    }

    // Even if the 2-letter IG title temporarily drops out on a frame, "+380 Max Health" contradicts
    // MO-TRAK's "+12 Pickaxe Level" so colored-Kyber ~990K/s must NEVER falsely resolve to MO-TRAK!
    const namelessColoredKyberIg = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['DEACTIVATED 0'],
        droid_card_meta: ['PURPLE KYBER MYTHIC', '+380 Max Health', '990.00K/s'],
        droid_card_actions: ['WORK 0/33', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(namelessColoredKyberIg.modal).toBeNull();
  });

  it('never lets world signs or chat lines hijack explicit DIAMOND MYTHIC card badges into Kyber (DRFT-R)', () => {
    const signHijack = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['DRFT-R', 'TOIDS CRAFTED KYBER'],
        droid_card_meta: [
          'TOIDS CRAFTED KYBER',
          'CRAZVDARO',
          'VORR',
          'DRFT-R',
          'DIAMOND MYTHIC',
          '23.20K/s NOVA CRATE',
        ],
        droid_card_actions: ['SWAP 2/2', 'FUSION 0/3', 'LOUNGE 13/13', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(signHijack.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'DRFT-R',
      variant: 'DIAMOND',
      rarity: 'MYTHIC',
    });

    const chatHijack = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['DRFT-R', '. Hyber Drold [Eure] xswnsl st hn Sar'],
        droid_card_meta: [
          'ROIDS CRAFTED',
          'CRAZVDARO',
          'VORR',
          'DRFT-R',
          'DIAMOND MYTHIC',
          '. Hyber Drold [Eure] xswnsl st hn Sar',
          'CRrzydaku rolal a Rainsuw Trall ce l',
          '23.20K/s NOVA CRATE',
        ],
        droid_card_actions: ['SWAP 2/2', 'FUSION 0/3', 'LOUNGE 13/13', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(chatHijack.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'DRFT-R',
      variant: 'DIAMOND',
      rarity: 'MYTHIC',
    });
  });

  it('rescues nameless IG Green Kyber via glued sell button 26.81T210 and ignores toast self-reads (LNG-SHOT +GreenKyber)', () => {
    expect(extractSellCreditCandidates(['05:09 SELL'], ['2/3 COMPANIONS 26.81T210'])).toContain(26.81e12);
    expect(extractSellChipCandidates(['05:09 SELL'], ['2/3 COMPANIONS 26.81T210'])).toContain(210);

    const igCard = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['LNG-SHOT +GreenKyber', '2.39M/s Battle', '+380 Max Health', 'GREEN KYBER'],
        droid_card_meta: [
          'LNG-SHOT +GreenKyber',
          'SAFE TO',
          'KYBER MYTHIC',
          'GREEN KYBER',
          '+380 Max Health',
          '2.39M/s Battle',
        ],
        droid_card_income: ['2.39M/s Battle'],
        droid_card_actions: ['SAFE TO SELL', 'WORK 32/33', 'SWAP 2/2', 'FUSION 0/3', 'LOUNGE 12/13', 'CUSTOMIZE', 'SELL'],
        droid_card_sell_btn: ['05:09 SELL', '2/3 COMPANIONS 26.81T210'],
      },
    });
    expect(igCard.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'IG',
      variant: 'KYBER',
      kyberColor: 'GREEN',
      rarity: 'MYTHIC',
    });
  });

  it('recognizes COURGE/QUAGE typos for SCOURGE DRFT-R and strips glued ICRAFTED KYBER sign', () => {
    const drftScourge = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['DRFT-R', 'ICRAFTED KYBER.'],
        droid_card_meta: ['ICRAFTED KYBER.', 'DRFT-R', 'COURGE MYTHIC', '649.60K/s'],
        droid_card_actions: ['WORK 33/33', 'FUSION 3/3', 'LOUNGE 13/13', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(drftScourge.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'DRFT-R',
      variant: 'SCOURGE',
      rarity: 'MYTHIC',
    });

    const drftQuage = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['DRFT-R', 'ROIDS CRAFTED KYBER,'],
        droid_card_meta: ['DRFT-R', 'QUAGE MYTHIC', '649.60K/s'],
        droid_card_actions: ['WORK 33/33', 'FUSION 3/3', 'LOUNGE 13/13', 'CUSTOMIZE', 'SELL', 'CLOSE'],
      },
    });
    expect(drftQuage.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'DRFT-R',
      variant: 'SCOURGE',
      rarity: 'MYTHIC',
    });
  });

  it('never assigns a Kyber color on an explicitly INACTIVE card even with stray color text', () => {
    const inactiveB2 = parseScannerFrame({
      ok: true,
      screenKind: 'droid_card',
      rois: {
        droid_card_name: ['B2 HEAVY', 'INACTIVE', 'VISIT HUYANG TO ACTIVATE!'],
        droid_card_meta: ['KYBER EPIC', 'PURPLE', 'INACTIVE', 'VISIT HUYANG TO ACTIVATE!'],
        droid_card_actions: ['WORK 9/20', 'SWAP 2/2', 'FUSION 0/3'],
      },
    });
    expect(inactiveB2.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'B2 HEAVY',
      variant: 'KYBER',
      rarity: 'EPIC',
      isInactiveKyber: true,
    });
    if (inactiveB2.modal?.kind === 'droid_card') {
      expect(inactiveB2.modal.kyberColor).toBeUndefined();
    }
  });
});




