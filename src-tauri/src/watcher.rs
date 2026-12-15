use crate::capture::{
    capture_rect_rgba_into, get_modal_safe_rect, isolate_hud_text_rgba, isolate_purple_tier_rgba,
    resize_rgba_bilinear, resolve_monitor,
};
use crate::ocr::{detect_rgba, OcrTextBox};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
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
    pub kind: &'static str, // "center" | "hud" | "hud_glare"
    pub texts: Vec<OcrTextBox>,
    pub img_w: usize,
    pub img_h: usize,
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

enum OcrJob {
    Center {
        crop: Vec<u8>,
        dw: usize,
        dh: usize,
        hi_crop: Vec<u8>,
        hi_w: usize,
        hi_h: usize,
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
}

struct BusyGuard(Arc<AtomicBool>);
impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub struct WatcherController {
    running: Arc<AtomicBool>,
    monitor_index: Arc<AtomicI32>,
    force_center: Arc<AtomicBool>,
    force_deep: Arc<AtomicBool>,
    force_hud: Arc<AtomicBool>,
    input_due_ms: Arc<AtomicU64>,
    modal_open: Arc<AtomicBool>,
    ocr_busy: Arc<AtomicBool>,
}

impl Default for WatcherController {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            monitor_index: Arc::new(AtomicI32::new(-1)),
            force_center: Arc::new(AtomicBool::new(false)),
            force_deep: Arc::new(AtomicBool::new(false)),
            force_hud: Arc::new(AtomicBool::new(false)),
            input_due_ms: Arc::new(AtomicU64::new(0)),
            modal_open: Arc::new(AtomicBool::new(false)),
            ocr_busy: Arc::new(AtomicBool::new(false)),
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

fn run_center_ocr(
    app: &AppHandle,
    modal_open: &AtomicBool,
    crop: &[u8],
    dw: usize,
    dh: usize,
    hi_crop: &[u8],
    hi_w: usize,
    hi_h: usize,
    c_hash: String,
    monitor_label: String,
    is_manual: bool,
    is_deep: bool,
) {
    let mut res = detect_rgba(crop, dw, dh);
    if !res.ok {
        return;
    }

    let upper_joined: String = res
        .texts
        .iter()
        .map(|t| t.text.to_uppercase())
        .collect::<Vec<_>>()
        .join(" ");
    let looks_like_card = upper_joined.contains("CUSTOMIZE")
        || upper_joined.contains("LOUNGE")
        || (upper_joined.contains("WORK") && upper_joined.contains("SELL"));
    let looks_like_modal = looks_like_card
        || upper_joined.contains("REBIRTH")
        || upper_joined.contains("UPGRADE")
        || upper_joined.contains("SELL DROID")
        || upper_joined.contains("DROID SOLD");
    modal_open.store(looks_like_modal, Ordering::Relaxed);

    let has_explicit_tier = [
        "DEFAULT", "GOLD", "DIAMOND", "RAINBOW", "BESKAR", "GALACTIC", "STELLAR", "KYBER",
        "SCOURGE",
    ]
    .iter()
    .any(|kw| upper_joined.contains(kw));

    if looks_like_card && !has_explicit_tier && hi_w > 0 && hi_h > 0 {
        // Anchor tightly around the detected rarity badge (MYTHIC / LEGENDARY / etc.)
        // using the higher-res slice so purple SCOURGE text reads crisply.
        let scale_x = (hi_w as f32) / (res.resized_image_width.max(1) as f32);
        let scale_y = (hi_h as f32) / (res.resized_image_height.max(1) as f32);
        let rarity_box = res.texts.iter().find(|tb| {
            let u = tb.text.to_uppercase();
            let cx_norm = (tb.bbox[0][0] + tb.bbox[2][0]) * 0.5
                / (res.resized_image_width.max(1) as f32);
            cx_norm < 0.65
                && [
                    "MYTHIC",
                    "LEGENDARY",
                    "ICONIC",
                    "EPIC",
                    "RARE",
                    "UNCOMMON",
                    "COMMON",
                ]
                .iter()
                .any(|r| u.contains(r))
        });

        let (tx0, ty0, tw, th) = if let Some(rb) = rarity_box {
            let rx0 = rb.bbox[0][0] * scale_x;
            let ry0 = rb.bbox[0][1] * scale_y;
            let rx1 = rb.bbox[2][0] * scale_x;
            let ry1 = rb.bbox[2][1] * scale_y;
            let rw = (rx1 - rx0).max(24.0);
            let rh = (ry1 - ry0).max(16.0);
            let pad_left = if rw > rh * 6.5 { rh * 1.5 } else { rh * 7.5 };
            let x0 = (rx0 - pad_left).max(0.0).floor() as usize;
            let y0 = (ry0 - rh * 0.85).max(0.0).floor() as usize;
            let x1 = ((rx1 + rh * 0.6).ceil() as usize).min(hi_w);
            let y1 = ((ry1 + rh * 0.85).ceil() as usize).min(hi_h);
            (
                x0,
                y0,
                x1.saturating_sub(x0).max(32).min(hi_w.saturating_sub(x0)),
                y1.saturating_sub(y0).max(32).min(hi_h.saturating_sub(y0)),
            )
        } else {
            let x0 = ((hi_w as f64) * 0.05).floor() as usize;
            let y0 = ((hi_h as f64) * 0.25).floor() as usize;
            let w = (((hi_w as f64) * 0.45).ceil() as usize)
                .min(hi_w.saturating_sub(x0))
                .max(32);
            let h = (((hi_h as f64) * 0.20).ceil() as usize)
                .min(hi_h.saturating_sub(y0))
                .max(32);
            (x0, y0, w, h)
        };

        let mut tier_sub = vec![0u8; tw * th * 4];
        for row in 0..th {
            let s_off = ((ty0 + row) * hi_w + tx0) * 4;
            let d_off = row * tw * 4;
            tier_sub[d_off..d_off + tw * 4].copy_from_slice(&hi_crop[s_off..s_off + tw * 4]);
        }
        let tdw = 512usize;
        let tdh = (((th as f64) * (tdw as f64) / (tw as f64)).round() as usize).max(32);
        let tier_scaled = resize_rgba_bilinear(&tier_sub, tw, th, tdw, tdh);
        let tier_iso = isolate_purple_tier_rgba(&tier_scaled);
        let tier_res = detect_rgba(&tier_iso, tdw, tdh);
        if tier_res.ok {
            let sx_scale = (res.resized_image_width as f32) / (hi_w as f32);
            let sy_scale = (res.resized_image_height as f32) / (hi_h as f32);
            let bx_scale = (tw as f32) / (tier_res.resized_image_width.max(1) as f32);
            let by_scale = (th as f32) / (tier_res.resized_image_height.max(1) as f32);
            for mut tb in tier_res.texts {
                for pt in &mut tb.bbox {
                    pt[0] = (tx0 as f32 + pt[0] * bx_scale) * sx_scale;
                    pt[1] = (ty0 as f32 + pt[1] * by_scale) * sy_scale;
                }
                res.texts.push(tb);
            }
        }
    }

    let _ = app.emit(
        "tauri:paddle-boxes",
        NativeBoxesEvent {
            kind: "center",
            texts: res.texts,
            img_w: res.resized_image_width,
            img_h: res.resized_image_height,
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

    let _ = app.emit(
        "tauri:paddle-boxes",
        NativeBoxesEvent {
            kind: "hud",
            texts: res.texts,
            img_w: res.resized_image_width,
            img_h: res.resized_image_height,
            elapsed_ms: res.elapsed_ms,
            frame_hash: h_hash.clone(),
            monitor_label: monitor_label.clone(),
            is_manual,
            stage: "hud",
        },
    );

    if glare_due {
        *last_glare_at = Instant::now();
        let dw2 = 1080usize.min(sw);
        let dh2 = (((sh as f64) * (dw2 as f64) / (sw as f64)).round() as usize).max(32);
        let scaled2 = resize_rgba_bilinear(hud_sub, sw, sh, dw2, dh2);
        let iso = isolate_hud_text_rgba(&scaled2);
        let res2 = detect_rgba(&iso, dw2, dh2);
        if res2.ok && !res2.texts.is_empty() {
            let _ = app.emit(
                "tauri:paddle-boxes",
                NativeBoxesEvent {
                    kind: "hud_glare",
                    texts: res2.texts,
                    img_w: res2.resized_image_width,
                    img_h: res2.resized_image_height,
                    elapsed_ms: res2.elapsed_ms,
                    frame_hash: h_hash,
                    monitor_label,
                    is_manual: false,
                    stage: "hud",
                },
            );
        }
    }
}

impl WatcherController {
    pub fn start(&self, app: AppHandle, monitor_index: i32) {
        self.monitor_index.store(monitor_index, Ordering::SeqCst);
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }

        let running = Arc::clone(&self.running);
        let mon_idx = Arc::clone(&self.monitor_index);
        let force_center = Arc::clone(&self.force_center);
        let force_deep = Arc::clone(&self.force_deep);
        let force_hud = Arc::clone(&self.force_hud);
        let input_due_ms = Arc::clone(&self.input_due_ms);
        let modal_open = Arc::clone(&self.modal_open);
        let ocr_busy = Arc::clone(&self.ocr_busy);

        let (tx, rx) = mpsc::sync_channel::<OcrJob>(2);
        let ocr_app = app.clone();
        let ocr_running = Arc::clone(&running);
        let ocr_modal_open = Arc::clone(&modal_open);
        let ocr_busy_flag = Arc::clone(&ocr_busy);

        std::thread::Builder::new()
            .name("rust-ocr-worker".into())
            .spawn(move || {
                let mut last_glare_at = Instant::now() - Duration::from_secs(10);
                while let Ok(job) = rx.recv() {
                    if !ocr_running.load(Ordering::Relaxed) {
                        break;
                    }
                    ocr_busy_flag.store(true, Ordering::Release);
                    let _guard = BusyGuard(Arc::clone(&ocr_busy_flag));
                    match job {
                        OcrJob::Center {
                            crop,
                            dw,
                            dh,
                            hi_crop,
                            hi_w,
                            hi_h,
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
                                &hi_crop,
                                hi_w,
                                hi_h,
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
                    }
                }
            })
            .ok();

        std::thread::Builder::new()
            .name("rust-live-watcher".into())
            .spawn(move || {
                let mut full_rgba: Vec<u8> = Vec::new();
                let mut safe_rgba: Vec<u8> = Vec::new();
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
                let mut tick_count = 0u32;

                while running.load(Ordering::Relaxed) {
                    let tick_start = Instant::now();
                    let mon = resolve_monitor(mon_idx.load(Ordering::Relaxed));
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
                                let src_off =
                                    ((safe.y as usize + row) * (mon.width as usize) + (safe.x as usize))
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

                        if !ocr_busy.load(Ordering::Acquire) {
                            let manual_req = force_center.swap(false, Ordering::SeqCst);
                            let deep_req = force_deep.swap(false, Ordering::SeqCst);
                            let hud_req = force_hud.swap(false, Ordering::SeqCst);
                            let due_ms = input_due_ms.load(Ordering::Relaxed);
                            let input_due = due_ms > 0 && epoch_now >= due_ms;
                            let modal_active = modal_open.load(Ordering::Relaxed);

                            let hash_changed = c_hash != last_center_hash;
                            let settle_due = !scene_in_motion
                                && trigger_at.map(|t| now >= t).unwrap_or(false)
                                && hash_changed;
                            let heartbeat_ms = if modal_active {
                                420
                            } else if scene_in_motion {
                                2200
                            } else {
                                1800
                            };
                            let heartbeat_due = (modal_active || hash_changed)
                                && now.duration_since(last_center_at)
                                    >= Duration::from_millis(heartbeat_ms);

                            let hud_changed = h_hash != last_hud_hash;
                            let hud_due = hud_req
                                || (!modal_active
                                    && ((hud_changed
                                        && now.duration_since(last_hud_at)
                                            >= Duration::from_millis(850))
                                        || now.duration_since(last_hud_at)
                                            >= Duration::from_millis(3000)));

                            if manual_req || deep_req || input_due || settle_due || heartbeat_due {
                                input_due_ms.store(0, Ordering::Relaxed);
                                trigger_at = None;
                                last_center_at = now;
                                last_center_hash = c_hash.clone();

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
                                let need_hi = modal_active || manual_req || deep_req || input_due;
                                let (hi_crop, hi_w, hi_h) = if need_hi {
                                    let w = 1152usize.min(safe.w as usize);
                                    let h = (((safe.h as f64) * (w as f64) / (safe.w as f64))
                                        .round() as usize)
                                        .max(64);
                                    (
                                        resize_rgba_bilinear(
                                            probe_src,
                                            safe.w as usize,
                                            safe.h as usize,
                                            w,
                                            h,
                                        ),
                                        w,
                                        h,
                                    )
                                } else {
                                    (Vec::new(), 0, 0)
                                };

                                ocr_busy.store(true, Ordering::Release);
                                if tx
                                    .try_send(OcrJob::Center {
                                        crop,
                                        dw,
                                        dh,
                                        hi_crop,
                                        hi_w,
                                        hi_h,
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
                                let sy = (safe.y + ((safe.h as f64) * 0.66).floor() as i32) as usize;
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

                    // Target 10 FPS (100ms tick) -> ultra-low idle CPU (~2–5% total!)
                    let elapsed = tick_start.elapsed();
                    if elapsed < Duration::from_millis(100) {
                        std::thread::sleep(Duration::from_millis(100) - elapsed);
                    }
                }
            })
            .ok();
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.modal_open.store(false, Ordering::Relaxed);
        self.input_due_ms.store(0, Ordering::Relaxed);
    }

    pub fn notify_input_activity(&self, delay_ms: u64) {
        if self.running.load(Ordering::Relaxed) {
            self.input_due_ms
                .store(now_ms().saturating_add(delay_ms), Ordering::Relaxed);
        }
    }

    pub fn trigger_manual_scan(&self, monitor_index: i32) {
        self.monitor_index.store(monitor_index, Ordering::SeqCst);
        self.force_center.store(true, Ordering::SeqCst);
        self.force_hud.store(true, Ordering::SeqCst);
    }

    pub fn trigger_deep_retry(&self) {
        self.force_deep.store(true, Ordering::SeqCst);
    }
}
