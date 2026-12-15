use crate::capture::{
    capture_rect_rgba, get_modal_safe_rect, isolate_hud_text_rgba, resize_rgba_bilinear,
    resolve_monitor,
};
use crate::ocr::{detect_rgba, OcrTextBox};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::Arc;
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
    pub monitor_label: String,
    pub screen_kind: String,
    pub engine: &'static str,
    pub ts: u64,
}

pub struct WatcherController {
    running: Arc<AtomicBool>,
    monitor_index: Arc<AtomicI32>,
    force_center: Arc<AtomicBool>,
    force_deep: Arc<AtomicBool>,
    force_hud: Arc<AtomicBool>,
}

impl Default for WatcherController {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            monitor_index: Arc::new(AtomicI32::new(-1)),
            force_center: Arc::new(AtomicBool::new(false)),
            force_deep: Arc::new(AtomicBool::new(false)),
            force_hud: Arc::new(AtomicBool::new(false)),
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

        std::thread::Builder::new()
            .name("rust-live-watcher".into())
            .spawn(move || {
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

                    if let Some(full_rgba) = capture_rect_rgba(mon.x, mon.y, mon.width, mon.height) {
                        let cap_ms = tick_start.elapsed().as_secs_f64() * 1000.0;
                        tick_count += 1;

                        // Downsample safe viewport onto 384x216 probe for fast motion-settle & HUD change detection
                        let safe_rgba = if safe.x == 0 && safe.w == mon.width && safe.h == mon.height {
                            None
                        } else {
                            let mut sub = vec![0u8; (safe.w as usize) * (safe.h as usize) * 4];
                            for row in 0..(safe.h as usize) {
                                let src_off = ((safe.y as usize + row) * (mon.width as usize) + (safe.x as usize)) * 4;
                                let dst_off = row * (safe.w as usize) * 4;
                                sub[dst_off..dst_off + (safe.w as usize) * 4]
                                    .copy_from_slice(&full_rgba[src_off..src_off + (safe.w as usize) * 4]);
                            }
                            Some(sub)
                        };
                        let probe_src = safe_rgba.as_deref().unwrap_or(&full_rgba);
                        let probe = resize_rgba_bilinear(
                            probe_src,
                            safe.w as usize,
                            safe.h as usize,
                            PROBE_W,
                            PROBE_H,
                        );

                        sample_grid(&probe, 0.14, 0.72, 0.10, 0.80, CENTER_GRID_W, CENTER_GRID_H, &mut center_cur);
                        sample_grid(&probe, 0.02, 0.40, 0.60, 0.34, HUD_GRID_W, HUD_GRID_H, &mut hud_cur);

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

                        // Motion-settle detector (same low-CPU algorithm we tuned on v1.0.48!)
                        if frame_diff >= 9.0 {
                            scene_in_motion = true;
                            trigger_at = None;
                        } else if scene_in_motion && frame_diff < 3.2 {
                            scene_in_motion = false;
                            trigger_at = Some(now + Duration::from_millis(45));
                        }

                        let manual_req = force_center.swap(false, Ordering::SeqCst);
                        let deep_req = force_deep.swap(false, Ordering::SeqCst);
                        let hud_req = force_hud.swap(false, Ordering::SeqCst);

                        let hash_changed = c_hash != last_center_hash;
                        let settle_due = !scene_in_motion
                            && trigger_at.map(|t| now >= t).unwrap_or(false)
                            && hash_changed;
                        let heartbeat_due = hash_changed
                            && now.duration_since(last_center_at)
                                >= Duration::from_millis(if scene_in_motion { 2600 } else { 1200 });

                        let hud_changed = h_hash != last_hud_hash;
                        let hud_due = hud_req
                            || (hud_changed && now.duration_since(last_hud_at) >= Duration::from_millis(950))
                            || now.duration_since(last_hud_at) >= Duration::from_millis(3800);

                        if manual_req || deep_req || settle_due || heartbeat_due {
                            trigger_at = None;
                            last_center_at = now;
                            last_center_hash = c_hash.clone();
                            let target_w = if deep_req { 960 } else if manual_req { 768 } else { 640 };
                            let dw = target_w.min(safe.w as usize);
                            let dh = (((safe.h as f64) * (dw as f64) / (safe.w as f64)).round() as usize).max(64);
                            let crop = resize_rgba_bilinear(probe_src, safe.w as usize, safe.h as usize, dw, dh);
                            let res = detect_rgba(&crop, dw, dh);
                            if res.ok {
                                let _ = app.emit(
                                    "tauri:paddle-boxes",
                                    NativeBoxesEvent {
                                        kind: "center",
                                        texts: res.texts,
                                        img_w: res.resized_image_width,
                                        img_h: res.resized_image_height,
                                        elapsed_ms: res.elapsed_ms,
                                        frame_hash: c_hash,
                                        monitor_label: mon.label.clone(),
                                        is_manual: manual_req,
                                        stage: if deep_req { "deep" } else { "text_first" },
                                    },
                                );
                            }
                        } else if hud_due {
                            last_hud_at = now;
                            last_hud_hash = h_hash.clone();
                            // Ultrawide-aware bottom-left HUD crop (exact match to v1.0.47!)
                            let is_ultrawide = (mon.width as f64) / (mon.height.max(1) as f64) > 1.85;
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
                            let max_w = if is_ultrawide { 1080 } else { 840 };
                            let dw = max_w.min(sw);
                            let dh = (((sh as f64) * (dw as f64) / (sw as f64)).round() as usize).max(32);
                            let hud_scaled = resize_rgba_bilinear(&hud_sub, sw, sh, dw, dh);
                            let res = detect_rgba(&hud_scaled, dw, dh);
                            if res.ok {
                                // Emit Pass 1; if empty/sparse, also run Pass 2 glare-isolated white+green pass!
                                let is_sparse = res.texts.len() < 3;
                                let _ = app.emit(
                                    "tauri:paddle-boxes",
                                    NativeBoxesEvent {
                                        kind: "hud",
                                        texts: res.texts,
                                        img_w: res.resized_image_width,
                                        img_h: res.resized_image_height,
                                        elapsed_ms: res.elapsed_ms,
                                        frame_hash: h_hash.clone(),
                                        monitor_label: mon.label.clone(),
                                        is_manual: hud_req,
                                        stage: "hud",
                                    },
                                );
                                if is_sparse {
                                    let dw2 = 1080usize.min(sw);
                                    let dh2 = (((sh as f64) * (dw2 as f64) / (sw as f64)).round() as usize).max(32);
                                    let scaled2 = resize_rgba_bilinear(&hud_sub, sw, sh, dw2, dh2);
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
                                                monitor_label: mon.label.clone(),
                                                is_manual: false,
                                                stage: "hud",
                                            },
                                        );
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
                                    monitor_label: mon.label.clone(),
                                    screen_kind: "hud".into(),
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
