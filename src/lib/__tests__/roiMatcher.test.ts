import { describe, expect, it } from 'vitest';
import {
  PROBE_H,
  PROBE_W,
  buildMaskedTemplateFromBurst,
  getModalSafeRect,
  mapCardRelativeBox,
  matchMaskedTemplateNcc,
  normalizeScreenPoint,
} from '../roiMatcher';

function makeSyntheticFrame(seed: number, drawSellModal: boolean): Uint8Array {
  const buf = new Uint8Array(PROBE_W * PROBE_H * 3);
  // Deterministic PRNG for rapidly changing 3D background scenery behind the UI
  let s = seed >>> 0;
  for (let i = 0; i < buf.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    buf[i] = (s >>> 16) & 0xff;
  }

  if (drawSellModal) {
    const rowBytes = PROBE_W * 3;
    // Static orange SELL DROID? title bar (BGR: 20, 150, 245)
    for (let y = 90; y < 104; y++) {
      for (let x = 110; x < 240; x++) {
        const i = y * rowBytes + x * 3;
        buf[i] = 20;
        buf[i + 1] = 150;
        buf[i + 2] = 245;
      }
    }
    // Static gray CLOSE button (BGR: 165, 165, 165)
    for (let y = 144; y < 164; y++) {
      for (let x = 85; x < 155; x++) {
        const i = y * rowBytes + x * 3;
        buf[i] = 165;
        buf[i + 1] = 165;
        buf[i + 2] = 165;
      }
    }
    // Static yellow SELL confirm button (BGR: 18, 212, 248)
    for (let y = 144; y < 164; y++) {
      for (let x = 175; x < 260; x++) {
        const i = y * rowBytes + x * 3;
        buf[i] = 18;
        buf[i + 1] = 212;
        buf[i + 2] = 248;
      }
    }
  }
  return buf;
}

describe('roiMatcher', () => {
  it('normalizes 1440p, 1080p, and 3440x1440 ultrawide monitor coordinates identically', () => {
    const safe1440 = getModalSafeRect(2560, 1440);
    expect(safe1440).toEqual({ x: 0, y: 0, width: 2560, height: 1440 });

    const safe1080 = getModalSafeRect(1920, 1080);
    expect(safe1080).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });

    const safeUw = getModalSafeRect(3440, 1440);
    expect(safeUw.width).toBe(2560);
    expect(safeUw.x).toBe(440);
    expect(safeUw.y).toBe(0);

    // 16:10 and 4:3 displays -> vertically letterboxed to centered 16:9
    expect(getModalSafeRect(1920, 1200)).toEqual({ x: 0, y: 60, width: 1920, height: 1080 });
    expect(getModalSafeRect(2560, 1600)).toEqual({ x: 0, y: 80, width: 2560, height: 1440 });
    expect(getModalSafeRect(1600, 1200)).toEqual({ x: 0, y: 150, width: 1600, height: 900 });

    // Same relative SELL confirm click (58%, 74%) across 1440p, 1080p, and offset secondary 1440p monitor
    const pt1440 = normalizeScreenPoint(1485, 1066, { x: 0, y: 0, width: 2560, height: 1440 });
    const pt1080 = normalizeScreenPoint(1114, 799, { x: 0, y: 0, width: 1920, height: 1080 });
    const ptUw = normalizeScreenPoint(440 + 1485, 1066, { x: 0, y: 0, width: 3440, height: 1440 });

    expect(pt1440.nx).toBeCloseTo(0.58, 2);
    expect(pt1440.ny).toBeCloseTo(0.74, 2);
    expect(pt1080.nx).toBeCloseTo(0.58, 2);
    expect(pt1080.ny).toBeCloseTo(0.74, 2);
    expect(ptUw.nx).toBeCloseTo(0.58, 2);
    expect(ptUw.ny).toBeCloseTo(0.74, 2);
  });

  it('projects card-relative ROIs cleanly onto localized Droid Card bounds at any HUD scale', () => {
    const mouse1440Card = { x0: 0.14, y0: 0.09, x1: 0.73, y1: 0.94 };
    const sellBtn = mapCardRelativeBox(mouse1440Card, { rx: 0.44, ry: 0.62, rw: 0.53, rh: 0.20 });
    expect(sellBtn.x0).toBeCloseTo(0.3996, 3);
    expect(sellBtn.x1).toBeCloseTo(0.7123, 3);
    expect(sellBtn.y0).toBeCloseTo(0.617, 3);
    expect(sellBtn.y1).toBeCloseTo(0.787, 3);
  });

  it('masks out moving 3D background scenery and achieves >0.95 masked NCC on matching Sell Modal vs <0.30 on world frames', () => {
    const roi = { rx: 75, ry: 82, rw: 195, rh: 90 };
    // Build a 10-frame calibration burst where ONLY the Sell Modal UI stays static while 3D background randomizes every frame
    const burst = Array.from({ length: 10 }, (_, idx) => makeSyntheticFrame(1000 + idx * 777, true));
    const template = buildMaskedTemplateFromBurst(burst, roi, 24);

    // Ensure background pixels were stripped while static UI pixels remained active
    expect(template.activePixels).toBeGreaterThan(4000);
    expect(template.activePixels).toBeLessThan(roi.rw * roi.rh * 0.45);

    // Test against a brand-new Sell Modal frame with completely unseen random 3D background
    const unseenSellFrame = makeSyntheticFrame(999991, true);
    const hit = matchMaskedTemplateNcc(unseenSellFrame, template);
    expect(hit.score).toBeGreaterThan(0.95);
    expect(hit.bestScale).toBe(1.0);

    // Test against a normal gameplay HUD frame (no Sell Modal)
    const gameplayFrame = makeSyntheticFrame(424242, false);
    const miss = matchMaskedTemplateNcc(gameplayFrame, template);
    expect(miss.score).toBeLessThan(0.3);
  });
});
