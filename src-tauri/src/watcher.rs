use crate::capture::{
    capture_rect_rgba, capture_rect_rgba_into, check_fortnite_visibility_on_monitor,
    encode_rgba_to_jpeg_data_url, get_modal_safe_rect, isolate_hud_text_rgba,
    isolate_purple_tier_rgba, resize_rgba_bilinear, resolve_monitor,
};
use crate::ocr::{detect_rgba, OcrDetectResult, OcrTextBox};
use crate::radar::{
    downsample_nearest_rgba, RadarState, RadarTarget, RADAR_TRACK_H, RADAR_TRACK_W,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const PROBE_W: usize = 384;
const PROBE_H: usize = 216;
const CENTER_GRID_W: usize = 16;
const CENTER_GRID_H: usize = 9;
const HUD_GRID_W: usize = 12;
const HUD_GRID_H: usize = 6;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeBoxesEvent {
    pub kind: &'static str, // "center" | "hud"
    pub texts: Vec<OcrTextBox>,
    pub img_w: usize,
    pub img_h: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glare_texts: Option<Vec<OcrTextBox>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glare_img_w: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glare_img_h: Option<usize>,
    pub elapsed_ms: u64,
    pub frame_hash: String,
    pub monitor_label: String,
    pub is_manual: bool,
    pub stage: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMetricsEvent {
    pub push: bool,
    pub event: &'static str,
    pub fps: f64,
    pub capture_ms: f64,
    pub width: i32,
    pub height: i32,
    pub hud_scale: f64,
    pub monitor_label: String,
    pub screen_kind: String,
    pub engine: &'static str,
    pub ts: u64,
}

pub struct HeaderSlice {
    pub rgba: Vec<u8>,
    pub x0: usize,
    pub y0: usize,
    pub w: usize,
    pub h: usize,
    pub full_w: usize,
    pub full_h: usize,
}

enum OcrJob {
    Center {
        crop: Vec<u8>,
        dw: usize,
        dh: usize,
        header: Option<HeaderSlice>,
        c_hash: String,
        monitor_label: String,
        is_manual: bool,
        is_deep: bool,
    },
    Hud {
        hud_sub: Vec<u8>,
        sw: usize,
        sh: usize,
        is_ultrawide: bool,
        h_hash: String,
        monitor_label: String,
        is_manual: bool,
    },
    Radar {
        crop: Vec<u8>,
        dw: usize,
        dh: usize,
        crop_x: usize,
        crop_y: usize,
        crop_w: usize,
        crop_h: usize,
        mon_w: usize,
        mon_h: usize,
        track_snap: Vec<u8>,
    },
}

struct BusyGuard(Arc<AtomicBool>);
impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub struct WatcherController {
    session: Mutex<Option<Arc<AtomicBool>>>,
    monitor_index: Arc<AtomicI32>,
    target_fps: Arc<AtomicU32>,
    force_center: Arc<AtomicBool>,
    force_deep: Arc<AtomicBool>,
    force_hud: Arc<AtomicBool>,
    input_due_ms: Arc<AtomicU64>,
    modal_open: Arc<AtomicBool>,
    resolved_card_hash: Arc<Mutex<String>>,
    pub radar: Arc<Mutex<RadarState>>,
}

impl Default for WatcherController {
    fn default() -> Self {
        Self {
            session: Mutex::new(None),
            monitor_index: Arc::new(AtomicI32::new(-1)),
            target_fps: Arc::new(AtomicU32::new(15)),
            force_center: Arc::new(AtomicBool::new(false)),
            force_deep: Arc::new(AtomicBool::new(false)),
            force_hud: Arc::new(AtomicBool::new(false)),
            input_due_ms: Arc::new(AtomicU64::new(0)),
            modal_open: Arc::new(AtomicBool::new(false)),
            resolved_card_hash: Arc::new(Mutex::new(String::new())),
            radar: Arc::new(Mutex::new(RadarState::default())),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sample_grid(
    probe: &[u8],
    x0_frac: f32,
    x_span_frac: f32,
    y0_frac: f32,
    y_span_frac: f32,
    gw: usize,
    gh: usize,
    out: &mut [u8],
) {
    let x_start = ((PROBE_W as f32) * x0_frac) as usize;
    let x_span = (((PROBE_W as f32) * x_span_frac) as usize).max(1);
    let y_start = ((PROBE_H as f32) * y0_frac) as usize;
    let y_span = (((PROBE_H as f32) * y_span_frac) as usize).max(1);
    let mut idx = 0usize;
    for gy in 0..gh {
        let py = (y_start + ((gy * 2 + 1) * y_span) / (gh * 2)).min(PROBE_H - 1);
        let row_off = py * PROBE_W;
        for gx in 0..gw {
            let px = (x_start + ((gx * 2 + 1) * x_span) / (gw * 2)).min(PROBE_W - 1);
            let off = (row_off + px) * 4;
            let luma = (77u32 * probe[off] as u32
                + 150u32 * probe[off + 1] as u32
                + 29u32 * probe[off + 2] as u32)
                >> 8;
            out[idx] = luma as u8;
            idx += 1;
        }
    }
}

fn mean_abs_diff(a: &[u8], b: &[u8]) -> f32 {
    let mut sum = 0u32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        sum += x.abs_diff(y) as u32;
    }
    (sum as f32) / (a.len().max(1) as f32)
}

fn grid_hash(grid: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &v in grid {
        let q = (v >> 4) as u64; // 4-bit quantized so slight shimmer doesn't bust hash
        h ^= q;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn slice_header_band(probe_src: &[u8], full_w: usize, full_h: usize) -> Option<HeaderSlice> {
    if full_w < 64 || full_h < 64 || probe_src.len() < full_w * full_h * 4 {
        return None;
    }
    let x0 = 0usize;
    let y0 = ((full_h as f64) * 0.12).floor() as usize;
    let w = (((full_w as f64) * 0.70).ceil() as usize)
        .min(full_w.saturating_sub(x0))
        .max(32);
    let h = (((full_h as f64) * 0.48).ceil() as usize)
        .min(full_h.saturating_sub(y0))
        .max(32);
    let mut rgba = vec![0u8; w * h * 4];
    for row in 0..h {
        let s_off = ((y0 + row) * full_w + x0) * 4;
        let d_off = row * w * 4;
        rgba[d_off..d_off + w * 4].copy_from_slice(&probe_src[s_off..s_off + w * 4]);
    }
    Some(HeaderSlice {
        rgba,
        x0,
        y0,
        w,
        h,
        full_w,
        full_h,
    })
}

fn extract_center_boxes(
    crop: &[u8],
    dw: usize,
    dh: usize,
    header: Option<&HeaderSlice>,
) -> Option<(OcrDetectResult, bool)> {
    let mut res = detect_rgba(crop, dw, dh);
    if !res.ok {
        return None;
    }

    let upper_joined: String = res
        .texts
        .iter()
        .map(|t| t.text.to_uppercase())
        .collect::<Vec<_>>()
        .join(" ");
    let looks_like_card = upper_joined.contains("CUSTOMIZE")
        || upper_joined.contains("CUSTOMNZE")
        || upper_joined.contains("LOUNGE")
        || upper_joined.contains("LOLINGE")
        || upper_joined.contains("SWAP")
        || ((upper_joined.contains("WORK") || upper_joined.contains("WAORK"))
            && (upper_joined.contains("SELL") || upper_joined.contains("RETURN")));
    let looks_like_modal = looks_like_card
        || upper_joined.contains("REBIRTH")
        || upper_joined.contains("UPGRADE")
        || upper_joined.contains("SELL DROID")
        || upper_joined.contains("SELLDROID")
        || upper_joined.contains("DROID SOLD");

    let has_explicit_tier = [
        "DEFAULT", "DEFAYLT", "GOLD", "DIAMOND", "RAINBOW", "BESKAR", "GALACTIC", "STELLAR",
        "KYBER", "SCOURGE",
    ]
    .iter()
    .any(|kw| upper_joined.contains(kw));

    if looks_like_card && !has_explicit_tier {
        if let Some(hdr) = header {
            let scale_x = (hdr.full_w as f32) / (res.resized_image_width.max(1) as f32);
            let scale_y = (hdr.full_h as f32) / (res.resized_image_height.max(1) as f32);
            let rarity_box = res.texts.iter().find(|tb| {
                let u = tb.text.to_uppercase();
                let cx_norm = (tb.bbox[0][0] + tb.bbox[2][0]) * 0.5
                    / (res.resized_image_width.max(1) as f32);
                cx_norm < 0.65
                    && [
                        "MYTHIC",
                        "MVTHIC",
                        "MYTH1C",
                        "LEGENDARY",
                        "LEGEMDARY",
                        "LEGENOARY",
                        "ICONIC",
                        "ICONNC",
                        "EPIC",
                        "RARE",
                        "UNCOMMON",
                        "COMMON",
                    ]
                    .iter()
                    .any(|r| u.contains(r))
            });

            let (fx0, fy0, fw, fh) = if let Some(rb) = rarity_box {
                let rx0 = rb.bbox[0][0] * scale_x;
                let ry0 = rb.bbox[0][1] * scale_y;
                let rx1 = rb.bbox[2][0] * scale_x;
                let ry1 = rb.bbox[2][1] * scale_y;
                let rh = (ry1 - ry0).max(16.0);
                // Always pad generously to the left even for wide rarity words like "LEGENDARY"
                // so multi-word prefixes like "PURPLE KYBER" or "GALACTIC" are never cropped off!
                let pad_left = rh * 11.0;
                let x0 = (rx0 - pad_left).max(0.0).floor() as usize;
                // Expand slightly above so small 2-char card titles (e.g. R7) right above the tier strip
                // also get a crisp high-res pass when needed.
                let y0 = (ry0 - rh * 2.2).max(0.0).floor() as usize;
                let x1 = ((rx1 + rh * 1.2).ceil() as usize).min(hdr.full_w);
                let y1 = ((ry1 + rh * 0.85).ceil() as usize).min(hdr.full_h);
                (
                    x0,
                    y0,
                    x1.saturating_sub(x0).max(32),
                    y1.saturating_sub(y0).max(32),
                )
            } else {
                let x0 = ((hdr.full_w as f64) * 0.05).floor() as usize;
                let y0 = ((hdr.full_h as f64) * 0.22).floor() as usize;
                let w = (((hdr.full_w as f64) * 0.50).ceil() as usize).max(32);
                let h = (((hdr.full_h as f64) * 0.24).ceil() as usize).max(32);
                (x0, y0, w, h)
            };

            let hx1 = hdr.x0 + hdr.w;
            let hy1 = hdr.y0 + hdr.h;
            let cx0 = fx0.clamp(hdr.x0, hx1.saturating_sub(1));
            let cy0 = fy0.clamp(hdr.y0, hy1.saturating_sub(1));
            let cx1 = (fx0 + fw).clamp((cx0 + 1).min(hx1), hx1);
            let cy1 = (fy0 + fh).clamp((cy0 + 1).min(hy1), hy1);
            let tw = cx1.saturating_sub(cx0);
            let th = cy1.saturating_sub(cy0);

            if tw >= 24 && th >= 16 {
                let mut tier_sub = vec![0u8; tw * th * 4];
                for row in 0..th {
                    let s_off = (((cy0 - hdr.y0) + row) * hdr.w + (cx0 - hdr.x0)) * 4;
                    let d_off = row * tw * 4;
                    tier_sub[d_off..d_off + tw * 4]
                        .copy_from_slice(&hdr.rgba[s_off..s_off + tw * 4]);
                }
                let tdw = 576usize;
                let tdh = (((th as f64) * (tdw as f64) / (tw as f64)).round() as usize).max(32);
                let tier_scaled = resize_rgba_bilinear(&tier_sub, tw, th, tdw, tdh);

                // Pass A: High-res full-color header crop catches small-scale "R7" + "PURPLE KYBER" /
                // "GREEN KYBER" / "BLUE KYBER" / "YELLOW KYBER" / "GALACTIC" / "STELLAR" at ~25px+ font height.
                let mut raw_found_tier = false;
                let tier_raw_res = detect_rgba(&tier_scaled, tdw, tdh);
                if tier_raw_res.ok {
                    let bx_scale = (tw as f32) / (tier_raw_res.resized_image_width.max(1) as f32);
                    let by_scale = (th as f32) / (tier_raw_res.resized_image_height.max(1) as f32);
                    for mut tb in tier_raw_res.texts {
                        let u = tb.text.to_uppercase();
                        if [
                            "DEFAULT", "GOLD", "DIAMOND", "RAINBOW", "BESKAR", "GALACTIC",
                            "STELLAR", "KYBER", "KVBER", "KY8ER", "SCOURGE", "PURPLE", "GREEN",
                            "BLUE", "YELLOW",
                        ]
                        .iter()
                        .any(|kw| u.contains(kw))
                        {
                            raw_found_tier = true;
                        }
                        for pt in &mut tb.bbox {
                            pt[0] = ((cx0 as f32) + pt[0] * bx_scale) / scale_x;
                            pt[1] = ((cy0 as f32) + pt[1] * by_scale) / scale_y;
                        }
                        res.texts.push(tb);
                    }
                }

                // Pass B: If full-color high-res crop still missed low-contrast SCOURGE / GALACTIC,
                // run the purple-channel contrast isolator.
                if !raw_found_tier {
                    let tier_iso = isolate_purple_tier_rgba(&tier_scaled);
                    let tier_res = detect_rgba(&tier_iso, tdw, tdh);
                    if tier_res.ok {
                        let bx_scale = (tw as f32) / (tier_res.resized_image_width.max(1) as f32);
                        let by_scale = (th as f32) / (tier_res.resized_image_height.max(1) as f32);
                        for mut tb in tier_res.texts {
                            for pt in &mut tb.bbox {
                                pt[0] = ((cx0 as f32) + pt[0] * bx_scale) / scale_x;
                                pt[1] = ((cy0 as f32) + pt[1] * by_scale) / scale_y;
                            }
                            res.texts.push(tb);
                        }
                    }
                }
            }
        }
    }

    Some((res, looks_like_modal))
}

fn run_center_ocr(
    app: &AppHandle,
    modal_open: &AtomicBool,
    crop: &[u8],
    dw: usize,
    dh: usize,
    header: Option<&HeaderSlice>,
    c_hash: String,
    monitor_label: String,
    is_manual: bool,
    is_deep: bool,
) {
    let Some((res, looks_like_modal)) = extract_center_boxes(crop, dw, dh, header) else {
        return;
    };
    modal_open.store(looks_like_modal, Ordering::Relaxed);

    let _ = app.emit(
        "tauri:paddle-boxes",
        NativeBoxesEvent {
            kind: "center",
            texts: res.texts,
            img_w: res.resized_image_width,
            img_h: res.resized_image_height,
            glare_texts: None,
            glare_img_w: None,
            glare_img_h: None,
            elapsed_ms: res.elapsed_ms,
            frame_hash: c_hash,
            monitor_label,
            is_manual,
            stage: if is_deep { "deep" } else { "text_first" },
        },
    );
}

fn run_hud_ocr(
    app: &AppHandle,
    last_glare_at: &mut Instant,
    hud_sub: &[u8],
    sw: usize,
    sh: usize,
    is_ultrawide: bool,
    h_hash: String,
    monitor_label: String,
    is_manual: bool,
) {
    let max_w = if is_ultrawide { 1080 } else { 840 };
    let dw = max_w.min(sw);
    let dh = (((sh as f64) * (dw as f64) / (sw as f64)).round() as usize).max(32);
    let hud_scaled = resize_rgba_bilinear(hud_sub, sw, sh, dw, dh);
    let res = detect_rgba(&hud_scaled, dw, dh);
    if !res.ok {
        return;
    }

    // Count numeric/digit boxes overall and in the lower HUD band (Rebirth + Kyber)
    // instead of total text boxes, so companion perks/usernames never hide missing Rebirth digits!
    let img_h = res.resized_image_height.max(1) as f32;
    let mut digit_boxes = 0usize;
    let mut lower_digit_boxes = 0usize;
    for tb in &res.texts {
        if tb.text.chars().any(|c| c.is_ascii_digit()) {
            digit_boxes += 1;
            let cy = (tb.bbox[0][1] + tb.bbox[2][1]) * 0.5 / img_h;
            if cy > 0.40 {
                lower_digit_boxes += 1;
            }
        }
    }

    let glare_due = digit_boxes < 3
        || ((digit_boxes < 5 || lower_digit_boxes < 2)
            && (is_manual || last_glare_at.elapsed() >= Duration::from_millis(2400)));

    let mut total_elapsed = res.elapsed_ms;
    let mut glare_texts: Option<Vec<OcrTextBox>> = None;
    let mut glare_img_w: Option<usize> = None;
    let mut glare_img_h: Option<usize> = None;

    if glare_due {
        *last_glare_at = Instant::now();
        let dw2 = 1080usize.min(sw);
        let dh2 = (((sh as f64) * (dw2 as f64) / (sw as f64)).round() as usize).max(32);
        let scaled2 = resize_rgba_bilinear(hud_sub, sw, sh, dw2, dh2);
        let iso = isolate_hud_text_rgba(&scaled2);
        let res2 = detect_rgba(&iso, dw2, dh2);
        total_elapsed = total_elapsed.saturating_add(res2.elapsed_ms);
        if res2.ok && !res2.texts.is_empty() {
            glare_texts = Some(res2.texts);
            glare_img_w = Some(res2.resized_image_width);
            glare_img_h = Some(res2.resized_image_height);
        }
    }

    // Emit ONE atomic HUD event combining raw Pass 1 + glare-isolated Pass 2 so the frontend
    // never double-counts Rebirth frames or commits partial Pass 1 garbage before Pass 2 finishes!
    let _ = app.emit(
        "tauri:paddle-boxes",
        NativeBoxesEvent {
            kind: "hud",
            texts: res.texts,
            img_w: res.resized_image_width,
            img_h: res.resized_image_height,
            glare_texts,
            glare_img_w,
            glare_img_h,
            elapsed_ms: total_elapsed,
            frame_hash: h_hash,
            monitor_label,
            is_manual,
            stage: "hud",
        },
    );
}

impl WatcherController {
    pub fn is_running(&self) -> bool {
        self.session
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|f| f.load(Ordering::Acquire)))
            .unwrap_or(false)
    }

    pub fn current_monitor_index(&self) -> i32 {
        self.monitor_index.load(Ordering::Relaxed)
    }

    pub fn start(&self, app: AppHandle, monitor_index: i32) {
        self.monitor_index.store(monitor_index, Ordering::SeqCst);
        let running = {
            let mut slot = self.session.lock().unwrap_or_else(|e| e.into_inner());
            if slot
                .as_ref()
                .map(|f| f.load(Ordering::Acquire))
                .unwrap_or(false)
            {
                return;
            }
            let fresh = Arc::new(AtomicBool::new(true));
            *slot = Some(Arc::clone(&fresh));
            fresh
        };
        self.modal_open.store(false, Ordering::Relaxed);
        self.input_due_ms.store(0, Ordering::Relaxed);
        if let Ok(mut g) = self.resolved_card_hash.lock() {
            g.clear();
        }

        let ocr_busy = Arc::new(AtomicBool::new(false));
        let mon_idx = Arc::clone(&self.monitor_index);
        let target_fps = Arc::clone(&self.target_fps);
        let force_center = Arc::clone(&self.force_center);
        let force_deep = Arc::clone(&self.force_deep);
        let force_hud = Arc::clone(&self.force_hud);
        let input_due_ms = Arc::clone(&self.input_due_ms);
        let modal_open = Arc::clone(&self.modal_open);
        let resolved_card_hash = Arc::clone(&self.resolved_card_hash);
        let radar_state = Arc::clone(&self.radar);

        let (tx, rx) = mpsc::sync_channel::<OcrJob>(2);
        let ocr_app = app.clone();
        let ocr_running = Arc::clone(&running);
        let ocr_modal_open = Arc::clone(&modal_open);
        let ocr_busy_flag = Arc::clone(&ocr_busy);
        let ocr_radar = Arc::clone(&radar_state);

        std::thread::Builder::new()
            .name("rust-ocr-worker".into())
            .spawn(move || {
                let mut last_glare_at = Instant::now() - Duration::from_secs(10);
                while let Ok(job) = rx.recv() {
                    if !ocr_running.load(Ordering::Acquire) {
                        break;
                    }
                    ocr_busy_flag.store(true, Ordering::Release);
                    let _guard = BusyGuard(Arc::clone(&ocr_busy_flag));
                    match job {
                        OcrJob::Center {
                            crop,
                            dw,
                            dh,
                            header,
                            c_hash,
                            monitor_label,
                            is_manual,
                            is_deep,
                        } => {
                            run_center_ocr(
                                &ocr_app,
                                &ocr_modal_open,
                                &crop,
                                dw,
                                dh,
                                header.as_ref(),
                                c_hash,
                                monitor_label,
                                is_manual,
                                is_deep,
                            );
                        }
                        OcrJob::Hud {
                            hud_sub,
                            sw,
                            sh,
                            is_ultrawide,
                            h_hash,
                            monitor_label,
                            is_manual,
                        } => {
                            run_hud_ocr(
                                &ocr_app,
                                &mut last_glare_at,
                                &hud_sub,
                                sw,
                                sh,
                                is_ultrawide,
                                h_hash,
                                monitor_label,
                                is_manual,
                            );
                        }
                        OcrJob::Radar {
                            crop,
                            dw,
                            dh,
                            crop_x,
                            crop_y,
                            crop_w,
                            crop_h,
                            mon_w,
                            mon_h,
                            track_snap,
                        } => {
                            let res = detect_rgba(&crop, dw, dh);
                            if res.ok {
                                let pins_opt = if ocr_modal_open.load(Ordering::Relaxed) {
                                    ocr_radar.lock().ok().and_then(|mut r| r.clear_tracks_emit())
                                } else {
                                    ocr_radar.lock().ok().and_then(|mut r| {
                                        r.apply_ocr_boxes(
                                            &res.texts,
                                            res.resized_image_width,
                                            res.resized_image_height,
                                            crop_x,
                                            crop_y,
                                            crop_w,
                                            crop_h,
                                            mon_w,
                                            mon_h,
                                            &track_snap,
                                            RADAR_TRACK_W,
                                            RADAR_TRACK_H,
                                            Instant::now(),
                                        )
                                    })
                                };
                                if let Some(pins) = pins_opt {
                                    let _ = ocr_app.emit("radar:pins", pins);
                                }
                            }
                        }
                    }
                }
            })
            .ok();

        std::thread::Builder::new()
            .name("rust-live-watcher".into())
            .spawn(move || {
                let mut full_rgba: Vec<u8> = Vec::new();
                let mut safe_rgba: Vec<u8> = Vec::new();
                let mut track_rgba: Vec<u8> = Vec::new();
                let mut center_cur = [0u8; CENTER_GRID_W * CENTER_GRID_H];
                let mut center_prev = [0u8; CENTER_GRID_W * CENTER_GRID_H];
                let mut hud_cur = [0u8; HUD_GRID_W * HUD_GRID_H];
                let mut has_prev = false;

                let mut scene_in_motion = false;
                let mut trigger_at: Option<Instant> = None;
                let mut last_center_at = Instant::now() - Duration::from_secs(5);
                let mut last_hud_at = Instant::now() - Duration::from_secs(5);
                let mut last_metrics_at = Instant::now();
                let mut last_center_hash = String::new();
                let mut last_hud_hash = String::new();
                let mut last_monitor_id: Option<i64> = None;
                let mut same_center_hash_scans = 0u32;
                let mut tick_count = 0u32;

                while running.load(Ordering::Acquire) {
                    let tick_start = Instant::now();
                    let mon = resolve_monitor(mon_idx.load(Ordering::Relaxed));
                    if last_monitor_id != Some(mon.id) {
                        last_monitor_id = Some(mon.id);
                        has_prev = false;
                        scene_in_motion = false;
                        trigger_at = None;
                        last_center_hash.clear();
                        last_hud_hash.clear();
                        same_center_hash_scans = 0;
                        if let Ok(mut g) = resolved_card_hash.lock() {
                            g.clear();
                        }
                    }
                    let vis = check_fortnite_visibility_on_monitor(&mon);

                    // Auto-pause when Fortnite is minimized, on a different screen, or fully covered
                    // on the watched monitor (still scans at full speed during dual-monitor unfocused play!).
                    if !vis.fortnite_on_monitor || (!vis.center_visible && !vis.hud_visible) {
                        modal_open.store(false, Ordering::Relaxed);
                        input_due_ms.store(0, Ordering::Relaxed);
                        force_deep.store(false, Ordering::Relaxed);
                        has_prev = false;
                        scene_in_motion = false;
                        trigger_at = None;
                        last_center_hash.clear();
                        same_center_hash_scans = 0;

                        if last_metrics_at.elapsed() >= Duration::from_millis(1000) {
                            last_metrics_at = Instant::now();
                            tick_count = 0;
                            let paused_kind = if !vis.fortnite_found {
                                "paused_no_game"
                            } else if !vis.fortnite_on_monitor {
                                "paused_other_display"
                            } else {
                                "paused_covered"
                            };
                            let _ = app.emit(
                                "scanner:event",
                                NativeMetricsEvent {
                                    push: true,
                                    event: "stream_metrics",
                                    fps: 0.0,
                                    capture_ms: 0.0,
                                    width: mon.width,
                                    height: mon.height,
                                    hud_scale: 1.0,
                                    monitor_label: mon.label.clone(),
                                    screen_kind: paused_kind.into(),
                                    engine: "Rust Native",
                                    ts: now_ms(),
                                },
                            );
                        }

                        std::thread::sleep(Duration::from_millis(320));
                        continue;
                    }

                    let safe = get_modal_safe_rect(mon.width, mon.height);

                    if capture_rect_rgba_into(mon.x, mon.y, mon.width, mon.height, &mut full_rgba) {
                        let cap_ms = tick_start.elapsed().as_secs_f64() * 1000.0;
                        tick_count += 1;

                        let use_safe_sub =
                            safe.x != 0 || safe.w != mon.width || safe.h != mon.height;
                        if use_safe_sub {
                            let row_bytes = (safe.w as usize) * 4;
                            safe_rgba.resize((safe.h as usize) * row_bytes, 0);
                            for row in 0..(safe.h as usize) {
                                let src_off = ((safe.y as usize + row) * (mon.width as usize)
                                    + (safe.x as usize))
                                    * 4;
                                let dst_off = row * row_bytes;
                                safe_rgba[dst_off..dst_off + row_bytes]
                                    .copy_from_slice(&full_rgba[src_off..src_off + row_bytes]);
                            }
                        }
                        let probe_src: &[u8] = if use_safe_sub { &safe_rgba } else { &full_rgba };
                        let probe = resize_rgba_bilinear(
                            probe_src,
                            safe.w as usize,
                            safe.h as usize,
                            PROBE_W,
                            PROBE_H,
                        );

                        sample_grid(
                            &probe,
                            0.14,
                            0.72,
                            0.10,
                            0.80,
                            CENTER_GRID_W,
                            CENTER_GRID_H,
                            &mut center_cur,
                        );
                        sample_grid(
                            &probe,
                            0.02,
                            0.40,
                            0.60,
                            0.34,
                            HUD_GRID_W,
                            HUD_GRID_H,
                            &mut hud_cur,
                        );

                        let frame_diff = if has_prev {
                            mean_abs_diff(&center_cur, &center_prev)
                        } else {
                            255.0
                        };
                        center_prev.copy_from_slice(&center_cur);
                        has_prev = true;

                        let c_hash = grid_hash(&center_cur);
                        let h_hash = grid_hash(&hud_cur);
                        let now = Instant::now();
                        let epoch_now = now_ms();

                        if frame_diff >= 9.0 {
                            scene_in_motion = true;
                            trigger_at = None;
                        } else if scene_in_motion && frame_diff < 3.2 {
                            scene_in_motion = false;
                            trigger_at = Some(now + Duration::from_millis(45));
                        }

                        let modal_now = modal_open.load(Ordering::Relaxed);
                        let radar_enabled = radar_state
                            .lock()
                            .map(|r| r.enabled)
                            .unwrap_or(false);
                        if radar_enabled {
                            if modal_now || !vis.center_visible {
                                if let Some(pins) = radar_state
                                    .lock()
                                    .ok()
                                    .and_then(|mut r| r.clear_tracks_emit())
                                {
                                    let _ = app.emit("radar:pins", pins);
                                }
                            } else {
                                downsample_nearest_rgba(
                                    &full_rgba,
                                    mon.width as usize,
                                    mon.height as usize,
                                    RADAR_TRACK_W,
                                    RADAR_TRACK_H,
                                    &mut track_rgba,
                                );
                                if let Some(pins) = radar_state.lock().ok().and_then(|mut r| {
                                    r.update_tracks_from_frame(
                                        &track_rgba,
                                        RADAR_TRACK_W,
                                        RADAR_TRACK_H,
                                        now,
                                    )
                                }) {
                                    let _ = app.emit("radar:pins", pins);
                                }
                            }
                        }

                        if !ocr_busy.load(Ordering::Acquire) {
                            let manual_req = force_center.swap(false, Ordering::SeqCst);
                            let deep_req = force_deep.swap(false, Ordering::SeqCst);
                            let hud_req = force_hud.swap(false, Ordering::SeqCst);
                            let due_ms = input_due_ms.load(Ordering::Relaxed);
                            let input_due = due_ms > 0 && epoch_now >= due_ms;
                            let modal_active = modal_open.load(Ordering::Relaxed);

                            let hash_changed = c_hash != last_center_hash;
                            if hash_changed {
                                same_center_hash_scans = 0;
                            }
                            let settle_due = !scene_in_motion
                                && trigger_at.map(|t| now >= t).unwrap_or(false)
                                && hash_changed;

                            let card_already_resolved = !hash_changed
                                && resolved_card_hash
                                    .lock()
                                    .map(|g| !g.is_empty() && *g == c_hash)
                                    .unwrap_or(false);

                            let modal_retry_due = modal_active
                                && !hash_changed
                                && !card_already_resolved
                                && same_center_hash_scans < 2
                                && now.duration_since(last_center_at) >= Duration::from_millis(620);

                            let world_heartbeat_ms = if scene_in_motion { 2200 } else { 1800 };
                            let heartbeat_due = modal_retry_due
                                || (hash_changed
                                    && now.duration_since(last_center_at)
                                        >= Duration::from_millis(world_heartbeat_ms));

                            let hud_changed = h_hash != last_hud_hash;
                            let hud_due = vis.hud_visible
                                && (hud_req
                                    || (!modal_active
                                        && ((hud_changed
                                            && now.duration_since(last_hud_at)
                                                >= Duration::from_millis(850))
                                            || now.duration_since(last_hud_at)
                                                >= Duration::from_millis(3000))));

                            let center_due = vis.center_visible
                                && (manual_req || deep_req || input_due || settle_due || heartbeat_due);

                            if center_due {
                                input_due_ms.store(0, Ordering::Relaxed);
                                trigger_at = None;
                                last_center_at = now;
                                last_center_hash = c_hash.clone();
                                same_center_hash_scans = same_center_hash_scans.saturating_add(1);

                                let target_w = if deep_req {
                                    960
                                } else if manual_req {
                                    768
                                } else {
                                    640
                                };
                                let dw = target_w.min(safe.w as usize);
                                let dh = (((safe.h as f64) * (dw as f64) / (safe.w as f64)).round()
                                    as usize)
                                    .max(64);
                                let crop = resize_rgba_bilinear(
                                    probe_src,
                                    safe.w as usize,
                                    safe.h as usize,
                                    dw,
                                    dh,
                                );
                                // Fast memcpy of native-res header band (~0.08ms vs ~8ms full 1152x648 resize!)
                                let header = slice_header_band(
                                    probe_src,
                                    safe.w as usize,
                                    safe.h as usize,
                                );

                                ocr_busy.store(true, Ordering::Release);
                                if tx
                                    .try_send(OcrJob::Center {
                                        crop,
                                        dw,
                                        dh,
                                        header,
                                        c_hash,
                                        monitor_label: mon.label.clone(),
                                        is_manual: manual_req,
                                        is_deep: deep_req,
                                    })
                                    .is_err()
                                {
                                    ocr_busy.store(false, Ordering::Release);
                                }
                            } else if hud_due {
                                last_hud_at = now;
                                last_hud_hash = h_hash.clone();

                                let is_ultrawide =
                                    (mon.width as f64) / (mon.height.max(1) as f64) > 1.85;
                                let sx = if is_ultrawide { 0 } else { safe.x } as usize;
                                let sy =
                                    (safe.y + ((safe.h as f64) * 0.66).floor() as i32) as usize;
                                let sw = if is_ultrawide {
                                    ((safe.x as usize) + ((safe.w as f64) * 0.36).ceil() as usize)
                                        .min((mon.width as usize).saturating_sub(sx))
                                } else {
                                    (((safe.w as f64) * 0.40).ceil() as usize)
                                        .min((mon.width as usize).saturating_sub(sx))
                                }
                                .max(64);
                                let sh = (((safe.h as f64) * 0.26).ceil() as usize)
                                    .min((mon.height as usize).saturating_sub(sy))
                                    .max(64);

                                let mut hud_sub = vec![0u8; sw * sh * 4];
                                for row in 0..sh {
                                    let s_off = ((sy + row) * (mon.width as usize) + sx) * 4;
                                    let d_off = row * sw * 4;
                                    hud_sub[d_off..d_off + sw * 4]
                                        .copy_from_slice(&full_rgba[s_off..s_off + sw * 4]);
                                }

                                ocr_busy.store(true, Ordering::Release);
                                if tx
                                    .try_send(OcrJob::Hud {
                                        hud_sub,
                                        sw,
                                        sh,
                                        is_ultrawide,
                                        h_hash,
                                        monitor_label: mon.label.clone(),
                                        is_manual: hud_req,
                                    })
                                    .is_err()
                                {
                                    ocr_busy.store(false, Ordering::Release);
                                }
                            } else if !modal_active && vis.center_visible {
                                let should_radar = radar_state
                                    .lock()
                                    .map(|mut r| {
                                        if r.ocr_due(now) {
                                            r.mark_ocr_dispatched(now);
                                            true
                                        } else {
                                            false
                                        }
                                    })
                                    .unwrap_or(false);
                                if should_radar {
                                    let mw = mon.width.max(1) as usize;
                                    let mh = mon.height.max(1) as usize;
                                    // Scan full mid-to-lower playfield so BOTH Sandcrawler belt cards and ground cards are caught
                                    let rx0 = ((mw as f64) * 0.04).floor() as usize;
                                    let ry0 = ((mh as f64) * 0.20).floor() as usize;
                                    let rw = (((mw as f64) * 0.92).ceil() as usize)
                                        .min(mw.saturating_sub(rx0))
                                        .max(64);
                                    let rh = (((mh as f64) * 0.62).ceil() as usize)
                                        .min(mh.saturating_sub(ry0))
                                        .max(64);
                                    let mut band = vec![0u8; rw * rh * 4];
                                    for row in 0..rh {
                                        let s_off = ((ry0 + row) * mw + rx0) * 4;
                                        let d_off = row * rw * 4;
                                        band[d_off..d_off + rw * 4]
                                            .copy_from_slice(&full_rgba[s_off..s_off + rw * 4]);
                                    }
                                    let dw = 832usize.min(rw);
                                    let dh = (((rh as f64) * (dw as f64) / (rw as f64)).round()
                                        as usize)
                                        .max(64);
                                    let crop = resize_rgba_bilinear(&band, rw, rh, dw, dh);
                                    if track_rgba.len() != RADAR_TRACK_W * RADAR_TRACK_H * 4 {
                                        downsample_nearest_rgba(
                                            &full_rgba,
                                            mw,
                                            mh,
                                            RADAR_TRACK_W,
                                            RADAR_TRACK_H,
                                            &mut track_rgba,
                                        );
                                    }
                                    ocr_busy.store(true, Ordering::Release);
                                    if tx
                                        .try_send(OcrJob::Radar {
                                            crop,
                                            dw,
                                            dh,
                                            crop_x: rx0,
                                            crop_y: ry0,
                                            crop_w: rw,
                                            crop_h: rh,
                                            mon_w: mw,
                                            mon_h: mh,
                                            track_snap: track_rgba.clone(),
                                        })
                                        .is_err()
                                    {
                                        ocr_busy.store(false, Ordering::Release);
                                    }
                                }
                            }
                        }

                        if last_metrics_at.elapsed() >= Duration::from_millis(1000) {
                            let secs = last_metrics_at.elapsed().as_secs_f64().max(0.1);
                            let fps = (tick_count as f64) / secs;
                            tick_count = 0;
                            last_metrics_at = Instant::now();
                            let _ = app.emit(
                                "scanner:event",
                                NativeMetricsEvent {
                                    push: true,
                                    event: "stream_metrics",
                                    fps,
                                    capture_ms: cap_ms,
                                    width: mon.width,
                                    height: mon.height,
                                    hud_scale: 1.0,
                                    monitor_label: mon.label.clone(),
                                    screen_kind: if modal_open.load(Ordering::Relaxed) {
                                        "modal".into()
                                    } else {
                                        "hud".into()
                                    },
                                    engine: "Rust Native",
                                    ts: now_ms(),
                                },
                            );
                        }
                    }

                    let fps_goal = target_fps.load(Ordering::Relaxed).clamp(5, 30);
                    let tick_budget = Duration::from_millis((1000 / fps_goal).max(33) as u64);
                    let elapsed = tick_start.elapsed();
                    if elapsed < tick_budget {
                        std::thread::sleep(tick_budget - elapsed);
                    }
                }
            })
            .ok();
    }

    pub fn stop(&self) {
        if let Ok(mut slot) = self.session.lock() {
            if let Some(flag) = slot.take() {
                flag.store(false, Ordering::SeqCst);
            }
        }
        self.modal_open.store(false, Ordering::Relaxed);
        self.input_due_ms.store(0, Ordering::Relaxed);
        self.force_center.store(false, Ordering::SeqCst);
        self.force_deep.store(false, Ordering::SeqCst);
        self.force_hud.store(false, Ordering::SeqCst);
        if let Ok(mut g) = self.resolved_card_hash.lock() {
            g.clear();
        }
    }

    pub fn set_target_fps(&self, fps: u32) {
        self.target_fps.store(fps.clamp(5, 30), Ordering::Relaxed);
    }

    pub fn mark_card_resolved(&self, frame_hash: String) {
        if frame_hash.is_empty() {
            return;
        }
        if let Ok(mut g) = self.resolved_card_hash.lock() {
            *g = frame_hash;
        }
    }

    pub fn notify_input_activity(&self, delay_ms: u64) {
        if self.is_running() {
            self.input_due_ms
                .store(now_ms().saturating_add(delay_ms), Ordering::Relaxed);
        }
    }

    pub fn trigger_manual_scan(&self, monitor_index: i32) {
        self.monitor_index.store(monitor_index, Ordering::SeqCst);
        self.force_center.store(true, Ordering::SeqCst);
        self.force_hud.store(true, Ordering::SeqCst);
    }

    pub fn trigger_hud_refresh(&self) {
        self.force_hud.store(true, Ordering::SeqCst);
    }

    pub fn trigger_deep_retry(&self) {
        self.force_deep.store(true, Ordering::SeqCst);
    }

    pub fn set_radar_enabled(&self, enabled: bool, monitor_index: i32) {
        if let Ok(mut r) = self.radar.lock() {
            r.set_enabled(enabled, monitor_index);
        }
    }

    pub fn set_radar_targets(&self, targets: Vec<RadarTarget>) {
        if let Ok(mut r) = self.radar.lock() {
            r.set_targets(targets);
        }
    }
}

/// Captures a single downscaled debug JPEG snapshot of `monitor_index` for Save Bug Report.
pub fn capture_debug_snapshot(monitor_index: i32) -> Value {
    let mon = resolve_monitor(monitor_index);
    let vis = check_fortnite_visibility_on_monitor(&mon);
    let t0 = Instant::now();
    let Some(rgba) = capture_rect_rgba(mon.x, mon.y, mon.width, mon.height) else {
        return json!({
            "ok": false,
            "error": "Failed to capture display frame via Win32 GDI",
            "monitorLabel": mon.label,
            "visibility": vis,
        });
    };
    let capture_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let dw = 1280usize.min(mon.width.max(1) as usize);
    let dh = (((mon.height as f64) * (dw as f64) / (mon.width.max(1) as f64)).round() as usize)
        .max(64);
    let scaled = resize_rgba_bilinear(&rgba, mon.width as usize, mon.height as usize, dw, dh);
    let data_url = encode_rgba_to_jpeg_data_url(&scaled, dw, dh, 78);

    json!({
        "ok": data_url.is_some(),
        "monitorLabel": mon.label,
        "width": mon.width,
        "height": mon.height,
        "captureMs": (capture_ms * 10.0).round() / 10.0,
        "visibility": vis,
        "imageDataUrl": data_url,
    })
}

/// Runs an on-demand native Rust Vision Inspector snapshot (Center + HUD + Glare + JPEG previews).
pub fn inspect_vision_snapshot(monitor_index: i32) -> Value {
    let mon = resolve_monitor(monitor_index);
    let vis = check_fortnite_visibility_on_monitor(&mon);
    let t_cap = Instant::now();
    let Some(full_rgba) = capture_rect_rgba(mon.x, mon.y, mon.width, mon.height) else {
        return json!({
            "ok": false,
            "error": "Failed to capture monitor via Win32 GDI",
            "monitorLabel": mon.label,
            "visibility": vis,
        });
    };
    let capture_ms = (t_cap.elapsed().as_secs_f64() * 10000.0).round() / 10.0;

    let safe = get_modal_safe_rect(mon.width, mon.height);
    let use_safe_sub = safe.x != 0 || safe.w != mon.width || safe.h != mon.height;
    let mut safe_rgba: Vec<u8> = Vec::new();
    if use_safe_sub {
        let row_bytes = (safe.w as usize) * 4;
        safe_rgba.resize((safe.h as usize) * row_bytes, 0);
        for row in 0..(safe.h as usize) {
            let src_off =
                ((safe.y as usize + row) * (mon.width as usize) + (safe.x as usize)) * 4;
            let dst_off = row * row_bytes;
            safe_rgba[dst_off..dst_off + row_bytes]
                .copy_from_slice(&full_rgba[src_off..src_off + row_bytes]);
        }
    }
    let probe_src: &[u8] = if use_safe_sub { &safe_rgba } else { &full_rgba };

    let t_ocr = Instant::now();
    let cw = 768usize.min(safe.w as usize);
    let ch = (((safe.h as f64) * (cw as f64) / (safe.w.max(1) as f64)).round() as usize).max(64);
    let center_crop = resize_rgba_bilinear(probe_src, safe.w as usize, safe.h as usize, cw, ch);
    let header = slice_header_band(probe_src, safe.w as usize, safe.h as usize);
    let center_res = extract_center_boxes(&center_crop, cw, ch, header.as_ref());
    let center_preview_url = encode_rgba_to_jpeg_data_url(&center_crop, cw, ch, 82);

    let is_ultrawide = (mon.width as f64) / (mon.height.max(1) as f64) > 1.85;
    let sx = if is_ultrawide { 0 } else { safe.x } as usize;
    let sy = (safe.y + ((safe.h as f64) * 0.66).floor() as i32) as usize;
    let sw = if is_ultrawide {
        ((safe.x as usize) + ((safe.w as f64) * 0.36).ceil() as usize)
            .min((mon.width as usize).saturating_sub(sx))
    } else {
        (((safe.w as f64) * 0.40).ceil() as usize).min((mon.width as usize).saturating_sub(sx))
    }
    .max(64);
    let sh = (((safe.h as f64) * 0.26).ceil() as usize)
        .min((mon.height as usize).saturating_sub(sy))
        .max(64);

    let mut hud_sub = vec![0u8; sw * sh * 4];
    for row in 0..sh {
        let s_off = ((sy + row) * (mon.width as usize) + sx) * 4;
        let d_off = row * sw * 4;
        hud_sub[d_off..d_off + sw * 4].copy_from_slice(&full_rgba[s_off..s_off + sw * 4]);
    }
    let hw = (if is_ultrawide { 1080usize } else { 840usize }).min(sw);
    let hh = (((sh as f64) * (hw as f64) / (sw as f64)).round() as usize).max(32);
    let hud_scaled = resize_rgba_bilinear(&hud_sub, sw, sh, hw, hh);
    let hud_pass1 = detect_rgba(&hud_scaled, hw, hh);
    let hud_preview_url = encode_rgba_to_jpeg_data_url(&hud_scaled, hw, hh, 85);

    let hw2 = 1080usize.min(sw);
    let hh2 = (((sh as f64) * (hw2 as f64) / (sw as f64)).round() as usize).max(32);
    let hud_scaled2 = resize_rgba_bilinear(&hud_sub, sw, sh, hw2, hh2);
    let hud_iso = isolate_hud_text_rgba(&hud_scaled2);
    let hud_pass2 = detect_rgba(&hud_iso, hw2, hh2);

    let ocr_ms = t_ocr.elapsed().as_millis() as u64;

    let (center_texts, center_img_w, center_img_h) = match center_res {
        Some((r, _)) => (r.texts, r.resized_image_width, r.resized_image_height),
        None => (Vec::new(), cw, ch),
    };

    json!({
        "ok": true,
        "monitorLabel": mon.label,
        "width": mon.width,
        "height": mon.height,
        "captureMs": capture_ms,
        "ocrMs": ocr_ms,
        "visibility": vis,
        "centerTexts": center_texts,
        "centerW": center_img_w,
        "centerH": center_img_h,
        "hudTexts": hud_pass1.texts,
        "hudW": hud_pass1.resized_image_width,
        "hudH": hud_pass1.resized_image_height,
        "hudGlareTexts": hud_pass2.texts,
        "hudGlareW": hud_pass2.resized_image_width,
        "hudGlareH": hud_pass2.resized_image_height,
        "centerPreviewUrl": center_preview_url.unwrap_or_default(),
        "hudPreviewUrl": hud_preview_url.unwrap_or_default(),
    })
}
