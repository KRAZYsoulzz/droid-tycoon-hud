import { describe, expect, it } from 'vitest';
import { matchDroidName, parseScannerFrame } from '../ocrParser';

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
});
