use crate::capture::resize_rgba_bilinear;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::ops::Range;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

const REC_HEIGHT: usize = 48;
const REC_MAX_BATCH_SIZE: usize = 8;
const REC_MAX_WIDTH_RATIO: f32 = 1.35;
const REC_MIN_WIDTH_SPREAD: usize = 32;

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

impl OcrDetectResult {
    fn err(
        elapsed_ms: u64,
        resized_image_width: usize,
        resized_image_height: usize,
        message: impl Into<String>,
    ) -> Self {
        Self {
            ok: false,
            elapsed_ms,
            texts: vec![],
            resized_image_width,
            resized_image_height,
            engine: "rust_ort_paddle".into(),
            error: Some(message.into()),
        }
    }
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
    det: Mutex<Session>,
    rec: Mutex<Session>,
    dict: Vec<String>,
    rec_supports_batch: AtomicBool,
}

static ENGINE: OnceLock<PaddleEngine> = OnceLock::new();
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
    crate::lock_or_recover(status_cell(), "ocr::STATUS").clone()
}

fn build_ort_session(
    env: &Environment,
    model_label: &str,
    model_path: &Path,
) -> Result<Session, String> {
    Session::builder(env)
        .map_err(|e| e.to_string())?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| e.to_string())?
        .with_intra_threads(2)
        .map_err(|e| e.to_string())?
        .with_inter_threads(1)
        .map_err(|e| e.to_string())?
        .commit_from_file(model_path)
        .map_err(|e| format!("Failed loading {model_label} model {}: {e}", model_path.display()))
}

pub fn init_engine(models_dir: &Path) -> Result<u64, String> {
    {
        let mut st = crate::lock_or_recover(status_cell(), "ocr::STATUS");
        if st.ready || ENGINE.get().is_some() {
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

        let det = build_ort_session(&env, "det", &det_path)?;
        let rec = build_ort_session(&env, "rec", &rec_path)?;

        Ok(PaddleEngine {
            _env: env,
            det: Mutex::new(det),
            rec: Mutex::new(rec),
            dict,
            rec_supports_batch: AtomicBool::new(true),
        })
    })();

    let elapsed = t0.elapsed().as_millis() as u64;
    match init_res {
        Ok(engine) => {
            let _ = ENGINE.set(engine);
            let mut st = crate::lock_or_recover(status_cell(), "ocr::STATUS");
            st.ready = true;
            st.loading = false;
            st.error = None;
            st.init_ms = elapsed;
            Ok(elapsed)
        }
        Err(err) => {
            let mut st = crate::lock_or_recover(status_cell(), "ocr::STATUS");
            st.ready = false;
            st.loading = false;
            st.error = Some(err.clone());
            Err(err)
        }
    }
}

/// Standard PP-OCRv4 DBNet detector ImageNet channel mean/std (applied in BGR order).
const DET_MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const DET_STD: [f32; 3] = [0.229, 0.224, 0.225];

/// Standard PP-OCRv4 DBNet binarization probability threshold.
const DET_DB_THRESH: f32 = 0.3;

/// Maximum horizontal gap (as a multiple of adjacent box height) allowed when merging
/// boxes on the same horizontal row. Normal word spacing is well below 1.0x height,
/// while separate UI columns (e.g. Droid name + right-column button or rarity pill)
/// exceed 1.5x height.
const ROW_MERGE_MAX_GAP_RATIO: f32 = 1.5;

/// Zero-pads an RGBA image on the right and bottom to `(padded_w, padded_h)` without
/// stretching or distorting the source pixels.
fn pad_rgba_right_bottom(
    rgba: &[u8],
    width: usize,
    height: usize,
    padded_w: usize,
    padded_h: usize,
) -> Vec<u8> {
    let mut out = vec![0u8; padded_w * padded_h * 4];
    let copy_w = width.min(padded_w);
    let copy_h = height.min(padded_h);
    let row_bytes = copy_w * 4;
    for y in 0..copy_h {
        let s_off = y * width * 4;
        let d_off = y * padded_w * 4;
        out[d_off..d_off + row_bytes].copy_from_slice(&rgba[s_off..s_off + row_bytes]);
    }
    out
}

/// Converts RGBA pixels into PP-OCRv4 DBNet detector CHW BGR float32 tensor buffer `[1, 3, h, w]`
/// with ImageNet mean/std normalization: `((px / 255.0) - mean) / std`.
fn rgba_to_det_bgr_chw(rgba: &[u8], w: usize, h: usize) -> Vec<f32> {
    let plane = w * h;
    let mut out = vec![0.0f32; plane * 3];
    let inv255 = 1.0f32 / 255.0f32;
    let inv_std_b = 1.0f32 / DET_STD[0];
    let inv_std_g = 1.0f32 / DET_STD[1];
    let inv_std_r = 1.0f32 / DET_STD[2];
    for (idx, px) in rgba.chunks_exact(4).take(plane).enumerate() {
        out[idx] = ((px[2] as f32) * inv255 - DET_MEAN[0]) * inv_std_b;             // B
        out[plane + idx] = ((px[1] as f32) * inv255 - DET_MEAN[1]) * inv_std_g;     // G
        out[plane * 2 + idx] = ((px[0] as f32) * inv255 - DET_MEAN[2]) * inv_std_r; // R
    }
    out
}

/// Converts RGBA pixels into PP-OCRv4 recognition CHW BGR float32 tensor buffer `[1, 3, h, w]`
/// normalized to `[-1.0, 1.0]` via `(px / 255.0 - 0.5) / 0.5`.
fn rgba_to_rec_bgr_chw(rgba: &[u8], w: usize, h: usize) -> Vec<f32> {
    let plane = w * h;
    let mut out = vec![0.0f32; plane * 3];
    let scale = 2.0f32 / 255.0f32;
    for (idx, px) in rgba.chunks_exact(4).take(plane).enumerate() {
        out[idx] = (px[2] as f32) * scale - 1.0;             // B
        out[plane + idx] = (px[1] as f32) * scale - 1.0;     // G
        out[plane * 2 + idx] = (px[0] as f32) * scale - 1.0; // R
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

fn validate_rec_tensor_shape(shape: &[i64], slice_len: usize) -> Option<(usize, usize)> {
    if shape.len() < 3 {
        return None;
    }
    let seq_len = usize::try_from(shape[1]).ok()?;
    let num_classes = usize::try_from(shape[2]).ok()?;
    if seq_len == 0 || num_classes == 0 {
        return None;
    }
    let needed = seq_len.checked_mul(num_classes)?;
    if slice_len < needed {
        return None;
    }
    Some((seq_len, num_classes))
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

/// Clamps a detected box from `(out_w, out_h)` space back to the original unpadded
/// `(orig_w, orig_h)` image bounds, returning `None` if the clamped box is too small.
fn clamp_det_box_to_orig(
    box_coords: (usize, usize, usize, usize),
    out_w: usize,
    out_h: usize,
    det_w: usize,
    det_h: usize,
    orig_w: usize,
    orig_h: usize,
) -> Option<(usize, usize, usize, usize)> {
    let (raw_x0, raw_y0, raw_x1, raw_y1) = box_coords;
    let (x0, y0, x1, y1) = if out_w == det_w && out_h == det_h {
        (
            raw_x0.min(orig_w),
            raw_y0.min(orig_h),
            raw_x1.min(orig_w),
            raw_y1.min(orig_h),
        )
    } else {
        let sx = (det_w as f32) / (out_w.max(1) as f32);
        let sy = (det_h as f32) / (out_h.max(1) as f32);
        (
            ((raw_x0 as f32) * sx).floor().clamp(0.0, orig_w as f32) as usize,
            ((raw_y0 as f32) * sy).floor().clamp(0.0, orig_h as f32) as usize,
            ((raw_x1 as f32) * sx).ceil().clamp(0.0, orig_w as f32) as usize,
            ((raw_y1 as f32) * sy).ceil().clamp(0.0, orig_h as f32) as usize,
        )
    };
    if x1.saturating_sub(x0) > 4 && y1.saturating_sub(y0) > 4 {
        Some((x0, y0, x1, y1))
    } else {
        None
    }
}

/// Groups recognized boxes on the same horizontal midline, splitting separate columns
/// whenever the horizontal gap between adjacent boxes exceeds `pair_h * ROW_MERGE_MAX_GAP_RATIO`.
fn group_boxes_by_row(lines: Vec<OcrTextBox>) -> Vec<OcrTextBox> {
    if lines.is_empty() {
        return lines;
    }
    let avg_h: f32 = lines
        .iter()
        .map(|l| (l.bbox[2][1] - l.bbox[0][1]).abs())
        .sum::<f32>()
        / (lines.len() as f32);

    let mut row_bands: Vec<Vec<OcrTextBox>> = Vec::new();
    for item in lines {
        let mid = (item.bbox[0][1] + item.bbox[2][1]) * 0.5;
        if let Some(g) = row_bands.iter_mut().find(|g| {
            let g_mid = (g[0].bbox[0][1] + g[0].bbox[2][1]) * 0.5;
            (g_mid - mid).abs() < avg_h * 0.5
        }) {
            g.push(item);
        } else {
            row_bands.push(vec![item]);
        }
    }

    let mut merged: Vec<OcrTextBox> = Vec::with_capacity(row_bands.len());
    for mut band in row_bands {
        band.sort_by(|a, b| a.bbox[0][0].total_cmp(&b.bbox[0][0]));

        let mut chunks: Vec<Vec<OcrTextBox>> = Vec::new();
        let mut cur_max_x = f32::NEG_INFINITY;
        let mut cur_prev_h = 0.0f32;

        for item in band {
            let item_left = item.bbox[0][0].min(item.bbox[3][0]);
            let item_right = item.bbox[1][0].max(item.bbox[2][0]);
            let item_h = (item.bbox[2][1] - item.bbox[0][1]).abs().max(1.0);

            if let Some(cur) = chunks.last_mut() {
                let gap = item_left - cur_max_x;
                let pair_h = ((cur_prev_h + item_h) * 0.5).max(1.0);
                if gap <= pair_h * ROW_MERGE_MAX_GAP_RATIO {
                    cur.push(item);
                    cur_max_x = cur_max_x.max(item_right);
                    cur_prev_h = item_h;
                    continue;
                }
            }
            cur_max_x = item_right;
            cur_prev_h = item_h;
            chunks.push(vec![item]);
        }

        for chunk in chunks {
            let text = chunk
                .iter()
                .map(|x| x.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            let mean = chunk.iter().map(|x| x.mean).sum::<f32>() / (chunk.len() as f32);
            let mut min_x = f32::INFINITY;
            let mut min_y = f32::INFINITY;
            let mut max_x = f32::NEG_INFINITY;
            let mut max_y = f32::NEG_INFINITY;
            for member in &chunk {
                for pt in &member.bbox {
                    if pt[0] < min_x {
                        min_x = pt[0];
                    }
                    if pt[1] < min_y {
                        min_y = pt[1];
                    }
                    if pt[0] > max_x {
                        max_x = pt[0];
                    }
                    if pt[1] > max_y {
                        max_y = pt[1];
                    }
                }
            }
            let bbox = [
                [min_x, min_y],
                [max_x, min_y],
                [max_x, max_y],
                [min_x, max_y],
            ];
            merged.push(OcrTextBox { text, mean, bbox });
        }
    }
    merged.sort_by(|a, b| {
        a.bbox[0][1]
            .total_cmp(&b.bbox[0][1])
            .then_with(|| a.bbox[0][0].total_cmp(&b.bbox[0][0]))
    });
    merged
}

struct PreparedRecBox {
    orig_idx: usize,
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
    rec_w: usize,
    chw: Vec<f32>,
}

/// Partitions width-sorted recognition boxes into bounded micro-batches.
/// Caps batch size to `REC_MAX_BATCH_SIZE` and bounds width spread so wide boxes
/// do not force excessive right-edge zero padding on narrow boxes.
fn plan_rec_batches(sorted_widths: &[usize]) -> Vec<Range<usize>> {
    let mut batches = Vec::new();
    let mut start = 0usize;
    while start < sorted_widths.len() {
        let first_w = sorted_widths[start];
        let max_allowed_w = (((first_w as f32) * REC_MAX_WIDTH_RATIO).ceil() as usize)
            .max(first_w.saturating_add(REC_MIN_WIDTH_SPREAD));
        let mut end = start + 1;
        while end < sorted_widths.len()
            && (end - start) < REC_MAX_BATCH_SIZE
            && sorted_widths[end] <= max_allowed_w
        {
            end += 1;
        }
        batches.push(start..end);
        start = end;
    }
    batches
}

/// Packs a micro-batch of CHW BGR float32 crops into `[batch, 3, rec_h, batch_max_w]`
/// with right-edge zero padding (`0.0f32`, matching standard PP-OCRv4 `[-1.0, 1.0]` padding).
fn pack_rec_batch_chw(batch: &[PreparedRecBox], rec_h: usize) -> (Vec<f32>, usize) {
    let batch_len = batch.len();
    let max_w = batch.iter().map(|b| b.rec_w).max().unwrap_or(0);
    let dst_plane = rec_h * max_w;
    let dst_item_stride = 3 * dst_plane;
    let mut out = vec![0.0f32; batch_len * dst_item_stride];

    for (b_idx, item) in batch.iter().enumerate() {
        let src_w = item.rec_w;
        let src_plane = rec_h * src_w;
        let item_dst_base = b_idx * dst_item_stride;
        for c in 0..3 {
            let src_c_base = c * src_plane;
            let dst_c_base = item_dst_base + c * dst_plane;
            if src_w == max_w {
                out[dst_c_base..dst_c_base + dst_plane]
                    .copy_from_slice(&item.chw[src_c_base..src_c_base + src_plane]);
            } else {
                for y in 0..rec_h {
                    let s_off = src_c_base + y * src_w;
                    let d_off = dst_c_base + y * max_w;
                    out[d_off..d_off + src_w].copy_from_slice(&item.chw[s_off..s_off + src_w]);
                }
            }
        }
    }
    (out, max_w)
}

/// Runs a single `[1, 3, rec_h, rec_w]` CHW buffer through `engine.rec`, locking `rec`
/// only for `rec.run` and logit extraction, then running `decode_ctc` outside the lock.
fn run_rec_single(
    engine: &PaddleEngine,
    rec_w: usize,
    rec_h: usize,
    chw: Vec<f32>,
) -> Result<(String, f32), String> {
    let rec_tensor = Tensor::from_array(([1usize, 3, rec_h, rec_w], chw))
        .map_err(|e| format!("Failed creating rec tensor: {e}"))?;

    let (logits, seq_len, num_classes) = {
        let mut rec = crate::lock_or_recover(&engine.rec, "ocr::ENGINE.rec");
        let rec_outputs = rec
            .run(ort::inputs![rec_tensor])
            .map_err(|e| format!("PaddleOCR rec run failed: {e}"))?;
        let (r_shape, r_slice) = rec_outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Failed extracting rec output: {e}"))?;
        let (seq_len, num_classes) = validate_rec_tensor_shape(&r_shape, r_slice.len())
            .ok_or_else(|| format!("Invalid rec output shape: {:?}", r_shape))?;
        let needed = seq_len * num_classes;
        (r_slice[..needed].to_vec(), seq_len, num_classes)
    };

    Ok(decode_ctc(&engine.dict, &logits, seq_len, num_classes))
}

/// Runs a width-grouped micro-batch through `engine.rec`, locking `rec` only for `rec.run`
/// and logit extraction, then decoding CTC outside the lock.
fn try_run_rec_batch(
    engine: &PaddleEngine,
    batch: &[PreparedRecBox],
) -> Result<Vec<(String, f32)>, String> {
    let batch_len = batch.len();
    let (packed, max_w) = pack_rec_batch_chw(batch, REC_HEIGHT);
    let batch_tensor = Tensor::from_array(([batch_len, 3, REC_HEIGHT, max_w], packed))
        .map_err(|e| format!("Failed creating batched rec tensor: {e}"))?;

    let (logits, seq_len, num_classes) = {
        let mut rec = crate::lock_or_recover(&engine.rec, "ocr::ENGINE.rec");
        let rec_outputs = rec
            .run(ort::inputs![batch_tensor])
            .map_err(|e| format!("Batched PaddleOCR rec run failed: {e}"))?;
        let (r_shape, r_slice) = rec_outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Failed extracting batched rec output: {e}"))?;
        if r_shape.len() < 3 || usize::try_from(r_shape[0]).ok() != Some(batch_len) {
            return Err(format!("Unexpected batched rec output shape: {:?}", r_shape));
        }
        let (seq_len, num_classes) = validate_rec_tensor_shape(&r_shape, r_slice.len())
            .ok_or_else(|| format!("Invalid batched rec output shape: {:?}", r_shape))?;
        let item_elems = seq_len
            .checked_mul(num_classes)
            .ok_or_else(|| format!("Overflow in batched rec output shape: {:?}", r_shape))?;
        let total_elems = batch_len
            .checked_mul(item_elems)
            .ok_or_else(|| format!("Overflow in batched rec output total size: {:?}", r_shape))?;
        if r_slice.len() < total_elems {
            return Err(format!(
                "Invalid batched rec output size: {} < {}",
                r_slice.len(),
                total_elems
            ));
        }
        (r_slice[..total_elems].to_vec(), seq_len, num_classes)
    };

    let item_stride = seq_len * num_classes;
    let mut results = Vec::with_capacity(batch_len);
    for b_idx in 0..batch_len {
        let slice = &logits[b_idx * item_stride..(b_idx + 1) * item_stride];
        results.push(decode_ctc(&engine.dict, slice, seq_len, num_classes));
    }
    Ok(results)
}

/// Recognizes a micro-batch with automatic fallback to batch-1 if the loaded `rec` model
/// rejects a dynamic batch dimension greater than 1.
fn recognize_micro_batch(
    engine: &PaddleEngine,
    batch: &[PreparedRecBox],
) -> Vec<Option<(String, f32)>> {
    let allow_batch = batch.len() > 1 && engine.rec_supports_batch.load(Ordering::Relaxed);
    recognize_micro_batch_with_mode(engine, batch, allow_batch)
}

fn recognize_micro_batch_with_mode(
    engine: &PaddleEngine,
    batch: &[PreparedRecBox],
    allow_batch: bool,
) -> Vec<Option<(String, f32)>> {
    if allow_batch && batch.len() > 1 {
        if let Ok(decoded) = try_run_rec_batch(engine, batch) {
            return decoded.into_iter().map(Some).collect();
        }
        let mut fallback = Vec::with_capacity(batch.len());
        let mut any_ok = false;
        for item in batch {
            match run_rec_single(engine, item.rec_w, REC_HEIGHT, item.chw.clone()) {
                Ok(res) => {
                    any_ok = true;
                    fallback.push(Some(res));
                }
                Err(_) => fallback.push(None),
            }
        }
        if any_ok {
            engine.rec_supports_batch.store(false, Ordering::Relaxed);
        }
        return fallback;
    }

    batch
        .iter()
        .map(|item| run_rec_single(engine, item.rec_w, REC_HEIGHT, item.chw.clone()).ok())
        .collect()
}

pub(crate) fn rect_intersects_any(
    bx0: f32,
    by0: f32,
    bx1: f32,
    by1: f32,
    skip_rects: &[(f32, f32, f32, f32)],
) -> bool {
    skip_rects.iter().any(|&(sx0, sy0, sx1, sy1)| {
        sx1 > sx0 && sy1 > sy0 && bx0 < sx1 && bx1 > sx0 && by0 < sy1 && by1 > sy0
    })
}

pub(crate) fn box_intersects_skip_rects(
    tb: &OcrTextBox,
    img_w: usize,
    img_h: usize,
    skip_rects: &[(f32, f32, f32, f32)],
) -> bool {
    if skip_rects.is_empty() {
        return false;
    }
    let rw = img_w.max(1) as f32;
    let rh = img_h.max(1) as f32;
    let bx0 = tb.bbox.iter().map(|p| p[0]).fold(f32::INFINITY, f32::min) / rw;
    let by0 = tb.bbox.iter().map(|p| p[1]).fold(f32::INFINITY, f32::min) / rh;
    let bx1 = tb.bbox.iter().map(|p| p[0]).fold(f32::NEG_INFINITY, f32::max) / rw;
    let by1 = tb.bbox.iter().map(|p| p[1]).fold(f32::NEG_INFINITY, f32::max) / rh;
    rect_intersects_any(bx0, by0, bx1, by1, skip_rects)
}

/// Drops raw OCR boxes intersecting any normalized `(x0, y0, x1, y1)` skip rectangle before
/// grouping boxes on the same horizontal midline into rows.
pub(crate) fn filter_and_group_boxes(
    raw_lines: Vec<OcrTextBox>,
    img_w: usize,
    img_h: usize,
    skip_rects: &[(f32, f32, f32, f32)],
) -> Vec<OcrTextBox> {
    let filtered = if skip_rects.is_empty() {
        raw_lines
    } else {
        raw_lines
            .into_iter()
            .filter(|tb| !box_intersects_skip_rects(tb, img_w, img_h, skip_rects))
            .collect()
    };
    group_boxes_by_row(filtered)
}

pub fn detect_rgba(rgba: &[u8], width: usize, height: usize) -> OcrDetectResult {
    detect_rgba_excluding(rgba, width, height, &[])
}

pub fn detect_rgba_excluding(
    rgba: &[u8],
    width: usize,
    height: usize,
    skip_rects: &[(f32, f32, f32, f32)],
) -> OcrDetectResult {
    let t0 = Instant::now();
    if width == 0 || height == 0 || rgba.len() < width * height * 4 {
        return OcrDetectResult::err(0, width, height, "Truncated or empty RGBA buffer");
    }

    let Some(engine) = ENGINE.get() else {
        return OcrDetectResult::err(0, width, height, "PaddleOCR still warming up");
    };

    // 1. Right/bottom zero-pad to multiple of 32 for PP-OCRv4 DBNet detector (preserves aspect ratio, lock-free CPU preprocessing).
    let det_w = (((width + 31) / 32) * 32).max(32);
    let det_h = (((height + 31) / 32) * 32).max(32);
    let padded = pad_rgba_right_bottom(rgba, width, height, det_w, det_h);
    let det_input_vec = rgba_to_det_bgr_chw(&padded, det_w, det_h);

    let det_tensor = match Tensor::from_array(([1usize, 3, det_h, det_w], det_input_vec)) {
        Ok(t) => t,
        Err(e) => {
            return OcrDetectResult::err(
                t0.elapsed().as_millis() as u64,
                width,
                height,
                e.to_string(),
            );
        }
    };

    // Lock `det` only for DBNet inference and copying the probability map out.
    let (prob_map, out_w, out_h) = {
        let mut det = crate::lock_or_recover(&engine.det, "ocr::ENGINE.det");
        let det_outputs = match det.run(ort::inputs![det_tensor]) {
            Ok(o) => o,
            Err(e) => {
                return OcrDetectResult::err(
                    t0.elapsed().as_millis() as u64,
                    width,
                    height,
                    e.to_string(),
                );
            }
        };
        let (shape, prob_slice) = match det_outputs[0].try_extract_tensor::<f32>() {
            Ok(v) => v,
            Err(e) => {
                return OcrDetectResult::err(
                    t0.elapsed().as_millis() as u64,
                    width,
                    height,
                    e.to_string(),
                );
            }
        };
        if shape.len() < 4 {
            return OcrDetectResult::err(
                t0.elapsed().as_millis() as u64,
                width,
                height,
                format!("Unexpected det output rank: {}", shape.len()),
            );
        }
        let out_h = shape[2].max(0) as usize;
        let out_w = shape[3].max(0) as usize;
        let n = out_h.saturating_mul(out_w);
        if out_h == 0 || out_w == 0 || prob_slice.len() < n {
            return OcrDetectResult::err(
                t0.elapsed().as_millis() as u64,
                width,
                height,
                format!("Invalid det output shape: {}x{}", out_w, out_h),
            );
        }
        (prob_slice[..n].to_vec(), out_w, out_h)
    };

    // 2. Extract text boxes, clamp back to unpadded (width, height), and prepare recognition crops completely outside any lock.
    let det_boxes: Vec<(usize, usize, usize, usize)> =
        extract_text_boxes(&prob_map, out_w, out_h, DET_DB_THRESH)
            .into_iter()
            .filter_map(|b| clamp_det_box_to_orig(b, out_w, out_h, det_w, det_h, width, height))
            .collect();
    let mut prepared: Vec<PreparedRecBox> = Vec::with_capacity(det_boxes.len());
    let orig_w_f = width.max(1) as f32;
    let orig_h_f = height.max(1) as f32;
    for (orig_idx, (x0, y0, x1, y1)) in det_boxes.into_iter().enumerate() {
        let cw = x1 - x0;
        let ch = y1 - y0;
        if !skip_rects.is_empty()
            && rect_intersects_any(
                (x0 as f32) / orig_w_f,
                (y0 as f32) / orig_h_f,
                (x1 as f32) / orig_w_f,
                (y1 as f32) / orig_h_f,
                skip_rects,
            )
        {
            continue;
        }
        let crop = crop_rgba(rgba, width, x0, y0, x1, y1);
        let rec_w = (((cw as f32) * (REC_HEIGHT as f32) / (ch.max(1) as f32)).round() as usize)
            .clamp(8, 2048);
        let rec_img = resize_rgba_bilinear(&crop, cw, ch, rec_w, REC_HEIGHT);
        let chw = rgba_to_rec_bgr_chw(&rec_img, rec_w, REC_HEIGHT);
        prepared.push(PreparedRecBox {
            orig_idx,
            x0,
            y0,
            x1,
            y1,
            rec_w,
            chw,
        });
    }

    // 3. Sort candidate boxes by resized width and recognize in bounded micro-batches.
    prepared.sort_by_key(|b| b.rec_w);
    let sorted_widths: Vec<usize> = prepared.iter().map(|b| b.rec_w).collect();
    let batches = plan_rec_batches(&sorted_widths);

    let mut indexed_lines: Vec<(usize, OcrTextBox)> = Vec::with_capacity(prepared.len());
    for range in batches {
        let batch = &prepared[range];
        let decoded = recognize_micro_batch(engine, batch);
        for (item, res) in batch.iter().zip(decoded.into_iter()) {
            let Some((text, mean)) = res else {
                continue;
            };
            if mean >= 0.5 && !text.trim().is_empty() {
                indexed_lines.push((
                    item.orig_idx,
                    OcrTextBox {
                        text,
                        mean,
                        bbox: [
                            [item.x0 as f32, item.y0 as f32],
                            [item.x1 as f32, item.y0 as f32],
                            [item.x1 as f32, item.y1 as f32],
                            [item.x0 as f32, item.y1 as f32],
                        ],
                    },
                ));
            }
        }
    }

    // Restore original detection order before row grouping for deterministic equivalence.
    indexed_lines.sort_by_key(|(orig_idx, _)| *orig_idx);
    let raw_lines: Vec<OcrTextBox> = indexed_lines.into_iter().map(|(_, tb)| tb).collect();

    let grouped = filter_and_group_boxes(raw_lines, width, height, skip_rects);
    OcrDetectResult {
        ok: true,
        elapsed_ms: t0.elapsed().as_millis() as u64,
        texts: grouped,
        resized_image_width: width,
        resized_image_height: height,
        engine: "rust_ort_paddle".into(),
        error: None,
    }
}

pub fn detect_file(file_path: &str, max_width: usize) -> OcrDetectResult {
    let t0 = Instant::now();
    let img = match image::open(file_path) {
        Ok(i) => i.to_rgba8(),
        Err(e) => {
            return OcrDetectResult::err(
                t0.elapsed().as_millis() as u64,
                0,
                0,
                format!("Failed opening image: {e}"),
            );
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

    fn make_box(text: &str, x0: f32, y0: f32, x1: f32, y1: f32) -> OcrTextBox {
        make_box_with_mean(x0, y0, x1, y1, text, 0.95)
    }

    fn make_box_with_mean(
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        text: &str,
        mean: f32,
    ) -> OcrTextBox {
        OcrTextBox {
            text: text.to_string(),
            mean,
            bbox: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
        }
    }

    #[test]
    fn det_normalizer_applies_imagenet_mean_std_in_bgr_order() {
        // 2x1 RGBA: pixel 0 = black (0,0,0,255), pixel 1 = pure red (255,0,0,255)
        let rgba = [0u8, 0, 0, 255, 255, 0, 0, 255];
        let out = rgba_to_det_bgr_chw(&rgba, 2, 1);
        assert_eq!(out.len(), 6);
        let plane = 2;

        // Pixel 0 (black): (0 - mean) / std
        assert!((out[0] - (-DET_MEAN[0] / DET_STD[0])).abs() < 1e-4);
        assert!((out[plane] - (-DET_MEAN[1] / DET_STD[1])).abs() < 1e-4);
        assert!((out[plane * 2] - (-DET_MEAN[2] / DET_STD[2])).abs() < 1e-4);

        // Pixel 1 (R=255, G=0, B=0): B=0, G=0, R=1 -> R plane is (1 - 0.406)/0.225
        assert!((out[1] - (-DET_MEAN[0] / DET_STD[0])).abs() < 1e-4);
        assert!((out[plane + 1] - (-DET_MEAN[1] / DET_STD[1])).abs() < 1e-4);
        assert!((out[plane * 2 + 1] - ((1.0 - DET_MEAN[2]) / DET_STD[2])).abs() < 1e-4);
    }

    #[test]
    fn rec_normalizer_maps_pixels_to_minus_one_plus_one_in_bgr_order() {
        // 2x1 RGBA: pixel 0 = (0, 128, 255, 255), pixel 1 = (255, 255, 255, 255)
        let rgba = [0u8, 128, 255, 255, 255, 255, 255, 255];
        let out = rgba_to_rec_bgr_chw(&rgba, 2, 1);
        assert_eq!(out.len(), 6);
        let plane = 2;

        // Pixel 0: B=255 -> +1.0, G=128 -> ~0.0039, R=0 -> -1.0
        assert!((out[0] - 1.0).abs() < 1e-4);
        assert!((out[plane] - (128.0 * 2.0 / 255.0 - 1.0)).abs() < 1e-4);
        assert!((out[plane * 2] - (-1.0)).abs() < 1e-4);

        // Pixel 1: white -> +1.0 across all channels, bounded in [-1, 1]
        for &v in &out {
            assert!((-1.0001..=1.0001).contains(&v), "out of [-1, 1]: {v}");
        }
        assert!((out[1] - 1.0).abs() < 1e-4);
        assert!((out[plane + 1] - 1.0).abs() < 1e-4);
        assert!((out[plane * 2 + 1] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn pad_rgba_right_bottom_preserves_pixels_and_zero_fills_border() {
        let orig_w = 5usize;
        let orig_h = 3usize;
        let pad_w = 32usize;
        let pad_h = 32usize;
        let mut src = vec![0u8; orig_w * orig_h * 4];
        for y in 0..orig_h {
            for x in 0..orig_w {
                let o = (y * orig_w + x) * 4;
                src[o] = (x * 40 + 10) as u8;
                src[o + 1] = (y * 60 + 20) as u8;
                src[o + 2] = 200;
                src[o + 3] = 255;
            }
        }

        let padded = pad_rgba_right_bottom(&src, orig_w, orig_h, pad_w, pad_h);
        assert_eq!(padded.len(), pad_w * pad_h * 4);

        for y in 0..pad_h {
            for x in 0..pad_w {
                let d = (y * pad_w + x) * 4;
                if x < orig_w && y < orig_h {
                    let s = (y * orig_w + x) * 4;
                    assert_eq!(&padded[d..d + 4], &src[s..s + 4]);
                } else {
                    assert_eq!(&padded[d..d + 4], &[0, 0, 0, 0]);
                }
            }
        }
    }

    #[test]
    fn extract_text_boxes_respects_dbnet_threshold_and_clamps_to_orig_bounds() {
        let det_w = 64usize;
        let det_h = 32usize;
        let orig_w = 50usize;
        let orig_h = 24usize;
        let mut prob = vec![0.05f32; det_w * det_h]; // weak noise above old 0.03, below 0.3

        // Valid text blob near right edge of original image (x=38..49, y=8..16)
        for y in 8..16 {
            for x in 38..49 {
                prob[y * det_w + x] = 0.85;
            }
        }
        // Spurious blob purely inside right padding region (x=54..62, y=8..16)
        for y in 8..16 {
            for x in 54..62 {
                prob[y * det_w + x] = 0.90;
            }
        }

        let raw_boxes = extract_text_boxes(&prob, det_w, det_h, DET_DB_THRESH);
        assert_eq!(raw_boxes.len(), 2, "Should ignore 0.05 noise and find 2 high-prob blobs");

        let clamped: Vec<_> = raw_boxes
            .into_iter()
            .filter_map(|b| clamp_det_box_to_orig(b, det_w, det_h, det_w, det_h, orig_w, orig_h))
            .collect();
        assert_eq!(clamped.len(), 1, "Padding-only blob must be discarded after clamping");
        let (x0, y0, x1, y1) = clamped[0];
        assert!(x0 < orig_w && x1 <= orig_w);
        assert!(y0 < orig_h && y1 <= orig_h);
        assert_eq!(x1, orig_w, "Unclipped edge box should clamp cleanly to orig_w");
    }

    #[test]
    fn group_boxes_by_row_merges_multi_word_names_but_splits_distant_columns() {
        // Row 1 (y=40..64, h=24): multi-word Droid name "BATTLE" + "DROID" (gap=10px <= 24*1.5=36)
        // plus right-column button "SWAP" + "2/2" (gap=140px > 36)
        // Row 2 (y=90..110, h=20): "KYBER" (x=80..150) and adjacent rarity pill "RARE" (x=210..270, gap=60px > 20*1.5=30)
        let boxes = vec![
            make_box_with_mean(80.0, 40.0, 150.0, 64.0, "BATTLE", 0.95),
            make_box_with_mean(160.0, 42.0, 225.0, 64.0, "DROID", 0.93),
            make_box_with_mean(365.0, 42.0, 425.0, 62.0, "SWAP", 0.92),
            make_box_with_mean(433.0, 42.0, 470.0, 62.0, "2/2", 0.94),
            make_box_with_mean(80.0, 90.0, 150.0, 110.0, "KYBER", 0.96),
            make_box_with_mean(210.0, 90.0, 270.0, 110.0, "RARE", 0.97),
        ];

        let grouped = group_boxes_by_row(boxes);
        assert_eq!(grouped.len(), 4, "Expected 4 unglued boxes, got: {:?}", grouped);

        assert_eq!(grouped[0].text, "BATTLE DROID");
        assert_eq!(grouped[0].bbox[0], [80.0, 40.0]);
        assert_eq!(grouped[0].bbox[2], [225.0, 64.0]);

        assert_eq!(grouped[1].text, "SWAP 2/2");
        assert_eq!(grouped[1].bbox[0], [365.0, 42.0]);
        assert_eq!(grouped[1].bbox[2], [470.0, 62.0]);

        assert_eq!(grouped[2].text, "KYBER");
        assert_eq!(grouped[2].bbox[0], [80.0, 90.0]);
        assert_eq!(grouped[2].bbox[2], [150.0, 110.0]);

        assert_eq!(grouped[3].text, "RARE");
        assert_eq!(grouped[3].bbox[0], [210.0, 90.0]);
        assert_eq!(grouped[3].bbox[2], [270.0, 110.0]);
    }

    #[test]
    fn native_rust_paddle_ocr_reads_repo_aistudio_fixtures() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let models_dir = manifest_dir.join("resources").join("models");
        let fixtures_dir = manifest_dir.join("..").join("tests").join("fixtures").join("aistudio");
        if !models_dir.join("ch_PP-OCRv4_det_infer.onnx").exists() || !fixtures_dir.exists() {
            return;
        }
        let _ = init_engine(&models_dir).expect("init_engine failed");

        // 1. MOUSE Droid Card screenshot
        let mouse_path = fixtures_dir.join("_EF65C9BA-0417-4E28-98F3-7642034B17A4__aacab5b0.png");
        let mouse_res = detect_file(mouse_path.to_str().unwrap(), 640);
        assert!(mouse_res.ok, "MOUSE OCR failed: {:?}", mouse_res.error);
        println!(
            "MOUSE ({}x{}, {}ms, {} boxes):",
            mouse_res.resized_image_width,
            mouse_res.resized_image_height,
            mouse_res.elapsed_ms,
            mouse_res.texts.len()
        );
        for tb in &mouse_res.texts {
            assert!(
                tb.bbox[0][0] >= 0.0
                    && tb.bbox[2][0] <= mouse_res.resized_image_width as f32
                    && tb.bbox[0][1] >= 0.0
                    && tb.bbox[2][1] <= mouse_res.resized_image_height as f32,
                "bbox out of bounds: {:?} vs {}x{}",
                tb.bbox,
                mouse_res.resized_image_width,
                mouse_res.resized_image_height
            );
            println!(
                "  [{:.0},{:.0}..{:.0},{:.0}] ({:.2}) {}",
                tb.bbox[0][0], tb.bbox[0][1], tb.bbox[2][0], tb.bbox[2][1], tb.mean, tb.text
            );
        }
        let mouse_joined: String = mouse_res
            .texts
            .iter()
            .map(|t| t.text.to_uppercase())
            .collect::<Vec<_>>()
            .join(" | ");
        assert!(mouse_joined.contains("MOUSE"), "Expected MOUSE in: {mouse_joined}");
        // Verify MOUSE is NOT glued to a right-column button like WORK or SWAP
        let mouse_box = mouse_res
            .texts
            .iter()
            .find(|t| t.text.to_uppercase().contains("MOUSE"))
            .expect("MOUSE box missing");
        assert!(
            !mouse_box.text.to_uppercase().contains("SWAP")
                && !mouse_box.text.to_uppercase().contains("WORK"),
            "MOUSE should not be glued to right-column button: '{}'",
            mouse_box.text
        );

        // 2. BB-8 Droid Card screenshot
        let bb8_path = fixtures_dir.join("08898501-6413-4442-8b5b-048b8c2fd1b0_c7adc436.jpg");
        let bb8_res = detect_file(bb8_path.to_str().unwrap(), 640);
        assert!(bb8_res.ok, "BB-8 OCR failed: {:?}", bb8_res.error);
        let bb8_joined: String = bb8_res
            .texts
            .iter()
            .map(|t| t.text.to_uppercase())
            .collect::<Vec<_>>()
            .join(" | ");
        println!(
            "BB-8 ({}x{}, {}ms, {} boxes): {}",
            bb8_res.resized_image_width,
            bb8_res.resized_image_height,
            bb8_res.elapsed_ms,
            bb8_res.texts.len(),
            bb8_joined
        );
        assert!(bb8_joined.contains("BB-8"), "Expected BB-8 in: {bb8_joined}");

        // 3. Super Rebirth modal screenshot
        let srb_path = fixtures_dir.join("dd4d1859-78ab-4a14-8d9c-55318d6f0454_513d630d.jpg");
        let srb_res = detect_file(srb_path.to_str().unwrap(), 960);
        assert!(srb_res.ok, "Super Rebirth OCR failed: {:?}", srb_res.error);
        let srb_joined: String = srb_res
            .texts
            .iter()
            .map(|t| t.text.to_uppercase())
            .collect::<Vec<_>>()
            .join(" | ");
        println!(
            "Super Rebirth ({}x{}, {}ms, {} boxes): {}",
            srb_res.resized_image_width,
            srb_res.resized_image_height,
            srb_res.elapsed_ms,
            srb_res.texts.len(),
            srb_joined
        );
        assert!(srb_joined.contains("REBIRTH"), "Expected REBIRTH in: {srb_joined}");
        assert!(srb_joined.contains("LEGENDARY"), "Expected LEGENDARY in: {srb_joined}");
    }

    #[test]
    fn filter_and_group_boxes_drops_overlay_before_same_row_merge() {
        // Game text on the left and overlay text on the right share the exact same horizontal midline.
        // Without pre-merge filtering, group_boxes_by_row merges them into "CREDITS 1.2M REBIRTH 30"
        // with a shifted midpoint outside the overlay rect.
        let raw = vec![
            make_box("CREDITS", 40.0, 100.0, 160.0, 130.0),
            make_box("1.2M", 180.0, 100.0, 260.0, 130.0),
            make_box("REBIRTH 30", 720.0, 100.0, 920.0, 130.0),
        ];
        let skip_rects = [(0.70, 0.08, 0.98, 0.22)];
        let grouped = filter_and_group_boxes(raw, 1000, 1000, &skip_rects);

        assert_eq!(grouped.len(), 1);
        assert_eq!(grouped[0].text, "CREDITS 1.2M");
        assert_eq!(grouped[0].bbox[0][0], 40.0);
        assert_eq!(grouped[0].bbox[2][0], 260.0);
    }

    #[test]
    fn filter_and_group_boxes_uses_rect_intersection_not_midpoint_only() {
        // Box midpoint is at x=0.65 (outside skip_rect 0.70..0.95), but its right edge (0.74)
        // intersects the skip_rect -> must be dropped.
        let partial_overlap = make_box("OVERLAY EDGE", 560.0, 200.0, 740.0, 230.0);
        // Box right edge touches x=0.70 without overlapping -> must be preserved.
        let adjacent_game = make_box("LIVE GAME", 500.0, 300.0, 700.0, 330.0);
        let skip_rects = [(0.70, 0.15, 0.95, 0.40)];

        let grouped = filter_and_group_boxes(
            vec![partial_overlap, adjacent_game],
            1000,
            1000,
            &skip_rects,
        );

        assert_eq!(grouped.len(), 1);
        assert_eq!(grouped[0].text, "LIVE GAME");
    }

    #[test]
    fn filter_and_group_boxes_preserves_all_boxes_when_skip_rects_empty() {
        let raw = vec![
            make_box("KYBER", 100.0, 100.0, 180.0, 130.0),
            make_box("EPIC", 190.0, 100.0, 260.0, 130.0),
        ];
        let grouped = filter_and_group_boxes(raw, 1000, 1000, &[]);
        assert_eq!(grouped.len(), 1);
        assert_eq!(grouped[0].text, "KYBER EPIC");
    }

    #[test]
    fn validate_rec_tensor_shape_rejects_malformed_shapes_and_short_slices() {
        assert_eq!(validate_rec_tensor_shape(&[1, 10], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, -1, 10], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, 10, -2], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, 0, 10], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, 10, 0], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, i64::MAX, i64::MAX], 100), None);
        assert_eq!(validate_rec_tensor_shape(&[1, 5, 4], 19), None);
        assert_eq!(validate_rec_tensor_shape(&[1, 5, 4], 20), Some((5, 4)));
        assert_eq!(validate_rec_tensor_shape(&[1, 5, 4], 32), Some((5, 4)));
    }

    #[test]
    fn poisoned_ocr_status_mutex_recovers_without_panicking() {
        let status = std::sync::Arc::new(Mutex::new(PaddleEngineStatus {
            ready: false,
            loading: true,
            error: None,
            init_ms: 0,
            engine: "rust_ort_paddle".into(),
        }));
        let status_for_panic = std::sync::Arc::clone(&status);
        let handle = std::thread::spawn(move || {
            let mut st = status_for_panic.lock().unwrap();
            st.error = Some("transient panic".into());
            panic!("simulated panic while holding ocr::STATUS");
        });
        assert!(handle.join().is_err());
        assert!(status.is_poisoned());

        let recovered = crate::lock_or_recover(&status, "ocr::STATUS");
        assert_eq!(recovered.error.as_deref(), Some("transient panic"));
        assert!(recovered.loading);
    }

    #[test]
    fn ocr_detect_result_err_sets_expected_defaults() {
        let res = OcrDetectResult::err(42, 320, 160, "test failure");
        assert!(!res.ok);
        assert_eq!(res.elapsed_ms, 42);
        assert!(res.texts.is_empty());
        assert_eq!(res.resized_image_width, 320);
        assert_eq!(res.resized_image_height, 160);
        assert_eq!(res.engine, "rust_ort_paddle");
        assert_eq!(res.error.as_deref(), Some("test failure"));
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

    fn recognize_crop_rgba_for_test(
        rgba: &[u8],
        width: usize,
        height: usize,
    ) -> Result<(String, f32), String> {
        if width == 0 || height == 0 || rgba.len() < width * height * 4 {
            return Err("Truncated or empty RGBA crop".into());
        }
        let Some(engine) = ENGINE.get() else {
            return Err("PaddleOCR still warming up".into());
        };
        let rec_w = (((width as f32) * (REC_HEIGHT as f32) / (height.max(1) as f32)).round()
            as usize)
            .clamp(16, 2048);
        let rec_img = resize_rgba_bilinear(rgba, width, height, rec_w, REC_HEIGHT);
        let rec_vec = rgba_to_rec_bgr_chw(&rec_img, rec_w, REC_HEIGHT);
        run_rec_single(engine, rec_w, REC_HEIGHT, rec_vec)
    }

    fn glyph_5x7(ch: char) -> [u8; 7] {
        match ch {
            'A' => [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
            'B' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
            'C' => [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
            'D' => [0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110],
            'E' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
            'F' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
            'G' => [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01110],
            'H' => [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
            'I' => [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
            'K' => [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
            'L' => [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
            'M' => [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
            'N' => [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
            'O' => [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
            'P' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
            'Q' => [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
            'R' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
            'S' => [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
            'T' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
            'U' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
            'V' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
            'W' => [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
            'X' => [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
            'Y' => [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
            'Z' => [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
            '0' => [0b01110, 0b10011, 0b10101, 0b10101, 0b11001, 0b10001, 0b01110],
            '1' => [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
            '2' => [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
            '3' => [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
            '4' => [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
            '5' => [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
            '6' => [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
            '7' => [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
            '8' => [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
            '9' => [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
            '-' => [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
            _ => [0; 7],
        }
    }

    fn draw_text_rgba(
        buf: &mut [u8],
        img_w: usize,
        img_h: usize,
        text: &str,
        start_x: usize,
        start_y: usize,
        scale: usize,
    ) {
        let mut cursor_x = start_x;
        for ch in text.chars() {
            let rows = glyph_5x7(ch);
            for (gy, bits) in rows.iter().enumerate() {
                for gx in 0..5 {
                    if (bits >> (4 - gx)) & 1 == 1 {
                        for sy in 0..scale {
                            for sx in 0..scale {
                                let px = cursor_x + gx * scale + sx;
                                let py = start_y + gy * scale + sy;
                                if px < img_w && py < img_h {
                                    let off = (py * img_w + px) * 4;
                                    buf[off] = 245;
                                    buf[off + 1] = 245;
                                    buf[off + 2] = 245;
                                    buf[off + 3] = 255;
                                }
                            }
                        }
                    }
                }
            }
            cursor_x += 6 * scale;
        }
    }

    fn make_synthetic_hud_frame(w: usize, h: usize) -> Vec<u8> {
        let mut buf = vec![0u8; w * h * 4];
        for px in buf.chunks_exact_mut(4) {
            px[0] = 18;
            px[1] = 22;
            px[2] = 30;
            px[3] = 255;
        }
        let lines = [
            (24, 20, "GALACTIC"),
            (260, 20, "LOW-MO"),
            (450, 20, "RANK 42"),
            (24, 72, "SCOURGE"),
            (260, 72, "POWER 9850"),
            (510, 72, "TIER 5"),
            (24, 124, "DROID TYCOON"),
            (360, 124, "LEVEL 120"),
            (24, 176, "SHIELD 100"),
            (290, 176, "ATTACK 880"),
            (24, 228, "CREDITS 45000"),
            (370, 228, "REBIRTH OK"),
            (24, 280, "SECTOR 7G"),
            (270, 280, "MYTHIC"),
            (460, 280, "ACTIVE"),
            (24, 332, "ENERGY 750"),
            (290, 332, "BOOST 2X"),
            (500, 332, "ONLINE"),
        ];
        for (x, y, txt) in lines {
            draw_text_rgba(&mut buf, w, h, txt, x, y, 3);
        }
        buf
    }

    fn make_synthetic_keycap_crop(ch: &str) -> (Vec<u8>, usize, usize) {
        let (w, h) = (64usize, 64usize);
        let mut buf = vec![0u8; w * h * 4];
        for px in buf.chunks_exact_mut(4) {
            px[0] = 20;
            px[1] = 24;
            px[2] = 32;
            px[3] = 255;
        }
        draw_text_rgba(&mut buf, w, h, ch, 17, 11, 6);
        (buf, w, h)
    }

    fn ensure_test_engine() -> &'static PaddleEngine {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let models_dir = manifest_dir.join("resources").join("models");
        let _ = init_engine(&models_dir).expect("init_engine failed");
        ENGINE.get().expect("ENGINE should be initialized")
    }

    #[test]
    fn plan_rec_batches_respects_max_size_and_width_spread() {
        let similar = vec![100, 102, 105, 108, 110, 112, 115, 118, 120, 122];
        let batches = plan_rec_batches(&similar);
        assert_eq!(batches, vec![0..8, 8..10]);

        let spread = vec![40, 56, 70, 180, 210, 600];
        let batches = plan_rec_batches(&spread);
        assert_eq!(batches, vec![0..3, 3..5, 5..6]);
        assert!(plan_rec_batches(&[]).is_empty());
    }

    #[test]
    fn pack_rec_batch_chw_zero_pads_right_edge() {
        let rec_h = 2usize;
        let b0 = PreparedRecBox {
            orig_idx: 0,
            x0: 0,
            y0: 0,
            x1: 2,
            y1: 2,
            rec_w: 2,
            chw: vec![
                1.0, 2.0, 3.0, 4.0, // B
                5.0, 6.0, 7.0, 8.0, // G
                9.0, 10.0, 11.0, 12.0, // R
            ],
        };
        let b1 = PreparedRecBox {
            orig_idx: 1,
            x0: 0,
            y0: 0,
            x1: 4,
            y1: 2,
            rec_w: 4,
            chw: vec![0.5; 3 * rec_h * 4],
        };
        let (packed, max_w) = pack_rec_batch_chw(&[b0, b1], rec_h);
        assert_eq!(max_w, 4);
        assert_eq!(packed.len(), 2 * 3 * rec_h * max_w);
        assert_eq!(&packed[0..4], &[1.0, 2.0, 0.0, 0.0]);
        assert_eq!(&packed[4..8], &[3.0, 4.0, 0.0, 0.0]);
        assert_eq!(&packed[20..24], &[11.0, 12.0, 0.0, 0.0]);
        assert!(packed[24..48].iter().all(|&v| (v - 0.5).abs() < 1e-6));
    }

    #[test]
    fn batched_rec_matches_batch1_on_multi_box_fixture() {
        let engine = ensure_test_engine();
        let labels = [
            "TIER 5",
            "WAVE 4",
            "RANK 42",
            "SCOURGE",
            "GALACTIC",
            "POWER 9850",
            "ENERGY 750",
            "ATTACK 880",
        ];
        let mut prepared: Vec<PreparedRecBox> = labels
            .iter()
            .enumerate()
            .map(|(idx, text)| {
                let scale = 4usize;
                let w = text.len() * 6 * scale + 24;
                let h = 7 * scale + 20;
                let mut crop = vec![0u8; w * h * 4];
                for px in crop.chunks_exact_mut(4) {
                    px[0] = 18;
                    px[1] = 22;
                    px[2] = 30;
                    px[3] = 255;
                }
                draw_text_rgba(&mut crop, w, h, text, 12, 10, scale);
                let rec_w = (((w as f32) * (REC_HEIGHT as f32) / (h as f32)).round() as usize)
                    .clamp(8, 2048);
                let rec_img = resize_rgba_bilinear(&crop, w, h, rec_w, REC_HEIGHT);
                let chw = rgba_to_rec_bgr_chw(&rec_img, rec_w, REC_HEIGHT);
                PreparedRecBox {
                    orig_idx: idx,
                    x0: 0,
                    y0: idx * 60,
                    x1: w,
                    y1: idx * 60 + h,
                    rec_w,
                    chw,
                }
            })
            .collect();

        prepared.sort_by_key(|b| b.rec_w);
        let widths: Vec<usize> = prepared.iter().map(|b| b.rec_w).collect();
        let batches = plan_rec_batches(&widths);
        assert!(
            batches.iter().any(|r| r.len() > 1),
            "Expected at least one multi-box micro-batch"
        );

        let mut exercised_padding = false;
        for range in batches {
            let batch = &prepared[range];
            let min_w = batch.first().unwrap().rec_w;
            let max_w = batch.last().unwrap().rec_w;
            if max_w > min_w {
                exercised_padding = true;
            }
            let batched_out = recognize_micro_batch_with_mode(engine, batch, true);
            let fallback_out = recognize_micro_batch_with_mode(engine, batch, false);

            for (item, (b_opt, s_opt)) in batch
                .iter()
                .zip(batched_out.iter().zip(fallback_out.iter()))
            {
                let (b_text, b_mean) = b_opt.as_ref().expect("batched rec returned None");
                let (s_text, s_mean) = s_opt.as_ref().expect("batch-1 fallback returned None");
                assert_eq!(
                    b_text, s_text,
                    "Batched text mismatch for rec_w={} (max_w={}): batched='{}' ({:.4}) vs batch1='{}' ({:.4})",
                    item.rec_w, max_w, b_text, b_mean, s_text, s_mean
                );
                assert!(
                    (b_mean - s_mean).abs() < 0.03,
                    "Batched confidence drift for '{}' (rec_w={}, max_w={}): batched={:.4} vs batch1={:.4}",
                    s_text,
                    item.rec_w,
                    max_w,
                    b_mean,
                    s_mean
                );
            }
        }
        assert!(
            exercised_padding,
            "Expected at least one micro-batch with right-edge zero padding"
        );
    }

    #[test]
    fn rec_session_does_not_block_on_det_lock() {
        let engine = ensure_test_engine();
        let (crop, cw, ch) = make_synthetic_keycap_crop("E");

        let _det_guard = engine.det.lock().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let handle = std::thread::spawn(move || {
            let res = recognize_crop_rgba_for_test(&crop, cw, ch);
            let _ = tx.send(res);
        });

        let res = rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("rec session blocked while det lock was held!")
            .expect("recognize_crop_rgba_for_test returned error");
        assert_eq!(res.0.trim().to_uppercase(), "E");
        drop(_det_guard);
        handle.join().unwrap();
    }

    #[test]
    fn concurrent_detect_and_rec_crop_interleave() {
        let _ = ensure_test_engine();
        let (fw, fh) = (640usize, 384usize);
        let frame = make_synthetic_hud_frame(fw, fh);
        let (crop, cw, ch) = make_synthetic_keycap_crop("E");

        let warm = detect_rgba(&frame, fw, fh);
        assert!(warm.ok);

        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let stop_bg = stop.clone();
        let frame_bg = frame.clone();
        let bg = std::thread::spawn(move || {
            let mut count = 0usize;
            let mut total_ms = 0.0f64;
            while !stop_bg.load(Ordering::Relaxed) {
                let t0 = Instant::now();
                let res = detect_rgba(&frame_bg, fw, fh);
                assert!(res.ok, "concurrent detect_rgba failed: {:?}", res.error);
                assert!(!res.texts.is_empty());
                total_ms += t0.elapsed().as_secs_f64() * 1000.0;
                count += 1;
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            (count, total_ms / count.max(1) as f64)
        });

        std::thread::sleep(std::time::Duration::from_millis(20));

        let mut crop_latencies_ms = Vec::new();
        for _ in 0..8 {
            let t0 = Instant::now();
            let (text, mean) = recognize_crop_rgba_for_test(&crop, cw, ch)
                .expect("recognize_crop_rgba_for_test failed");
            let dt = t0.elapsed().as_secs_f64() * 1000.0;
            assert_eq!(text.trim().to_uppercase(), "E");
            assert!(mean >= 0.5);
            crop_latencies_ms.push(dt);
            std::thread::sleep(std::time::Duration::from_millis(15));
        }

        stop.store(true, Ordering::Relaxed);
        let (bg_count, bg_mean_ms) = bg.join().unwrap();
        assert!(bg_count >= 1);

        crop_latencies_ms.sort_by(|a, b| a.total_cmp(b));
        let median_crop_ms = crop_latencies_ms[crop_latencies_ms.len() / 2];
        assert!(
            median_crop_ms < bg_mean_ms * 0.5,
            "Expected rec crop median ({:.1}ms) to be well below full detect_rgba mean ({:.1}ms)",
            median_crop_ms,
            bg_mean_ms
        );
    }
}
