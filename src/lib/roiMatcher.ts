/**
 * Canonical 16:9 safe-rect normalization, multi-scale HUD factor mapping,
 * and masked Normalized Cross-Correlation (NCC) template matching utilities.
 * Mirrors the exact math inside electron/scanner-worker.ps1 so ROI geometry
 * and background-invariant masked matching are directly unit-tested.
 */

export const PROBE_W = 384;
export const PROBE_H = 216;

export interface RectPx {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedPoint {
  nx: number;
  ny: number;
}

export interface MaskedTemplate {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  meanBgr: Uint8Array;
  mask: Uint8Array;
  activePixels: number;
}

export interface CalibratedTemplate {
  name: 'droid_card' | 'sell_modal' | 'droid_sold';
  resKey: string;
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  meanRgb: Uint8Array;
  mask: Uint8Array;
  activePixels: number;
  threshold: number;
}

/**
 * Computes the centered 16:9 modal safe-area for standard (1920x1080, 2560x1440)
 * and ultrawide (3440x1440, 2560x1080) monitors.
 */
export function getModalSafeRect(width: number, height: number): RectPx {
  const TARGET_ASPECT = 16 / 9;
  const ASPECT_EPS = 0.02;
  const safeInputW = Math.max(1, width);
  const safeInputH = Math.max(1, height);
  const aspect = safeInputW / safeInputH;
  if (aspect > TARGET_ASPECT + ASPECT_EPS) {
    const safeW = Math.min(safeInputW, Math.max(1, Math.round(safeInputH * TARGET_ASPECT)));
    const x = Math.max(0, Math.floor((safeInputW - safeW) / 2));
    return { x, y: 0, width: safeW, height: safeInputH };
  }
  if (aspect < TARGET_ASPECT - ASPECT_EPS) {
    const safeH = Math.min(safeInputH, Math.max(1, Math.round(safeInputW / TARGET_ASPECT)));
    const y = Math.max(0, Math.floor((safeInputH - safeH) / 2));
    return { x: 0, y, width: safeInputW, height: safeH };
  }
  return { x: 0, y: 0, width: safeInputW, height: safeInputH };
}

/**
 * Maps a raw screen pixel coordinate (e.g. from Windows GetCursorPos) on any
 * monitor (1080p, 1440p, ultrawide, multi-monitor offset) into canonical [0..1]
 * safe-rect coordinates.
 */
export function normalizeScreenPoint(
  cursorX: number,
  cursorY: number,
  monitor: RectPx
): NormalizedPoint {
  const safe = getModalSafeRect(monitor.width, monitor.height);
  const sx = monitor.x + safe.x;
  const sy = monitor.y + safe.y;
  return {
    nx: (cursorX - sx) / Math.max(1, safe.width),
    ny: (cursorY - sy) / Math.max(1, safe.height),
  };
}

/**
 * Projects a card-relative normalized box (0..1 inside the detected Droid Card)
 * into monitor-relative safe-rect coordinates.
 */
export function mapCardRelativeBox(
  cardBounds: { x0: number; y0: number; x1: number; y1: number },
  relBox: { rx: number; ry: number; rw: number; rh: number }
): { x0: number; y0: number; x1: number; y1: number } {
  const cw = Math.max(0.01, cardBounds.x1 - cardBounds.x0);
  const ch = Math.max(0.01, cardBounds.y1 - cardBounds.y0);
  return {
    x0: cardBounds.x0 + cw * relBox.rx,
    y0: cardBounds.y0 + ch * relBox.ry,
    x1: cardBounds.x0 + cw * (relBox.rx + relBox.rw),
    y1: cardBounds.y0 + ch * (relBox.ry + relBox.rh),
  };
}

/**
 * Builds a temporal-variance-masked template from a burst of N frames
 * (BGR24 buffers of PROBE_W x PROBE_H). Moving 3D scenery pixels with high
 * frame-to-frame variance are masked to 0 while static UI foreground pixels stay 1.
 */
export function buildMaskedTemplateFromBurst(
  frames: Uint8Array[],
  roi: { rx: number; ry: number; rw: number; rh: number },
  maxVariance = 24
): MaskedTemplate {
  const { rx, ry, rw, rh } = roi;
  const pixCount = rw * rh;
  const meanBgr = new Uint8Array(pixCount * 3);
  const mask = new Uint8Array(pixCount);
  const rowBytes = PROBE_W * 3;
  let activePixels = 0;

  let idx = 0;
  for (let dy = 0; dy < rh; dy++) {
    const ro = (ry + dy) * rowBytes;
    for (let dx = 0; dx < rw; dx++) {
      const pi = ro + (rx + dx) * 3;
      let sB = 0;
      let sG = 0;
      let sR = 0;
      for (const f of frames) {
        sB += f[pi];
        sG += f[pi + 1];
        sR += f[pi + 2];
      }
      const mB = Math.round(sB / frames.length);
      const mG = Math.round(sG / frames.length);
      const mR = Math.round(sR / frames.length);
      meanBgr[idx * 3] = mB;
      meanBgr[idx * 3 + 1] = mG;
      meanBgr[idx * 3 + 2] = mR;

      let maxDev = 0;
      for (const f of frames) {
        const dev =
          Math.abs(f[pi] - mB) + Math.abs(f[pi + 1] - mG) + Math.abs(f[pi + 2] - mR);
        if (dev > maxDev) maxDev = dev;
      }
      if (maxDev <= maxVariance) {
        mask[idx] = 1;
        activePixels++;
      } else {
        mask[idx] = 0;
      }
      idx++;
    }
  }

  return { rx, ry, rw, rh, meanBgr, mask, activePixels };
}

/**
 * Multi-scale masked Normalized Cross-Correlation (NCC) + color consistency matcher.
 * Completely ignores masked-out (mask[i] === 0) moving 3D background pixels.
 */
export function matchMaskedTemplateNcc(
  probeBgr: Uint8Array,
  tpl: MaskedTemplate,
  scales: number[] = [1.0, 0.95, 1.05]
): { score: number; bestScale: number } {
  if (tpl.activePixels < 10) return { score: 0, bestScale: 1.0 };

  const rowBytes = PROBE_W * 3;
  const centerX = tpl.rx + tpl.rw * 0.5;
  const centerY = tpl.ry + tpl.rh * 0.5;
  let bestScore = 0;
  let bestScale = 1.0;

  for (const sc of scales) {
    let sumP = 0;
    let sumT = 0;
    let matched = 0;
    let rgbDiff = 0;

    let idx = 0;
    for (let dy = 0; dy < tpl.rh; dy++) {
      const py = Math.round(centerY + (tpl.ry + dy - centerY) * sc);
      if (py < 0 || py >= PROBE_H) {
        idx += tpl.rw;
        continue;
      }
      const ro = py * rowBytes;
      for (let dx = 0; dx < tpl.rw; dx++) {
        if (tpl.mask[idx] !== 0) {
          const px = Math.round(centerX + (tpl.rx + dx - centerX) * sc);
          if (px >= 0 && px < PROBE_W) {
            const pi = ro + px * 3;
            const ti = idx * 3;
            sumP += 0.114 * probeBgr[pi] + 0.587 * probeBgr[pi + 1] + 0.299 * probeBgr[pi + 2];
            sumT += 0.114 * tpl.meanBgr[ti] + 0.587 * tpl.meanBgr[ti + 1] + 0.299 * tpl.meanBgr[ti + 2];
            rgbDiff +=
              Math.abs(probeBgr[pi + 2] - tpl.meanBgr[ti + 2]) +
              Math.abs(probeBgr[pi + 1] - tpl.meanBgr[ti + 1]) +
              Math.abs(probeBgr[pi] - tpl.meanBgr[ti]);
            matched++;
          }
        }
        idx++;
      }
    }
    if (matched < 10) continue;

    const meanP = sumP / matched;
    const meanT = sumT / matched;
    let num = 0;
    let denP = 0;
    let denT = 0;

    idx = 0;
    for (let dy = 0; dy < tpl.rh; dy++) {
      const py = Math.round(centerY + (tpl.ry + dy - centerY) * sc);
      if (py < 0 || py >= PROBE_H) {
        idx += tpl.rw;
        continue;
      }
      const ro = py * rowBytes;
      for (let dx = 0; dx < tpl.rw; dx++) {
        if (tpl.mask[idx] !== 0) {
          const px = Math.round(centerX + (tpl.rx + dx - centerX) * sc);
          if (px >= 0 && px < PROBE_W) {
            const pi = ro + px * 3;
            const ti = idx * 3;
            const dp = 0.114 * probeBgr[pi] + 0.587 * probeBgr[pi + 1] + 0.299 * probeBgr[pi + 2] - meanP;
            const dt = 0.114 * tpl.meanBgr[ti] + 0.587 * tpl.meanBgr[ti + 1] + 0.299 * tpl.meanBgr[ti + 2] - meanT;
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
    if (combined > bestScore) {
      bestScore = combined;
      bestScale = sc;
    }
  }

  return { score: bestScore, bestScale };
}
