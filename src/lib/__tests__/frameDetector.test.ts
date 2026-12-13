import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  PROBE_H,
  PROBE_W,
  buildCalibratedTemplateFromRgbaBurst,
  detectScreenFromProbeRgba,
  matchCalibratedAnchorRgba,
  resolveRawInputToAction,
  type LiveInputContext,
} from '../frameDetector';

interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/**
 * Minimal zero-dependency PNG decoder (8-bit RGB / RGBA) for ground-truth pixel verification
 * against real Fortnite Droid Tycoon screenshots.
 */
function decodePng(filePath: string): DecodedPng {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error(`Not a valid PNG: ${filePath}`);
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idats: Buffer[] = [];

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: depth=${bitDepth}, type=${colorType}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  let inOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inOff++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const xByte = raw[inOff++];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[rowStart - stride + x] : 0;
      const c = y > 0 && x >= bpp ? recon[rowStart - stride + x - bpp] : 0;
      let val = xByte;
      if (filter === 1) val = (xByte + a) & 0xff;
      else if (filter === 2) val = (xByte + b) & 0xff;
      else if (filter === 3) val = (xByte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (xByte + paeth(a, b, c)) & 0xff;
      recon[rowStart + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += bpp, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = bpp === 4 ? recon[i + 3] : 255;
  }

  return { width, height, rgba };
}

/**
 * Places a real game screenshot centered onto a simulated monitor canvas (e.g., 2560x1440 or 1920x1080)
 * at a given HUD scale and downsamples to a 384x216 RGBA probe buffer (matching WGC canvas / GDI StretchBlt).
 */
function renderMonitorProbe(
  img: DecodedPng,
  monW: number,
  monH: number,
  hudScale: number,
  fillBg: [number, number, number] = [34, 48, 38]
): { probe: Uint8Array; trueCardRect: { x0: number; y0: number; x1: number; y1: number } } {
  // Ground-truth card pixel bounds inside the real 1785x1370 MOUSE screenshot:
  // x: 150..1662 (1512px), y: 128..1312 (1184px)
  const scaledW = Math.round(img.width * hudScale);
  const scaledH = Math.round(img.height * hudScale);
  const offX = Math.floor((monW - scaledW) / 2);
  const offY = Math.floor((monH - scaledH) / 2);

  const probe = new Uint8Array(PROBE_W * PROBE_H * 4);
  for (let py = 0; py < PROBE_H; py++) {
    const my = ((py + 0.5) * monH) / PROBE_H;
    const sy = Math.floor((my - offY) / hudScale);
    for (let px = 0; px < PROBE_W; px++) {
      const mx = ((px + 0.5) * monW) / PROBE_W;
      const sx = Math.floor((mx - offX) / hudScale);
      const outIdx = (py * PROBE_W + px) * 4;
      if (sx >= 0 && sx < img.width && sy >= 0 && sy < img.height) {
        const srcIdx = (sy * img.width + sx) * 4;
        probe[outIdx] = img.rgba[srcIdx];
        probe[outIdx + 1] = img.rgba[srcIdx + 1];
        probe[outIdx + 2] = img.rgba[srcIdx + 2];
        probe[outIdx + 3] = 255;
      } else {
        probe[outIdx] = fillBg[0];
        probe[outIdx + 1] = fillBg[1];
        probe[outIdx + 2] = fillBg[2];
        probe[outIdx + 3] = 255;
      }
    }
  }

  const trueCardRect = {
    x0: Math.max(0, (offX + 150 * hudScale) / monW),
    y0: Math.max(0, (offY + 128 * hudScale) / monH),
    x1: Math.min(1, (offX + 1662 * hudScale) / monW),
    y1: Math.min(1, (offY + 1312 * hudScale) / monH),
  };

  return { probe, trueCardRect };
}

function fillRectRgba(
  probe: Uint8Array,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number,
  r: number,
  g: number,
  b: number
): void {
  const x0 = Math.max(0, Math.floor(rx0 * PROBE_W));
  const y0 = Math.max(0, Math.floor(ry0 * PROBE_H));
  const x1 = Math.min(PROBE_W, Math.ceil(rx1 * PROBE_W));
  const y1 = Math.min(PROBE_H, Math.ceil(ry1 * PROBE_H));
  for (let y = y0; y < y1; y++) {
    const ro = y * PROBE_W * 4;
    for (let x = x0; x < x1; x++) {
      const i = ro + x * 4;
      probe[i] = r;
      probe[i + 1] = g;
      probe[i + 2] = b;
      probe[i + 3] = 255;
    }
  }
}

function buildSyntheticSellModalProbe(hoveredSell: boolean): Uint8Array {
  const probe = new Uint8Array(PROBE_W * PROBE_H * 4);
  // Darkened world backdrop
  fillRectRgba(probe, 0, 0, 1, 1, 18, 22, 26);
  // Teal-navy modal panel
  fillRectRgba(probe, 0.14, 0.28, 0.86, 0.84, 16, 48, 72);
  // Orange-gold "SELL DROID?" header & droid preview accent
  fillRectRgba(probe, 0.28, 0.34, 0.72, 0.44, 240, 148, 20);
  // Left gray CLOSE button
  fillRectRgba(probe, 0.19, 0.65, 0.44, 0.77, 142, 142, 144);
  // Right SELL button (standard gold OR bright hovered pale-yellow glow)
  if (hoveredSell) {
    fillRectRgba(probe, 0.50, 0.65, 0.77, 0.77, 245, 232, 200);
  } else {
    fillRectRgba(probe, 0.50, 0.65, 0.77, 0.77, 234, 178, 12);
  }
  return probe;
}

describe('frameDetector — real-screenshot ground truth & sell pipeline', () => {
  const realShotPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/_EF65C9BA-0417-4E28-98F3-7642034B17A4__aacab5b0.png'
  );
  const realShot = decodePng(realShotPath);

  it('detects the real MOUSE Droid Card snip with 6 aligned buttons and <1.5% bounds error', () => {
    const { probe, trueCardRect } = renderMonitorProbe(realShot, realShot.width, realShot.height, 1.0);
    const det = detectScreenFromProbeRgba(probe);

    expect(det.screenKind).toBe('droid_card');
    expect(det.alignedButtons).toBe(6);
    expect(Math.abs(det.cardRect.x0 - trueCardRect.x0)).toBeLessThan(0.015);
    expect(Math.abs(det.cardRect.y0 - trueCardRect.y0)).toBeLessThan(0.015);
    expect(Math.abs(det.cardRect.x1 - trueCardRect.x1)).toBeLessThan(0.015);
    expect(Math.abs(det.cardRect.y1 - trueCardRect.y1)).toBeLessThan(0.015);
    // SELL button is inside the right pane below 65% height, CLOSE is directly underneath
    expect(det.sellBtnRect.x0).toBeGreaterThan(0.5);
    expect(det.closeBtnRect.y0).toBeGreaterThan(det.sellBtnRect.y1);
  });

  it('detects the real Droid Card accurately at 2560x1440 (100% & 80% HUD scale) and 1920x1080', () => {
    const scenarios = [
      { label: '1440p @ 100%', w: 2560, h: 1440, scale: 1.0 },
      { label: '1440p @ 80%', w: 2560, h: 1440, scale: 0.8 },
      { label: '1080p @ 100%', w: 1920, h: 1080, scale: 0.75 },
    ];

    for (const sc of scenarios) {
      const { probe, trueCardRect } = renderMonitorProbe(realShot, sc.w, sc.h, sc.scale);
      const det = detectScreenFromProbeRgba(probe);

      expect(det.screenKind, sc.label).toBe('droid_card');
      expect(det.alignedButtons, sc.label).toBe(6);
      expect(Math.abs(det.cardRect.x0 - trueCardRect.x0), `${sc.label} x0`).toBeLessThan(0.02);
      expect(Math.abs(det.cardRect.y0 - trueCardRect.y0), `${sc.label} y0`).toBeLessThan(0.02);
      expect(Math.abs(det.cardRect.x1 - trueCardRect.x1), `${sc.label} x1`).toBeLessThan(0.02);
      expect(Math.abs(det.cardRect.y1 - trueCardRect.y1), `${sc.label} y1`).toBeLessThan(0.02);
    }
  });

  it('calibrates a temporal-variance masked template from 10 frames and matches across background changes', () => {
    // Generate 10 frames with the real Droid Card and wildly changing 3D background colors behind it
    const burst: Uint8Array[] = [];
    for (let f = 0; f < 10; f++) {
      const bg: [number, number, number] = [(f * 37) % 255, (f * 73) % 255, (f * 113) % 255];
      burst.push(renderMonitorProbe(realShot, 2560, 1440, 1.0, bg).probe);
    }

    const tpl = buildCalibratedTemplateFromRgbaBurst('droid_card', '2560x1440', burst);
    expect(tpl.activePixels).toBeGreaterThan(200);

    // Match against completely unseen bright red background
    const unseenCard = renderMonitorProbe(realShot, 2560, 1440, 1.0, [220, 40, 40]).probe;
    const matchScore = matchCalibratedAnchorRgba(unseenCard, tpl, 1.0);
    expect(matchScore).toBeGreaterThan(0.88);

    // Reject a SELL modal frame against the droid_card template
    const sellModal = buildSyntheticSellModalProbe(false);
    const mismatchScore = matchCalibratedAnchorRgba(sellModal, tpl, 1.0);
    expect(mismatchScore).toBeLessThan(tpl.threshold);
  });

  it('detects SELL DROID? confirmation modal in BOTH normal gold AND hovered pale-yellow states', () => {
    const normalSell = buildSyntheticSellModalProbe(false);
    const hoveredSell = buildSyntheticSellModalProbe(true);

    const detNormal = detectScreenFromProbeRgba(normalSell);
    const detHovered = detectScreenFromProbeRgba(hoveredSell);

    expect(detNormal.screenKind).toBe('sell_modal');
    expect(detHovered.screenKind).toBe('sell_modal');
    // Dynamic confirm button localization should encompass the right button (0.50..0.77, 0.65..0.77)
    expect(detHovered.sellConfirmRect.x0).toBeLessThanOrEqual(0.51);
    expect(detHovered.sellConfirmRect.x1).toBeGreaterThanOrEqual(0.76);
    expect(detHovered.sellConfirmRect.y0).toBeLessThanOrEqual(0.66);
    expect(detHovered.sellConfirmRect.y1).toBeGreaterThanOrEqual(0.76);
  });

  it('resolves hardware WH_MOUSE_LL / WH_KEYBOARD_LL events cleanly including paused 2.5s confirm clicks', () => {
    const { probe } = renderMonitorProbe(realShot, 2560, 1440, 1.0);
    const cardDet = detectScreenFromProbeRgba(probe);
    const monitorBounds = { x: 0, y: 0, w: 2560, h: 1440 };

    const cardCtx: LiveInputContext = {
      screenKind: 'droid_card',
      prevScreenKind: 'hud',
      lastCardSeenAtMs: 10_000,
      lastClickSellAtMs: 0,
      cardRect: cardDet.cardRect,
      sellBtnRect: cardDet.sellBtnRect,
      closeBtnRect: cardDet.closeBtnRect,
      sellConfirmRect: cardDet.sellConfirmRect,
      sellCloseRect: cardDet.sellCloseRect,
      monitorBounds,
    };

    // 1. Fast F key press while card is open -> click_sell
    const fAction = resolveRawInputToAction(
      { kind: 'key_f', x: 500, y: 500, ts: 10_050 },
      cardCtx
    );
    expect(fAction?.action).toBe('click_sell');
    expect(fAction?.source).toBe('hook_key_f');

    // 2. Direct mouse click in the exact center of the detected SELL button -> click_sell
    const sellCenterX = Math.round(((cardDet.sellBtnRect.x0 + cardDet.sellBtnRect.x1) / 2) * 2560);
    const sellCenterY = Math.round(((cardDet.sellBtnRect.y0 + cardDet.sellBtnRect.y1) / 2) * 1440);
    const clickSell = resolveRawInputToAction(
      { kind: 'lbutton_down', x: sellCenterX, y: sellCenterY, ts: 10_100 },
      cardCtx
    );
    expect(clickSell?.action).toBe('click_sell');
    expect(clickSell?.source).toBe('hook_mouse_sell');

    // 3. Even if sell_modal flickers to 'hud' AND the player pauses 2.5 seconds before clicking confirm SELL
    const pausedPostCardCtx: LiveInputContext = {
      ...cardCtx,
      screenKind: 'hud',
      prevScreenKind: 'droid_card',
      lastClickSellAtMs: 10_100,
    };
    const confirmX = Math.round(0.60 * 2560);
    const confirmY = Math.round(0.70 * 1440);
    const pausedConfirm = resolveRawInputToAction(
      { kind: 'lbutton_down', x: confirmX, y: confirmY, ts: 12_600 },
      pausedPostCardCtx
    );
    expect(pausedConfirm?.action).toBe('confirm_sell');
    expect(pausedConfirm?.source).toBe('hook_mouse_confirm');

    // 4. Clicking left CLOSE button on sell modal cancels the sell
    const cancelX = Math.round(0.30 * 2560);
    const cancelY = Math.round(0.70 * 1440);
    const cancelAction = resolveRawInputToAction(
      { kind: 'lbutton_down', x: cancelX, y: cancelY, ts: 12_600 },
      pausedPostCardCtx
    );
    expect(cancelAction?.action).toBe('cancel_sell');
    expect(cancelAction?.source).toBe('hook_mouse_cancel');

    // 5. Pressing ESC on sell modal cancels the sell
    const escCancel = resolveRawInputToAction(
      { kind: 'key_esc', x: 500, y: 500, ts: 11_000 },
      { ...pausedPostCardCtx, screenKind: 'sell_modal' }
    );
    expect(escCancel?.action).toBe('cancel_sell');
  });
});
