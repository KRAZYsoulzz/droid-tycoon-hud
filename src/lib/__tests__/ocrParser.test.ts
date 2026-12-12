import { describe, expect, it } from 'vitest';
import { extractVariantFromLines, matchDroidName, parseScannerFrame } from '../ocrParser';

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
});
