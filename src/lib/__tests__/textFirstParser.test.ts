import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import Ocr from '@gutenye/ocr-node';
import { describe, expect, it } from 'vitest';
import { parseScannerFrame } from '../ocrParser';
import {
  HUD_METRIC_SUFFIX_RE,
  getHudRebirthRequiredFrames,
  hudUpdateToRois,
  isolateHudTextRgba,
  isolatePurpleTierRgba,
  mergeHudUpdates,
  parseHudCropFromTextBoxes,
  parseHudRebirthToken,
  parseTextFirstFrame,
  stripRightButtonTokens,
  type OcrTextBox,
} from '../textFirstParser';
import { scoreHudCompleteness } from '../nativeBridge';
import {
  CENTER_GRID_LEN,
  HUD_GRID_LEN,
  computeGridHash,
  computeGridMeanAbsDiff,
  sampleCenterLumaGrid,
  sampleHudLumaGrid,
} from '../wgcWatcher';
import { PROBE_H, PROBE_W } from '../frameDetector';
import {
  createDemoBaseInventory,
  createInitialState,
  stripLegacyDemoSeedOnDesktop,
} from '../../store/useTrackerStore';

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

describe('Text-First PaddleOCR ONNX Parser & PS5 Controller Triggers', () => {
  it('runs real end-to-end PaddleOCR ONNX on actual Fortnite MOUSE Droid Card screenshot (zero RGB gatekeeper)', async () => {
    const imgPath = path.resolve(
      process.cwd(),
      'tests/fixtures/aistudio/_EF65C9BA-0417-4E28-98F3-7642034B17A4__aacab5b0.png'
    );
    expect(fs.existsSync(imgPath)).toBe(true);

    // Downsample to 640px RGBA exactly as WgcLiveWatcher does in production
    const { data, info } = await sharp(imgPath)
      .resize({ width: 640, withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const ocr = await Ocr.create();
    const raw = (await ocr.detect({
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      width: info.width,
      height: info.height,
    })) as unknown as {
      texts: OcrTextBox[];
      resizedImageWidth: number;
      resizedImageHeight: number;
    };

    expect(Array.isArray(raw.texts) && raw.texts.length >= 6).toBe(true);

    const built = parseTextFirstFrame(
      raw.texts,
      raw.resizedImageWidth || info.width,
      raw.resizedImageHeight || info.height,
      { frameHash: 'real-mouse-e2e', monitorLabel: 'Test Fixture' }
    );

    expect(built.screenKind).toBe('droid_card');
    expect(built.parsed.modal?.kind).toBe('droid_card');
    if (built.parsed.modal?.kind === 'droid_card') {
      expect(built.parsed.modal.droidId).toBe('MOUSE');
      expect(built.parsed.modal.variant).toBe('BASE');
      expect(built.parsed.modal.hasOwnerControls).toBe(true);
      expect(built.parsed.modal.workUsed).toBe(29);
      expect(built.parsed.modal.workMax).toBe(33);
      expect(built.parsed.modal.loungeUsed).toBe(4);
      expect(built.parsed.modal.loungeMax).toBe(11);
    }
  }, 20000);

  it('passes all 7 real PC+PS5 controller screenshots end-to-end through PaddleOCR ONNX (Super Rebirth, Rebirth, Sell, HUD, Upgrade, Base, BB-8 Card)', async () => {
    const ocr = await Ocr.create();
    const runFull = async (rel: string, width = 640) => {
      const fullPath = path.resolve(process.cwd(), rel);
      expect(fs.existsSync(fullPath)).toBe(true);
      const { data, info } = await sharp(fullPath)
        .resize({ width, withoutEnlargement: true })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const raw = (await ocr.detect({
        data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        width: info.width,
        height: info.height,
      })) as unknown as {
        texts: OcrTextBox[];
        resizedImageWidth: number;
        resizedImageHeight: number;
      };
      return parseTextFirstFrame(
        raw.texts,
        raw.resizedImageWidth || info.width,
        raw.resizedImageHeight || info.height
      );
    };

    // 1. Super Rebirth (640px fast pass detects modal + rank/variant/nova; 960px retry fills small LEGENDARY rarity)
    const srbFast = await runFull('tests/fixtures/aistudio/dd4d1859-78ab-4a14-8d9c-55318d6f0454_513d630d.jpg', 640);
    expect(srbFast.screenKind).toBe('super_rebirth_modal');
    const srb = await runFull('tests/fixtures/aistudio/dd4d1859-78ab-4a14-8d9c-55318d6f0454_513d630d.jpg', 960);
    expect(srb.screenKind).toBe('super_rebirth_modal');
    if (srb.parsed.modal?.kind === 'super_rebirth_modal') {
      expect(srb.parsed.modal.requiredRebirthRank).toBe(12);
      expect(srb.parsed.modal.requiredVariant).toBe('RAINBOW');
      expect(srb.parsed.modal.requiredRarity).toBe('LEGENDARY');
      expect(srb.parsed.modal.novaReward).toBe(2);
    }

    // 2. Rebirth Rank 10 / Path 6
    const rb = await runFull('tests/fixtures/aistudio/3cdb614f-5498-4905-80c7-85cf06f99614_bfd8785d.jpg');
    expect(rb.screenKind).toBe('rebirth_modal');
    if (rb.parsed.modal?.kind === 'rebirth_modal') {
      expect(rb.parsed.modal.cycleId).toBe('RBC6');
      expect(rb.parsed.modal.targetRank).toBe(10);
    }

    // 3. Sell Confirmation Modal
    const sell = await runFull('tests/fixtures/aistudio/0bbc4368-1b26-48d2-9aa0-45fefd6f16e9_da444b52.jpg');
    expect(sell.screenKind).toBe('sell_modal');

    // 4. World HUD (exact production bottom-left crop: x 0..38%, y 66..98% @ 880px)
    const hudPath = path.resolve(
      process.cwd(),
      'tests/fixtures/aistudio/8108268a-4625-4422-8351-3600b32a0532_e5cd08fa.jpg'
    );
    const hudMeta = await sharp(hudPath).metadata();
    const vw = hudMeta.width!;
    const vh = hudMeta.height!;
    const hsy = Math.floor(vh * 0.66);
    const hudImg = await sharp(hudPath)
      .extract({
        left: 0,
        top: hsy,
        width: Math.ceil(vw * 0.38),
        height: Math.min(vh - hsy, Math.ceil(vh * 0.32)),
      })
      .resize({ width: 880, withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const hudRaw = (await ocr.detect({
      data: new Uint8Array(hudImg.data.buffer, hudImg.data.byteOffset, hudImg.data.byteLength),
      width: hudImg.info.width,
      height: hudImg.info.height,
    })) as unknown as {
      texts: OcrTextBox[];
      resizedImageWidth: number;
      resizedImageHeight: number;
    };
    const hud = parseHudCropFromTextBoxes(
      hudRaw.texts,
      hudRaw.resizedImageWidth || hudImg.info.width,
      hudRaw.resizedImageHeight || hudImg.info.height
    );
    expect(hud.creditsText).toBe('218.83B');
    expect(hud.upgradeChipsText).toBe('17.73K');
    expect(hud.novaCrystalsText).toBe('3.13K');
    expect(hud.rebirthLevel).toBe(9);
    expect(hud.kyberCrystalsText).toBe('18');
    expect(hud.companions).toContain('CHOPPER');
    expect(hud.companions).toContain('BB-8');

    // 5. Upgrade Modal (640px fast pass detects J09-4MN + 6000 chips; 960px retry reads BESKAR tier)
    const upgFast = await runFull('tests/fixtures/aistudio/ee528123-43df-471e-adb4-68d2503308dd_40fd2459.jpg', 640);
    expect(upgFast.screenKind).toBe('upgrade_modal');
    const upg = await runFull('tests/fixtures/aistudio/ee528123-43df-471e-adb4-68d2503308dd_40fd2459.jpg', 960);
    expect(upg.screenKind).toBe('upgrade_modal');
    if (upg.parsed.modal?.kind === 'upgrade_modal') {
      expect(upg.parsed.modal.droidId).toBe('J09-4MN');
      expect(upg.parsed.modal.fromVariant).toBe('RAINBOW');
      expect(upg.parsed.modal.toVariant).toBe('BESKAR');
      expect(upg.parsed.modal.chipCost).toBe(6000);
    }

    // 6. Base World View (must NOT false-trigger any modal!)
    const base = await runFull('tests/fixtures/aistudio/c67bcc3a-40b3-423a-a876-83fbffa20372_d24bd047.jpg');
    expect(base.screenKind).toBe('hud');

    // 7. BB-8 Owned Droid Card (Iconic with RETURN button, large HUD scale)
    const bb8 = await runFull('tests/fixtures/aistudio/08898501-6413-4442-8b5b-048b8c2fd1b0_c7adc436.jpg');
    expect(bb8.screenKind).toBe('droid_card');
    if (bb8.parsed.modal?.kind === 'droid_card') {
      expect(bb8.parsed.modal.droidId).toBe('BB-8');
      expect(bb8.parsed.modal.variant).toBe('BASE');
      expect(bb8.parsed.modal.hasOwnerControls).toBe(true);
      expect(bb8.parsed.modal.workUsed).toBe(11);
      expect(bb8.parsed.modal.workMax).toBe(18);
      expect(bb8.parsed.modal.loungeUsed).toBe(3);
      expect(bb8.parsed.modal.loungeMax).toBe(9);
    }
  }, 60000);

  it('parses PS5 DualSense controller Droid Card with PlayStation glyphs and zero KB+M keys', () => {
    const W = 640;
    const H = 360;
    const boxes: OcrTextBox[] = [
      box(360, 42, 540, 68, 'X WORK 18/25'),
      box(80, 72, 260, 108, 'GONK L1 SWAP 2/2'),
      box(80, 112, 230, 134, 'GALACTIC LEGENDARY'),
      box(360, 118, 535, 144, 'FUSION 1/3'),
      box(360, 158, 535, 184, 'LOUNGE 3/9'),
      box(80, 198, 250, 222, 'DROID PERK'),
      box(360, 200, 535, 226, 'CUSTOMIZE'),
      box(360, 238, 445, 264, 'SELL'),
      box(460, 238, 540, 264, '2.45M'),
      box(360, 278, 535, 304, 'O CLOSE'),
      box(70, 326, 210, 350, 'BB-8 CHOPPER'),
    ];

    const built = parseTextFirstFrame(boxes, W, H, { frameHash: 'ps5-gonk' });
    expect(built.screenKind).toBe('droid_card');
    expect(built.parsed.modal?.kind).toBe('droid_card');
    if (built.parsed.modal?.kind === 'droid_card') {
      expect(built.parsed.modal.droidId).toBe('GONK');
      expect(built.parsed.modal.variant).toBe('GALACTIC');
      expect(built.parsed.modal.hasOwnerControls).toBe(true);
      expect(built.parsed.modal.workUsed).toBe(18);
      expect(built.parsed.modal.workMax).toBe(25);
      expect(built.parsed.modal.loungeUsed).toBe(3);
      expect(built.parsed.modal.loungeMax).toBe(9);
    }
    expect(stripRightButtonTokens('GONK L1 SWAP 2/2')).toBe('GONK');
    expect(stripRightButtonTokens('R2-D2 O CLOSE')).toBe('R2-D2');
  });

  it('classifies sell_modal, droid_sold, upgrade_modal, rebirth_modal, super_rebirth_modal, and rejects world HUD text', () => {
    const W = 640;
    const H = 360;

    const sellModal = parseTextFirstFrame(
      [
        box(200, 80, 440, 115, 'SELL DROID?'),
        box(140, 140, 500, 175, 'Are you sure you want to sell this droid?'),
        box(160, 230, 280, 265, 'O CLOSE'),
        box(360, 230, 480, 265, 'X CONFIRM'),
      ],
      W,
      H
    );
    expect(sellModal.screenKind).toBe('sell_modal');

    const soldToast = parseTextFirstFrame(
      [box(210, 120, 430, 160, 'DROID SOLD!'), box(240, 170, 400, 200, '+665')],
      W,
      H
    );
    expect(soldToast.screenKind).toBe('droid_sold');

    const upgradeModal = parseTextFirstFrame(
      [
        box(200, 40, 440, 75, 'UPGRADE DROID?'),
        box(140, 190, 280, 220, 'R2-D2'),
        box(140, 225, 280, 250, 'GOLD EPIC'),
        box(360, 190, 500, 220, 'R2-D2'),
        box(360, 225, 500, 250, 'DIAMOND EPIC'),
        box(250, 275, 390, 305, '450'),
      ],
      W,
      H
    );
    expect(upgradeModal.screenKind).toBe('upgrade_modal');

    const rebirthModal = parseTextFirstFrame(
      [
        box(40, 20, 180, 50, 'REBIRTH'),
        box(190, 20, 310, 50, 'RANK 14'),
        box(480, 20, 600, 50, 'PATH 6'),
      ],
      W,
      H
    );
    expect(rebirthModal.screenKind).toBe('rebirth_modal');

    const superRbModal = parseTextFirstFrame(
      [
        box(200, 45, 440, 80, 'SUPER REBIRTH'),
        box(500, 70, 580, 95, '33'),
        box(80, 160, 220, 190, 'RANK 12'),
        box(260, 160, 400, 190, 'GAIN 2x NOVA'),
      ],
      W,
      H
    );
    expect(superRbModal.screenKind).toBe('super_rebirth_modal');

    const worldHud = parseTextFirstFrame(
      [
        box(40, 280, 180, 310, 'PRESS SQUARE TO INTERACT'),
        box(250, 310, 360, 340, 'MOUSE'),
      ],
      W,
      H
    );
    expect(worldHud.screenKind).toBe('hud');
  });

  it('reads HUD currencies across 60%, 80%, and 100% scales without Auto-Sync', () => {
    for (const s of [0.6, 0.8, 1.0]) {
      const W = 512;
      const H = 220;
      const baseY = Math.round(H * (1 - 0.52 * s));
      const boxes: OcrTextBox[] = [
        box(
          Math.round(28 * s),
          baseY,
          Math.round(170 * s),
          baseY + Math.round(44 * s),
          '15.26T'
        ),
        box(
          Math.round(190 * s),
          baseY + Math.round(2 * s),
          Math.round(270 * s),
          baseY + Math.round(20 * s),
          '74.02K'
        ),
        box(
          Math.round(290 * s),
          baseY + Math.round(2 * s),
          Math.round(355 * s),
          baseY + Math.round(20 * s),
          '895'
        ),
        box(
          Math.round(190 * s),
          baseY + Math.round(26 * s),
          Math.round(240 * s),
          baseY + Math.round(44 * s),
          '27'
        ),
        box(
          Math.round(290 * s),
          baseY + Math.round(26 * s),
          Math.round(345 * s),
          baseY + Math.round(44 * s),
          '21'
        ),
        box(20, H - 28, 180, H - 8, 'BB-8 CHOPPER'),
      ];

      const hud = parseHudCropFromTextBoxes(boxes, W, H);
      expect(hud.creditsText).toBe('15.26T');
      expect(hud.upgradeChipsText).toBe('74.02K');
      expect(hud.novaCrystalsText).toBe('895');
      expect(hud.rebirthLevel).toBe(27);
      expect(hud.kyberCrystalsText).toBe('21');
      expect(hud.companions).toEqual(['BB-8', 'CHOPPER']);

      const rois = hudUpdateToRois(hud);
      expect(rois.hud_credits).toEqual(['15.26T']);
      expect(rois.hud_row_top).toEqual(['74.02K 895']);
      expect(rois.hud_row_bot).toEqual(['27 21']);
    }

    // Lone bottom-row Kyber (at RB 0 or missed RB OCR) stays Kyber through hudUpdateToRois -> parseScannerFrame
    const loneKyberHud = parseHudCropFromTextBoxes(
      [
        box(28, 100, 170, 144, '2.06T'),
        box(190, 102, 270, 120, '14.83K'),
        box(290, 102, 355, 120, '2.02K'),
        box(290, 126, 345, 144, '20'),
      ],
      512,
      220
    );
    expect(loneKyberHud.kyberCrystalsText).toBe('20');
    expect(loneKyberHud.rebirthLevel).toBeUndefined();
    const loneKyberRois = hudUpdateToRois(loneKyberHud);
    expect(loneKyberRois.hud_row_bot).toBeUndefined();
    expect(loneKyberRois.hud_kyber).toEqual(['20']);
    const parsedLone = parseScannerFrame({ ok: true, screenKind: 'hud', rois: loneKyberRois });
    expect(parsedLone.hud.kyberCrystalsText).toBe('20');
    expect(parsedLone.hud.rebirthLevel).toBeUndefined();
  });

  it('strips circular RB icon prefixes (C20/C20620/G20/69) and blocks downward truncation glitches', () => {
    const cases: Array<{ bot: string; rb: number; ky: string }> = [
      { bot: 'C20 20', rb: 20, ky: '20' },
      { bot: 'C20620', rb: 20, ky: '20' },
      { bot: 'G20 20', rb: 20, ky: '20' },
      { bot: 'C2O 20', rb: 20, ky: '20' },
      { bot: 'O9 18', rb: 9, ky: '18' },
      { bot: '620 20', rb: 20, ky: '20' },
      { bot: '69 18', rb: 9, ky: '18' },
    ];
    for (const c of cases) {
      const hud = parseHudCropFromTextBoxes(
        [
          box(30, 80, 420, 115, '10.85T 15.07K 2.02K'),
          box(180, 125, 360, 155, c.bot),
        ],
        840,
        280
      );
      expect(hud.rebirthLevel, `bot="${c.bot}" rb`).toBe(c.rb);
      expect(hud.kyberCrystalsText, `bot="${c.bot}" ky`).toBe(c.ky);
      const parsed = parseScannerFrame({ ok: true, screenKind: 'hud', rois: hudUpdateToRois(hud) });
      expect(parsed.hud.rebirthLevel).toBe(c.rb);
      expect(parsed.hud.kyberCrystalsText).toBe(c.ky);
    }

    // Downward jumps and jumps > +1 are strictly blocked on live HUD auto-sync (including RB 1 -> 17 & RB 2 -> 17)
    expect(getHudRebirthRequiredFrames(1, 17, 50_000)).toBeNull();
    expect(getHudRebirthRequiredFrames(2, 17, 50_000)).toBeNull();
    expect(getHudRebirthRequiredFrames(20, 2, 10.85e12)).toBeNull();
    expect(getHudRebirthRequiredFrames(20, 4, 10.85e12)).toBeNull();
    expect(getHudRebirthRequiredFrames(2, 20, 10.85e12)).toBeNull();
    expect(getHudRebirthRequiredFrames(40, 1, 50_000)).toBeNull();
    expect(getHudRebirthRequiredFrames(40, 46, 543e12, 543e12)).toBeNull();
    // Companion perks (+7) or player level (17) lower in separated-box HUD crops never become rebirthLevel
    const sepHud = parseHudCropFromTextBoxes(
      [
        box(30, 55, 130, 95, '45.2B'),
        box(150, 55, 220, 78, '12.4K'),
        box(240, 55, 290, 78, '18'),
        box(235, 95, 275, 118, '17'),
        box(200, 175, 250, 195, '+7 Pickaxe'),
        box(260, 175, 300, 195, '17'),
      ],
      840,
      280
    );
    expect(sepHud.rebirthLevel).toBeUndefined();
    expect(sepHud.kyberCrystalsText).toBe('17');
    // +1 allowed when Credits dropped after a real rebirth (or peak unknown / < 1M)
    expect(getHudRebirthRequiredFrames(19, 20, 2.06e12)).toBe(3);
    expect(getHudRebirthRequiredFrames(40, 41, 10e12, 543e12)).toBe(3);
    // +1 while Credits are still near pre-rebirth peak requires 5 steady frames (blocks glare, never gets stuck forever)
    expect(getHudRebirthRequiredFrames(40, 41, 543e12, 543e12)).toBe(5);
    // Forward +2/+3 catch-up (missed RB or fast double-rebirth) unlocks after steady confirmation
    expect(getHudRebirthRequiredFrames(11, 13, 50_000, 29e12)).toBe(4);
    expect(getHudRebirthRequiredFrames(11, 13, 29e12, 29e12)).toBe(5);
    expect(getHudRebirthRequiredFrames(11, 14, 1e6)).toBe(5);
    // Initial catch-up from RB 0 still works after 4 steady frames
    expect(getHudRebirthRequiredFrames(0, 5, 50_000)).toBe(4);
    expect(getHudRebirthRequiredFrames(0, 20, 10.85e12)).toBe(4);

    // Rebirth modal tolerates OCR letter-digit swaps like "RANK I2" / "PATH I"
    const ocrSwapRebirth = parseTextFirstFrame(
      [
        box(40, 25, 180, 55, 'REBIRTH'),
        box(190, 25, 310, 55, 'RANK I2'),
        box(480, 25, 600, 55, 'PATH I'),
      ],
      640,
      360
    );
    expect(ocrSwapRebirth.screenKind).toBe('rebirth_modal');
    expect(ocrSwapRebirth.parsed.modal).toMatchObject({
      kind: 'rebirth_modal',
      targetRank: 12,
      cycleId: 'RBC1',
    });
  });

  it('isolates white and neon-green HUD pixels from low-contrast sand/walls and merges partial HUD passes', () => {
    const rgba = new Uint8Array([
      220, 180, 110, 255, // tan sand -> 0
      240, 110, 30, 255,  // orange wall -> 0
      250, 250, 250, 255, // white HUD text -> >= 240
      60, 235, 80, 255,   // neon green RB text -> >= 240
    ]);
    const iso = isolateHudTextRgba(rgba);
    expect(iso[0]).toBe(0);
    expect(iso[4]).toBe(0);
    expect(iso[8]).toBeGreaterThanOrEqual(240);
    expect(iso[12]).toBeGreaterThanOrEqual(240);

    // Purple-channel isolator pulls dark-purple SCOURGE text out of bright-pink Mythic / orange Legendary headers
    const purpleSample = new Uint8Array([
      250, 40, 140, 255, // hot-pink Mythic background -> low
      250, 140, 20, 255, // bright-orange Legendary background -> low
      110, 40, 220, 255, // purple SCOURGE text -> high (255)
    ]);
    const purpleIso = isolatePurpleTierRgba(purpleSample);
    expect(purpleIso[0]).toBeLessThan(30);
    expect(purpleIso[4]).toBeLessThan(30);
    expect(purpleIso[8]).toBeGreaterThanOrEqual(240);

    const merged = mergeHudUpdates(
      {
        creditsText: '543.25T',
        upgradeChipsText: '16.09K',
        companions: ['B2EMO'],
      },
      {
        creditsText: '543.20T',
        novaCrystalsText: '453',
        kyberCrystalsText: '46',
        rebirthLevel: 40,
        companions: ['CYCLENS', 'B2EMO'],
      }
    );
    expect(merged).toEqual({
      creditsText: '543.25T',
      upgradeChipsText: '16.09K',
      novaCrystalsText: '453',
      kyberCrystalsText: '46',
      rebirthLevel: 40,
      companions: ['B2EMO', 'CYCLENS'],
    });

    const bottomNoiseCases: Array<{ bot: string; rb: number; ky: string }> = [
      { bot: '340646', rb: 40, ky: '46' },
      { bot: '540646', rb: 40, ky: '46' },
      { bot: '25 48 2.56K', rb: 25, ky: '48' },
      { bot: 'C 40 46 2.56K', rb: 40, ky: '46' },
      { bot: '0 20 20', rb: 20, ky: '20' },
      { bot: '0 25 48 2.56K', rb: 25, ky: '48' },
      { bot: 'C9 018', rb: 9, ky: '18' },
    ];
    for (const c of bottomNoiseCases) {
      const hud = parseHudCropFromTextBoxes(
        [
          box(30, 80, 420, 115, '543.25T 16.09K 453'),
          box(180, 125, 430, 155, c.bot),
        ],
        840,
        280
      );
      expect(hud.rebirthLevel, `bot="${c.bot}" rb`).toBe(c.rb);
      expect(hud.kyberCrystalsText, `bot="${c.bot}" ky`).toBe(c.ky);
    }

    // Separated 3-box bottom row (RB | Kyber | Syndicate Tokens, e.g. 25 | 48 | 2.56K)
    // must assign 48 to Kyber and ignore 2.56K Syndicate Tokens!
    const syndicateSepHud = parseHudCropFromTextBoxes(
      [
        box(28, 100, 170, 144, '15.26T'),
        box(190, 102, 270, 120, '74.02K'),
        box(290, 102, 355, 120, '895'),
        box(190, 126, 230, 144, '25'),
        box(260, 126, 305, 144, '48'),
        box(335, 126, 415, 144, '2.56K'),
      ],
      512,
      220
    );
    expect(syndicateSepHud.rebirthLevel).toBe(25);
    expect(syndicateSepHud.kyberCrystalsText).toBe('48');
  });

  it('detects center-screen modal luma jump and stabilizes perceptual hash when static', () => {
    const frameA = new Uint8ClampedArray(PROBE_W * PROBE_H * 4);
    const frameB = new Uint8ClampedArray(PROBE_W * PROBE_H * 4);
    for (let i = 0; i < frameA.length; i += 4) {
      frameA[i] = 30;
      frameA[i + 1] = 30;
      frameA[i + 2] = 30;
      frameA[i + 3] = 255;
      frameB[i] = 180;
      frameB[i + 1] = 180;
      frameB[i + 2] = 180;
      frameB[i + 3] = 255;
    }

    const gA = new Uint8Array(CENTER_GRID_LEN);
    const gB = new Uint8Array(CENTER_GRID_LEN);
    const gB2 = new Uint8Array(CENTER_GRID_LEN);
    sampleCenterLumaGrid(frameA, gA);
    sampleCenterLumaGrid(frameB, gB);
    sampleCenterLumaGrid(frameB, gB2);

    expect(computeGridMeanAbsDiff(gA, gB)).toBeGreaterThan(100);
    expect(computeGridMeanAbsDiff(gB, gB2)).toBe(0);
    expect(computeGridHash(gA)).not.toBe(computeGridHash(gB));
    expect(computeGridHash(gB)).toBe(computeGridHash(gB2));

    const hA = new Uint8Array(HUD_GRID_LEN);
    const hB = new Uint8Array(HUD_GRID_LEN);
    sampleHudLumaGrid(frameA, hA);
    sampleHudLumaGrid(frameB, hB);
    expect(computeGridHash(hA)).not.toBe(computeGridHash(hB));
  });

  it('starts fresh Electron desktop empty and strips legacy auto-seeded demo droids while keeping real OCR droids', () => {
    const desktopInitial = createInitialState(true);
    expect(desktopInitial.inventory.length).toBe(0);
    expect(Object.keys(desktopInitial.droidex).length).toBe(0);
    expect(desktopInitial.currentRebirth).toBe(0);
    expect(desktopInitial.telemetry.creditsText).toBe('—');

    const webPreviewInitial = createInitialState(false);
    expect(webPreviewInitial.inventory.length).toBe(0);
    expect(Object.keys(webPreviewInitial.droidex).length).toBe(0);

    const realDroid = {
      uid: 'real-1',
      droidId: 'MOUSE',
      variant: 'GOLD' as const,
      location: 'work' as const,
      addedAt: 1000,
      updatedAt: 1000,
      source: 'ocr-card' as const,
    };
    const migrated = stripLegacyDemoSeedOnDesktop(
      {
        scannerPresetVersion: 7,
        inventory: [...createDemoBaseInventory(), realDroid],
        currentRebirth: 5,
        telemetry: {
          creditsText: '2.4M',
          upgradeChipsText: '120',
          kyberCrystalsText: '3',
          novaCrystalsText: '10',
          rebirthLevel: 5,
          workSlotsUsed: 5,
          workSlotsMax: 10,
          loungeSlotsUsed: 0,
          loungeSlotsMax: 5,
          companions: [],
          lastUpdatedAt: 1000,
        },
      },
      true
    );
    expect(migrated.inventory?.length).toBe(1);
    expect(migrated.inventory?.[0].uid).toBe('real-1');
    expect(migrated.telemetry?.creditsText).toBe('2.4M');
  });

  it('rejects 3D world SUPER REBIRTH pedestals, Workshop menus, and unanchored HUD hotbar noise while catching spaceless SELLDROID?', () => {
    const mkBox = (text: string, x0: number, y0: number, x1: number, y1: number): OcrTextBox => ({
      text,
      mean: 0.94,
      box: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
    });

    // 1. Walking past the 3D SUPER REBIRTH base sign (with player level 244 visible) -> must stay 'hud'
    const baseSign = parseTextFirstFrame(
      [
        mkBox('SUPER REBIRTH', 410, 210, 560, 245),
        mkBox('244', 90, 490, 125, 515),
      ],
      960,
      540
    );
    expect(baseSign.screenKind).toBe('hud');
    expect(baseSign.parsed.modal).toBeNull();

    // 2. Workshop / Core Upgrades menu (with misspelled ":COREUPGRADES" + "FUSION SPEED" + "CLOSE INCLUDEDIN") -> must stay 'hud'
    const workshopMenu = parseTextFirstFrame(
      [
        mkBox('WORKSHOP', 120, 70, 280, 110),
        mkBox(':COREUPGRADES', 140, 130, 310, 160),
        mkBox('FEATURED FUSION SPEED TRAIT AUTO REROLLER', 350, 180, 780, 215),
        mkBox('ICONIC DROIDS BLUEPRINT VENDOR UPGRADE CHIP STATION', 180, 260, 760, 295),
        mkBox('CLOSE INCLUDEDIN', 580, 430, 760, 465),
      ],
      960,
      540
    );
    expect(workshopMenu.screenKind).toBe('hud');
    expect(workshopMenu.parsed.modal).toBeNull();

    // 3. Spaceless "SELLDROID?" -> must hit 'sell_modal', never 'droid_card'
    const spacelessSell = parseTextFirstFrame(
      [
        mkBox('SELLDROID?', 360, 160, 590, 205),
        mkBox('CLOSE', 240, 360, 390, 405),
        mkBox('SELL', 520, 360, 680, 405),
      ],
      960,
      540
    );
    expect(spacelessSell.screenKind).toBe('sell_modal');
    expect(spacelessSell.parsed.modal?.kind).toBe('sell_modal');

    // 4. HUD crop containing only weapon hotbar / pickaxe / username OCR noise ("8lot 1 8lo4 2", "1 AKE", "NRAZV_SOUNLZ2", lone "5")
    const noisyHud = parseHudCropFromTextBoxes(
      [
        mkBox('30.1x AKE', 40, 20, 180, 50),
        mkBox('8lot 1 8lo4 2', 60, 70, 260, 100),
        mkBox('NRAZV_SOUNLZ2', 50, 120, 280, 150),
        mkBox('5', 420, 90, 445, 115),
      ],
      840,
      220
    );
    expect(noisyHud.creditsText).toBeUndefined();
    expect(noisyHud.kyberCrystalsText).toBeUndefined();
    expect(noisyHud.novaCrystalsText).toBeUndefined();

    // 5. Xbox / 62% HUD scale glued button token ("R7 ASWAP 2/2", "PURPLE KYBER LEGENDARY")
    const xboxR7 = parseTextFirstFrame(
      [
        mkBox('RT WORK 15/27', 580, 120, 740, 150),
        mkBox('R7 ASWAP 2/2', 140, 185, 740, 220),
        mkBox('PURPLE KYBER LEGENDARY', 140, 230, 380, 255),
        mkBox('896.00K/s Astromech', 140, 320, 360, 345),
        mkBox('SELL', 580, 410, 740, 445),
        mkBox('0 CLOSE', 580, 465, 740, 495),
      ],
      960,
      540
    );
    expect(xboxR7.screenKind).toBe('droid_card');
    expect(xboxR7.parsed.modal).toMatchObject({
      kind: 'droid_card',
      droidId: 'R7',
      variant: 'KYBER',
      kyberColor: 'PURPLE',
      rarity: 'LEGENDARY',
    });
  });

  it('parses SCOURGEDEX 7x3 grid, SELECT DROID 5x2 grid, HAND IN DROID?, and ignores Syndicate REPUTATION screen', () => {
    // 1. SCOURGEDEX screen (Page 1/5, 36/101 submitted, 21 cells including wrapped "EXPLORER BDX")
    const scourgeBuilt = parseTextFirstFrame(
      [
        box(22, 32, 94, 62, '36/101'),
        box(28, 56, 606, 78, 'SDBMITED SCOURGEDEX CLOSE'),
        box(12, 169, 100, 184, 'ADD TO SCOURCEDEX'),
        box(35, 191, 79, 205, 'SUBMIT'),
        box(310, 287, 331, 295, '1/5'),
      ],
      640,
      360,
      {
        scourgedexCells: [
          { index: 0, label: 'MOUSE', submitted: true, purplePct: 25.0 },
          { index: 3, label: 'ION PROBE', submitted: false, purplePct: 0.0 },
          { index: 14, label: 'EXPLORER BDX', submitted: false, purplePct: 0.0 },
          { index: 17, label: 'B-U4D', submitted: true, purplePct: 36.1 },
        ],
      }
    );
    expect(scourgeBuilt.screenKind).toBe('scourgedex_modal');
    expect(scourgeBuilt.parsed.modal).toMatchObject({
      kind: 'scourgedex_modal',
      page: 1,
      totalPages: 5,
      submittedCount: 36,
      totalCount: 101,
    });
    if (scourgeBuilt.parsed.modal?.kind === 'scourgedex_modal') {
      expect(scourgeBuilt.parsed.modal.entries).toEqual([
        { droidId: 'MOUSE', submitted: true, purplePct: 25.0 },
        { droidId: 'ION PROBE', submitted: false, purplePct: 0.0 },
        { droidId: 'BDX EXPLORER', submitted: false, purplePct: 0.0 },
        { droidId: 'B-U4D', submitted: true, purplePct: 36.1 },
      ]);
    }

    // 2. Syndicate REPUTATION screen must stay 'hud' (never false-trigger Iconic or Select Droid)
    const repBuilt = parseTextFirstFrame(
      [
        box(311, 87, 542, 117, 'REPUTATION'),
        box(313, 185, 546, 199, 'Turn in Droid for the active contract?'),
        box(328, 254, 518, 271, 'SELECT DROID CLOSE'),
        box(116, 280, 296, 293, 'Unlock Boss B9 Iconic Droid at Level 40!'),
      ],
      640,
      360
    );
    expect(repBuilt.screenKind).toBe('hud');
    expect(repBuilt.parsed.modal).toBeNull();

    // 3. SELECT DROID modal (5x2 grid cards with exact variant + clickable rect)
    const selectBuilt = parseTextFirstFrame(
      [
        box(207, 18, 432, 45, 'SELECTDROID'),
        box(573, 344, 622, 358, 'CLOSE'),
      ],
      640,
      360,
      {
        selectDroidSlots: [
          { index: 0, lines: ['MO-TRAK', 'RAINBOWMYTHIC'], x0: 0.18, y0: 0.255, x1: 0.304, y1: 0.52 },
          { index: 7, lines: ['BB', 'BESKAR EP'], x0: 0.438, y0: 0.5, x1: 0.562, y1: 0.765 },
        ],
      }
    );
    expect(selectBuilt.screenKind).toBe('select_droid_modal');
    expect(selectBuilt.parsed.modal).toMatchObject({
      kind: 'select_droid_modal',
      cards: [
        { index: 0, droidId: 'MO-TRAK', variant: 'RAINBOW', x0: 0.18, y0: 0.255, x1: 0.304, y1: 0.52 },
        { index: 7, droidId: 'BB', variant: 'BESKAR', x0: 0.438, y0: 0.5, x1: 0.562, y1: 0.765 },
      ],
    });

    // 4. HAND IN DROID? confirmation modal
    const handInBuilt = parseTextFirstFrame(
      [
        box(186, 155, 455, 179, 'HANDINDROID?'),
        box(199, 187, 443, 201, 'Are you sure you want to hand in this droid to the'),
        box(212, 198, 431, 211, 'Syndicate. You will not be able to get it back.'),
        box(240, 232, 405, 246, 'CLOSE HAND IN'),
      ],
      640,
      360
    );
    expect(handInBuilt.screenKind).toBe('hand_in_modal');
    expect(handInBuilt.parsed.modal).toEqual({ kind: 'hand_in_modal' });
  });

  it('parses DROIDEX pages 2/6 and 6/6 with exact 115-slot mapping, tab fallback, and FUSION DROID ??? guard', () => {
    const p2Cells = Array.from({ length: 20 }, (_, i) => ({
      index: i,
      // Pretend slot 0 (WHL-EX) looked bright enough while hovered as blue fusion!
      owned: i === 0 ? true : i !== 6 && i !== 11 && i !== 19,
      lumaMax: i === 6 || i === 11 || i === 19 ? 78 : 235,
      brightPct: i === 6 || i === 11 || i === 19 ? 0 : 12.5,
      selected: i === 0,
    }));
    const p2Built = parseTextFirstFrame(
      [
        box(12, 16, 210, 48, 'DROIDEX'),
        box(12, 62, 100, 82, 'VARIANT'),
        box(112, 62, 225, 82, '82/115'), // OCR missed "DEFAULT" -> must use droidexActiveTab!
        box(205, 285, 240, 305, '2/6'),
        box(420, 290, 580, 315, 'FUSION DROID'),
        box(480, 320, 520, 340, '???'),
      ],
      640,
      360,
      { droidexCells: p2Cells, droidexActiveTab: 'BASE' }
    );
    expect(p2Built.screenKind).toBe('droidex_modal');
    expect(p2Built.parsed.modal?.kind).toBe('droidex_modal');
    if (p2Built.parsed.modal?.kind === 'droidex_modal') {
      expect(p2Built.parsed.modal.variant).toBe('BASE');
      expect(p2Built.parsed.modal.page).toBe(2);
      expect(p2Built.parsed.modal.totalPages).toBe(6);
      expect(p2Built.parsed.modal.collectedCount).toBe(82);
      expect(p2Built.parsed.modal.totalCount).toBe(115);
      // WHL-EX forced locked by FUSION DROID / ??? safety net!
      expect(p2Built.parsed.modal.entries[0]).toEqual({ droidId: 'WHL-EX', owned: false });
      expect(p2Built.parsed.modal.entries[1]).toEqual({ droidId: 'EG-58', owned: true });
      expect(p2Built.parsed.modal.entries[19]).toEqual({ droidId: 'N-UL', owned: false });
    }

    const p6Cells = Array.from({ length: 15 }, (_, i) => ({
      index: i,
      owned: i !== 0 && i !== 8 && i !== 12,
      lumaMax: i === 0 || i === 8 || i === 12 ? 78 : 240,
      brightPct: i === 0 || i === 8 || i === 12 ? 0 : 18.0,
    }));
    const p6Built = parseTextFirstFrame(
      [
        box(12, 16, 210, 48, 'DROIDEX'),
        box(112, 62, 240, 82, 'DEFAULT 82/115'),
        box(205, 285, 240, 305, '6/6'),
      ],
      640,
      360,
      { droidexCells: p6Cells }
    );
    expect(p6Built.parsed.modal?.kind).toBe('droidex_modal');
    if (p6Built.parsed.modal?.kind === 'droidex_modal') {
      expect(p6Built.parsed.modal.entries.map((e) => e.droidId)).toContain('B2EMO');
      expect(p6Built.parsed.modal.entries.map((e) => e.droidId)).toContain('BOSS B9');
      expect(p6Built.parsed.modal.entries.map((e) => e.droidId)).toContain('B1 MERCENARY');
      expect(p6Built.parsed.modal.entries.map((e) => e.droidId)).toContain('SCOURGE PRIME');
      expect(p6Built.parsed.modal.entries.find((e) => e.droidId === 'BOSS B9')?.owned).toBe(false);
      expect(p6Built.parsed.modal.entries.find((e) => e.droidId === 'B1 MERCENARY')?.owned).toBe(false);
      expect(p6Built.parsed.modal.entries.find((e) => e.droidId === 'SCOURGE PRIME')?.owned).toBe(true);
    }

    const kyberBuilt = parseTextFirstFrame(
      [
        box(12, 16, 210, 48, 'DROIDEX'),
        box(112, 62, 225, 82, 'KYBER 40/101'),
        box(205, 285, 240, 305, '1/6'),
      ],
      640,
      360,
      { droidexCells: p6Cells, droidexActiveTab: 'KYBER', droidexKyberFilter: 'GREEN' }
    );
    expect(kyberBuilt.parsed.modal?.kind).toBe('droidex_modal');
    if (kyberBuilt.parsed.modal?.kind === 'droidex_modal') {
      expect(kyberBuilt.parsed.modal.variant).toBe('KYBER');
      expect(kyberBuilt.parsed.modal.kyberFilter).toBe('GREEN');
    }
  });

  it('anchors RB 0 bottom rows with Kyber + Syndicate Tokens and blocks raw Kyber counts > 50 from becoming Rebirth levels', () => {
    // Direct parseHudRebirthToken rejects raw Kyber counts > 50 (such as 68, 85, 315)
    expect(parseHudRebirthToken('1')).toBe(1);
    expect(parseHudRebirthToken('50')).toBe(50);
    expect(parseHudRebirthToken('09')).toBe(9);
    expect(parseHudRebirthToken('0')).toBeNull();
    expect(parseHudRebirthToken('51')).toBeNull();
    expect(parseHudRebirthToken('68')).toBeNull();
    expect(parseHudRebirthToken('85')).toBeNull();
    expect(parseHudRebirthToken('315')).toBeNull();

    // Separated-box RB 0 (or missed RB OCR): Kyber (in middle column) + Syndicate Tokens (right column)
    const rb0SeparatedSmallKyber = parseHudCropFromTextBoxes(
      [
        box(28, 100, 170, 144, '15.26T'),
        box(190, 102, 270, 120, '74.02K'),
        box(290, 102, 355, 120, '895'),
        box(260, 126, 305, 144, '18'),
        box(335, 126, 415, 144, '2.56K'),
      ],
      512,
      220
    );
    expect(rb0SeparatedSmallKyber.rebirthLevel).toBeUndefined();
    expect(rb0SeparatedSmallKyber.kyberCrystalsText).toBe('18');

    // Separated-box RB 0 with Kyber > 50 shifted left + Syndicate Tokens never parses Kyber as RB
    for (const ky of ['68', '85', '315']) {
      const rb0Shifted = parseHudCropFromTextBoxes(
        [
          box(28, 100, 170, 144, '15.26T'),
          box(190, 102, 270, 120, '74.02K'),
          box(290, 102, 355, 120, '895'),
          box(190, 126, 235, 144, ky),
          box(290, 126, 365, 144, '2.56K'),
        ],
        512,
        220
      );
      expect(rb0Shifted.rebirthLevel, `ky=${ky} must not become RB`).toBeUndefined();
      expect(rb0Shifted.kyberCrystalsText, `ky=${ky} must stay Kyber`).toBe(ky);
    }

    // Merged top row with RB 0 bottom row starting in Kyber column (Kyber + Syndicate Tokens)
    const rb0MergedTop = parseHudCropFromTextBoxes(
      [
        box(30, 80, 420, 115, '10.85T 15.07K 2.02K'),
        box(300, 125, 345, 155, '24'),
        box(370, 125, 445, 155, '2.56K'),
      ],
      840,
      280
    );
    expect(rb0MergedTop.rebirthLevel).toBeUndefined();
    expect(rb0MergedTop.kyberCrystalsText).toBe('24');

    // Merged top row with merged bottom-row Kyber + Syndicate box starting in Kyber column
    const rb0MergedBot = parseHudCropFromTextBoxes(
      [
        box(30, 80, 420, 115, '10.85T 15.07K 2.02K'),
        box(300, 125, 445, 155, '48 2.56K'),
      ],
      840,
      280
    );
    expect(rb0MergedBot.rebirthLevel).toBeUndefined();
    expect(rb0MergedBot.kyberCrystalsText).toBe('48');
  });

  it('matches Qi Credits and Qi/s income with shared multi-character suffix regex and rejects stray Q/A endings', () => {
    expect(HUD_METRIC_SUFFIX_RE.test('12.50Qi')).toBe(true);
    expect(HUD_METRIC_SUFFIX_RE.test('4.20Qa')).toBe(true);
    expect(HUD_METRIC_SUFFIX_RE.test('99.1T')).toBe(true);
    expect(HUD_METRIC_SUFFIX_RE.test('12.5Q')).toBe(false);
    expect(HUD_METRIC_SUFFIX_RE.test('12.5A')).toBe(false);

    // scoreHudCompleteness awards the +2 suffix bonus to Qi/Qa/T/B/M/K, not stray Q/A
    expect(scoreHudCompleteness({ creditsText: '12.50Qi', companions: [] })).toBe(4);
    expect(scoreHudCompleteness({ creditsText: '12.50Qa', companions: [] })).toBe(4);
    expect(scoreHudCompleteness({ creditsText: '12.50Q', companions: [] })).toBe(2);
    expect(scoreHudCompleteness({ creditsText: '12.50A', companions: [] })).toBe(2);

    // Merged top row starting with Qi Credits
    const qiMerged = parseHudCropFromTextBoxes(
      [
        box(30, 80, 420, 115, '4.82Qi 15.07K 2.02K'),
        box(180, 125, 360, 155, '40 46'),
      ],
      840,
      280
    );
    expect(qiMerged.creditsText).toBe('4.82Qi');
    expect(qiMerged.upgradeChipsText).toBe('15.07K');
    expect(qiMerged.novaCrystalsText).toBe('2.02K');
    expect(qiMerged.rebirthLevel).toBe(40);
    expect(qiMerged.kyberCrystalsText).toBe('46');

    // Droid card with Qi/s income line
    const qiCard = parseTextFirstFrame(
      [
        box(360, 42, 540, 68, 'X WORK 18/25'),
        box(80, 72, 260, 108, 'GONK'),
        box(80, 112, 230, 134, 'SCOURGE MYTHIC'),
        box(80, 150, 230, 174, '1.25Qi/s'),
        box(360, 158, 535, 184, 'LOUNGE 3/9'),
        box(360, 238, 445, 264, 'SELL'),
        box(360, 278, 535, 304, 'O CLOSE'),
      ],
      640,
      360
    );
    expect(qiCard.screenKind).toBe('droid_card');
    expect(qiCard.scan.rois?.droid_card_income).toContain('1.25Qi/s');
  });

  it('matches Rust isolate_hud_text_rgba byte-for-byte on green-channel and white-channel parity vectors', () => {
    const sample = new Uint8Array([
      220, 180, 110, 255, // tan sand -> 0
      240, 110, 30, 255,  // orange wall -> 0
      250, 250, 250, 255, // white HUD text -> 255
      60, 235, 80, 255,   // neon green RB text -> 255
      120, 175, 130, 255, // mid-tone green -> 139
      130, 165, 145, 255, // muted olive green -> 11
    ]);
    const iso = isolateHudTextRgba(sample);
    const vals = [0, 1, 2, 3, 4, 5].map((p) => iso[p * 4]);
    expect(vals).toEqual([0, 0, 255, 255, 139, 11]);
  });
});
