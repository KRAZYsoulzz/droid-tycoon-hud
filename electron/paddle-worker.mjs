import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let ocrInstance = null;
let initError = null;

function unpackAsarPath(p) {
  if (typeof p !== 'string') return p;
  return p
    .replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1')
    .replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
}

/**
 * Replaces @gutenye/ocr-common's splitIntoLineImages with a leak-free version.
 * Upstream leaks cv.Mat instances for `cnt`, `boxMap`, perspective/rotation matrices `M`,
 * and `dst`/`dst_rot` on every text box, exhausting OpenCV.js WASM heap (~1 GB) and
 * triggering `memory access out of bounds` after long play sessions.
 */
async function installZeroLeakLineSplitter(registerBackend) {
  const rootDir = unpackAsarPath(path.resolve(__dirname, '..'));
  const backendUrl = pathToFileURL(
    path.join(rootDir, 'node_modules', '@gutenye', 'ocr-common', 'build', 'backend', 'backend.js')
  ).href;
  const cvUrl = pathToFileURL(
    path.join(rootDir, 'node_modules', '@techstark', 'opencv-js', 'dist', 'opencv.js')
  ).href;
  const backend = await import(backendUrl);
  let cvMod = null;
  try {
    cvMod = (await import(cvUrl)).default;
  } catch {
    cvMod = require(path.join(rootDir, 'node_modules', '@techstark', 'opencv-js'));
  }
  const cv = cvMod && cvMod.default ? cvMod.default : cvMod;
  const clipper = require(path.join(rootDir, 'node_modules', 'js-clipper'));
  const { FileUtils, ImageRaw, InferenceSession, defaultModels } = backend;
  if (!FileUtils || !ImageRaw || !InferenceSession || !cv || !clipper) {
    throw new Error('Zero-leak OpenCV backend dependencies unavailable');
  }

  const int = (n) => (n > 0 ? Math.floor(n) : Math.ceil(n));
  const clip = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const linalgNorm = (p0, p1) => Math.hypot(p0[0] - p1[0], p0[1] - p1[1]);
  const flatten = (arr) => arr.toString().split(',').map((v) => +v);
  const polygonArea = (poly) => {
    let i = -1;
    const n = poly.length;
    let a;
    let b = poly[n - 1];
    let area = 0;
    while (++i < n) {
      a = b;
      b = poly[i];
      area += a[1] * b[0] - a[0] * b[1];
    }
    return area / 2;
  };
  const polygonLength = (poly) => {
    let i = -1;
    const n = poly.length;
    let b = poly[n - 1];
    let perim = 0;
    while (++i < n) {
      const xa = b[0];
      const ya = b[1];
      b = poly[i];
      perim += Math.hypot(xa - b[0], ya - b[1]);
    }
    return perim;
  };
  const boxPoints = (center, size, angle) => {
    const theta = (angle * Math.PI) / 180.0;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const dx = size.width * 0.5;
    const dy = size.height * 0.5;
    return [
      [center.x - dx * cosT + dy * sinT, center.y - dx * sinT - dy * cosT],
      [center.x + dx * cosT + dy * sinT, center.y + dx * sinT - dy * cosT],
      [center.x + dx * cosT - dy * sinT, center.y + dx * sinT + dy * cosT],
      [center.x - dx * cosT - dy * sinT, center.y - dx * sinT + dy * cosT],
    ];
  };
  const getMiniBoxes = (contour) => {
    const boundingBox = cv.minAreaRect(contour);
    const points = boxPoints(boundingBox.center, boundingBox.size, boundingBox.angle).sort((a, b) => a[0] - b[0]);
    const [index1, index4] = points[1][1] > points[0][1] ? [0, 1] : [1, 0];
    const [index2, index3] = points[3][1] > points[2][1] ? [2, 3] : [3, 2];
    return {
      points: [points[index1], points[index2], points[index3], points[index4]],
      sside: Math.min(boundingBox.size.height, boundingBox.size.width),
    };
  };
  const unclip = (box) => {
    const distance = (Math.abs(polygonArea(box)) * 1.5) / polygonLength(box);
    const pathArr = box.map((p) => ({ X: p[0], Y: p[1] }));
    const offset = new clipper.ClipperOffset();
    offset.AddPath(pathArr, clipper.JoinType.jtRound, clipper.EndType.etClosedPolygon);
    const expanded = [];
    offset.Execute(expanded, distance);
    const out = [];
    if (expanded[0]) {
      for (const pt of expanded[0]) {
        out.push(pt.X, pt.Y);
      }
    }
    return out;
  };
  const orderPointsClockwise = (pts) => {
    const rect = [pts[0], pts[0], pts[0], pts[0]];
    const s = pts.map((pt) => pt[0] + pt[1]);
    rect[0] = pts[s.indexOf(Math.min(...s))];
    rect[2] = pts[s.indexOf(Math.max(...s))];
    const tmp = pts.filter((pt) => pt !== rect[0] && pt !== rect[2]);
    if (tmp.length < 2) return pts;
    const diff = tmp[1].map((e, i) => e - tmp[0][i]);
    rect[1] = tmp[diff.indexOf(Math.min(...diff))];
    rect[3] = tmp[diff.indexOf(Math.max(...diff))];
    return rect;
  };
  const getRotateCropImage = (imageRaw, points) => {
    const cropW = int(Math.max(linalgNorm(points[0], points[1]), linalgNorm(points[2], points[3])));
    const cropH = int(Math.max(linalgNorm(points[0], points[3]), linalgNorm(points[1], points[2])));
    const ptsStd = [
      [0, 0],
      [cropW, 0],
      [cropW, cropH],
      [0, cropH],
    ];
    let srcTri = null;
    let dstTri = null;
    let perspM = null;
    let src = null;
    let dst = null;
    let dstRot = null;
    let rotM = null;
    try {
      srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, flatten(points));
      dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, flatten(ptsStd));
      perspM = cv.getPerspectiveTransform(srcTri, dstTri);
      src = cv.matFromImageData(imageRaw);
      dst = new cv.Mat();
      cv.warpPerspective(src, dst, perspM, new cv.Size(cropW, cropH), cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());
      const outMat = (() => {
        if (dst.matSize[0] / Math.max(1, dst.matSize[1]) >= 1.5) {
          dstRot = new cv.Mat();
          const dsizeRot = new cv.Size(dst.rows, dst.cols);
          const center = new cv.Point(dst.cols / 2, dst.cols / 2);
          rotM = cv.getRotationMatrix2D(center, 90, 1);
          cv.warpAffine(dst, dstRot, rotM, dsizeRot, cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());
          return dstRot;
        }
        return dst;
      })();
      // Copy RGBA pixels out of the WASM heap BEFORE deleting the cv.Mat!
      const copied = new Uint8Array(outMat.data.slice());
      return new ImageRaw({ data: copied, width: outMat.cols, height: outMat.rows });
    } finally {
      if (rotM) rotM.delete();
      if (dstRot) dstRot.delete();
      if (dst) dst.delete();
      if (src) src.delete();
      if (perspM) perspM.delete();
      if (dstTri) dstTri.delete();
      if (srcTri) srcTri.delete();
    }
  };

  async function zeroLeakSplitIntoLineImages(image, sourceImage) {
    const w = image.width;
    const h = image.height;
    const edgeRect = [];
    const src = cv.matFromImageData(image);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    try {
      cv.cvtColor(src, src, cv.COLOR_RGBA2GRAY, 0);
      cv.findContours(src, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      const count = contours.size();
      for (let i = 0; i < count; i++) {
        let cnt = null;
        let boxMap = null;
        try {
          cnt = contours.get(i);
          const { points, sside } = getMiniBoxes(cnt);
          if (sside < 3) continue;
          const clipBox = unclip(points);
          if (clipBox.length < 6) continue;
          boxMap = cv.matFromArray(clipBox.length / 2, 1, cv.CV_32SC2, clipBox);
          const resultObj = getMiniBoxes(boxMap);
          const box = resultObj.points;
          if (resultObj.sside < 5) continue;
          const rx = sourceImage.width / w;
          const ry = sourceImage.height / h;
          for (let j = 0; j < box.length; j++) {
            box[j][0] *= rx;
            box[j][1] *= ry;
          }
          const box1 = orderPointsClockwise(box);
          for (const item of box1) {
            item[0] = clip(Math.round(item[0]), 0, sourceImage.width);
            item[1] = clip(Math.round(item[1]), 0, sourceImage.height);
          }
          const rectW = int(linalgNorm(box1[0], box1[1]));
          const rectH = int(linalgNorm(box1[0], box1[3]));
          if (rectW <= 3 || rectH <= 3) continue;
          const cropImg = getRotateCropImage(sourceImage, box);
          edgeRect.push({ box, image: cropImg });
        } finally {
          if (boxMap) boxMap.delete();
          if (cnt) cnt.delete();
        }
      }
      return edgeRect;
    } finally {
      hierarchy.delete();
      contours.delete();
      src.delete();
    }
  }

  registerBackend({
    FileUtils,
    ImageRaw,
    InferenceSession,
    splitIntoLineImages: zeroLeakSplitIntoLineImages,
    defaultModels,
  });
}

async function initPaddleOcr() {
  const t0 = performance.now();
  try {
    const [{ default: Ocr, registerBackend }, { default: defaultModels }] = await Promise.all([
      import('@gutenye/ocr-node'),
      import('@gutenye/ocr-models/node'),
    ]);

    try {
      await installZeroLeakLineSplitter(registerBackend);
    } catch (patchErr) {
      // Fall back to default splitter if package layout ever changes
      console.warn('[paddle-worker] Zero-leak splitter skipped:', patchErr?.message || patchErr);
    }

    const models = {
      detectionPath: unpackAsarPath(defaultModels.detectionPath),
      recognitionPath: unpackAsarPath(defaultModels.recognitionPath),
      dictionaryPath: unpackAsarPath(defaultModels.dictionaryPath),
    };

    const cpuCount = Math.max(1, os.cpus()?.length || 4);
    const intraThreads = Math.max(2, Math.min(4, Math.floor(cpuCount / 2) || 2));

    ocrInstance = await Ocr.create({
      models,
      onnxOptions: {
        executionMode: 'sequential',
        graphOptimizationLevel: 'all',
        intraOpNumThreads: intraThreads,
        interOpNumThreads: 1,
      },
    });

    // Pre-warm ONNX graph + thread pool so the very first real Droid Card has zero cold-start latency
    try {
      await ocrInstance.detect({ data: new Uint8Array(64 * 32 * 4), width: 64, height: 32 });
    } catch {
      // ignore warmup edge case
    }

    const initMs = Math.round(performance.now() - t0);
    parentPort?.postMessage({
      event: 'ready',
      ok: true,
      initMs,
      modelsDir: path.dirname(models.detectionPath),
    });
  } catch (err) {
    initError = err?.message || String(err);
    parentPort?.postMessage({
      event: 'ready',
      ok: false,
      error: initError,
    });
  }
}

let sharpModule = null;
let queue = Promise.resolve();
let detectCount = 0;
const RECYCLE_AFTER_SCANS = 1200;

function isFatalOnnxError(msg) {
  const clean = String(msg || '').trim();
  if (!clean) return false;
  if (/^\d{6,}$/.test(clean)) return true; // Emscripten / C++ exception pointer
  return /memory access out of bounds|out of bounds|bad_alloc|cannot allocate|aborted\(|unreachable|wasm/i.test(clean);
}

parentPort?.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  const { id, cmd } = msg;

  queue = queue
    .catch(() => {})
    .then(async () => {
    if (!ocrInstance) {
      parentPort?.postMessage({
        id,
        ok: false,
        error: initError || 'PaddleOCR worker is still initializing',
      });
      return;
    }

    const t0 = performance.now();
    try {
      if (cmd === 'detect_rgba') {
        const w = Math.max(1, Math.floor(Number(msg.width) || 0));
        const h = Math.max(1, Math.floor(Number(msg.height) || 0));
        const raw = msg.rgbaBytes;
        const data =
          raw instanceof Uint8Array
            ? raw
            : new Uint8Array(raw.buffer ?? raw, raw.byteOffset ?? 0, raw.byteLength ?? raw.length);
        if (data.length < w * h * 4) {
          parentPort?.postMessage({ id, ok: false, error: 'Truncated RGBA buffer' });
          return;
        }
        const res = await ocrInstance.detect({ data: data.subarray(0, w * h * 4), width: w, height: h });
        detectCount += 1;
        parentPort?.postMessage({
          id,
          ok: true,
          elapsedMs: Math.round(performance.now() - t0),
          texts: res?.texts || [],
          resizedImageWidth: res?.resizedImageWidth || w,
          resizedImageHeight: res?.resizedImageHeight || h,
          engine: 'paddle_onnx',
        });
        if (detectCount >= RECYCLE_AFTER_SCANS) {
          parentPort?.postMessage({ event: 'recycle', detectCount });
        }
        return;
      }

      if (cmd === 'detect_file') {
        if (!sharpModule) sharpModule = require('sharp');
        const sharp = sharpModule;
        const maxWidth = Math.max(320, Math.min(1280, Number(msg.maxWidth) || 960));
        const { data, info } = await sharp(msg.filePath)
          .resize({ width: maxWidth, withoutEnlargement: true })
          .ensureAlpha(1)
          .raw()
          .toBuffer({ resolveWithObject: true });
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const res = await ocrInstance.detect({ data: bytes, width: info.width, height: info.height });
        parentPort?.postMessage({
          id,
          ok: true,
          elapsedMs: Math.round(performance.now() - t0),
          texts: res?.texts || [],
          resizedImageWidth: res?.resizedImageWidth || info.width,
          resizedImageHeight: res?.resizedImageHeight || info.height,
          engine: 'paddle_onnx',
        });
        return;
      }

      parentPort?.postMessage({ id, ok: false, error: `Unknown command: ${cmd}` });
    } catch (err) {
      const errMsg = err?.message || String(err);
      const fatal = isFatalOnnxError(errMsg);
      parentPort?.postMessage({
        id,
        ok: false,
        elapsedMs: Math.round(performance.now() - t0),
        error: errMsg,
        ...(fatal ? { fatal: true } : {}),
      });
      if (fatal) {
        setTimeout(() => process.exit(1), 10);
      }
    }
  });
});

void initPaddleOcr();
