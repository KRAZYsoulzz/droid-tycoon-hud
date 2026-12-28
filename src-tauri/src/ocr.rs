use crate::capture::resize_rgba_bilinear;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::borrow::Cow;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

const REC_HEIGHT: usize = 48;
const REC_BATCH_SIZE: usize = 8;

#[derive(Debug, Clone, Serialize)]
pub struct OcrTextBox {
    pub text: String,
    pub mean: f32,
    #[serde(rename = "box")]
    pub bbox: [[f32; 2]; 4],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrDetectResult {
    pub ok: bool,
    pub elapsed_ms: u64,
    pub texts: Vec<OcrTextBox>,
    pub resized_image_width: usize,
    pub resized_image_height: usize,
    pub engine: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaddleEngineStatus {
    pub ready: bool,
    pub loading: bool,
    pub error: Option<String>,
    pub init_ms: u64,
    pub engine: String,
}

struct PaddleEngine {
    _env: Environment,
    det: Session,
    rec: Session,
    dict: Arc<Vec<String>>,
}

/// Computes a bounded intra-op thread count from available logical cores.
/// Capped to [2, 4] so OCR bursts scale on multi-core CPUs without starving Fortnite.
fn compute_intra_threads(available_cores: usize) -> usize {
    (available_cores / 2).clamp(2, 4)
}

fn default_intra_threads() -> usize {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    compute_intra_threads(cores)
}

static ENGINE: OnceLock<Mutex<Option<PaddleEngine>>> = OnceLock::new();
static STATUS: OnceLock<Mutex<PaddleEngineStatus>> = OnceLock::new();

fn status_cell() -> &'static Mutex<PaddleEngineStatus> {
    STATUS.get_or_init(|| {
        Mutex::new(PaddleEngineStatus {
            ready: false,
            loading: false,
            error: None,
            init_ms: 0,
            engine: "rust_ort_paddle".into(),
        })
    })
}

pub fn get_status() -> PaddleEngineStatus {
    status_cell().lock().unwrap().clone()
}

pub fn init_engine(models_dir: &Path) -> Result<u64, String> {
    {
        let mut st = status_cell().lock().unwrap();
        if st.ready {
            return Ok(st.init_ms);
        }
        st.loading = true;
        st.error = None;
    }

    let t0 = Instant::now();
    let det_path = models_dir.join("ch_PP-OCRv4_det_infer.onnx");
    let rec_path = models_dir.join("ch_PP-OCRv4_rec_infer.onnx");
    let dict_path = models_dir.join("ppocr_keys_v1.txt");

    let init_res: Result<PaddleEngine, String> = (|| {
        let dict_raw = std::fs::read_to_string(&dict_path)
            .map_err(|e| format!("Failed reading {}: {e}", dict_path.display()))?;
        let mut dict: Vec<String> = dict_raw.lines().map(|l| l.to_string()).collect();
        dict.push(" ".to_string());

        let env = ort::init()
            .with_name("droid-tycoon-hud")
            .build()
            .map_err(|e| format!("Failed creating ORT environment: {e}"))?;

        let intra_threads = default_intra_threads();

        let det = Session::builder(&env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(intra_threads)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(&det_path)
            .map_err(|e| format!("Failed loading det model {}: {e}", det_path.display()))?;

        let rec = Session::builder(&env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(intra_threads)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(&rec_path)
            .map_err(|e| format!("Failed loading rec model {}: {e}", rec_path.display()))?;

        Ok(PaddleEngine {
            _env: env,
            det,
            rec,
            dict: Arc::new(dict),
        })
    })();

    let elapsed = t0.elapsed().as_millis() as u64;
    match init_res {
        Ok(engine) => {
            let cell = ENGINE.get_or_init(|| Mutex::new(None));
            *cell.lock().unwrap() = Some(engine);
            let mut st = status_cell().lock().unwrap();
            st.ready = true;
            st.loading = false;
            st.error = None;
            st.init_ms = elapsed;
            Ok(elapsed)
        }
        Err(err) => {
            let mut st = status_cell().lock().unwrap();
            st.ready = false;
            st.loading = false;
            st.error = Some(err.clone());
            Err(err)
        }
    }
}

/// Converts RGBA pixels into PP-OCRv4 CHW BGR float32 tensor buffer `[1, 3, h, w]`.
fn rgba_to_bgr_chw(rgba: &[u8], w: usize, h: usize) -> Vec<f32> {
    let plane = w * h;
    let mut out = vec![0.0f32; plane * 3];
    let inv255 = 1.0f32 / 255.0f32;
    for (idx, px) in rgba.chunks_exact(4).take(plane).enumerate() {
        out[idx] = (px[2] as f32) * inv255;             // B
        out[plane + idx] = (px[1] as f32) * inv255;     // G
        out[plane * 2 + idx] = (px[0] as f32) * inv255; // R
    }
    out
}

/// Pure-Rust 8-connected component bounding box finder with PP-OCR unclip expansion (ratio = 1.5).
/// Zero OpenCV, zero WASM, zero heap leaks!
fn extract_text_boxes(prob_map: &[f32], w: usize, h: usize, threshold: f32) -> Vec<(usize, usize, usize, usize)> {
    let n = w * h;
    let mut visited = vec![false; n];
    let mut stack: Vec<(usize, usize)> = Vec::with_capacity(256);
    let mut boxes = Vec::new();

    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let idx = row + x;
            if visited[idx] || prob_map[idx] <= threshold {
                continue;
            }
            visited[idx] = true;
            stack.clear();
            stack.push((x, y));

            let mut min_x = x;
            let mut max_x = x;
            let mut min_y = y;
            let mut max_y = y;
            let mut count = 0usize;

            while let Some((cx, cy)) = stack.pop() {
                count += 1;
                if cx < min_x { min_x = cx; }
                if cx > max_x { max_x = cx; }
                if cy < min_y { min_y = cy; }
                if cy > max_y { max_y = cy; }

                let y0 = cy.saturating_sub(1);
                let y1 = (cy + 1).min(h - 1);
                let x0 = cx.saturating_sub(1);
                let x1 = (cx + 1).min(w - 1);
                for ny in y0..=y1 {
                    let nrow = ny * w;
                    for nx in x0..=x1 {
                        let nidx = nrow + nx;
                        if !visited[nidx] && prob_map[nidx] > threshold {
                            visited[nidx] = true;
                            stack.push((nx, ny));
                        }
                    }
                }
            }

            let bw = max_x - min_x + 1;
            let bh = max_y - min_y + 1;
            if count < 9 || bw.min(bh) < 3 {
                continue;
            }

            // Unclip expansion matching DBNet / PP-OCRv4 (unclip_ratio = 1.5)
            let area = (bw * bh) as f32;
            let perim = (2 * (bw + bh)) as f32;
            let dist = (area * 1.5) / perim.max(1.0);
            let pad_x = (dist * 0.95).round() as usize;
            let pad_y = (dist * 0.75).round() as usize;

            let ex0 = min_x.saturating_sub(pad_x);
            let ey0 = min_y.saturating_sub(pad_y);
            let ex1 = (max_x + 1 + pad_x).min(w);
            let ey1 = (max_y + 1 + pad_y).min(h);
            let fw = ex1.saturating_sub(ex0);
            let fh = ey1.saturating_sub(ey0);
            if fw > 4 && fh > 4 {
                boxes.push((ex0, ey0, ex1, ey1));
            }
        }
    }
    boxes
}

fn crop_rgba(src: &[u8], sw: usize, x0: usize, y0: usize, x1: usize, y1: usize) -> Vec<u8> {
    let cw = x1 - x0;
    let ch = y1 - y0;
    let mut out = vec![0u8; cw * ch * 4];
    for y in 0..ch {
        let s_off = ((y0 + y) * sw + x0) * 4;
        let d_off = y * cw * 4;
        out[d_off..d_off + cw * 4].copy_from_slice(&src[s_off..s_off + cw * 4]);
    }
    out
}

fn decode_ctc(dict: &[String], data: &[f32], seq_len: usize, num_classes: usize) -> (String, f32) {
    let mut text = String::new();
    let mut prob_sum = 0.0f32;
    let mut char_count = 0usize;
    let mut prev_idx = 0usize;

    for t in 0..seq_len {
        let base = t * num_classes;
        let mut best_idx = 0usize;
        let mut best_val = f32::NEG_INFINITY;
        for c in 0..num_classes {
            let v = data[base + c];
            if v > best_val {
                best_val = v;
                best_idx = c;
            }
        }
        if best_idx != 0 && best_idx != prev_idx {
            if let Some(ch) = dict.get(best_idx - 1) {
                text.push_str(ch);
                prob_sum += best_val;
                char_count += 1;
            }
        }
        prev_idx = best_idx;
    }

    let mean = if char_count > 0 {
        prob_sum / (char_count as f32)
    } else {
        0.0
    };
    (text, mean)
}

/// Groups recognized boxes on the same horizontal midline, matching Recognition.js `afAfRec`.
fn group_boxes_by_row(lines: Vec<OcrTextBox>) -> Vec<OcrTextBox> {
    if lines.is_empty() {
        return lines;
    }
    let avg_h: f32 = lines
        .iter()
        .map(|l| (l.bbox[2][1] - l.bbox[0][1]).abs())
        .sum::<f32>()
        / (lines.len() as f32);

    let mut groups: Vec<Vec<OcrTextBox>> = Vec::new();
    for item in lines {
        let mid = (item.bbox[0][1] + item.bbox[2][1]) * 0.5;
        if let Some(g) = groups.iter_mut().find(|g| {
            let g_mid = (g[0].bbox[0][1] + g[0].bbox[2][1]) * 0.5;
            (g_mid - mid).abs() < avg_h * 0.5
        }) {
            g.push(item);
        } else {
            groups.push(vec![item]);
        }
    }

    let mut merged: Vec<OcrTextBox> = Vec::with_capacity(groups.len());
    for mut g in groups {
        g.sort_by(|a, b| a.bbox[0][0].total_cmp(&b.bbox[0][0]));
        let text = g
            .iter()
            .map(|x| x.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let mean = g.iter().map(|x| x.mean).sum::<f32>() / (g.len() as f32);
        let first = g.first().unwrap().bbox;
        let last = g.last().unwrap().bbox;
        let bbox = [first[0], last[1], last[2], first[3]];
        merged.push(OcrTextBox { text, mean, bbox });
    }
    merged.sort_by(|a, b| a.bbox[0][1].total_cmp(&b.bbox[0][1]));
    merged
}

struct RecCrop {
    bbox: [[f32; 2]; 4],
    rec_w: usize,
    rgba: Vec<u8>,
}

struct RecBatch {
    bboxes: Vec<[[f32; 2]; 4]>,
    max_w: usize,
    tensor_data: Vec<f32>,
}

/// Sorts prepared recognition crops by resized width and packs them into right-zero-padded
/// width-bucketed batches of up to `REC_BATCH_SIZE` items with shape `[B, 3, 48, max_w]`.
fn build_rec_batches(mut crops: Vec<RecCrop>, max_batch_size: usize) -> Vec<RecBatch> {
    if crops.is_empty() {
        return Vec::new();
    }
    let batch_cap = max_batch_size.max(1);
    crops.sort_by_key(|c| c.rec_w);

    let inv255 = 1.0f32 / 255.0f32;
    let mut batches = Vec::with_capacity((crops.len() + batch_cap - 1) / batch_cap);
    for chunk in crops.chunks(batch_cap) {
        let max_w = chunk.iter().map(|c| c.rec_w).max().unwrap_or(8);
        let plane = REC_HEIGHT * max_w;
        let item_stride = plane * 3;
        let mut tensor_data = vec![0.0f32; chunk.len() * item_stride];
        let mut bboxes = Vec::with_capacity(chunk.len());

        for (b, item) in chunk.iter().enumerate() {
            bboxes.push(item.bbox);
            let base = b * item_stride;
            for y in 0..REC_HEIGHT {
                let dst_row = y * max_w;
                let src_row = y * item.rec_w * 4;
                for x in 0..item.rec_w {
                    let p = src_row + x * 4;
                    let idx = dst_row + x;
                    tensor_data[base + idx] = (item.rgba[p + 2] as f32) * inv255; // B
                    tensor_data[base + plane + idx] = (item.rgba[p + 1] as f32) * inv255; // G
                    tensor_data[base + plane * 2 + idx] = (item.rgba[p] as f32) * inv255; // R
                }
            }
        }

        batches.push(RecBatch {
            bboxes,
            max_w,
            tensor_data,
        });
    }
    batches
}

#[derive(Debug, Default, Clone, Copy)]
struct DetectStats {
    det_resized: bool,
    rec_batches_run: usize,
    det_box_count: usize,
}

fn detect_rgba_with_stats(
    rgba: &[u8],
    width: usize,
    height: usize,
    rec_batch_size: usize,
) -> (OcrDetectResult, DetectStats) {
    let t0 = Instant::now();
    let mut stats = DetectStats::default();
    if width == 0 || height == 0 || rgba.len() < width * height * 4 {
        return (
            OcrDetectResult {
                ok: false,
                elapsed_ms: 0,
                texts: vec![],
                resized_image_width: width,
                resized_image_height: height,
                engine: "rust_ort_paddle".into(),
                error: Some("Truncated or empty RGBA buffer".into()),
            },
            stats,
        );
    }

    let Some(cell) = ENGINE.get() else {
        return (
            OcrDetectResult {
                ok: false,
                elapsed_ms: 0,
                texts: vec![],
                resized_image_width: width,
                resized_image_height: height,
                engine: "rust_ort_paddle".into(),
                error: Some("PaddleOCR still warming up".into()),
            },
            stats,
        );
    };

    // 1. Preprocess outside ENGINE.lock(): align to multiple of 32 for PP-OCRv4 DBNet detector,
    // skipping the bilinear resize entirely when the caller already provided 32-aligned dimensions.
    let det_w = (((width + 31) / 32) * 32).max(32);
    let det_h = (((height + 31) / 32) * 32).max(32);
    let det_rgba: Cow<'_, [u8]> = if width == det_w && height == det_h {
        Cow::Borrowed(rgba)
    } else {
        stats.det_resized = true;
        Cow::Owned(resize_rgba_bilinear(rgba, width, height, det_w, det_h))
    };
    let det_input_vec = rgba_to_bgr_chw(&det_rgba, det_w, det_h);

    let det_tensor = match Tensor::from_array(([1usize, 3, det_h, det_w], det_input_vec)) {
        Ok(t) => t,
        Err(e) => {
            return (
                OcrDetectResult {
                    ok: false,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    texts: vec![],
                    resized_image_width: det_w,
                    resized_image_height: det_h,
                    engine: "rust_ort_paddle".into(),
                    error: Some(e.to_string()),
                },
                stats,
            );
        }
    };

    // Critical section #1: run detector session only, copy probability map out, and clone Arc<dict>.
    let (prob_map, out_w, out_h, dict) = {
        let mut guard = cell.lock().unwrap_or_else(|e| e.into_inner());
        let Some(engine) = guard.as_mut() else {
            return (
                OcrDetectResult {
                    ok: false,
                    elapsed_ms: 0,
                    texts: vec![],
                    resized_image_width: width,
                    resized_image_height: height,
                    engine: "rust_ort_paddle".into(),
                    error: Some("PaddleOCR unavailable".into()),
                },
                stats,
            );
        };
        let det_outputs = match engine.det.run(ort::inputs![det_tensor]) {
            Ok(o) => o,
            Err(e) => {
                return (
                    OcrDetectResult {
                        ok: false,
                        elapsed_ms: t0.elapsed().as_millis() as u64,
                        texts: vec![],
                        resized_image_width: det_w,
                        resized_image_height: det_h,
                        engine: "rust_ort_paddle".into(),
                        error: Some(e.to_string()),
                    },
                    stats,
                );
            }
        };
        let (shape, prob_slice) = match det_outputs[0].try_extract_tensor::<f32>() {
            Ok(v) => v,
            Err(e) => {
                return (
                    OcrDetectResult {
                        ok: false,
                        elapsed_ms: t0.elapsed().as_millis() as u64,
                        texts: vec![],
                        resized_image_width: det_w,
                        resized_image_height: det_h,
                        engine: "rust_ort_paddle".into(),
                        error: Some(e.to_string()),
                    },
                    stats,
                );
            }
        };
        if shape.len() < 4 {
            return (
                OcrDetectResult {
                    ok: false,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    texts: vec![],
                    resized_image_width: det_w,
                    resized_image_height: det_h,
                    engine: "rust_ort_paddle".into(),
                    error: Some(format!("Unexpected det output rank: {}", shape.len())),
                },
                stats,
            );
        }
        let out_h = shape[2].max(0) as usize;
        let out_w = shape[3].max(0) as usize;
        if out_h == 0 || out_w == 0 || prob_slice.len() < out_h.saturating_mul(out_w) {
            return (
                OcrDetectResult {
                    ok: false,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    texts: vec![],
                    resized_image_width: det_w,
                    resized_image_height: det_h,
                    engine: "rust_ort_paddle".into(),
                    error: Some(format!("Invalid det output shape: {}x{}", out_w, out_h)),
                },
                stats,
            );
        }
        (prob_slice.to_vec(), out_w, out_h, Arc::clone(&engine.dict))
    };

    // 2. Extract boxes and prepare width-bucketed recognition batches outside ENGINE.lock().
    let det_boxes = extract_text_boxes(&prob_map, out_w, out_h, 0.03);
    let mut rec_crops: Vec<RecCrop> = Vec::with_capacity(det_boxes.len());
    for (x0, y0, x1, y1) in det_boxes {
        let cw = x1 - x0;
        let ch = y1 - y0;
        // Skip massive full-frame background blobs that can never be text lines.
        if ch > (det_h * 45) / 100 && cw > (det_w * 40) / 100 {
            continue;
        }
        let crop = crop_rgba(&det_rgba, det_w, x0, y0, x1, y1);
        let rec_w = (((cw as f32) * (REC_HEIGHT as f32) / (ch.max(1) as f32)).round() as usize)
            .clamp(8, 2048);
        let rec_img = resize_rgba_bilinear(&crop, cw, ch, rec_w, REC_HEIGHT);
        rec_crops.push(RecCrop {
            bbox: [
                [x0 as f32, y0 as f32],
                [x1 as f32, y0 as f32],
                [x1 as f32, y1 as f32],
                [x0 as f32, y1 as f32],
            ],
            rec_w,
            rgba: rec_img,
        });
    }
    stats.det_box_count = rec_crops.len();

    let batches = build_rec_batches(rec_crops, rec_batch_size);
    let mut raw_lines: Vec<OcrTextBox> = Vec::with_capacity(stats.det_box_count);

    for batch in batches {
        let batch_len = batch.bboxes.len();
        let Ok(rec_tensor) =
            Tensor::from_array(([batch_len, 3, REC_HEIGHT, batch.max_w], batch.tensor_data))
        else {
            continue;
        };

        // Critical section #2: execute batched recognition only, then copy logits out before CTC decode.
        let rec_result = {
            let mut guard = cell.lock().unwrap_or_else(|e| e.into_inner());
            let Some(engine) = guard.as_mut() else {
                break;
            };
            stats.rec_batches_run += 1;
            let Ok(rec_outputs) = engine.rec.run(ort::inputs![rec_tensor]) else {
                continue;
            };
            let Ok((r_shape, r_slice)) = rec_outputs[0].try_extract_tensor::<f32>() else {
                continue;
            };
            if r_shape.len() < 3 {
                continue;
            }
            let out_batch = r_shape[0].max(0) as usize;
            let seq_len = r_shape[1].max(0) as usize;
            let num_classes = r_shape[2].max(0) as usize;
            let needed = batch_len
                .saturating_mul(seq_len)
                .saturating_mul(num_classes);
            if out_batch < batch_len || seq_len == 0 || num_classes == 0 || r_slice.len() < needed {
                continue;
            }
            (seq_len, num_classes, r_slice[..needed].to_vec())
        };

        // CTC decoding runs outside ENGINE.lock().
        let (seq_len, num_classes, logits) = rec_result;
        let stride = seq_len * num_classes;
        for (i, bbox) in batch.bboxes.into_iter().enumerate() {
            let item_slice = &logits[i * stride..(i + 1) * stride];
            let (text, mean) = decode_ctc(&dict, item_slice, seq_len, num_classes);
            if mean >= 0.5 && !text.trim().is_empty() {
                raw_lines.push(OcrTextBox { text, mean, bbox });
            }
        }
    }

    let grouped = group_boxes_by_row(raw_lines);
    (
        OcrDetectResult {
            ok: true,
            elapsed_ms: t0.elapsed().as_millis() as u64,
            texts: grouped,
            resized_image_width: det_w,
            resized_image_height: det_h,
            engine: "rust_ort_paddle".into(),
            error: None,
        },
        stats,
    )
}

pub fn detect_rgba(rgba: &[u8], width: usize, height: usize) -> OcrDetectResult {
    detect_rgba_with_stats(rgba, width, height, REC_BATCH_SIZE).0
}

pub fn detect_file(file_path: &str, max_width: usize) -> OcrDetectResult {
    let t0 = Instant::now();
    let img = match image::open(file_path) {
        Ok(i) => i.to_rgba8(),
        Err(e) => {
            return OcrDetectResult {
                ok: false,
                elapsed_ms: t0.elapsed().as_millis() as u64,
                texts: vec![],
                resized_image_width: 0,
                resized_image_height: 0,
                engine: "rust_ort_paddle".into(),
                error: Some(format!("Failed opening image: {e}")),
            };
        }
    };
    let sw = img.width() as usize;
    let sh = img.height() as usize;
    let clamped_max = max_width.clamp(320, 1280);
    if sw > clamped_max {
        let dw = clamped_max;
        let dh = ((sh as f64) * (dw as f64) / (sw as f64)).round().max(32.0) as usize;
        let resized = resize_rgba_bilinear(img.as_raw(), sw, sh, dw, dh);
        detect_rgba(&resized, dw, dh)
    } else {
        detect_rgba(img.as_raw(), sw, sh)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn decode_ctc_collapses_repeats_and_blanks() {
        let dict = vec!["A".to_string(), "B".to_string()];
        // classes: 0=blank, 1='A', 2='B'
        let data = [
            0.9, 0.05, 0.05, // blank
            0.05, 0.9, 0.05, // A
            0.05, 0.8, 0.15, // A (repeat -> skipped)
            0.85, 0.1, 0.05, // blank
            0.05, 0.05, 0.95, // B
        ];
        let (text, mean) = decode_ctc(&dict, &data, 5, 3);
        assert_eq!(text, "AB");
        assert!((mean - 0.925).abs() < 0.001);
    }

    #[test]
    fn detect_rgba_rejects_empty_or_truncated_buffer() {
        let res = detect_rgba(&[0u8; 4], 4, 4);
        assert!(!res.ok);
        assert!(res.error.is_some());
    }

    #[test]
    fn compute_intra_threads_is_bounded_between_2_and_4() {
        assert_eq!(compute_intra_threads(1), 2);
        assert_eq!(compute_intra_threads(2), 2);
        assert_eq!(compute_intra_threads(4), 2);
        assert_eq!(compute_intra_threads(6), 3);
        assert_eq!(compute_intra_threads(8), 4);
        assert_eq!(compute_intra_threads(16), 4);
        assert_eq!(compute_intra_threads(32), 4);
    }

    #[test]
    fn build_rec_batches_sorts_by_width_buckets_and_zero_pads() {
        // 20 crops with varying widths in unsorted order
        let widths = [
            180, 32, 96, 24, 144, 64, 210, 40, 112, 80,
            240, 48, 128, 72, 160, 56, 200, 88, 104, 120,
        ];
        let crops: Vec<RecCrop> = widths
            .iter()
            .enumerate()
            .map(|(i, &w)| {
                let mut rgba = vec![0u8; w * REC_HEIGHT * 4];
                for px in rgba.chunks_exact_mut(4) {
                    px[0] = 255; // R
                    px[1] = 128; // G
                    px[2] = 64;  // B
                    px[3] = 255; // A
                }
                RecCrop {
                    bbox: [
                        [0.0, i as f32],
                        [w as f32, i as f32],
                        [w as f32, (i + 1) as f32],
                        [0.0, (i + 1) as f32],
                    ],
                    rec_w: w,
                    rgba,
                }
            })
            .collect();

        let batches = build_rec_batches(crops, REC_BATCH_SIZE);
        // 20 boxes / batch size 8 => 3 batches (8, 8, 4)
        assert_eq!(batches.len(), 3);
        assert_eq!(batches[0].bboxes.len(), 8);
        assert_eq!(batches[1].bboxes.len(), 8);
        assert_eq!(batches[2].bboxes.len(), 4);
        // Widths are monotonically ordered across buckets
        assert!(batches[0].max_w <= batches[1].max_w);
        assert!(batches[1].max_w <= batches[2].max_w);
        assert_eq!(batches[0].max_w, 80);
        assert_eq!(batches[2].max_w, 240);

        // Verify right-zero-padding on the first item of batch 0 (width 24 padded to max_w 80)
        let b0 = &batches[0];
        let plane = REC_HEIGHT * b0.max_w;
        assert_eq!(b0.tensor_data.len(), 8 * 3 * plane);
        // x=0 should have B=64/255, G=128/255, R=255/255
        assert!((b0.tensor_data[0] - 64.0 / 255.0).abs() < 1e-4);
        assert!((b0.tensor_data[plane] - 128.0 / 255.0).abs() < 1e-4);
        assert!((b0.tensor_data[plane * 2] - 1.0).abs() < 1e-4);
        // x=24..80 in row 0 should be zero-padded across all 3 channels
        for x in 24..b0.max_w {
            assert_eq!(b0.tensor_data[x], 0.0);
            assert_eq!(b0.tensor_data[plane + x], 0.0);
            assert_eq!(b0.tensor_data[plane * 2 + x], 0.0);
        }
    }

    fn draw_5x7_char(rgba: &mut [u8], img_w: usize, x0: usize, y0: usize, scale: usize, ch: char) {
        let rows: [u8; 7] = match ch {
            'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
            'B' => [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
            'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
            'D' => [0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C],
            'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
            'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
            'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
            'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
            'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
            'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
            'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
            'N' => [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
            'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
            'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
            'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
            'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
            'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
            'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
            'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11],
            'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
            '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
            '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
            '2' => [0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F],
            '3' => [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
            '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
            '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
            '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
            '-' => [0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00],
            _ => [0; 7],
        };
        for (ry, &bits) in rows.iter().enumerate() {
            for rx in 0..5 {
                if (bits & (1 << (4 - rx))) != 0 {
                    for sy in 0..scale {
                        for sx in 0..scale {
                            let px = x0 + rx * scale + sx;
                            let py = y0 + ry * scale + sy;
                            let off = (py * img_w + px) * 4;
                            if off + 3 < rgba.len() {
                                rgba[off] = 255;
                                rgba[off + 1] = 255;
                                rgba[off + 2] = 255;
                                rgba[off + 3] = 255;
                            }
                        }
                    }
                }
            }
        }
    }

    fn draw_text(rgba: &mut [u8], img_w: usize, x0: usize, y0: usize, scale: usize, text: &str) {
        for (i, ch) in text.chars().enumerate() {
            draw_5x7_char(rgba, img_w, x0 + i * (6 * scale), y0, scale, ch);
        }
    }

    #[test]
    fn batched_onnx_recognition_batches_dense_frame_and_skips_32_aligned_resize() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let models_dir = manifest_dir.join("resources").join("models");
        if !models_dir.join("ch_PP-OCRv4_det_infer.onnx").exists() {
            return;
        }
        init_engine(&models_dir).expect("init_engine failed");

        // 768x512 is already a multiple of 32 in both dimensions.
        let w = 768usize;
        let h = 512usize;
        let mut rgba = vec![16u8; w * h * 4];
        for px in rgba.chunks_exact_mut(4) {
            px[3] = 255;
        }

        // Render a 4x6 grid = 24 distinct high-contrast text labels of varying lengths.
        let labels = [
            "GOLD", "DIAMOND", "GALACTIC", "KYBER",
            "R7", "LOW-MO", "SCOURGE", "BESKAR",
            "MYTHIC", "EPIC", "RARE", "COMMON",
            "STELLAR", "RAINBOW", "DEFAULT", "ICONIC",
            "DROID", "RANK 12", "RANK 34", "RANK 50",
            "SELL", "WORK", "SWAP", "LOUNGE",
        ];
        for (idx, label) in labels.iter().enumerate() {
            let col = idx % 4;
            let row = idx / 4;
            let x = 24 + col * 184;
            let y = 24 + row * 80;
            draw_text(&mut rgba, w, x, y, 3, label);
        }

        let (res, stats) = detect_rgba_with_stats(&rgba, w, h, REC_BATCH_SIZE);
        let (res_b1, stats_b1) = detect_rgba_with_stats(&rgba, w, h, 1);
        assert!(res.ok, "batched OCR failed: {:?}", res.error);
        assert!(res_b1.ok, "batch-1 OCR failed: {:?}", res_b1.error);
        assert!(!stats.det_resized, "32-aligned input must skip second bilinear resize");
        assert!(
            stats.det_box_count >= 20,
            "expected >= 20 detected boxes on dense grid, got {}",
            stats.det_box_count
        );
        assert!(
            stats.rec_batches_run <= 4,
            "expected <= 4 batched rec.run calls for {} boxes, got {}",
            stats.det_box_count,
            stats.rec_batches_run
        );
        assert_eq!(
            stats_b1.rec_batches_run, stats_b1.det_box_count,
            "batch-1 baseline should run 1 rec call per box"
        );
        let joined_batched: String = res
            .texts
            .iter()
            .map(|t| t.text.to_uppercase())
            .collect::<Vec<_>>()
            .join(" ");
        let joined_b1: String = res_b1
            .texts
            .iter()
            .map(|t| t.text.to_uppercase())
            .collect::<Vec<_>>()
            .join(" ");
        println!(
            "Batched ({} calls for {} boxes): {}",
            stats.rec_batches_run, stats.det_box_count, joined_batched
        );
        println!(
            "Batch-1 ({} calls for {} boxes): {}",
            stats_b1.rec_batches_run, stats_b1.det_box_count, joined_b1
        );
        for expected in [
            "GOLD", "GALACTIC", "SCOURGE", "BESKAR", "STELLAR", "R7", "RARE", "COMMON", "ICONIC",
            "DROID", "RANK 12", "RANK 34", "SELL", "SWAP", "LOUNGE",
        ] {
            assert!(
                joined_batched.contains(expected),
                "expected '{expected}' in batched OCR output, got: {joined_batched}"
            );
            assert!(
                joined_b1.contains(expected),
                "expected '{expected}' in batch-1 OCR output, got: {joined_b1}"
            );
        }
        assert_eq!(
            res.texts.len(),
            res_b1.texts.len(),
            "batched and batch-1 row counts should match"
        );

        // Non-32-aligned input (640x360) should still resize up to 640x384.
        let non_aligned = vec![0u8; 640 * 360 * 4];
        let (res2, stats2) = detect_rgba_with_stats(&non_aligned, 640, 360, REC_BATCH_SIZE);
        assert!(res2.ok);
        assert!(stats2.det_resized);
        assert_eq!(res2.resized_image_width, 640);
        assert_eq!(res2.resized_image_height, 384);
    }

    #[test]
    #[ignore = "requires local screenshot fixtures under ~/.gemini/antigravity/brain"]
    fn native_rust_paddle_ocr_reads_real_fortnite_card() {
        let fixture = PathBuf::from(
            "C:/Users/gagee/.gemini/antigravity/brain/d9fc823c-1e95-494f-a168-98714f88eb2a/.user_uploaded/media_1797283806663_cc6ba0bf.jpg",
        );
        if !fixture.exists() {
            return;
        }
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let models_dir = manifest_dir.join("resources").join("models");
        let init_ms = init_engine(&models_dir).expect("init_engine failed");
        assert!(init_ms < 30_000);

        let res = detect_file(fixture.to_str().unwrap(), 960);
        assert!(res.ok, "OCR failed: {:?}", res.error);
        let joined: String = res
            .texts
            .iter()
            .map(|t| t.text.as_str())
            .collect::<Vec<_>>()
            .join(" | ");
        println!(
            "Native Rust PP-OCRv4 ran in {}ms ({} boxes): {}",
            res.elapsed_ms,
            res.texts.len(),
            joined
        );
        assert!(
            joined.to_uppercase().contains("LOW-MO"),
            "Expected LOW-MO in OCR output: {joined}"
        );
        assert!(
            joined.to_uppercase().contains("GALACTIC"),
            "Expected GALACTIC in OCR output: {joined}"
        );
        for tb in &res.texts {
            if tb.text.to_uppercase().contains("GALACTIC") || tb.text.to_uppercase().contains("LOW-MO") {
                println!(
                    "  [box] '{}' norm_x={:.3}..{:.3} norm_y={:.3}..{:.3}",
                    tb.text,
                    tb.bbox[0][0] / (res.resized_image_width as f32),
                    tb.bbox[2][0] / (res.resized_image_width as f32),
                    tb.bbox[0][1] / (res.resized_image_height as f32),
                    tb.bbox[2][1] / (res.resized_image_height as f32),
                );
            }
        }
    }

    #[test]
    #[ignore = "requires local screenshot fixtures under ~/.gemini/antigravity/brain"]
    fn purple_tier_isolator_reads_real_scourge_cards() {
        let cases = [
            (
                "RO-TOR",
                "C:/Users/gagee/.gemini/antigravity/brain/d9fc823c-1e95-494f-a168-98714f88eb2a/.user_uploaded/media_1797364365735_31c14fc4.jpg",
                (0.24f64, 0.34f64, 0.24f64, 0.06f64),
            ),
            (
                "LOW-MO",
                "C:/Users/gagee/.gemini/antigravity/brain/d9fc823c-1e95-494f-a168-98714f88eb2a/.user_uploaded/media_1797364365743_37144b95.jpg",
                (0.24f64, 0.34f64, 0.24f64, 0.06f64),
            ),
        ];
        if !cases.iter().any(|(_, path_str, _)| PathBuf::from(path_str).exists()) {
            return;
        }
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let models_dir = manifest_dir.join("resources").join("models");
        let _ = init_engine(&models_dir).expect("init_engine failed");

        for (label, path_str, (fx, fy, fw, fh)) in cases {
            let p = PathBuf::from(path_str);
            if !p.exists() {
                continue;
            }
            let img = image::open(&p).expect("open scourge fixture").to_rgba8();
            let sw = img.width() as usize;
            let sh = img.height() as usize;
            let x0 = ((sw as f64) * fx).floor() as usize;
            let y0 = ((sh as f64) * fy).floor() as usize;
            let cw = (((sw as f64) * fw).ceil() as usize).min(sw - x0);
            let ch = (((sh as f64) * fh).ceil() as usize).min(sh - y0);
            let mut crop = vec![0u8; cw * ch * 4];
            for row in 0..ch {
                let s_off = ((y0 + row) * sw + x0) * 4;
                let d_off = row * cw * 4;
                crop[d_off..d_off + cw * 4].copy_from_slice(&img.as_raw()[s_off..s_off + cw * 4]);
            }
            // Upscale to 512w just like watcher.rs purple pass
            let dw = 512usize;
            let dh = (((ch as f64) * (dw as f64) / (cw as f64)).round() as usize).max(32);
            let scaled = resize_rgba_bilinear(&crop, cw, ch, dw, dh);
            let iso = crate::capture::isolate_purple_tier_rgba(&scaled);
            let res = detect_rgba(&iso, dw, dh);
            assert!(res.ok, "Scourge purple OCR failed on {label}: {:?}", res.error);
            let joined: String = res
                .texts
                .iter()
                .map(|t| t.text.to_uppercase())
                .collect::<Vec<_>>()
                .join(" ");
            println!("Scourge purple-pass [{label}] in {}ms -> {joined}", res.elapsed_ms);
            assert!(
                joined.contains("SCOURG") || joined.contains("SGOUPOE") || joined.contains("SCOLAGE"),
                "Expected SCOURGE token in purple-pass output for {label}, got: {joined}"
            );
        }
    }
}
