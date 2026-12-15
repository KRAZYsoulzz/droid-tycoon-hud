import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';

const require = createRequire(import.meta.url);

let ocrInstance = null;
let initError = null;

function unpackAsarPath(p) {
  if (typeof p !== 'string') return p;
  return p
    .replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1')
    .replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
}

async function initPaddleOcr() {
  const t0 = performance.now();
  try {
    const [{ default: Ocr }, { default: defaultModels }] = await Promise.all([
      import('@gutenye/ocr-node'),
      import('@gutenye/ocr-models/node'),
    ]);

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
