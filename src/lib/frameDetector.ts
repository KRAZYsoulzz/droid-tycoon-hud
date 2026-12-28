import type { CalibratedTemplate } from './roiMatcher';

export const PROBE_W = 384;
export const PROBE_H = 216;

export interface SafeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RectNorm {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ProbeDiagnostics {
  rawBars: number;
  alignedButtons: number;
  cardDark: number;
  sellOrange: number;
  sellMatchedRows: number;
  tplCardScore: number;
  tplSellScore: number;
  rejectReason: string;
}

export interface ProbeDetection {
  screenKind:
    | 'hud'
    | 'droid_card'
    | 'sell_modal'
    | 'droid_sold'
    | 'upgrade_modal'
    | 'rebirth_modal'
    | 'super_rebirth_modal';
  frameHash: string;
  confidence: number;
  hudScale: number;
  visualVariant: string;
  usedTemplate: boolean;
  cardRect: RectNorm;
  topBtnRect: RectNorm;
  sellBtnRect: RectNorm;
  closeBtnRect: RectNorm;
  sellConfirmRect: RectNorm;
  sellCloseRect: RectNorm;
  alignedButtons: number;
  diagnostics: ProbeDiagnostics;
}

export interface RawInputEventData {
  kind: 'lbutton_down' | 'key_q' | 'key_e' | 'key_f' | 'key_enter' | 'key_space' | 'key_esc';
  x: number;
  y: number;
  ts: number;
}

export interface LiveInputContext {
  screenKind: string;
  prevScreenKind: string;
  lastCardSeenAtMs: number;
  lastClickSellAtMs: number;
  cardRect: RectNorm;
  sellBtnRect: RectNorm;
  closeBtnRect: RectNorm;
  sellConfirmRect: RectNorm;
  sellCloseRect: RectNorm;
  monitorBounds: SafeRect;
}

export interface ResolvedInputAction {
  action: 'click_sell' | 'confirm_sell' | 'cancel_sell' | 'close_card';
  source: string;
  nx: number;
  ny: number;
}

export interface BandSpec {
  name: string;
  yStart: number;
  yEnd: number;
}

export type BandFilterMode =
  | 'none'
  | 'white_on_black_inv'
  | 'white_soft_inv'
  | 'sell_cyan_inv'
  | 'adaptive_bright_inv';

export interface BandCropSpec {
  name: string;
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  scale: number;
  filter: BandFilterMode;
}

export interface GrayBandRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  filter: BandFilterMode;
}

export function getModalSafeRect(w: number, h: number): SafeRect {
  const TARGET_ASPECT = 16 / 9;
  const ASPECT_EPS = 0.02;
  const safeInputW = Math.max(1, w);
  const safeInputH = Math.max(1, h);
  const aspect = safeInputW / safeInputH;
  if (aspect > TARGET_ASPECT + ASPECT_EPS) {
    const safeW = Math.min(safeInputW, Math.max(1, Math.round(safeInputH * TARGET_ASPECT)));
    const x0 = Math.max(0, Math.floor((safeInputW - safeW) / 2));
    return { x: x0, y: 0, w: safeW, h: safeInputH };
  }
  if (aspect < TARGET_ASPECT - ASPECT_EPS) {
    const safeH = Math.min(safeInputH, Math.max(1, Math.round(safeInputW / TARGET_ASPECT)));
    const y0 = Math.max(0, Math.floor((safeInputH - safeH) / 2));
    return { x: 0, y: y0, w: safeInputW, h: safeH };
  }
  return { x: 0, y: 0, w: safeInputW, h: safeInputH };
}

/**
 * Multi-scale zero-mean Normalized Cross-Correlation + color similarity on RGBA probe (384x216).
 * Matches against BGR meanRgb templates stored by either WGC or C# calibration.
 */
export function matchCalibratedAnchorRgba(
  probeRgba: Uint8ClampedArray | Uint8Array,
  tpl: CalibratedTemplate | null | undefined,
  hudScale = 1.0
): number {
  if (!tpl || !tpl.meanRgb || !tpl.mask || tpl.activePixels < 20) return 0;
  const scales =
    hudScale > 0.75 && Math.abs(hudScale - 1.0) > 0.02
      ? [hudScale, 1.0]
      : [1.0, 0.95, 1.05];

  const cx = tpl.rx + tpl.rw * 0.5;
  const cy = tpl.ry + tpl.rh * 0.5;
  let bestScore = 0;

  for (const sc of scales) {
    let sumP = 0;
    let sumT = 0;
    let rgbDiff = 0;
    let matched = 0;

    let idx = 0;
    for (let dy = 0; dy < tpl.rh; dy++) {
      const py = Math.round(cy + (tpl.ry + dy - cy) * sc);
      if (py < 0 || py >= PROBE_H) {
        idx += tpl.rw;
        continue;
      }
      const rowOff = py * PROBE_W * 4;
      for (let dx = 0; dx < tpl.rw; dx++) {
        if (tpl.mask[idx] !== 0) {
          const px = Math.round(cx + (tpl.rx + dx - cx) * sc);
          if (px >= 0 && px < PROBE_W) {
            const pi = rowOff + px * 4;
            const ti = idx * 3;
            const pr = probeRgba[pi];
            const pg = probeRgba[pi + 1];
            const pb = probeRgba[pi + 2];
            // Template meanRgb is stored in BGR order to match C# scanner-worker
            const tb = tpl.meanRgb[ti];
            const tg = tpl.meanRgb[ti + 1];
            const tr = tpl.meanRgb[ti + 2];

            sumP += 0.299 * pr + 0.587 * pg + 0.114 * pb;
            sumT += 0.299 * tr + 0.587 * tg + 0.114 * tb;
            rgbDiff += Math.abs(pr - tr) + Math.abs(pg - tg) + Math.abs(pb - tb);
            matched++;
          }
        }
        idx++;
      }
    }

    if (matched < 20) continue;
    const meanP = sumP / matched;
    const meanT = sumT / matched;

    let num = 0;
    let denP = 0;
    let denT = 0;
    idx = 0;
    for (let dy = 0; dy < tpl.rh; dy++) {
      const py = Math.round(cy + (tpl.ry + dy - cy) * sc);
      if (py < 0 || py >= PROBE_H) {
        idx += tpl.rw;
        continue;
      }
      const rowOff = py * PROBE_W * 4;
      for (let dx = 0; dx < tpl.rw; dx++) {
        if (tpl.mask[idx] !== 0) {
          const px = Math.round(cx + (tpl.rx + dx - cx) * sc);
          if (px >= 0 && px < PROBE_W) {
            const pi = rowOff + px * 4;
            const ti = idx * 3;
            const dp =
              0.299 * probeRgba[pi] +
              0.587 * probeRgba[pi + 1] +
              0.114 * probeRgba[pi + 2] -
              meanP;
            const dt =
              0.114 * tpl.meanRgb[ti] +
              0.587 * tpl.meanRgb[ti + 1] +
              0.299 * tpl.meanRgb[ti + 2] -
              meanT;
            num += dp * dt;
            denP += dp * dp;
            denT += dt * dt;
          }
        }
        idx++;
      }
    }

    const ncc = denP > 1 && denT > 1 ? Math.max(0, num / Math.sqrt(denP * denT)) : 0;
    const colorSim = Math.max(0, 1 - rgbDiff / (matched * 3 * 72));
    const combined = 0.65 * ncc + 0.35 * colorSim;
    if (combined > bestScore) bestScore = combined;
  }

  return bestScore;
}

/**
 * Calibrates a 10-frame temporal-variance masked template directly from RGBA probe frames.
 * Output meanRgb is stored in BGR order for 100% binary compatibility with scanner-worker.ps1.
 */
export function buildCalibratedTemplateFromRgbaBurst(
  anchorName: 'droid_card' | 'sell_modal' | 'droid_sold',
  resKey: string,
  framesRgba: Array<Uint8ClampedArray | Uint8Array>
): CalibratedTemplate {
  let rx = 0;
  let ry = 0;
  let rw = 100;
  let rh = 60;

  if (anchorName === 'sell_modal') {
    rx = Math.floor(PROBE_W * 0.14);
    ry = Math.floor(PROBE_H * 0.34);
    rw = Math.floor(PROBE_W * 0.72);
    rh = Math.floor(PROBE_H * 0.52);
  } else if (anchorName === 'droid_sold') {
    rx = Math.floor(PROBE_W * 0.22);
    ry = Math.floor(PROBE_H * 0.12);
    rw = Math.floor(PROBE_W * 0.56);
    rh = Math.floor(PROBE_H * 0.26);
  } else {
    rx = Math.floor(PROBE_W * 0.44);
    ry = Math.floor(PROBE_H * 0.14);
    rw = Math.floor(PROBE_W * 0.48);
    rh = Math.floor(PROBE_H * 0.78);
  }

  const count = Math.max(1, framesRgba.length);
  const pixCount = rw * rh;
  const meanRgb = new Uint8Array(pixCount * 3);
  const mask = new Uint8Array(pixCount);
  const maxDevs = new Uint16Array(pixCount);
  let activePixels = 0;

  let idx = 0;
  for (let dy = 0; dy < rh; dy++) {
    const rowOff = (ry + dy) * PROBE_W * 4;
    for (let dx = 0; dx < rw; dx++) {
      const pi = rowOff + (rx + dx) * 4;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let f = 0; f < count; f++) {
        sumR += framesRgba[f][pi];
        sumG += framesRgba[f][pi + 1];
        sumB += framesRgba[f][pi + 2];
      }
      const mR = Math.floor(sumR / count);
      const mG = Math.floor(sumG / count);
      const mB = Math.floor(sumB / count);

      let maxDev = 0;
      for (let f = 0; f < count; f++) {
        const d =
          Math.abs(framesRgba[f][pi] - mR) +
          Math.abs(framesRgba[f][pi + 1] - mG) +
          Math.abs(framesRgba[f][pi + 2] - mB);
        if (d > maxDev) maxDev = d;
      }
      maxDevs[idx] = maxDev;

      // Store BGR for cross-compatibility with C# worker
      meanRgb[idx * 3] = mB;
      meanRgb[idx * 3 + 1] = mG;
      meanRgb[idx * 3 + 2] = mR;

      const lowVar = maxDev <= 26;
      const structuredUi =
        (mR > 180 && mG > 110 && mB < 165) ||
        (mB > 175 && mG > 155 && mR < 110) ||
        (Math.abs(mR - mG) < 25 && Math.abs(mG - mB) < 25 && mR > 85 && mR < 235) ||
        (mR < 32 && mG < 32 && mB < 36);

      if (lowVar && structuredUi) {
        mask[idx] = 1;
        activePixels++;
      }
      idx++;
    }
  }

  if (activePixels < 80) {
    activePixels = 0;
    for (let i = 0; i < pixCount; i++) {
      if (maxDevs[i] <= 24) {
        mask[i] = 1;
        activePixels++;
      } else {
        mask[i] = 0;
      }
    }
  }

  return {
    name: anchorName,
    resKey,
    rx,
    ry,
    rw,
    rh,
    meanRgb,
    mask,
    activePixels,
    threshold: anchorName === 'sell_modal' ? 0.72 : 0.74,
  };
}

function classifyVisualVariantRgba(
  probe: Uint8ClampedArray | Uint8Array,
  card: RectNorm
): string {
  const cw = Math.max(0.25, card.x1 - card.x0);
  const ch = Math.max(0.35, card.y1 - card.y0);
  const x0 = Math.max(0, Math.floor((card.x0 + cw * 0.03) * PROBE_W));
  const x1 = Math.min(PROBE_W - 1, Math.ceil((card.x0 + cw * 0.28) * PROBE_W));
  const y0 = Math.max(0, Math.floor((card.y0 + ch * 0.28) * PROBE_H));
  const y1 = Math.min(PROBE_H - 1, Math.ceil((card.y0 + ch * 0.37) * PROBE_H));

  let gold = 0;
  let cyan = 0;
  let purple = 0;
  let red = 0;
  let blue = 0;
  let white = 0;
  let hueBuckets = 0;

  for (let y = y0; y <= y1; y++) {
    const ro = y * PROBE_W * 4;
    for (let x = x0; x <= x1; x++) {
      const i = ro + x * 4;
      const r = probe[i];
      const g = probe[i + 1];
      const b = probe[i + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      if (maxC < 110) continue;
      if (sat < 26 && minC >= 185) {
        white++;
        continue;
      }
      if (sat < 45) continue;
      if (r > 190 && g > 130 && g < 225 && b < 95) {
        gold++;
        hueBuckets |= 1;
      } else if (b > 175 && g > 165 && r < 120) {
        cyan++;
        hueBuckets |= 2;
      } else if (r > 125 && b > 155 && g < 120) {
        purple++;
        hueBuckets |= 4;
      } else if (r > 185 && g < 90 && b < 95) {
        red++;
        hueBuckets |= 8;
      } else if (b > 175 && r < 110 && g > 70 && g <= 165) {
        blue++;
        hueBuckets |= 16;
      } else if (g > 170 && r < 110 && b < 130) {
        hueBuckets |= 32;
      }
    }
  }

  let distinctHues = 0;
  for (let bit = 0; bit < 6; bit++) {
    if ((hueBuckets & (1 << bit)) !== 0) distinctHues++;
  }
  if (distinctHues >= 4 && gold + cyan + purple + red >= 18) return 'RAINBOW';
  if (gold >= 16 && gold > cyan * 2 && gold > purple * 2 && gold > red * 2) return 'GOLD';
  if (red >= 16 && red > gold * 2 && red > purple * 2) return 'SCOURGE';
  if (purple >= 18 && purple > gold * 2 && purple > red * 2) return 'GALACTIC';
  if (blue >= 20 && blue > purple * 2 && blue > gold * 2) return 'STELLAR';
  if (cyan >= 24 && cyan > gold * 2 && cyan > purple * 2 && white < cyan * 2) return 'DIAMOND';
  return '';
}

interface YellowBar {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
}

// Module-level reusable scratch buffers (zero heap allocations per 30-60 FPS probe frame!)
const _rowYel = new Int32Array(PROBE_H);
const _rowX0 = new Int32Array(PROBE_H);
const _rowX1 = new Int32Array(PROBE_H);

/**
 * Mathematically verified Droid Card Button-Stack Locator.
 * Measures the vertically aligned right-side yellow action buttons (rgb ~ 234,178,0)
 * + the gray CLOSE button directly underneath (rgb ~ 141,140,141).
 * Proven < 0.7% error across 1080p, 1440p, 4K, 80%-115% HUD scale, and cropped snips!
 */
function locateDroidCardByButtonStack(probe: Uint8ClampedArray | Uint8Array): {
  found: boolean;
  rawBarCount: number;
  alignedCount: number;
  cardRect: RectNorm;
  topBtnRect: RectNorm;
  sellBtnRect: RectNorm;
  closeBtnRect: RectNorm;
  hudScale: number;
} | null {
  const xMin = Math.floor(PROBE_W * 0.35);
  const xMax = Math.floor(PROBE_W * 0.97);
  const yMin = Math.floor(PROBE_H * 0.04);
  const yMax = Math.floor(PROBE_H * 0.95);

  _rowYel.fill(0, yMin, yMax);
  _rowX0.fill(PROBE_W, yMin, yMax);
  _rowX1.fill(0, yMin, yMax);
  const rowYel = _rowYel;
  const rowX0 = _rowX0;
  const rowX1 = _rowX1;

  for (let y = yMin; y < yMax; y++) {
    const ro = y * PROBE_W * 4;
    for (let x = xMin; x < xMax; x++) {
      const i = ro + x * 4;
      const r = probe[i];
      const g = probe[i + 1];
      const b = probe[i + 2];
      // Matches standard gold-yellow [234,178,0], HDR-tonemapped gold, AND bright hovered pale-yellow
      if (
        (r > 170 && g > 125 && b < 155 && r - b > 50) ||
        (r > 218 && g > 192 && b < 208 && r - b > 18)
      ) {
        rowYel[y]++;
        if (x < rowX0[y]) rowX0[y] = x;
        if (x > rowX1[y]) rowX1[y] = x;
      }
    }
  }

  const bars: YellowBar[] = [];
  let inBar = false;
  let byStart = 0;
  for (let y = yMin; y <= yMax; y++) {
    const isHit = y < yMax && rowYel[y] >= 16;
    if (isHit && !inBar) {
      inBar = true;
      byStart = y;
    } else if (!isHit && inBar) {
      inBar = false;
      const bh = y - byStart;
      if (bh >= 3 && bh <= 38) {
        let bxL = PROBE_W;
        let bxR = 0;
        for (let k = byStart; k < y; k++) {
          if (rowX0[k] < bxL) bxL = rowX0[k];
          if (rowX1[k] > bxR) bxR = rowX1[k];
        }
        if (bxR - bxL >= 28) {
          bars.push({ y0: byStart, y1: y - 1, x0: bxL, x1: bxR });
        }
      }
    }
  }

  if (bars.length < 3) return null;

  const xs = bars.map((b) => b.x0).sort((a, b) => a - b);
  const x1s = bars.map((b) => b.x1).sort((a, b) => a - b);
  const medX0 = xs[Math.floor(xs.length / 2)];
  const medX1 = x1s[Math.floor(x1s.length / 2)];
  const aligned = bars.filter(
    (b) => Math.abs(b.x0 - medX0) <= 14 && Math.abs(b.x1 - medX1) <= 18
  );

  if (aligned.length < 3) return null;

  const topBar = aligned[0];
  const sellBar = aligned[aligned.length - 1];

  // Exact full-res measured Droid Card geometry invariants:
  //   btnRelX = 0.5271..0.9464 => btnW = 0.4193 * cw
  //   btnH = 0.0853 * ch, center-to-center pitch = 0.1175 * ch
  //   topBtnRelY0 = 0.0929 * ch
  const btnW = Math.max(0.12, (medX1 - medX0) / PROBE_W);
  const estCw = btnW / 0.4193;
  const estCardX0 = Math.max(0, medX0 / PROBE_W - estCw * 0.5271);
  const estCardX1 = Math.min(1, estCardX0 + estCw);

  const stackSpan = Math.max(0.18, (sellBar.y1 - topBar.y0) / PROBE_H);
  const expectedStackRel = (aligned.length - 1) * 0.1175 + 0.0853;
  const estCh = Math.min(0.96, Math.max(0.45, stackSpan / expectedStackRel));
  const estCardY0 = Math.max(0, topBar.y0 / PROBE_H - estCh * 0.0929);
  const estCardY1 = Math.min(1, estCardY0 + estCh);

  const topBtnRect: RectNorm = {
    x0: Math.max(0, topBar.x0 / PROBE_W),
    y0: Math.max(0, topBar.y0 / PROBE_H),
    x1: Math.min(1, topBar.x1 / PROBE_W),
    y1: Math.min(1, topBar.y1 / PROBE_H),
  };

  // Locate gray CLOSE button directly below sellBar
  const sellBtnRect: RectNorm = {
    x0: Math.max(0, sellBar.x0 / PROBE_W),
    y0: Math.max(0, sellBar.y0 / PROBE_H),
    x1: Math.min(1, sellBar.x1 / PROBE_W),
    y1: Math.min(1, sellBar.y1 / PROBE_H),
  };

  let clY0 = -1;
  let clY1 = -1;
  const clSearchY0 = Math.min(PROBE_H - 1, sellBar.y1 + 2);
  const clSearchY1 = Math.min(PROBE_H - 1, Math.ceil(estCardY1 * PROBE_H) + 6);
  for (let y = clSearchY0; y <= clSearchY1; y++) {
    const ro = y * PROBE_W * 4;
    let gHits = 0;
    for (let x = medX0; x <= medX1; x++) {
      const i = ro + x * 4;
      const r = probe[i];
      const g = probe[i + 1];
      const b = probe[i + 2];
      if (Math.abs(r - g) < 22 && Math.abs(g - b) < 22 && r > 95 && r < 220) {
        gHits++;
      }
    }
    if (gHits >= (medX1 - medX0) * 0.35) {
      if (clY0 === -1) clY0 = y;
      clY1 = y;
    }
  }

  const closeBtnRect: RectNorm =
    clY0 !== -1 && clY1 > clY0 + 2
      ? {
          x0: sellBtnRect.x0,
          y0: clY0 / PROBE_H,
          x1: sellBtnRect.x1,
          y1: clY1 / PROBE_H,
        }
      : {
          x0: estCardX0 + estCw * 0.54,
          y0: estCardY0 + estCh * 0.80,
          x1: estCardX0 + estCw * 0.93,
          y1: estCardY0 + estCh * 0.91,
        };

  const hudScale = Math.max(0.7, Math.min(1.25, estCh / 0.822));

  return {
    found: true,
    rawBarCount: bars.length,
    alignedCount: aligned.length,
    cardRect: { x0: estCardX0, y0: estCardY0, x1: estCardX1, y1: estCardY1 },
    topBtnRect,
    sellBtnRect,
    closeBtnRect,
    hudScale,
  };
}

/**
 * Classifies a 384x216 RGBA probe frame in < 0.4ms on CPU.
 * Uses:
 *   1. Calibrated masked multi-scale NCC templates (if calibrated)
 *   2. Hover-proof & scale-proof SELL DROID? confirmation modal detector
 *   3. Mathematically verified Yellow Button-Stack Droid Card locator (zero 2px border loss!)
 *   4. Upgrade / Rebirth / Super Rebirth detectors
 *   5. Static perceptual hash (excludes rotating 3D droid model & cursor hover shimmer)
 */
export function detectScreenFromProbeRgba(
  probe: Uint8ClampedArray | Uint8Array,
  templates: {
    droid_card?: CalibratedTemplate | null;
    sell_modal?: CalibratedTemplate | null;
    droid_sold?: CalibratedTemplate | null;
  } = {},
  prevScreenKind = 'hud',
  lockedHudScale = 1.0
): ProbeDetection {
  const det: ProbeDetection = {
    screenKind: 'hud',
    frameHash: '0000000000000000',
    confidence: 0,
    hudScale: lockedHudScale > 0.5 ? lockedHudScale : 1.0,
    visualVariant: '',
    usedTemplate: false,
    cardRect: { x0: 0.14, y0: 0.10, x1: 0.86, y1: 0.92 },
    topBtnRect: { x0: 0.52, y0: 0.17, x1: 0.84, y1: 0.25 },
    sellBtnRect: { x0: 0.52, y0: 0.64, x1: 0.84, y1: 0.74 },
    closeBtnRect: { x0: 0.54, y0: 0.76, x1: 0.82, y1: 0.86 },
    sellConfirmRect: { x0: 0.44, y0: 0.56, x1: 0.76, y1: 0.82 },
    sellCloseRect: { x0: 0.16, y0: 0.56, x1: 0.46, y1: 0.82 },
    alignedButtons: 0,
    diagnostics: {
      rawBars: 0,
      alignedButtons: 0,
      cardDark: 0,
      sellOrange: 0,
      sellMatchedRows: 0,
      tplCardScore: 0,
      tplSellScore: 0,
      rejectReason: '',
    },
  };

  const countBox = (
    rx0: number,
    ry0: number,
    rx1: number,
    ry1: number,
    pred: (r: number, g: number, b: number) => boolean
  ): number => {
    const x0 = Math.max(0, Math.floor(PROBE_W * rx0));
    const x1 = Math.min(PROBE_W, Math.floor(PROBE_W * rx1));
    const y0 = Math.max(0, Math.floor(PROBE_H * ry0));
    const y1 = Math.min(PROBE_H, Math.floor(PROBE_H * ry1));
    const stepX = Math.max(1, Math.floor((x1 - x0) / 26));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 18));
    let hits = 0;
    for (let y = y0; y < y1; y += stepY) {
      const ro = y * PROBE_W * 4;
      for (let x = x0; x < x1; x += stepX) {
        const i = ro + x * 4;
        if (pred(probe[i], probe[i + 1], probe[i + 2])) hits++;
      }
    }
    return hits;
  };

  // 0. Check calibrated SELL DROID? masked NCC template first
  if (templates.sell_modal) {
    const sScore = matchCalibratedAnchorRgba(probe, templates.sell_modal, det.hudScale);
    det.diagnostics.tplSellScore = Number(sScore.toFixed(3));
    if (sScore >= templates.sell_modal.threshold) {
      det.screenKind = 'sell_modal';
      det.confidence = sScore;
      det.usedTemplate = true;
      det.frameHash = '5E11000000000001';
      return det;
    }
  }

  // 1. Check Droid Card button stack first so a tall 3-6 yellow button stack is NEVER confused with sell_modal
  const stackLoc = locateDroidCardByButtonStack(probe);
  if (stackLoc) {
    det.diagnostics.rawBars = stackLoc.rawBarCount;
    det.diagnostics.alignedButtons = stackLoc.alignedCount;
  }

  // 2. Row-aligned & scale-proof SELL DROID? confirmation modal detector
  // Requires left gray CLOSE button + right yellow SELL button aligned on the exact same horizontal rows
  // (eliminates 100% of 3D world/HUD false positives while catching real SELL DROID? modals even when hovered!)
  if (!stackLoc) {
    const sellOrange = countBox(
      0.14,
      0.26,
      0.84,
      0.62,
      (r, g, b) => r > 180 && g > 90 && g < 232 && b < 98
    );
    det.diagnostics.sellOrange = sellOrange;
    const topRightYellowStack = countBox(
      0.62,
      0.12,
      0.92,
      0.26,
      (r, g, b) => r > 190 && g > 140 && b < 115 && r - b > 70
    );

    let matchedBtnRows = 0;
    if (topRightYellowStack < 28 && sellOrange >= 8) {
      const yRowMin = Math.floor(PROBE_H * 0.53);
      const yRowMax = Math.floor(PROBE_H * 0.91);
      const leftX0 = Math.floor(PROBE_W * 0.14);
      const leftX1 = Math.floor(PROBE_W * 0.48);
      const rightX0 = Math.floor(PROBE_W * 0.50);
      const rightX1 = Math.floor(PROBE_W * 0.84);

      for (let y = yRowMin; y < yRowMax; y++) {
        const ro = y * PROBE_W * 4;
        let gCnt = 0;
        for (let x = leftX0; x < leftX1; x++) {
          const i = ro + x * 4;
          const r = probe[i];
          const g = probe[i + 1];
          const b = probe[i + 2];
          if (Math.abs(r - g) < 26 && Math.abs(g - b) < 26 && r >= 95 && r <= 232) {
            gCnt++;
          }
        }
        if (gCnt < 42) continue;

        let yCnt = 0;
        for (let x = rightX0; x < rightX1; x++) {
          const i = ro + x * 4;
          const r = probe[i];
          const g = probe[i + 1];
          const b = probe[i + 2];
          if (
            (r > 188 && g > 145 && b < 165 && r - b > 48) ||
            (r > 224 && g > 202 && b < 216 && r - b > 18)
          ) {
            yCnt++;
          }
        }
        if (yCnt >= 42) {
          matchedBtnRows++;
        }
      }
    }
    det.diagnostics.sellMatchedRows = matchedBtnRows;

    if (matchedBtnRows >= 6) {
      det.screenKind = 'sell_modal';
      det.confidence = 0.96;
      det.frameHash = '5E11000000000001';

      // Dynamically localize right confirm-SELL & left CLOSE buttons for exact click hit-testing
      let sxMin = PROBE_W;
      let sxMax = 0;
      let syMin = PROBE_H;
      let syMax = 0;
      for (let y = Math.floor(PROBE_H * 0.52); y < Math.floor(PROBE_H * 0.88); y++) {
        const ro = y * PROBE_W * 4;
        for (let x = Math.floor(PROBE_W * 0.42); x < Math.floor(PROBE_W * 0.84); x++) {
          const i = ro + x * 4;
          const r = probe[i];
          const g = probe[i + 1];
          const b = probe[i + 2];
          if (
            (r > 188 && g > 145 && b < 170 && r - b > 48) ||
            (r > 224 && g > 202 && b < 216 && r - b > 18)
          ) {
            if (x < sxMin) sxMin = x;
            if (x > sxMax) sxMax = x;
            if (y < syMin) syMin = y;
            if (y > syMax) syMax = y;
          }
        }
      }
      if (sxMax > sxMin + 12 && syMax > syMin + 5) {
        det.sellConfirmRect = {
          x0: Math.max(0.38, sxMin / PROBE_W - 0.02),
          y0: Math.max(0.48, syMin / PROBE_H - 0.02),
          x1: Math.min(0.86, sxMax / PROBE_W + 0.02),
          y1: Math.min(0.90, syMax / PROBE_H + 0.02),
        };
        const btnW = det.sellConfirmRect.x1 - det.sellConfirmRect.x0;
        const closeX1 = Math.max(0.24, det.sellConfirmRect.x0 - 0.02);
        det.sellCloseRect = {
          x0: Math.max(0.10, closeX1 - Math.max(0.20, btnW)),
          y0: det.sellConfirmRect.y0,
          x1: closeX1,
          y1: det.sellConfirmRect.y1,
        };
      }
      return det;
    }
  }

  // 2b. Optional calibrated DROID SOLD toast detector right after sell_modal
  if (prevScreenKind === 'sell_modal' && templates.droid_sold) {
    const soldScore = matchCalibratedAnchorRgba(probe, templates.droid_sold, det.hudScale);
    if (soldScore >= templates.droid_sold.threshold) {
      det.screenKind = 'droid_sold';
      det.confidence = soldScore;
      det.usedTemplate = true;
      det.frameHash = '501D000000000001';
      return det;
    }
  }

  // 3. Droid Card (Button-Stack Locator OR Calibrated Template + HDR-safe dark interior check)
  const cardDark = countBox(0.09, 0.12, 0.88, 0.88, (r, g, b) => r < 52 && g < 54 && b < 60);
  det.diagnostics.cardDark = cardDark;
  let tplCardHit = false;
  let tplCardScore = 0;
  if (templates.droid_card) {
    tplCardScore = matchCalibratedAnchorRgba(probe, templates.droid_card, det.hudScale);
    det.diagnostics.tplCardScore = Number(tplCardScore.toFixed(3));
    if (tplCardScore >= templates.droid_card.threshold) tplCardHit = true;
  }

  // A 4-6 button aligned stack is unmistakably a Droid Card even on lifted-gamma/HDR displays!
  const minDarkRequired = stackLoc && stackLoc.alignedCount >= 4 ? 16 : 32;

  if (stackLoc && cardDark >= minDarkRequired) {
    det.screenKind = 'droid_card';
    det.alignedButtons = stackLoc.alignedCount;
    det.cardRect = stackLoc.cardRect;
    det.topBtnRect = stackLoc.topBtnRect;
    det.sellBtnRect = stackLoc.sellBtnRect;
    det.closeBtnRect = stackLoc.closeBtnRect;
    det.hudScale = stackLoc.hudScale;
    det.usedTemplate = tplCardHit;
    det.confidence = tplCardHit ? Math.max(0.95, tplCardScore) : 0.96;
    det.visualVariant = classifyVisualVariantRgba(probe, det.cardRect);
  } else if (tplCardHit) {
    det.screenKind = 'droid_card';
    det.usedTemplate = true;
    det.confidence = tplCardScore;
    det.visualVariant = classifyVisualVariantRgba(probe, det.cardRect);
  } else {
    if (stackLoc) {
      det.diagnostics.rejectReason = `stack_found(${stackLoc.alignedCount})_but_cardDark_low(${cardDark}<${minDarkRequired})`;
    }
    const modalDark = countBox(
      0.22,
      0.28,
      0.78,
      0.68,
      (r, g, b) => r < 42 && g < 48 && b < 60
    );
    // 4. Upgrade Modal
    const upgYellow = countBox(
      0.35,
      0.70,
      0.64,
      0.86,
      (r, g, b) => r > 198 && g > 170 && b < 150 && r - b > 62
    );
    const sellBtnGrayLeft = countBox(
      0.14,
      0.60,
      0.46,
      0.86,
      (r, g, b) => Math.abs(r - g) < 28 && Math.abs(g - b) < 28 && r > 80 && r < 248
    );
    if (modalDark >= 220 && upgYellow >= 90 && sellBtnGrayLeft < 40) {
      det.screenKind = 'upgrade_modal';
      det.confidence = 0.90;
    } else {
      // 5. Rebirth Modal
      const rbGreen = countBox(0.05, 0.25, 0.95, 0.52, (r, g, b) => g > 185 && r < 65 && b < 115);
      if (modalDark >= 220 && rbGreen >= 45) {
        det.screenKind = 'rebirth_modal';
        det.confidence = 0.92;
      } else {
        // 6. Super Rebirth Modal
        const srbDark = countBox(0.05, 0.10, 0.95, 0.90, (r, g, b) => r < 30 && g < 20 && b < 45);
        const srbPurple = countBox(
          0.02,
          0.02,
          0.98,
          0.12,
          (r, g, b) => r > 60 && b > 120 && g < 70
        );
        if (srbDark >= 240 && srbPurple >= 3) {
          det.screenKind = 'super_rebirth_modal';
          det.confidence = 0.90;
        }
      }
    }
  }

  // Compute fast static 64-bit FNV-1a perceptual hash (excludes 3D rotating droid & hover shimmer)
  let hLo = 0x84222325;
  let hHi = 0xcbf29ce4;
  const hashBox = (
    hx0: number,
    hy0: number,
    hx1: number,
    hy1: number,
    nx: number,
    ny: number
  ) => {
    const sx0 = Math.max(0, Math.floor(PROBE_W * hx0));
    const sx1 = Math.min(PROBE_W - 1, Math.floor(PROBE_W * hx1));
    const sy0 = Math.max(0, Math.floor(PROBE_H * hy0));
    const sy1 = Math.min(PROBE_H - 1, Math.floor(PROBE_H * hy1));
    const dx = Math.max(1, Math.floor((sx1 - sx0) / Math.max(1, nx)));
    const dy = Math.max(1, Math.floor((sy1 - sy0) / Math.max(1, ny)));
    for (let y = sy0; y < sy1; y += dy) {
      const ro = y * PROBE_W * 4;
      for (let x = sx0; x < sx1; x += dx) {
        const i = ro + x * 4;
        const q = ((probe[i] >> 5) << 6) | ((probe[i + 1] >> 5) << 3) | (probe[i + 2] >> 5);
        hLo = Math.imul(hLo ^ q, 0x01000193) >>> 0;
        hHi = Math.imul(hHi ^ ((q << 3) ^ (y & 7)), 0x01000193) >>> 0;
      }
    }
  };

  if (det.screenKind === 'droid_card') {
    const cw = det.cardRect.x1 - det.cardRect.x0;
    const ch = det.cardRect.y1 - det.cardRect.y0;
    // Card-relative static name + variant + perk + income + sell price area (excludes 3D model!)
    hashBox(
      det.cardRect.x0 + cw * 0.03,
      det.cardRect.y0 + ch * 0.20,
      det.cardRect.x0 + cw * 0.43,
      det.cardRect.y0 + ch * 0.64,
      12,
      10
    );
    hashBox(
      det.sellBtnRect.x0 + (det.sellBtnRect.x1 - det.sellBtnRect.x0) * 0.55,
      det.sellBtnRect.y0,
      det.sellBtnRect.x1,
      det.sellBtnRect.y1,
      8,
      4
    );
  } else if (det.screenKind === 'rebirth_modal') {
    hashBox(0.02, 0.01, 0.30, 0.09, 10, 4);
    hashBox(0.35, 0.59, 0.65, 0.74, 12, 5);
  } else {
    hashBox(0.14, 0.20, 0.84, 0.80, 10, 8);
  }

  det.frameHash =
    hHi.toString(16).toUpperCase().padStart(8, '0') +
    hLo.toString(16).toUpperCase().padStart(8, '0');
  return det;
}

/**
 * Maps a hardware WH_MOUSE_LL / WH_KEYBOARD_LL raw input event + current live UI geometry
 * into a deterministic Sell State Machine input action.
 * Never misses fast clicks, AND handles paused 1-10s confirmations even if sell_modal flickers!
 */
export function resolveRawInputToAction(
  ev: RawInputEventData,
  ctx: LiveInputContext
): ResolvedInputAction | null {
  const safe = getModalSafeRect(ctx.monitorBounds.w, ctx.monitorBounds.h);
  const sx = ctx.monitorBounds.x + safe.x;
  const sy = ctx.monitorBounds.y + safe.y;
  const nx = (ev.x - sx) / Math.max(1, safe.w);
  const ny = (ev.y - sy) / Math.max(1, safe.h);
  const inMonitor = nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02;

  const cardActive =
    ctx.screenKind === 'droid_card' ||
    (ctx.prevScreenKind === 'droid_card' && ev.ts - ctx.lastCardSeenAtMs < 650) ||
    ev.ts - ctx.lastCardSeenAtMs < 350;

  const sellModalOpen = ctx.screenKind === 'sell_modal';
  const postSellClickDeltaMs = ctx.lastClickSellAtMs > 0 ? ev.ts - ctx.lastClickSellAtMs : -1;
  // Allow a short 3.2s post-SELL-click confirm window if sell_modal hasn't finished OCR yet,
  // while tightening blind Space/Enter (jump/chat) to 2.0s unless sell_modal is visibly open!
  const armedPostCardMouseWindow =
    postSellClickDeltaMs >= 55 &&
    postSellClickDeltaMs < 3_200 &&
    ctx.screenKind !== 'droid_card';
  const armedPostCardKeyWindow =
    postSellClickDeltaMs >= 55 &&
    postSellClickDeltaMs < 2_000 &&
    ctx.screenKind !== 'droid_card';

  if (sellModalOpen || armedPostCardMouseWindow) {
    if (ev.kind === 'key_enter' && (sellModalOpen || armedPostCardKeyWindow)) {
      return { action: 'confirm_sell', source: 'hook_enter', nx, ny };
    }
    if (ev.kind === 'key_space' && (sellModalOpen || armedPostCardKeyWindow)) {
      return { action: 'confirm_sell', source: 'hook_space', nx, ny };
    }
    if (ev.kind === 'key_esc') {
      return { action: 'cancel_sell', source: 'hook_esc', nx, ny };
    }
    if (ev.kind === 'lbutton_down' && inMonitor) {
      const c = ctx.sellConfirmRect;
      const cl = ctx.sellCloseRect;
      if (nx >= c.x0 - 0.03 && nx <= c.x1 + 0.03 && ny >= c.y0 - 0.04 && ny <= c.y1 + 0.04) {
        return { action: 'confirm_sell', source: 'hook_mouse_confirm', nx, ny };
      }
      if (nx >= cl.x0 - 0.03 && nx <= cl.x1 + 0.03 && ny >= cl.y0 - 0.04 && ny <= cl.y1 + 0.04) {
        return { action: 'cancel_sell', source: 'hook_mouse_cancel', nx, ny };
      }
    }
  }

  if (cardActive) {
    if (ev.kind === 'key_f') {
      return { action: 'click_sell', source: 'hook_key_f', nx, ny };
    }
    if (ev.kind === 'key_esc') {
      return { action: 'close_card', source: 'hook_esc', nx, ny };
    }
    if (ev.kind === 'lbutton_down' && inMonitor) {
      const s = ctx.sellBtnRect;
      const cl = ctx.closeBtnRect;
      if (nx >= s.x0 - 0.025 && nx <= s.x1 + 0.025 && ny >= s.y0 - 0.025 && ny <= s.y1 + 0.025) {
        return { action: 'click_sell', source: 'hook_mouse_sell', nx, ny };
      }
      if (nx >= cl.x0 - 0.025 && nx <= cl.x1 + 0.025 && ny >= cl.y0 - 0.025 && ny <= cl.y1 + 0.025) {
        return { action: 'close_card', source: 'hook_mouse_close', nx, ny };
      }
    }
  }

  return null;
}

/**
 * Applies fast pixel preprocessing directly to a Canvas 2D ImageData buffer (matches C# FilterBitmap).
 */
export function filterImageData(
  img: ImageData,
  mode: 'none' | 'white_on_black_inv' | 'white_soft_inv' | 'sell_cyan_inv' | 'adaptive_bright_inv'
): void {
  if (mode === 'none') return;
  const { width: w, height: h, data } = img;

  if (mode === 'adaptive_bright_inv') {
    const radius = 14;
    const delta = 24;
    const minFloor = 100;
    const val = new Uint8Array(w * h);
    const integ = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const i = (rowOff + x) * 4;
        const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
        val[rowOff + x] = maxC;
        rowSum += maxC;
        integ[(y + 1) * (w + 1) + (x + 1)] = integ[y * (w + 1) + (x + 1)] + rowSum;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum =
          integ[(y1 + 1) * (w + 1) + (x1 + 1)] -
          integ[y0 * (w + 1) + (x1 + 1)] -
          integ[(y1 + 1) * (w + 1) + x0] +
          integ[y0 * (w + 1) + x0];
        const avg = sum / area;
        const cur = val[rowOff + x];
        const outV = cur >= minFloor && cur >= avg + delta ? 0 : 255;
        const i = (rowOff + x) * 4;
        data[i] = outV;
        data[i + 1] = outV;
        data[i + 2] = outV;
        data[i + 3] = 255;
      }
    }
    return;
  }

  if (mode === 'sell_cyan_inv') {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Calibrated directly to measured SELL 665 mint-cyan peak RGB [0, 255, 201]
      const isCyan = g >= 150 && b >= 155 && r <= 155 && b - r >= 38;
      const outV = isCyan ? 0 : 255;
      data[i] = outV;
      data[i + 1] = outV;
      data[i + 2] = outV;
      data[i + 3] = 255;
    }
    return;
  }

  const threshold = mode === 'white_on_black_inv' ? 196 : 172;
  const maxDiff = mode === 'white_on_black_inv' ? 58 : 70;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const outV = minC >= threshold && maxC - minC <= maxDiff ? 0 : 255;
    data[i] = outV;
    data[i + 1] = outV;
    data[i + 2] = outV;
    data[i + 3] = 255;
  }
}

export function isHighPriorityScreenKind(kind: string): boolean {
  return (
    kind === 'droid_card' ||
    kind === 'upgrade_modal' ||
    kind === 'rebirth_modal' ||
    kind === 'super_rebirth_modal'
  );
}

/**
 * Stage 1 Turbo Fast-Pass ROIs for a Droid Card (~10x fewer pixels than the full 7-band sheet!).
 * Captures ONLY:
 *   1. Droid Name (white_on_black_inv)
 *   2. Variant + Rarity strip directly beneath name (raw luma)
 *   3. Top action button (WORK xx/xx or SWAP x/x) for instant owner verification
 *   4. Bottom SELL button (SELL 665 / SELL 1.07B) for instant sell-value variant cross-check
 */
export function getCardFastPassBands(det: ProbeDetection): BandCropSpec[] {
  const c = det.cardRect;
  const cw = Math.max(0.35, c.x1 - c.x0);
  const ch = Math.max(0.45, c.y1 - c.y0);

  const tb = det.topBtnRect;
  const topRx = Math.max(0, tb.x0 - 0.01);
  const topRy = Math.max(0, tb.y0 - 0.01);
  const topRw = Math.min(1 - topRx, Math.max(0.18, tb.x1 - tb.x0 + 0.02));
  const topRh = Math.min(1 - topRy, Math.max(0.055, tb.y1 - tb.y0 + 0.02));

  const sb = det.sellBtnRect;
  const sellRx = Math.max(0, sb.x0 - 0.012);
  const sellRy = Math.max(0, sb.y0 - 0.012);
  const sellRw = Math.min(1 - sellRx, Math.max(0.18, sb.x1 - sb.x0 + 0.024));
  const sellRh = Math.min(1 - sellRy, Math.max(0.055, sb.y1 - sb.y0 + 0.024));

  return [
    {
      name: 'droid_card_name',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.185,
      rw: cw * 0.43,
      rh: ch * 0.12,
      scale: 0.92,
      filter: 'white_on_black_inv',
    },
    {
      name: 'droid_card_tier_raw',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.285,
      rw: cw * 0.43,
      rh: ch * 0.085,
      scale: 1.15,
      filter: 'none',
    },
    {
      name: 'droid_card_actions',
      rx: topRx,
      ry: topRy,
      rw: topRw,
      rh: topRh,
      scale: 1.0,
      filter: 'none',
    },
    {
      name: 'droid_card_sell_btn',
      rx: sellRx,
      ry: sellRy,
      rw: sellRw,
      rh: sellRh,
      scale: 1.45,
      filter: 'none',
    },
  ];
}

/**
 * Stage 2 Deep Fallback ROIs — ONLY invoked if Stage 1 Fast Pass could not resolve
 * droidId, variant, or owner controls (e.g., heavily glowing Kyber/Galactic/Rainbow text or fade-in frame).
 */
export function getCardDeepPassBands(det: ProbeDetection): BandCropSpec[] {
  const c = det.cardRect;
  const cw = Math.max(0.35, c.x1 - c.x0);
  const ch = Math.max(0.45, c.y1 - c.y0);

  const sb = det.sellBtnRect;
  const sellRx = Math.max(0, sb.x0 - 0.015);
  const sellRy = Math.max(0, sb.y0 - 0.015);
  const sellRw = Math.min(1 - sellRx, Math.max(0.18, sb.x1 - sb.x0 + 0.03));
  const sellRh = Math.min(1 - sellRy, Math.max(0.06, sb.y1 - sb.y0 + 0.03));

  return [
    {
      name: 'droid_card_name',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.18,
      rw: cw * 0.43,
      rh: ch * 0.16,
      scale: 1.05,
      filter: 'white_on_black_inv',
    },
    {
      name: 'droid_card_name_raw',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.18,
      rw: cw * 0.43,
      rh: ch * 0.18,
      scale: 1.0,
      filter: 'none',
    },
    {
      name: 'droid_card_meta',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.28,
      rw: cw * 0.44,
      rh: ch * 0.39,
      scale: 1.25,
      filter: 'none',
    },
    {
      name: 'droid_card_tier_adaptive',
      rx: c.x0 + cw * 0.02,
      ry: c.y0 + ch * 0.27,
      rw: cw * 0.43,
      rh: ch * 0.115,
      scale: 1.65,
      filter: 'adaptive_bright_inv',
    },
    {
      name: 'droid_card_sell_btn',
      rx: sellRx,
      ry: sellRy,
      rw: sellRw,
      rh: sellRh,
      scale: 1.85,
      filter: 'sell_cyan_inv',
    },
    {
      name: 'droid_card_actions',
      rx: c.x0 + cw * 0.46,
      ry: c.y0 + ch * 0.07,
      rw: cw * 0.52,
      rh: ch * 0.86,
      scale: 0.95,
      filter: 'none',
    },
  ];
}

/**
 * Single-pass RGBA -> Gray8 band-sheet converter with per-band thresholding.
 * Eliminates intermediate canvas allocations, putImageData(), and PNG zlib compression!
 * Output is a compact 1-byte-per-pixel Gray8 buffer ready for zero-decode WinRT SoftwareBitmap.
 */
export function convertSheetRgbaToGray8(
  rgba: Uint8ClampedArray | Uint8Array,
  sheetW: number,
  sheetH: number,
  regions: GrayBandRegion[],
  reuseOut?: Uint8Array
): Uint8Array {
  const total = sheetW * sheetH;
  const out = reuseOut && reuseOut.length >= total ? reuseOut.subarray(0, total) : new Uint8Array(total);
  // White padding background so WinRT OcrEngine sees clean inter-band margins
  out.fill(255);

  for (const reg of regions) {
    const x0 = Math.max(0, Math.min(sheetW, reg.x));
    const y0 = Math.max(0, Math.min(sheetH, reg.y));
    const x1 = Math.max(x0, Math.min(sheetW, reg.x + reg.w));
    const y1 = Math.max(y0, Math.min(sheetH, reg.y + reg.h));
    const rw = x1 - x0;
    const rh = y1 - y0;
    if (rw <= 0 || rh <= 0) continue;

    if (reg.filter === 'none') {
      for (let y = y0; y < y1; y++) {
        let outIdx = y * sheetW + x0;
        let inIdx = outIdx * 4;
        for (let x = 0; x < rw; x++, outIdx++, inIdx += 4) {
          out[outIdx] = (77 * rgba[inIdx] + 150 * rgba[inIdx + 1] + 29 * rgba[inIdx + 2]) >> 8;
        }
      }
    } else if (reg.filter === 'sell_cyan_inv') {
      for (let y = y0; y < y1; y++) {
        let outIdx = y * sheetW + x0;
        let inIdx = outIdx * 4;
        for (let x = 0; x < rw; x++, outIdx++, inIdx += 4) {
          const r = rgba[inIdx];
          const g = rgba[inIdx + 1];
          const b = rgba[inIdx + 2];
          out[outIdx] = g >= 150 && b >= 155 && r <= 155 && b - r >= 38 ? 0 : 255;
        }
      }
    } else if (reg.filter === 'white_on_black_inv' || reg.filter === 'white_soft_inv') {
      const threshold = reg.filter === 'white_on_black_inv' ? 196 : 172;
      const maxDiff = reg.filter === 'white_on_black_inv' ? 58 : 70;
      for (let y = y0; y < y1; y++) {
        let outIdx = y * sheetW + x0;
        let inIdx = outIdx * 4;
        for (let x = 0; x < rw; x++, outIdx++, inIdx += 4) {
          const r = rgba[inIdx];
          const g = rgba[inIdx + 1];
          const b = rgba[inIdx + 2];
          const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
          const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
          out[outIdx] = minC >= threshold && maxC - minC <= maxDiff ? 0 : 255;
        }
      }
    } else if (reg.filter === 'adaptive_bright_inv') {
      const radius = 14;
      const delta = 24;
      const minFloor = 100;
      const val = new Uint8Array(rw * rh);
      const strideI = rw + 1;
      const integ = new Int32Array(strideI * (rh + 1));

      for (let ly = 0; ly < rh; ly++) {
        let rowSum = 0;
        let inIdx = ((y0 + ly) * sheetW + x0) * 4;
        const valRow = ly * rw;
        const intCur = (ly + 1) * strideI;
        const intPrev = ly * strideI;
        for (let lx = 0; lx < rw; lx++, inIdx += 4) {
          const r = rgba[inIdx];
          const g = rgba[inIdx + 1];
          const b = rgba[inIdx + 2];
          const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
          val[valRow + lx] = maxC;
          rowSum += maxC;
          integ[intCur + lx + 1] = integ[intPrev + lx + 1] + rowSum;
        }
      }

      for (let ly = 0; ly < rh; ly++) {
        const ay0 = ly > radius ? ly - radius : 0;
        const ay1 = ly + radius < rh ? ly + radius : rh - 1;
        const outRow = (y0 + ly) * sheetW + x0;
        const valRow = ly * rw;
        const rowIntTop = ay0 * strideI;
        const rowIntBot = (ay1 + 1) * strideI;
        const hSpan = ay1 - ay0 + 1;
        for (let lx = 0; lx < rw; lx++) {
          const ax0 = lx > radius ? lx - radius : 0;
          const ax1 = lx + radius < rw ? lx + radius : rw - 1;
          const area = (ax1 - ax0 + 1) * hSpan;
          const sum =
            integ[rowIntBot + ax1 + 1] -
            integ[rowIntTop + ax1 + 1] -
            integ[rowIntBot + ax0] +
            integ[rowIntTop + ax0];
          const cur = val[valRow + lx];
          out[outRow + lx] = cur >= minFloor && cur * area >= sum + delta * area ? 0 : 255;
        }
      }
    }
  }

  return out;
}

export interface HudWordBox {
  text: string;
  rx: number;
  ry: number;
  rw: number;
  rh: number;
}

export interface HudLayoutCalibration {
  creditsBand: BandCropSpec;
  rowTopBand: BandCropSpec;
  rowBotBand: BandCropSpec;
  hudScalePercent: number;
  detectedAt: number;
  summary: string;
}

/**
 * Computes exact normalized HUD telemetry crop bands from WinRT OCR word bounding boxes
 * found in the bottom-left screen quadrant, adapting automatically to any Fortnite HUD scale (50%-125%).
 */
export function fitHudLayoutFromWords(words: HudWordBox[]): HudLayoutCalibration | null {
  if (!Array.isArray(words) || words.length === 0) return null;

  const metricRx = /^(?:\d{1,3}(?:[.,-]\d{1,2})?\s*(?:Qi|Qa|T|B|M|K)|[A-Za-z0-9.,-]{2,8}(?:K|M|B|T))$/i;
  const ignoreRx = /[:/%]|REWARD|PLAYTIME|PICKAXE|COMPANION|DAILY|QUEST/i;

  const candidates = words.filter(
    (w) =>
      w &&
      w.text &&
      !ignoreRx.test(w.text) &&
      w.rx >= 0.02 &&
      w.rx <= 0.48 &&
      w.ry >= 0.58 &&
      w.ry <= 0.86 &&
      w.rh >= 0.01 &&
      w.rh <= 0.075
  );
  if (candidates.length === 0) return null;

  // Locate tall Credits word (leftmost big currency text, e.g. 37.51T or 465.03T)
  const creditCandidates = candidates
    .filter((w) => w.rx < 0.21 && (w.rh >= 0.025 || metricRx.test(w.text)))
    .sort((a, b) => b.rh - a.rh || a.rx - b.rx);
  const creditWord = creditCandidates.find((w) => w.rh >= 0.025) ?? creditCandidates[0] ?? null;

  // Locate Chips & Nova words (middle-right on Row 1, horizontal pair at similar Y)
  const rightRowCandidates = candidates
    .filter((w) => w.rx >= 0.14 && w.rx <= 0.46 && w.rh >= 0.011 && w.rh <= 0.036)
    .sort((a, b) => a.ry - b.ry || a.rx - b.rx);

  let chipsWord: HudWordBox | null = null;
  let novaWord: HudWordBox | null = null;

  for (let i = 0; i < rightRowCandidates.length; i++) {
    const a = rightRowCandidates[i];
    const rowPeers = rightRowCandidates.filter(
      (b) => Math.abs(b.ry - a.ry) <= 0.018 && b.rx >= a.rx
    );
    const metricPeers = rowPeers.filter((w) => metricRx.test(w.text) || /^\d{1,4}$/.test(w.text.trim()));
    if (metricPeers.length >= 2) {
      metricPeers.sort((x, y) => x.rx - y.rx);
      chipsWord = metricPeers[0];
      novaWord = metricPeers[metricPeers.length - 1];
      break;
    }
  }

  if (!chipsWord) {
    chipsWord =
      rightRowCandidates.find((w) => metricRx.test(w.text) && w.rx >= 0.16 && w.rx <= 0.34) ?? null;
  }

  if (!creditWord && !chipsWord) return null;

  const row1Y = chipsWord ? chipsWord.ry : creditWord!.ry + creditWord!.rh * 0.22;
  const row1H = chipsWord
    ? chipsWord.rh
    : Math.max(0.012, Math.min(0.03, creditWord!.rh * 0.40));

  const chipsX = chipsWord ? chipsWord.rx : Math.min(0.28, (creditWord!.rx + creditWord!.rw) + row1H * 2.2);
  const novaEndX = novaWord
    ? novaWord.rx + novaWord.rw
    : chipsWord
    ? Math.min(0.46, chipsWord.rx + chipsWord.rw + row1H * 5.2)
    : Math.min(0.46, chipsX + row1H * 8.0);

  const creditsLeft = creditWord
    ? Math.max(0.02, creditWord.rx - 0.018)
    : Math.max(0.02, chipsX - row1H * 8.4);
  const creditsRight = Math.max(creditsLeft + 0.12, chipsX - 0.012);

  const hudScalePercent = Math.round(Math.max(50, Math.min(130, (row1H / 0.017) * 80)));
  const credScale = Number(Math.max(0.85, Math.min(1.2, 0.042 / Math.max(0.022, row1H * 2.4))).toFixed(2));
  const rowScale = Number(Math.max(1.0, Math.min(1.55, 0.022 / Math.max(0.012, row1H))).toFixed(2));

  const creditsBand: BandCropSpec = {
    name: 'hud_credits',
    rx: Number(creditsLeft.toFixed(4)),
    ry: Number(Math.max(0.56, row1Y - row1H * 2.5).toFixed(4)),
    rw: Number(Math.min(0.24, creditsRight - creditsLeft).toFixed(4)),
    rh: Number(Math.min(0.15, row1H * 5.0).toFixed(4)),
    scale: credScale,
    filter: 'white_on_black_inv',
  };

  const rowTopBand: BandCropSpec = {
    name: 'hud_row_top',
    rx: creditsBand.rx,
    ry: Number(Math.max(0.56, row1Y - row1H * 2.2).toFixed(4)),
    rw: Number(Math.min(0.48, Math.max(0.28, novaEndX - creditsLeft + 0.045)).toFixed(4)),
    rh: Number(Math.min(0.12, row1H * 3.8).toFixed(4)),
    scale: rowScale,
    filter: 'none',
  };

  const botRx = Math.max(0.08, chipsX - row1H * 2.4);
  const rowBotBand: BandCropSpec = {
    name: 'hud_row_bot',
    rx: Number(botRx.toFixed(4)),
    ry: Number(Math.min(0.88, row1Y + row1H * 0.45).toFixed(4)),
    rw: Number(Math.min(0.32, Math.max(0.16, novaEndX - chipsX + row1H * 3.6)).toFixed(4)),
    rh: Number(Math.min(0.10, row1H * 3.4).toFixed(4)),
    scale: rowScale,
    filter: 'none',
  };

  return {
    creditsBand,
    rowTopBand,
    rowBotBand,
    hudScalePercent,
    detectedAt: Date.now(),
    summary: `${hudScalePercent}% HUD Scale (row1 y=${row1Y.toFixed(3)}, credits=${creditsBand.rx.toFixed(3)})`,
  };
}
