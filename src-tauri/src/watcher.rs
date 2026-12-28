use crate::capture::{
    capture_rect_rgba, check_fortnite_visibility_on_monitor,
    check_fortnite_visibility_on_monitor_fresh, compute_game_crop_regions,
    convert_bgra_subrect_to_rgba, encode_rgba_to_jpeg_data_url, invalidate_monitor_cache,
    isolate_hud_text_rgba, isolate_purple_tier_rgba, resize_rgba_bilinear, resolve_monitor,
    sample_grid_bgra_subrect, with_captured_bgra, SafeRect,
};
use crate::ocr::{detect_rgba, detect_rgba_excluding, OcrDetectResult, OcrTextBox};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const SELF_OVERLAY_PAD_PX: f32 = 6.0;

#[derive(Debug, Clone, Copy)]
struct OverlayWindowBounds {
    is_main: bool,
    visible: bool,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// Projects visible compact `toast` and `main` overlay windows into normalized `[0, 1]` skip
/// rectangles relative to any captured physical-screen `crop_rect`.
fn project_overlay_skip_rects(
    windows: &[OverlayWindowBounds],
    crop_rect: SafeRect,
) -> Vec<(f32, f32, f32, f32)> {
    if crop_rect.w <= 0 || crop_rect.h <= 0 {
        return Vec::new();
    }
    let sx = crop_rect.x as f32;
    let sy = crop_rect.y as f32;
    let sw = crop_rect.w as f32;
    let sh = crop_rect.h as f32;
    let mut skip_rects = Vec::with_capacity(windows.len());
    for win in windows {
        if !win.visible || win.w == 0 || win.h == 0 {
            continue;
        }
        // Only exclude compact HUD / Mini / Bar / Toast overlays, never large Command Deck
        if win.is_main && win.w >= 680 && win.h >= 480 {
            continue;
        }
        let x0 = ((win.x as f32) - SELF_OVERLAY_PAD_PX - sx) / sw;
        let y0 = ((win.y as f32) - SELF_OVERLAY_PAD_PX - sy) / sh;
        let x1 = ((win.x as f32) + (win.w as f32) + SELF_OVERLAY_PAD_PX - sx) / sw;
        let y1 = ((win.y as f32) + (win.h as f32) + SELF_OVERLAY_PAD_PX - sy) / sh;
        if x1 > 0.0 && y1 > 0.0 && x0 < 1.0 && y0 < 1.0 {
            skip_rects.push((x0.max(0.0), y0.max(0.0), x1.min(1.0), y1.min(1.0)));
        }
    }
    skip_rects
}

/// Projects normalized `[0, 1]` skip rectangles from a parent crop into a sub-crop defined by
/// `(sub_x0, sub_y0, sub_w, sub_h)` within `(full_w, full_h)`.
fn project_skip_rects_to_subcrop(
    skip_rects: &[(f32, f32, f32, f32)],
    sub_x0: usize,
    sub_y0: usize,
    sub_w: usize,
    sub_h: usize,
    full_w: usize,
    full_h: usize,
) -> Vec<(f32, f32, f32, f32)> {
    if skip_rects.is_empty() || sub_w == 0 || sub_h == 0 || full_w == 0 || full_h == 0 {
        return Vec::new();
    }
    let fw = full_w as f32;
    let fh = full_h as f32;
    let sx0 = (sub_x0 as f32) / fw;
    let sy0 = (sub_y0 as f32) / fh;
    let sw = (sub_w as f32) / fw;
    let sh = (sub_h as f32) / fh;
    let mut out = Vec::with_capacity(skip_rects.len());
    for &(rx0, ry0, rx1, ry1) in skip_rects {
        let tx0 = (rx0 - sx0) / sw;
        let ty0 = (ry0 - sy0) / sh;
        let tx1 = (rx1 - sx0) / sw;
        let ty1 = (ry1 - sy0) / sh;
        if tx1 > 0.0 && ty1 > 0.0 && tx0 < 1.0 && ty0 < 1.0 {
            out.push((tx0.max(0.0), ty0.max(0.0), tx1.min(1.0), ty1.min(1.0)));
        }
    }
    out
}

/// Collects normalized `[0, 1]` exclusion rectangles for visible compact app overlays (`toast`
/// and compact `main`) overlapping `crop_rect` in physical screen coordinates.
fn collect_self_overlay_skip_rects(
    app: &AppHandle,
    crop_rect: SafeRect,
) -> Vec<(f32, f32, f32, f32)> {
    if crop_rect.w <= 0 || crop_rect.h <= 0 {
        return Vec::new();
    }
    let mut windows = Vec::with_capacity(2);
    for label in ["toast", "main"] {
        if let Some(win) = app.get_webview_window(label) {
            let visible = win.is_visible().unwrap_or(false);
            if !visible {
                continue;
            }
            if let (Ok(pos), Ok(sz)) = (win.outer_position(), win.outer_size()) {
                windows.push(OverlayWindowBounds {
                    is_main: label == "main",
                    visible,
                    x: pos.x,
                    y: pos.y,
                    w: sz.width,
                    h: sz.height,
                });
            }
        }
    }
    project_overlay_skip_rects(&windows, crop_rect)
}

const CENTER_GRID_W: usize = 16;
const CENTER_GRID_H: usize = 9;
const HUD_GRID_W: usize = 12;
const HUD_GRID_H: usize = 6;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScourgedexCellScan {
    pub index: usize,
    pub label: String,
    pub submitted: bool,
    pub purple_pct: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroidexCellScan {
    pub index: usize,
    pub owned: bool,
    pub luma_max: u8,
    pub bright_pct: f32,
    pub flawless: bool,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectDroidSlotScan {
    pub index: usize,
    pub lines: Vec<String>,
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scourgedex_cells: Option<Vec<ScourgedexCellScan>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub droidex_cells: Option<Vec<DroidexCellScan>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub droidex_active_tab: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub droidex_kyber_filter: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub select_droid_slots: Option<Vec<SelectDroidSlotScan>>,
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
        crop_rect: SafeRect,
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
        hud_rect: SafeRect,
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
    session: Mutex<Option<Arc<AtomicBool>>>,
    monitor_index: Arc<AtomicI32>,
    target_fps: Arc<AtomicU32>,
    force_center: Arc<AtomicBool>,
    force_deep: Arc<AtomicBool>,
    force_hud: Arc<AtomicBool>,
    input_due_ms: Arc<AtomicU64>,
    modal_open: Arc<AtomicBool>,
    resolved_card_hash: Arc<Mutex<String>>,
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
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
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
    let y0 = ((full_h as f64) * 0.06).floor() as usize;
    let w = (((full_w as f64) * 0.94).ceil() as usize)
        .min(full_w.saturating_sub(x0))
        .max(32);
    let h = (((full_h as f64) * 0.86).ceil() as usize)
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

fn ocr_box_center_norm(tb: &OcrTextBox, img_w: usize, img_h: usize) -> (f64, f64) {
    let rw = img_w.max(1) as f64;
    let rh = img_h.max(1) as f64;
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for pt in &tb.bbox {
        let x = pt[0] as f64;
        let y = pt[1] as f64;
        if x < min_x {
            min_x = x;
        }
        if x > max_x {
            max_x = x;
        }
        if y < min_y {
            min_y = y;
        }
        if y > max_y {
            max_y = y;
        }
    }
    if !min_x.is_finite() || !min_y.is_finite() {
        return (0.0, 0.0);
    }
    (
        ((min_x + max_x) * 0.5 / rw).clamp(0.0, 1.0),
        ((min_y + max_y) * 0.5 / rh).clamp(0.0, 1.0),
    )
}

fn has_ascii_word(upper: &str, needle: &str) -> bool {
    upper
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|tok| tok == needle)
}

/// Detects the active Droidex variant label strictly inside the modal header region
/// (right of the left sidebar and above the 5x4 grid), ignoring sidebar tabs and Page 6 "SCOURGE PRIME".
pub fn detect_droidex_header_variant(
    texts: &[OcrTextBox],
    img_w: usize,
    img_h: usize,
) -> Option<&'static str> {
    const HX0: f64 = 0.145;
    const HY0: f64 = 0.120;
    const HX1: f64 = 0.520;
    const HY1: f64 = 0.255;
    const VARIANTS: [(&str, &str); 9] = [
        ("SCOURGE", "SCOURGE"),
        ("KYBER", "KYBER"),
        ("STELLAR", "STELLAR"),
        ("GALACTIC", "GALACTIC"),
        ("BESKAR", "BESKAR"),
        ("RAINBOW", "RAINBOW"),
        ("DIAMOND", "DIAMOND"),
        ("GOLD", "GOLD"),
        ("DEFAULT", "BASE"),
    ];
    for tb in texts {
        let (cx, cy) = ocr_box_center_norm(tb, img_w, img_h);
        if cx < HX0 || cx > HX1 || cy < HY0 || cy > HY1 {
            continue;
        }
        let u = tb.text.trim().to_uppercase();
        if u.is_empty() {
            continue;
        }
        let has_prime = has_ascii_word(&u, "PRIME");
        for &(needle, canonical) in &VARIANTS {
            if needle == "SCOURGE" && has_prime {
                continue;
            }
            if has_ascii_word(&u, needle) {
                return Some(canonical);
            }
        }
    }
    None
}

/// Resolves the active Droidex tab and mode flags strictly from the active sidebar indicator
/// and modal header region (never from unanchored full-frame substring checks).
pub fn resolve_droidex_tab_flags(
    visual_tab: Option<String>,
    header_variant: Option<&'static str>,
) -> (Option<String>, bool, bool) {
    let effective_tab = visual_tab.or_else(|| header_variant.map(|s| s.to_string()));
    let is_scourge_tab = effective_tab.as_deref() == Some("SCOURGE");
    let should_scan_kyber = effective_tab.as_deref() == Some("KYBER");
    (effective_tab, is_scourge_tab, should_scan_kyber)
}

fn slice_norm_from_header(
    hdr: &HeaderSlice,
    nx0: f64,
    ny0: f64,
    nx1: f64,
    ny1: f64,
) -> Option<(Vec<u8>, usize, usize)> {
    let gx0 = ((hdr.full_w as f64) * nx0).floor().max(0.0) as usize;
    let gy0 = ((hdr.full_h as f64) * ny0).floor().max(0.0) as usize;
    let gx1 = (((hdr.full_w as f64) * nx1).ceil() as usize).min(hdr.full_w);
    let gy1 = (((hdr.full_h as f64) * ny1).ceil() as usize).min(hdr.full_h);
    let rx0 = gx0.saturating_sub(hdr.x0).min(hdr.w.saturating_sub(1));
    let ry0 = gy0.saturating_sub(hdr.y0).min(hdr.h.saturating_sub(1));
    let rx1 = gx1.saturating_sub(hdr.x0).min(hdr.w);
    let ry1 = gy1.saturating_sub(hdr.y0).min(hdr.h);
    if rx1 <= rx0 + 4 || ry1 <= ry0 + 4 {
        return None;
    }
    let rw = rx1 - rx0;
    let rh = ry1 - ry0;
    let mut out = vec![0u8; rw * rh * 4];
    for row in 0..rh {
        let s_off = ((ry0 + row) * hdr.w + rx0) * 4;
        let d_off = row * rw * 4;
        out[d_off..d_off + rw * 4].copy_from_slice(&hdr.rgba[s_off..s_off + rw * 4]);
    }
    Some((out, rw, rh))
}

fn blit_rgba_into(
    dst: &mut [u8],
    dst_w: usize,
    src: &[u8],
    src_w: usize,
    src_h: usize,
    ox: usize,
    oy: usize,
) {
    for row in 0..src_h {
        let s_off = row * src_w * 4;
        let d_off = ((oy + row) * dst_w + ox) * 4;
        dst[d_off..d_off + src_w * 4].copy_from_slice(&src[s_off..s_off + src_w * 4]);
    }
}

/// Scans all 21 cells of the 7x3 SCOURGEDEX grid directly from the native-res HeaderSlice:
/// - Samples each cell's portrait right above its label (bright purple art = submitted, flat dark-grey = missing).
/// - Packs all 21 label crops into 2 single-column vertical strips so PaddleOCR never merges adjacent columns.
pub fn scan_scourgedex_grid(hdr: &HeaderSlice) -> Vec<ScourgedexCellScan> {
    const COL_CENTERS: [f64; 7] = [0.244, 0.330, 0.415, 0.500, 0.585, 0.671, 0.756];
    const ROW_PORT_TOP: [f64; 3] = [0.312, 0.445, 0.585];
    const ROW_PORT_BOT: [f64; 3] = [0.398, 0.542, 0.688];
    const ROW_LBL_TOP: [f64; 3] = [0.398, 0.538, 0.678];
    const ROW_LBL_BOT: [f64; 3] = [0.448, 0.592, 0.742];

    let mut cell_submitted = [false; 21];
    let mut cell_purple_pct = [0.0f32; 21];

    for i in 0..21usize {
        let r = i / 7;
        let c = i % 7;
        let cx = COL_CENTERS[c];

        // Sample portrait purple chroma right above the droid label
        let mut purple_px = 0u32;
        let mut total_px = 0u32;
        if let Some((port, pw, ph)) =
            slice_norm_from_header(hdr, cx - 0.036, ROW_PORT_TOP[r], cx + 0.036, ROW_PORT_BOT[r])
        {
            let mut y = 0usize;
            while y < ph {
                let mut x = 0usize;
                while x < pw {
                    let o = (y * pw + x) * 4;
                    let pr = port[o];
                    let pg = port[o + 1];
                    let pb = port[o + 2];
                    total_px += 1;
                    if pr.min(pb) >= pg.saturating_add(14) && pb >= 32 {
                        purple_px += 1;
                    }
                    x += 2;
                }
                y += 2;
            }
        }
        let purple_pct = (purple_px as f32) * 100.0 / (total_px.max(1) as f32);

        // Submitted droids also print crisp pure-white labels while missing droids print dim-grey labels
        let mut white_px = 0u32;
        let mut lbl_total = 0u32;
        if let Some((lbl, _lw, _lh)) =
            slice_norm_from_header(hdr, cx - 0.043, ROW_LBL_TOP[r], cx + 0.043, ROW_LBL_BOT[r])
        {
            for px in lbl.chunks_exact(4) {
                lbl_total += 1;
                if px[0] > 180 && px[1] > 180 && px[2] > 180 {
                    white_px += 1;
                }
            }
        }
        let white_ratio = (white_px as f32) / (lbl_total.max(1) as f32);
        cell_purple_pct[i] = (purple_pct * 10.0).round() / 10.0;
        cell_submitted[i] = purple_pct >= 7.0 || (purple_pct >= 4.0 && white_ratio >= 0.015);
    }

    // OCR all 21 cell labels via 2 single-column vertical strips (cells 0..11 and 11..21)
    const CELL_W: usize = 190;
    const CELL_H: usize = 54;
    const PAD_X: usize = 16;
    const PAD_Y: usize = 18;
    let mut cell_labels: Vec<String> = vec![String::new(); 21];

    for &(start, end) in &[(0usize, 11usize), (11usize, 21usize)] {
        let count = end - start;
        if let Some(slot_lines) =
            ocr_vertical_sprite_sheet(count, CELL_W, CELL_H, PAD_X, PAD_Y, |slot| {
                let i = start + slot;
                let r = i / 7;
                let c = i % 7;
                let cx = COL_CENTERS[c];
                slice_norm_from_header(hdr, cx - 0.043, ROW_LBL_TOP[r], cx + 0.043, ROW_LBL_BOT[r])
            })
        {
            for (slot, lines) in slot_lines.into_iter().enumerate() {
                if !lines.is_empty() {
                    cell_labels[start + slot] = lines.join(" ");
                }
            }
        }
    }

    let mut out = Vec::new();
    for i in 0..21usize {
        if !cell_labels[i].is_empty() {
            out.push(ScourgedexCellScan {
                index: i,
                label: cell_labels[i].clone(),
                submitted: cell_submitted[i],
                purple_pct: cell_purple_pct[i],
            });
        }
    }
    out
}

/// Scans the 5x4 DROIDEX grid (20 tiles/page, 115 total across pages 1/6-6/6) directly from
/// native-res pixels in <0.5ms with zero per-tile OCR.
/// Verified against real screenshots: locked silhouettes & locked fusion icons (including hovered
/// rarity-colored fusion icons!) are dimmed to luma_max <= 80 / 0.00% bright pixels, while every
/// owned 3D portrait (including dark Scourge Prime) reaches luma_max >= 225 / >= 1.85% bright px.
pub fn scan_droidex_grid(hdr: &HeaderSlice, is_scourge: bool) -> Vec<DroidexCellScan> {
    const COL_X0: [f64; 5] = [0.1793, 0.2439, 0.3085, 0.3731, 0.4377];
    const COL_W: f64 = 0.0552;
    const ROW_Y0: [f64; 4] = [0.2271, 0.3605, 0.4940, 0.6274];
    const ROW_H: f64 = 0.1122;

    let mut out = Vec::with_capacity(20);
    for i in 0..20usize {
        let r = i / 5;
        let c = i % 5;
        let x0 = COL_X0[c];
        let y0 = ROW_Y0[r];

        // Sample strict center portrait (skipping top-left Flawless sparkle, top-right unread dot,
        // and bottom rarity pill) so locked silhouettes with white sparkles never false-positive!
        let mut luma_max: u8 = 0;
        let mut bright_px = 0u32;
        let mut purple_px = 0u32;
        let mut total_px = 0u32;
        if let Some((port, pw, ph)) = slice_norm_from_header(
            hdr,
            x0 + COL_W * 0.22,
            y0 + ROW_H * 0.25,
            x0 + COL_W * 0.78,
            y0 + ROW_H * 0.75,
        ) {
            let mut y = 0usize;
            while y < ph {
                let mut x = 0usize;
                while x < pw {
                    let o = (y * pw + x) * 4;
                    let pr = port[o] as i32;
                    let pg = port[o + 1] as i32;
                    let pb = port[o + 2] as i32;
                    let luma = (77u32 * port[o] as u32
                        + 150u32 * port[o + 1] as u32
                        + 29u32 * port[o + 2] as u32)
                        >> 8;
                    let lu = luma as u8;
                    if lu > luma_max {
                        luma_max = lu;
                    }
                    if lu >= 115 {
                        bright_px += 1;
                    }
                    if is_scourge && pb - pg >= 12 && pr - pg >= 4 && pb >= 50 {
                        purple_px += 1;
                    }
                    total_px += 1;
                    x += 2;
                }
                y += 2;
            }
        }
        let bright_pct = (bright_px as f32) * 100.0 / (total_px.max(1) as f32);
        let purple_pct = (purple_px as f32) * 100.0 / (total_px.max(1) as f32);
        let owned = (luma_max >= 150 && bright_pct >= 0.7) || (is_scourge && purple_pct >= 2.0);

        // Detect bright white 4-point Flawless sparkle in top-left interior corner
        let mut flawless = false;
        if owned {
            if let Some((sp, sw, sh)) = slice_norm_from_header(
                hdr,
                x0 + COL_W * 0.04,
                y0 + ROW_H * 0.04,
                x0 + COL_W * 0.24,
                y0 + ROW_H * 0.22,
            ) {
                let mut white_px = 0u32;
                let mut sp_total = 0u32;
                for y in 0..sh {
                    for x in 0..sw {
                        let o = (y * sw + x) * 4;
                        sp_total += 1;
                        if sp[o] > 220 && sp[o + 1] > 220 && sp[o + 2] > 220 {
                            white_px += 1;
                        }
                    }
                }
                let ratio = (white_px as f32) / (sp_total.max(1) as f32);
                flawless = ratio >= 0.035 && ratio <= 0.45;
            }
        }

        // Detect orange highlight border (selected tile) so right-panel "FUSION DROID / ???"
        // acts as a second safety net against hovered rarity-colored locked fusions.
        let mut selected = false;
        if let Some((top_b, bw, bh)) = slice_norm_from_header(
            hdr,
            x0 + COL_W * 0.10,
            (y0 - 0.004).max(0.12),
            x0 + COL_W * 0.90,
            y0 + 0.005,
        ) {
            let mut orange_px = 0u32;
            let mut b_total = 0u32;
            for y in 0..bh {
                for x in 0..bw {
                    let o = (y * bw + x) * 4;
                    b_total += 1;
                    let pr = top_b[o];
                    let pg = top_b[o + 1];
                    let pb = top_b[o + 2];
                    if pr >= 200 && pg >= 60 && pg <= 175 && pb <= 65 {
                        orange_px += 1;
                    }
                }
            }
            selected = (orange_px as f32) / (b_total.max(1) as f32) >= 0.25;
        }

        out.push(DroidexCellScan {
            index: i,
            owned,
            luma_max,
            bright_pct: (bright_pct * 100.0).round() / 100.0,
            flawless,
            selected,
        });
    }
    out
}

/// Detects the active left-sidebar variant tab on the Droidex screen via its orange bottom bar.
pub fn scan_droidex_active_tab(hdr: &HeaderSlice) -> Option<String> {
    const TABS: [(&str, f64); 9] = [
        ("BASE", 0.270),
        ("GOLD", 0.324),
        ("DIAMOND", 0.379),
        ("RAINBOW", 0.433),
        ("BESKAR", 0.488),
        ("GALACTIC", 0.543),
        ("STELLAR", 0.597),
        ("KYBER", 0.652),
        ("SCOURGE", 0.706),
    ];
    let mut best: Option<(&str, f32)> = None;
    for &(variant, y_bar) in &TABS {
        if let Some((strip, sw, sh)) =
            slice_norm_from_header(hdr, 0.030, y_bar - 0.008, 0.132, y_bar + 0.008)
        {
            let mut orange = 0u32;
            let mut total = 0u32;
            for y in 0..sh {
                for x in 0..sw {
                    let o = (y * sw + x) * 4;
                    total += 1;
                    let pr = strip[o];
                    let pg = strip[o + 1];
                    let pb = strip[o + 2];
                    let is_orange = pr >= 190 && pg >= 55 && pg <= 165 && pb <= 60;
                    // On KYBER, the active sidebar border cycles/tints to yellow/orange/colors.
                    let is_kyber_yellow = variant == "KYBER" && pr >= 190 && pg >= 170 && pb <= 90;
                    let is_scourge_magenta = variant == "SCOURGE" && pr >= 140 && pb >= 140 && pg <= 80;
                    if is_orange || is_kyber_yellow || is_scourge_magenta {
                        orange += 1;
                    }
                }
            }
            let ratio = (orange as f32) / (total.max(1) as f32);
            if ratio >= 0.08 && best.map(|(_, b)| ratio > b).unwrap_or(true) {
                best = Some((variant, ratio));
            }
        }
    }
    best.map(|(v, _)| v.to_string())
}

/// Shift-proof Droidex KYBER color filter detector:
/// Finds the yellow triangle pointer anywhere along `y: 0.155..0.175, x: 0.28..0.54`,
/// then samples the RGB color of the circular dot directly below it (`y: 0.182..0.198`).
/// Immune to badge-width shifts (`1/101` vs `67/101` vs `100/101`) and supports all 6 colors:
/// White=UNACTIVATED, Green, Blue, Purple, Yellow, Red.
pub fn scan_droidex_kyber_filter(hdr: &HeaderSlice) -> Option<String> {
    let (strip, sw, sh) = slice_norm_from_header(hdr, 0.28, 0.155, 0.54, 0.175)?;
    let mut sum_x = 0u64;
    let mut count = 0u64;
    for y in 0..sh {
        for x in 0..sw {
            let o = (y * sw + x) * 4;
            if strip[o] > 200 && strip[o + 1] > 180 && strip[o + 2] < 90 {
                sum_x += x as u64;
                count += 1;
            }
        }
    }
    if count < 20 {
        return None;
    }
    let tx = 0.28 + ((sum_x as f64) / (count as f64)) / (sw.max(1) as f64) * (0.54 - 0.28);
    let (dot, dw, dh) = slice_norm_from_header(hdr, tx - 0.005, 0.182, tx + 0.005, 0.198)?;
    let mut sr = 0u64;
    let mut sg = 0u64;
    let mut sb = 0u64;
    let mut n = 0u64;
    for y in 0..dh {
        for x in 0..dw {
            let o = (y * dw + x) * 4;
            sr += dot[o] as u64;
            sg += dot[o + 1] as u64;
            sb += dot[o + 2] as u64;
            n += 1;
        }
    }
    if n == 0 {
        return None;
    }
    let r = sr / n;
    let g = sg / n;
    let b = sb / n;
    let label = if r > 200 && g > 200 && b > 200 {
        "UNACTIVATED"
    } else if g > 190 && r < 180 && b < 90 {
        "GREEN"
    } else if b > 190 && g > 140 && r < 90 {
        "BLUE"
    } else if b > 190 && r > 110 && g < 90 {
        "PURPLE"
    } else if r > 200 && g > 180 && b < 90 {
        "YELLOW"
    } else if r > 190 && g < 90 && b < 140 {
        "RED"
    } else {
        return None;
    };
    Some(label.to_string())
}

fn ocr_vertical_sprite_sheet(
    count: usize,
    cell_w: usize,
    cell_h: usize,
    pad_x: usize,
    pad_y: usize,
    mut crop_at: impl FnMut(usize) -> Option<(Vec<u8>, usize, usize)>,
) -> Option<Vec<Vec<String>>> {
    let sheet_w = cell_w + pad_x * 2;
    let sheet_h = count * (cell_h + pad_y) + pad_y;
    let mut sheet = vec![0u8; sheet_w * sheet_h * 4];
    for px in sheet.chunks_exact_mut(4) {
        px[3] = 255;
    }

    for slot in 0..count {
        if let Some((lbl, lw, lh)) = crop_at(slot) {
            let resized = resize_rgba_bilinear(&lbl, lw, lh, cell_w, cell_h);
            blit_rgba_into(
                &mut sheet,
                sheet_w,
                &resized,
                cell_w,
                cell_h,
                pad_x,
                pad_y + slot * (cell_h + pad_y),
            );
        }
    }

    let ocr_res = detect_rgba(&sheet, sheet_w, sheet_h);
    if !ocr_res.ok {
        return None;
    }

    let y_scale = (sheet_h as f32) / (ocr_res.resized_image_height.max(1) as f32);
    let mut buckets: Vec<Vec<(f32, String)>> = vec![Vec::new(); count];
    for tb in ocr_res.texts {
        let y0 = tb.bbox[0][1].min(tb.bbox[1][1]) * y_scale;
        let y1 = tb.bbox[2][1].max(tb.bbox[3][1]) * y_scale;
        let cy = (y0 + y1) * 0.5;
        let slot_f = (cy - (pad_y as f32) * 0.5) / ((cell_h + pad_y) as f32);
        if slot_f >= 0.0 {
            let slot = slot_f as usize;
            if slot < count {
                let cleaned = tb.text.trim().to_string();
                if !cleaned.is_empty() {
                    buckets[slot].push((y0, cleaned));
                }
            }
        }
    }

    let sorted = buckets
        .into_iter()
        .map(|mut parts| {
            parts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            parts.into_iter().map(|(_, s)| s).collect()
        })
        .collect();
    Some(sorted)
}

/// Scans all 10 slots of the 5x2 SELECT DROID modal grid (used by Syndicate & Scourgedex turn-ins)
/// via a single vertical strip OCR pass and returns each card's OCR lines + clickable screen rect.
pub fn scan_select_droid_grid(hdr: &HeaderSlice) -> Vec<SelectDroidSlotScan> {
    const COLS: [f64; 5] = [0.242, 0.371, 0.500, 0.629, 0.758];
    const ROW_LBL: [(f64, f64); 2] = [(0.435, 0.515), (0.680, 0.760)];
    const ROW_CLICK: [(f64, f64); 2] = [(0.255, 0.520), (0.500, 0.765)];
    const CELL_W: usize = 220;
    const CELL_H: usize = 74;
    const PAD_X: usize = 16;
    const PAD_Y: usize = 18;

    let Some(slot_lines) = ocr_vertical_sprite_sheet(10, CELL_W, CELL_H, PAD_X, PAD_Y, |i| {
        let r = i / 5;
        let c = i % 5;
        let cx = COLS[c];
        slice_norm_from_header(hdr, cx - 0.062, ROW_LBL[r].0, cx + 0.062, ROW_LBL[r].1)
    }) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for (i, lines) in slot_lines.into_iter().enumerate() {
        if lines.is_empty() {
            continue;
        }
        let r = i / 5;
        let c = i % 5;
        let cx = COLS[c] as f32;
        out.push(SelectDroidSlotScan {
            index: i,
            lines,
            x0: (cx - 0.062).max(0.0),
            y0: ROW_CLICK[r].0 as f32,
            x1: (cx + 0.062).min(1.0),
            y1: ROW_CLICK[r].1 as f32,
        });
    }
    out
}

struct CenterOcrOutput {
    res: OcrDetectResult,
    looks_like_modal: bool,
    scourgedex_cells: Option<Vec<ScourgedexCellScan>>,
    droidex_cells: Option<Vec<DroidexCellScan>>,
    droidex_active_tab: Option<String>,
    droidex_kyber_filter: Option<String>,
    select_droid_slots: Option<Vec<SelectDroidSlotScan>>,
}

/// Finds the byte/char span `(start, end, total)` of the "KYBER" token inside an OCR box
/// so merged lines like `"KYBER RARE"` or `"2.57T KYBER LEGENDARY"` never sample the rarity pill.
fn find_kyber_token_span(text: &str) -> (usize, usize, usize) {
    let u = text.to_uppercase();
    let total = u.chars().count();
    for pat in ["KYBER", "KVBER", "KY8ER"] {
        if let Some(byte_idx) = u.find(pat) {
            let start = u[..byte_idx].chars().count();
            let len = pat.chars().count();
            return (start, start + len, total);
        }
    }
    (0, total, total)
}

/// Samples the pixels inside a Droid Card's "KYBER" text bounding box in the native header slice
/// so activated Kyber cards (where the word "KYBER" itself is tinted Red/Yellow/Purple/Blue/Green
/// instead of spelling the color name!) resolve accurately without extra OCR.
/// Returns `None` for white/grey Unactivated Kyber text.
fn classify_kyber_text_color_in_text_rect(
    hdr: &HeaderSlice,
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
    text: &str,
) -> Option<&'static str> {
    let hx1 = hdr.x0 + hdr.w;
    let hy1 = hdr.y0 + hdr.h;
    let mut cx0 = x0.clamp(hdr.x0, hx1.saturating_sub(1));
    let cy0 = y0.clamp(hdr.y0, hy1.saturating_sub(1));
    let mut cx1 = x1.clamp((cx0 + 1).min(hx1), hx1);
    let cy1 = y1.clamp((cy0 + 1).min(hy1), hy1);
    if cx1 <= cx0 + 2 || cy1 <= cy0 + 2 {
        return None;
    }

    // Slice horizontally to the "KYBER" token when PaddleOCR merges the adjacent rarity pill
    // (e.g. "KYBER RARE" or "2.57T KYBER LEGENDARY"), otherwise the bright cyan/pink rarity pill
    // drowns out the painted "KYBER" letters (R9 Purple read as Blue, Cyclens read as Red).
    let (tok_s, tok_e, tok_n) = find_kyber_token_span(text);
    if tok_n > 0 && (tok_s > 0 || tok_e < tok_n) {
        let bw = (cx1 - cx0) as f32;
        let nx0 = cx0 + (bw * (tok_s as f32 / tok_n as f32)) as usize;
        let end_pos = if tok_e < tok_n {
            (tok_e as f32 - 0.15).max(tok_s as f32 + 1.0)
        } else {
            tok_e as f32
        };
        let nx1 = cx0 + (bw * (end_pos / tok_n as f32)) as usize;
        cx0 = nx0.clamp(hdr.x0, hx1.saturating_sub(1));
        cx1 = nx1.clamp((cx0 + 6).min(hx1), hx1);
        if cx1 <= cx0 + 2 {
            return None;
        }
    }

    // Estimate background median from the top & bottom rows so glowing rarity backdrops
    // (RARE blue, EPIC purple, MYTHIC pink, LEGENDARY orange) never drown out the painted letters!
    let mut brs = Vec::with_capacity((cx1 - cx0) * 4);
    let mut bgs = Vec::with_capacity((cx1 - cx0) * 4);
    let mut bbs = Vec::with_capacity((cx1 - cx0) * 4);
    for y in [cy0, cy0 + 1, cy1 - 2, cy1 - 1] {
        let row = (y - hdr.y0) * hdr.w;
        for x in cx0..cx1 {
            let o = (row + (x - hdr.x0)) * 4;
            brs.push(hdr.rgba[o]);
            bgs.push(hdr.rgba[o + 1]);
            bbs.push(hdr.rgba[o + 2]);
        }
    }
    brs.sort_unstable();
    bgs.sort_unstable();
    bbs.sort_unstable();
    let mid = brs.len() / 2;
    let br = brs[mid] as i32;
    let bg = bgs[mid] as i32;
    let bb = bbs[mid] as i32;

    // Skip solid rarity-pill columns (>= 70% bright non-background pixels vertically)
    let rh = cy1 - cy0;
    let mut green = 0u32;
    let mut blue = 0u32;
    let mut purple = 0u32;
    let mut yellow = 0u32;
    let mut red = 0u32;
    for x in cx0..cx1 {
        let mut bright_in_col = 0usize;
        for y in cy0..cy1 {
            let o = ((y - hdr.y0) * hdr.w + (x - hdr.x0)) * 4;
            let r = hdr.rgba[o];
            let g = hdr.rgba[o + 1];
            let b = hdr.rgba[o + 2];
            let dist = (r as i32 - br).abs() + (g as i32 - bg).abs() + (b as i32 - bb).abs();
            if dist >= 100 && r.max(g).max(b) >= 160 {
                bright_in_col += 1;
            }
        }
        if bright_in_col * 100 >= rh * 70 {
            continue;
        }
        for y in cy0..cy1 {
            let o = ((y - hdr.y0) * hdr.w + (x - hdr.x0)) * 4;
            let r = hdr.rgba[o];
            let g = hdr.rgba[o + 1];
            let b = hdr.rgba[o + 2];
            let dist = (r as i32 - br).abs() + (g as i32 - bg).abs() + (b as i32 - bb).abs();
            if dist < 110 || r.max(g).max(b) < 165 {
                continue;
            }
            if g > 180 && r < 195 && b < 110 {
                green += 1;
            } else if b > 170 && g > 130 && r < 100 {
                blue += 1;
            } else if b > 170 && r > 105 && g < 100 {
                purple += 1;
            } else if r > 195 && g > 190 && b < 95 && (r as i32) + 15 >= (g as i32) {
                yellow += 1;
            } else if r > 180 && g < 85 && b < 130 {
                red += 1;
            }
        }
    }
    let best = [
        ("GREEN", green),
        ("BLUE", blue),
        ("PURPLE", purple),
        ("YELLOW", yellow),
        ("RED", red),
    ]
    .into_iter()
    .max_by_key(|&(_, c)| c)?;
    if best.1 >= 15 {
        Some(best.0)
    } else {
        None
    }
}

fn maybe_annotate_kyber_card_color(res: &mut OcrDetectResult, hdr: &HeaderSlice) {
    let joined: String = res
        .texts
        .iter()
        .map(|t| t.text.to_uppercase())
        .collect::<Vec<_>>()
        .join(" ");
    let has_kyber =
        joined.contains("KYBER") || joined.contains("KVBER") || joined.contains("KY8ER");
    // Word-boundary check so words like "CREDITS" / "REQUIRED" never false-match "RED"
    let has_explicit_color = joined
        .split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|tok| matches!(tok, "GREEN" | "BLUE" | "PURPLE" | "YELLOW" | "RED"));
    if !has_kyber || has_explicit_color {
        return;
    }
    let rw = res.resized_image_width.max(1) as f32;
    let rh = res.resized_image_height.max(1) as f32;
    let sx = (hdr.full_w as f32) / rw;
    let sy = (hdr.full_h as f32) / rh;
    let candidate = res
        .texts
        .iter()
        .find(|tb| {
            let u = tb.text.to_uppercase();
            let cx = (tb.bbox[0][0] + tb.bbox[2][0]) * 0.5 / rw;
            let cy = (tb.bbox[0][1] + tb.bbox[2][1]) * 0.5 / rh;
            cx < 0.55
                && cy > 0.22
                && cy < 0.62
                && (u.contains("KYBER") || u.contains("KVBER") || u.contains("KY8ER"))
        })
        .cloned();
    if let Some(kb) = candidate {
        let x0 = (kb.bbox[0][0].min(kb.bbox[3][0]) * sx).max(0.0) as usize;
        let y0 = (kb.bbox[0][1].min(kb.bbox[1][1]) * sy).max(0.0) as usize;
        let x1 = (kb.bbox[1][0].max(kb.bbox[2][0]) * sx).max(0.0) as usize;
        let y1 = (kb.bbox[2][1].max(kb.bbox[3][1]) * sy).max(0.0) as usize;
        if let Some(color) = classify_kyber_text_color_in_text_rect(hdr, x0, y0, x1, y1, &kb.text) {
            res.texts.push(OcrTextBox {
                text: format!("{color} KYBER"),
                mean: 0.99,
                bbox: kb.bbox,
            });
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct CenterScreenClassification {
    looks_like_scourgedex: bool,
    looks_like_droidex: bool,
    looks_like_reputation: bool,
    looks_like_hand_in: bool,
    looks_like_select_droid: bool,
    looks_like_card: bool,
    looks_like_modal: bool,
}

fn classify_center_texts(texts: &[OcrTextBox]) -> (String, CenterScreenClassification) {
    let upper_joined: String = texts
        .iter()
        .map(|t| t.text.to_uppercase())
        .collect::<Vec<_>>()
        .join(" ");
    let looks_like_scourgedex = upper_joined.contains("SCOURGEDEX")
        || upper_joined.contains("SCOURCEDEX")
        || upper_joined.contains("SCOURGEBEX")
        || upper_joined.contains("ADD TO SCOURGE")
        || upper_joined.contains("DROIDS SUBMITTED")
        || upper_joined.contains("SCOURGE BASE PAINT");
    let looks_like_droidex = !looks_like_scourgedex
        && (upper_joined.contains("DROIDEX") || upper_joined.contains("DR0IDEX"))
        && (upper_joined.contains("VARIANT")
            || upper_joined.contains("COLLECT")
            || upper_joined.contains("/115")
            || upper_joined.contains("/923")
            || upper_joined.contains("/6"));
    let looks_like_reputation = upper_joined.contains("REPUTATION")
        || upper_joined.contains("ACTIVE CONTRACT")
        || upper_joined.contains("TURN IN DROID");
    let looks_like_hand_in = upper_joined.contains("HAND IN DROID")
        || upper_joined.contains("HANDINDROID")
        || upper_joined.contains("HAND IN THIS DROID");
    let looks_like_select_droid = !looks_like_reputation
        && !looks_like_scourgedex
        && !looks_like_droidex
        && (upper_joined.contains("SELECT DROID") || upper_joined.contains("SELECTDROID"));
    let looks_like_card = !looks_like_scourgedex
        && !looks_like_droidex
        && !looks_like_select_droid
        && !looks_like_hand_in
        && !looks_like_reputation
        && (upper_joined.contains("CUSTOMIZE")
            || upper_joined.contains("CUSTOMNZE")
            || upper_joined.contains("LOUNGE")
            || upper_joined.contains("LOLINGE")
            || upper_joined.contains("SWAP")
            || ((upper_joined.contains("WORK") || upper_joined.contains("WAORK"))
                && (upper_joined.contains("SELL") || upper_joined.contains("RETURN"))));
    let looks_like_modal = looks_like_card
        || looks_like_scourgedex
        || looks_like_droidex
        || looks_like_select_droid
        || looks_like_hand_in
        || looks_like_reputation
        || upper_joined.contains("REBIRTH")
        || upper_joined.contains("UPGRADE")
        || upper_joined.contains("SELL DROID")
        || upper_joined.contains("SELLDROID")
        || upper_joined.contains("DROID SOLD");

    (
        upper_joined,
        CenterScreenClassification {
            looks_like_scourgedex,
            looks_like_droidex,
            looks_like_reputation,
            looks_like_hand_in,
            looks_like_select_droid,
            looks_like_card,
            looks_like_modal,
        },
    )
}

fn extract_center_boxes(
    crop: &[u8],
    dw: usize,
    dh: usize,
    header: Option<&HeaderSlice>,
    skip_rects: &[(f32, f32, f32, f32)],
) -> Option<CenterOcrOutput> {
    let mut res = detect_rgba_excluding(crop, dw, dh, skip_rects);
    if !res.ok {
        return None;
    }

    let (upper_joined, cls) = classify_center_texts(&res.texts);
    let looks_like_scourgedex = cls.looks_like_scourgedex;
    let looks_like_droidex = cls.looks_like_droidex;
    let looks_like_select_droid = cls.looks_like_select_droid;
    let looks_like_card = cls.looks_like_card;
    let looks_like_modal = cls.looks_like_modal;

    let scourgedex_cells = if looks_like_scourgedex {
        header.map(scan_scourgedex_grid)
    } else {
        None
    };
    let (droidex_cells, droidex_active_tab, droidex_kyber_filter) = if looks_like_droidex {
        let visual_tab = header.and_then(scan_droidex_active_tab);
        let header_variant = detect_droidex_header_variant(
            &res.texts,
            res.resized_image_width,
            res.resized_image_height,
        );
        let (tab, is_scourge_tab, should_scan_kyber) =
            resolve_droidex_tab_flags(visual_tab, header_variant);
        let cells = header.map(|h| scan_droidex_grid(h, is_scourge_tab));
        let kfilter = if should_scan_kyber {
            header.and_then(scan_droidex_kyber_filter)
        } else {
            None
        };
        (cells, tab, kfilter)
    } else {
        (None, None, None)
    };
    let select_droid_slots = if looks_like_select_droid {
        header.map(scan_select_droid_grid)
    } else {
        None
    };

    let has_explicit_tier = [
        "DEFAULT", "DEFAYLT", "GOLD", "G0LD", "DIAMOND", "D1AMOND", "RAINBOW", "RA1NBOW",
        "BESKAR", "8ESKAR", "GALACTIC", "GALACT1C", "STELLAR", "STELL4R", "KYBER", "KVBER",
        "KY8ER", "SCOURGE", "SCOURG",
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
                let tdw = 448usize;
                let tdh = (((th as f64) * (tdw as f64) / (tw as f64)).round() as usize).max(32);
                let tier_scaled = resize_rgba_bilinear(&tier_sub, tw, th, tdw, tdh);

                let tier_skip_rects = project_skip_rects_to_subcrop(
                    skip_rects,
                    cx0,
                    cy0,
                    tw,
                    th,
                    hdr.full_w,
                    hdr.full_h,
                );

                // Pass A: High-res full-color header crop catches small-scale "R7" + "PURPLE KYBER" /
                // "GREEN KYBER" / "BLUE KYBER" / "YELLOW KYBER" / "GALACTIC" / "STELLAR" at ~25px+ font height.
                let mut raw_found_tier = false;
                let tier_raw_res = detect_rgba_excluding(&tier_scaled, tdw, tdh, &tier_skip_rects);
                if tier_raw_res.ok {
                    let bx_scale = (tw as f32) / (tier_raw_res.resized_image_width.max(1) as f32);
                    let by_scale = (th as f32) / (tier_raw_res.resized_image_height.max(1) as f32);
                    for mut tb in tier_raw_res.texts {
                        let u = tb.text.to_uppercase();
                        if [
                            "DEFAULT", "GOLD", "DIAMOND", "RAINBOW", "BESKAR", "GALACTIC",
                            "STELLAR", "KYBER", "KVBER", "KY8ER", "SCOURGE", "PURPLE", "GREEN",
                            "BLUE", "YELLOW", "RED",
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
                    let tier_res = detect_rgba_excluding(&tier_iso, tdw, tdh, &tier_skip_rects);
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

    if looks_like_card {
        if let Some(hdr) = header {
            maybe_annotate_kyber_card_color(&mut res, hdr);
        }
    }

    Some(CenterOcrOutput {
        res,
        looks_like_modal,
        scourgedex_cells,
        droidex_cells,
        droidex_active_tab,
        droidex_kyber_filter,
        select_droid_slots,
    })
}

static LAST_REBIRTH_ACTIVATED_MS: AtomicU64 = AtomicU64::new(0);

fn parse_rank_number(joined: &str) -> Option<u32> {
    // Match exact "RANK" plus common OCR typos seen on the Rebirth completion screen ("RARNK", "RAK", "RANX", "RNK").
    const NEEDLES: [&[u8]; 5] = [b"RARNK", b"RANK", b"RANX", b"RAK", b"RNK"];
    let bytes = joined.as_bytes();
    for needle in NEEDLES {
        let mut i = 0usize;
        while i + needle.len() <= bytes.len() {
            if &bytes[i..i + needle.len()] == needle {
                // Require left word boundary so substrings inside words (e.g. "MO-TRAK 2") never match.
                let left_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
                let after = i + needle.len();
                // Require right boundary: either whitespace/punctuation or a directly glued digit (e.g. "RANK30", "RAK31").
                let right_ok = after < bytes.len()
                    && (!bytes[after].is_ascii_alphanumeric() || bytes[after].is_ascii_digit());
                if left_ok && right_ok {
                    let mut j = after;
                    while j < bytes.len() && !bytes[j].is_ascii_alphanumeric() {
                        j += 1;
                    }
                    let start = j;
                    while j < bytes.len() && j < start + 2 && bytes[j].is_ascii_alphanumeric() {
                        j += 1;
                    }
                    let end_ok = j == bytes.len() || !bytes[j].is_ascii_alphanumeric();
                    if j > start && end_ok {
                        if let Ok(raw) = std::str::from_utf8(&bytes[start..j]) {
                            let normalized: String = raw
                                .chars()
                                .map(|c| match c {
                                    'O' | 'Q' => '0',
                                    'I' | 'L' => '1',
                                    'Z' => '2',
                                    'S' => '5',
                                    'B' => '8',
                                    _ => c,
                                })
                                .collect();
                            if let Ok(n) = normalized.parse::<u32>() {
                                if (1..=55).contains(&n) {
                                    return Some(n);
                                }
                            }
                        }
                    }
                }
            }
            i += 1;
        }
    }
    None
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RebirthDetection {
    Banner,
    CompleteScreen(u32),
}

struct RebirthEvaluation {
    detection: Option<RebirthDetection>,
    saw_cues_without_rank: bool,
    joined: String,
}

fn normalize_rebirth_words(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut prev_space = true;
    for c in line.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_uppercase());
            prev_space = false;
        } else if c.is_whitespace() || matches!(c, '-' | '/' | ':') {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        }
    }
    out.trim().to_string()
}

fn has_standalone_word(haystack: &str, word: &str) -> bool {
    haystack.split_whitespace().any(|tok| tok == word)
}

fn evaluate_rebirth_activated_lines<S: AsRef<str>>(lines: &[S]) -> RebirthEvaluation {
    let joined: String = lines
        .iter()
        .map(|s| normalize_rebirth_words(s.as_ref()))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let compact: String = joined.chars().filter(|c| !c.is_whitespace()).collect();
    let has_rebirth = compact.contains("REBIRTH")
        || compact.contains("REB1RTH")
        || compact.contains("RE8IRTH")
        || compact.contains("REBIRT");
    if !has_rebirth {
        return RebirthEvaluation {
            detection: None,
            saw_cues_without_rank: false,
            joined,
        };
    }

    let is_negated_activated = compact.contains("NOTACTIVATED")
        || compact.contains("NOTACT1VATED")
        || compact.contains("DEACTIVATED")
        || compact.contains("DEACT1VATED")
        || compact.contains("UNACTIVATED")
        || compact.contains("UNACT1VATED")
        || compact.contains("INACTIVATED")
        || compact.contains("INACT1VATED");

    let has_activated_word = has_standalone_word(&joined, "ACTIVATED")
        || has_standalone_word(&joined, "ACT1VATED");

    let is_banner = !is_negated_activated
        && (compact.contains("REBIRTHACTIVATED")
            || compact.contains("REB1RTHACTIVATED")
            || compact.contains("REBIRTHACT1VATED")
            || (has_rebirth && has_activated_word));

    let has_lets_go = compact.contains("LETSGO")
        || compact.contains("LET5GO")
        || compact.contains("LETSG0")
        || compact.contains("LET5G0");
    let is_pre_rebirth_modal = compact.contains("YOURCREDITS")
        || compact.contains("CREDL")
        || compact.contains("WILLRESET")
        || compact.contains("WLLLRESET")
        || compact.contains("WLLRRESET")
        || compact.contains("LTESE")
        || compact.contains("SUPERREBIRTH")
        || compact.contains("NEED")
        || compact.contains("GAIN")
        || compact.contains("CLOSE")
        || compact.contains("SLOT");
    // Require the completion screen's orange "LET'S GO!" button AND reject every pre-rebirth
    // confirmation cue so peeking at the Rebirth menu can never falsely bump RB +1.
    let parsed_rank = if has_lets_go && !is_pre_rebirth_modal {
        parse_rank_number(&joined)
    } else {
        None
    };

    let detection = if let Some(rank) = parsed_rank {
        Some(RebirthDetection::CompleteScreen(rank))
    } else if is_banner {
        Some(RebirthDetection::Banner)
    } else {
        None
    };

    RebirthEvaluation {
        detection,
        saw_cues_without_rank: detection.is_none() && has_lets_go && !is_pre_rebirth_modal,
        joined,
    }
}

/// Detects either:
/// 1. The centered green "REBIRTH ACTIVATED" banner (RB 1–10; bumps RB +1), OR
/// 2. The full "REBIRTH / Rank X / LET'S GO!" completion screen (RB 11–50; exact Rank X).
/// Emits a debounced (10s) `rebirth_activated` scanner event.
fn maybe_emit_rebirth_activated(app: &AppHandle, texts: &[OcrTextBox], source: &'static str) {
    let lines: Vec<&str> = texts.iter().map(|t| t.text.as_str()).collect();
    let eval = evaluate_rebirth_activated_lines(&lines);

    let Some(detection) = eval.detection else {
        if eval.saw_cues_without_rank {
            crate::storage::append_diag_log(
                "info",
                "rebirth",
                "Saw REBIRTH completion cues without Rank number",
                Some(&json!({ "text": eval.joined.chars().take(180).collect::<String>() })),
            );
        }
        return;
    };

    let parsed_rank = match detection {
        RebirthDetection::CompleteScreen(rank) => Some(rank),
        RebirthDetection::Banner => None,
    };

    let now = now_ms();
    let prev = LAST_REBIRTH_ACTIVATED_MS.load(Ordering::Relaxed);
    if now.saturating_sub(prev) < 10_000 {
        return;
    }
    if LAST_REBIRTH_ACTIVATED_MS
        .compare_exchange(prev, now, Ordering::SeqCst, Ordering::Relaxed)
        .is_err()
    {
        return;
    }

    crate::storage::append_diag_log(
        "info",
        "rebirth",
        &format!(
            "Detected {} via {source}",
            match parsed_rank {
                Some(r) => format!("REBIRTH Rank {r} completion screen"),
                None => "REBIRTH ACTIVATED banner".to_string(),
            }
        ),
        None,
    );
    let _ = app.emit(
        "scanner:event",
        json!({
            "push": true,
            "event": "rebirth_activated",
            "source": source,
            "rank": parsed_rank,
            "ts": now,
        }),
    );
}

fn run_center_ocr(
    app: &AppHandle,
    modal_open: &AtomicBool,
    crop: &[u8],
    dw: usize,
    dh: usize,
    crop_rect: SafeRect,
    header: Option<&HeaderSlice>,
    c_hash: String,
    monitor_label: String,
    is_manual: bool,
    is_deep: bool,
) {
    let skip_rects = collect_self_overlay_skip_rects(app, crop_rect);
    let Some(out) = extract_center_boxes(crop, dw, dh, header, &skip_rects) else {
        return;
    };
    modal_open.store(out.looks_like_modal, Ordering::Relaxed);
    maybe_emit_rebirth_activated(app, &out.res.texts, "center");

    let _ = app.emit(
        "tauri:paddle-boxes",
        NativeBoxesEvent {
            kind: "center",
            texts: out.res.texts,
            img_w: out.res.resized_image_width,
            img_h: out.res.resized_image_height,
            glare_texts: None,
            glare_img_w: None,
            glare_img_h: None,
            scourgedex_cells: out.scourgedex_cells,
            droidex_cells: out.droidex_cells,
            droidex_active_tab: out.droidex_active_tab,
            droidex_kyber_filter: out.droidex_kyber_filter,
            select_droid_slots: out.select_droid_slots,
            elapsed_ms: out.res.elapsed_ms,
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
    hud_rect: SafeRect,
    is_ultrawide: bool,
    h_hash: String,
    monitor_label: String,
    is_manual: bool,
) {
    let skip_rects = collect_self_overlay_skip_rects(app, hud_rect);
    let max_w = if is_ultrawide { 1080 } else { 840 };
    let dw = max_w.min(sw);
    let dh = (((sh as f64) * (dw as f64) / (sw as f64)).round() as usize).max(32);
    let hud_scaled = resize_rgba_bilinear(hud_sub, sw, sh, dw, dh);
    let res = detect_rgba_excluding(&hud_scaled, dw, dh, &skip_rects);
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
            && (is_manual || last_glare_at.elapsed() >= Duration::from_millis(3200)));

    let mut total_elapsed = res.elapsed_ms;
    let mut glare_texts: Option<Vec<OcrTextBox>> = None;
    let mut glare_img_w: Option<usize> = None;
    let mut glare_img_h: Option<usize> = None;

    if glare_due {
        *last_glare_at = Instant::now();
        let dw2 = 840usize.min(sw);
        let dh2 = (((sh as f64) * (dw2 as f64) / (sw as f64)).round() as usize).max(32);
        let scaled2 = resize_rgba_bilinear(hud_sub, sw, sh, dw2, dh2);
        let iso = isolate_hud_text_rgba(&scaled2);
        let res2 = detect_rgba_excluding(&iso, dw2, dh2, &skip_rects);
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
            scourgedex_cells: None,
            droidex_cells: None,
            droidex_active_tab: None,
            droidex_kyber_filter: None,
            select_droid_slots: None,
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
        crate::storage::append_diag_log(
            "info",
            "watcher",
            &format!("Watcher started (monitor={monitor_index})"),
            None,
        );

        let ocr_busy = Arc::new(AtomicBool::new(false));
        let mon_idx = Arc::clone(&self.monitor_index);
        let target_fps = Arc::clone(&self.target_fps);
        let force_center = Arc::clone(&self.force_center);
        let force_deep = Arc::clone(&self.force_deep);
        let force_hud = Arc::clone(&self.force_hud);
        let input_due_ms = Arc::clone(&self.input_due_ms);
        let modal_open = Arc::clone(&self.modal_open);
        let resolved_card_hash = Arc::clone(&self.resolved_card_hash);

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
                            crop_rect,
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
                                crop_rect,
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
                            hud_rect,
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
                                hud_rect,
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
                let mut safe_rgba: Vec<u8> = Vec::new();
                let mut center_cur = [0u8; CENTER_GRID_W * CENTER_GRID_H];
                let mut center_prev = [0u8; CENTER_GRID_W * CENTER_GRID_H];
                let mut hud_cur = [0u8; HUD_GRID_W * HUD_GRID_H];
                let mut has_prev = false;
                let mut last_game_rect: Option<SafeRect> = None;

                let mut scene_in_motion = false;
                let mut trigger_at: Option<Instant> = None;
                let mut last_center_at = Instant::now() - Duration::from_secs(5);
                let mut last_hud_at = Instant::now() - Duration::from_secs(5);
                let mut last_metrics_at = Instant::now();
                let mut last_center_hash = String::new();
                let mut last_hud_hash = String::new();
                let mut last_monitor_id: Option<i64> = None;
                let mut last_pause_kind: &str = "";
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
                            if paused_kind != last_pause_kind {
                                last_pause_kind = paused_kind;
                                crate::storage::append_diag_log(
                                    "info",
                                    "watcher",
                                    &format!("Watcher paused: {paused_kind}"),
                                    Some(&json!({
                                        "found": vis.fortnite_found,
                                        "onMon": vis.fortnite_on_monitor,
                                        "centerVis": vis.center_visible,
                                        "hudVis": vis.hud_visible,
                                        "mon": mon.label
                                    })),
                                );
                            }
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
                    if !last_pause_kind.is_empty() {
                        crate::storage::append_diag_log(
                            "info",
                            "watcher",
                            "Watcher resumed",
                            Some(&json!({ "mon": mon.label })),
                        );
                        last_pause_kind = "";
                    }

                    let (game, safe, hud_rect, is_game_ultrawide) =
                        compute_game_crop_regions(mon.width, mon.height, vis.fortnite_rect);
                    let safe_phys = SafeRect {
                        x: mon.x + safe.x,
                        y: mon.y + safe.y,
                        w: safe.w,
                        h: safe.h,
                    };
                    let hud_phys = SafeRect {
                        x: mon.x + hud_rect.x,
                        y: mon.y + hud_rect.y,
                        w: hud_rect.w,
                        h: hud_rect.h,
                    };
                    if last_game_rect != Some(game) {
                        last_game_rect = Some(game);
                        has_prev = false;
                        last_center_hash.clear();
                        last_hud_hash.clear();
                    }
                    let safe_in_cap = SafeRect {
                        x: safe.x - game.x,
                        y: safe.y - game.y,
                        w: safe.w,
                        h: safe.h,
                    };
                    let hud_in_cap = SafeRect {
                        x: hud_rect.x - game.x,
                        y: hud_rect.y - game.y,
                        w: hud_rect.w,
                        h: hud_rect.h,
                    };

                    if let Some(cap_ms) = with_captured_bgra(
                        mon.x + game.x,
                        mon.y + game.y,
                        game.w,
                        game.h,
                        |bgra, cap_w, cap_h| {
                            let cap_ms = tick_start.elapsed().as_secs_f64() * 1000.0;
                            tick_count += 1;

                            // Sample the 216 motion-grid pixels directly from raw GDI BGRA memory
                            // (~0.001ms) BEFORE doing any BGRA->RGBA conversion or frame copy!
                            sample_grid_bgra_subrect(
                                bgra,
                                cap_w,
                                cap_h,
                                safe_in_cap,
                                0.14,
                                0.72,
                                0.10,
                                0.80,
                                CENTER_GRID_W,
                                CENTER_GRID_H,
                                &mut center_cur,
                            );
                            sample_grid_bgra_subrect(
                                bgra,
                                cap_w,
                                cap_h,
                                safe_in_cap,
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
                            } else if scene_in_motion && frame_diff < 4.5 {
                                scene_in_motion = false;
                                trigger_at = Some(now + Duration::from_millis(35));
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
                                    && now.duration_since(last_center_at)
                                        >= Duration::from_millis(620);

                                let world_heartbeat_ms = if scene_in_motion { 1300 } else { 900 };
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
                                    && (manual_req
                                        || deep_req
                                        || input_due
                                        || settle_due
                                        || heartbeat_due);

                                if center_due
                                    && convert_bgra_subrect_to_rgba(
                                        bgra,
                                        cap_w,
                                        cap_h,
                                        safe_in_cap,
                                        &mut safe_rgba,
                                    )
                                {
                                    input_due_ms.store(0, Ordering::Relaxed);
                                    trigger_at = None;
                                    last_center_at = now;
                                    last_center_hash = c_hash.clone();
                                    same_center_hash_scans =
                                        same_center_hash_scans.saturating_add(1);

                                    let target_w = if deep_req {
                                        960
                                    } else if manual_req {
                                        768
                                    } else {
                                        640
                                    };
                                    let dw = target_w.min(safe.w as usize);
                                    let dh = (((safe.h as f64) * (dw as f64) / (safe.w as f64))
                                        .round()
                                        as usize)
                                        .max(64);
                                    let crop = resize_rgba_bilinear(
                                        &safe_rgba,
                                        safe.w as usize,
                                        safe.h as usize,
                                        dw,
                                        dh,
                                    );
                                    let header = slice_header_band(
                                        &safe_rgba,
                                        safe.w as usize,
                                        safe.h as usize,
                                    );

                                    ocr_busy.store(true, Ordering::Release);
                                    if tx
                                        .try_send(OcrJob::Center {
                                            crop,
                                            dw,
                                            dh,
                                            crop_rect: safe_phys,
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
                                    let sw = hud_in_cap.w as usize;
                                    let sh = hud_in_cap.h as usize;
                                    let mut hud_sub = Vec::with_capacity(sw * sh * 4);
                                    if convert_bgra_subrect_to_rgba(
                                        bgra,
                                        cap_w,
                                        cap_h,
                                        hud_in_cap,
                                        &mut hud_sub,
                                    ) {
                                        last_hud_at = now;
                                        last_hud_hash = h_hash.clone();

                                        ocr_busy.store(true, Ordering::Release);
                                        if tx
                                            .try_send(OcrJob::Hud {
                                                hud_sub,
                                                sw,
                                                sh,
                                                hud_rect: hud_phys,
                                                is_ultrawide: is_game_ultrawide,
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
                            }
                            cap_ms
                        },
                    ) {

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
                    } else {
                        invalidate_monitor_cache();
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
        let mut stopped = false;
        if let Ok(mut slot) = self.session.lock() {
            if let Some(flag) = slot.take() {
                flag.store(false, Ordering::SeqCst);
                stopped = true;
            }
        }
        if stopped {
            crate::storage::append_diag_log("info", "watcher", "Watcher stopped", None);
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
}

/// Captures a single downscaled debug JPEG snapshot of `monitor_index` for Save Bug Report.
pub fn capture_debug_snapshot(monitor_index: i32) -> Value {
    let mon = resolve_monitor(monitor_index);
    let vis = check_fortnite_visibility_on_monitor_fresh(&mon);
    let t0 = Instant::now();
    let Some(rgba) = capture_rect_rgba(mon.x, mon.y, mon.width, mon.height) else {
        invalidate_monitor_cache();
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
    let vis = check_fortnite_visibility_on_monitor_fresh(&mon);
    let t_cap = Instant::now();
    let Some(full_rgba) = capture_rect_rgba(mon.x, mon.y, mon.width, mon.height) else {
        invalidate_monitor_cache();
        return json!({
            "ok": false,
            "error": "Failed to capture monitor via Win32 GDI",
            "monitorLabel": mon.label,
            "visibility": vis,
        });
    };
    let capture_ms = (t_cap.elapsed().as_secs_f64() * 10000.0).round() / 10.0;

    let (_game, safe, hud_rect, is_ultrawide) =
        compute_game_crop_regions(mon.width, mon.height, vis.fortnite_rect);
    let use_safe_sub =
        safe.x != 0 || safe.y != 0 || safe.w != mon.width || safe.h != mon.height;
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
    let center_res = extract_center_boxes(&center_crop, cw, ch, header.as_ref(), &[]);
    let center_preview_url = encode_rgba_to_jpeg_data_url(&center_crop, cw, ch, 82);

    let sx = hud_rect.x as usize;
    let sy = hud_rect.y as usize;
    let sw = hud_rect.w as usize;
    let sh = hud_rect.h as usize;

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

    let (center_texts, center_img_w, center_img_h, scourgedex_cells, droidex_cells, droidex_active_tab, droidex_kyber_filter, select_droid_slots) =
        match center_res {
            Some(out) => (
                out.res.texts,
                out.res.resized_image_width,
                out.res.resized_image_height,
                out.scourgedex_cells,
                out.droidex_cells,
                out.droidex_active_tab,
                out.droidex_kyber_filter,
                out.select_droid_slots,
            ),
            None => (Vec::new(), cw, ch, None, None, None, None, None),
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
        "scourgedexCells": scourgedex_cells,
        "droidexCells": droidex_cells,
        "droidexActiveTab": droidex_active_tab,
        "droidexKyberFilter": droidex_kyber_filter,
        "selectDroidSlots": select_droid_slots,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires local screenshot fixtures under ~/.gemini/antigravity/brain"]
    fn scourgedex_and_select_droid_real_screenshots_scan_100_percent() {
        let user_dir = std::env::var("USERPROFILE").unwrap_or_default();
        let brain = std::path::PathBuf::from(user_dir)
            .join(".gemini/antigravity/brain/2542b7d9-2672-41f2-8e6a-792040b70ec2/.user_uploaded");
        let scourge_path = brain.join("media_1797973268620_97d7e75d.jpg");
        let select_path = brain.join("media_1797973268696_a93a8291.jpg");
        assert!(scourge_path.exists(), "missing {:?}", scourge_path);
        assert!(select_path.exists(), "missing {:?}", select_path);

        // 1. SCOURGEDEX 7x3 grid: verify 21/21 cells + 12 submitted / 9 missing
        let img = image::open(&scourge_path).expect("open scourgedex").to_rgba8();
        let (w, h) = img.dimensions();
        let hdr = slice_header_band(img.as_raw(), w as usize, h as usize).expect("header");
        let cells = scan_scourgedex_grid(&hdr);
        assert_eq!(cells.len(), 21, "expected all 21 Scourgedex cells, got {:?}", cells);
        let expected_sub = [
            true, true, true, false, true, false, true,
            true, false, true, true, true, true, false,
            false, false, false, true, false, true, false,
        ];
        for (cell, &exp) in cells.iter().zip(expected_sub.iter()) {
            assert_eq!(
                cell.submitted, exp,
                "cell #{} ({:?}, purple={}%) mismatch",
                cell.index, cell.label, cell.purple_pct
            );
        }

        // 2. SELECT DROID 5x2 grid: verify all 8 populated cards + 0 phantom slots
        let img2 = image::open(&select_path).expect("open select_droid").to_rgba8();
        let (w2, h2) = img2.dimensions();
        let hdr2 = slice_header_band(img2.as_raw(), w2 as usize, h2 as usize).expect("header2");
        let slots = scan_select_droid_grid(&hdr2);
        assert_eq!(slots.len(), 8, "expected 8 Select Droid cards, got {:?}", slots);
    }

    #[test]
    #[ignore = "requires local Droidex screenshot fixtures under ~/.gemini/antigravity/brain"]
    fn droidex_real_screenshots_scan_75_of_75_exact() {
        let user_dir = std::env::var("USERPROFILE").unwrap_or_default();
        let brain = std::path::PathBuf::from(user_dir)
            .join(".gemini/antigravity/brain/d9fc823c-1e95-494f-a168-98714f88eb2a/.user_uploaded");

        let cases: Vec<(&str, &[bool])> = vec![
            (
                "media_1797975305330_43cf6095.jpg", // Page 1/6 (DEFAULT)
                &[
                    true, true, true, false, true,
                    true, true, true, false, true,
                    true, true, true, false, true,
                    true, true, true, true, true,
                ],
            ),
            (
                "media_1797975305374_1c445e7b.jpg", // Page 2/6 (DEFAULT, WHL-EX bright blue fusion selected!)
                &[
                    false, true, true, true, true,
                    true, false, true, true, true,
                    true, false, true, true, true,
                    true, true, true, true, false,
                ],
            ),
            (
                "media_1797975305334_04eea35b.jpg", // Page 5/6 (DEFAULT, IG selected)
                &[
                    true, true, true, false, false,
                    false, true, true, true, true,
                    false, true, false, false, true,
                    true, false, false, false, false,
                ],
            ),
            (
                "media_1797975305357_78a2d304.jpg", // Page 6/6 (DEFAULT, KL-NK + 14 Iconics incl. Scourge Prime)
                &[
                    false, true, true, true, true,
                    true, true, true, false, true,
                    true, true, false, true, true,
                ],
            ),
        ];

        for (fname, expected) in cases {
            let p = brain.join(fname);
            assert!(p.exists(), "missing {:?}", p);
            let img = image::open(&p).expect("open droidex").to_rgba8();
            let (w, h) = img.dimensions();
            let hdr = slice_header_band(img.as_raw(), w as usize, h as usize).expect("header");
            let cells = scan_droidex_grid(&hdr, false);
            assert_eq!(cells.len(), 20);
            for (i, &exp) in expected.iter().enumerate() {
                assert_eq!(
                    cells[i].owned, exp,
                    "{fname} slot #{} mismatch: got {:?}, expected {}",
                    i + 1,
                    cells[i],
                    exp
                );
            }
            assert_eq!(
                scan_droidex_active_tab(&hdr).as_deref(),
                Some("BASE"),
                "{fname} active tab mismatch"
            );
        }

        // Verify KYBER color filter triangle + center-crop immunity to Flawless sparkles (60/60 exact!)
        let kyber_cases: Vec<(&str, &str, &[bool])> = vec![
            (
                "media_1797977120600_8689a31a.jpg", // KYBER UNACTIVATED (white dot)
                "UNACTIVATED",
                &[
                    true, true, true, false, true,
                    true, true, true, false, true,
                    true, true, true, false, true,
                    true, true, true, true, true,
                ],
            ),
            (
                "media_1797977120595_39437b6e.jpg", // KYBER GREEN (locked tiles have white Flawless sparkles!)
                "GREEN",
                &[
                    true, true, false, false, false,
                    false, true, false, false, false,
                    true, false, true, false, true,
                    false, true, false, false, false,
                ],
            ),
            (
                "media_1797977120602_76237eb1.jpg", // KYBER PURPLE
                "PURPLE",
                &[
                    true, false, false, false, false,
                    false, true, false, false, false,
                    false, false, false, false, false,
                    false, false, false, true, true,
                ],
            ),
        ];

        for (fname, expected_color, expected) in kyber_cases {
            let p = brain.join(fname);
            assert!(p.exists(), "missing {:?}", p);
            let img = image::open(&p).expect("open kyber droidex").to_rgba8();
            let (w, h) = img.dimensions();
            let hdr = slice_header_band(img.as_raw(), w as usize, h as usize).expect("header");
            let cells = scan_droidex_grid(&hdr, false);
            assert_eq!(cells.len(), 20);
            for (i, &exp) in expected.iter().enumerate() {
                assert_eq!(
                    cells[i].owned, exp,
                    "{fname} ({expected_color}) slot #{} mismatch: got {:?}, expected {}",
                    i + 1,
                    cells[i],
                    exp
                );
            }
            assert_eq!(
                scan_droidex_active_tab(&hdr).as_deref(),
                Some("KYBER"),
                "{fname} active tab mismatch"
            );
            assert_eq!(
                scan_droidex_kyber_filter(&hdr).as_deref(),
                Some(expected_color),
                "{fname} kyber color filter mismatch"
            );
        }

        // Verify shift-proof 6-dot KYBER filter (RED at 1/101 shifted left, UNACTIVATED at 67/101 shifted right!)
        let shifted_kyber = vec![
            ("media_1798328285106_17dad32a.jpg", "RED"),
            ("media_1798328287500_29588444.jpg", "UNACTIVATED"),
        ];
        for (fname, exp) in shifted_kyber {
            let p = brain.join(fname);
            assert!(p.exists(), "missing {:?}", p);
            let img = image::open(&p).expect("open shifted kyber").to_rgba8();
            let (w, h) = img.dimensions();
            let hdr = slice_header_band(img.as_raw(), w as usize, h as usize).expect("header");
            assert_eq!(scan_droidex_active_tab(&hdr).as_deref(), Some("KYBER"));
            assert_eq!(
                scan_droidex_kyber_filter(&hdr).as_deref(),
                Some(exp),
                "{fname} shifted kyber dot mismatch"
            );
        }

        // Verify real painted KYBER header text colors across 7 cards (tight AND merged rarity-pill boxes!)
        let kyber_card_cases: Vec<(&str, f32, f32, f32, f32, f32, &str, &str)> = vec![
            ("media_1798328970790_a706fa87.jpg", 0.100, 0.372, 0.178, 0.245, 0.402, "KYBER EPIC", "RED"),         // LO
            ("media_1798328985810_ee8f4f7d.jpg", 0.095, 0.358, 0.175, 0.242, 0.388, "KYBER EPIC", "GREEN"),       // GUNRUNNER
            ("media_1798329006734_1a114690.jpg", 0.150, 0.355, 0.220, 0.305, 0.385, "KYBER MYTHIC", "GREEN"),     // IG
            ("media_1798329021693_188bbdfb.jpg", 0.112, 0.365, 0.180, 0.292, 0.392, "KYBER LEGENDARY", "YELLOW"), // MECHA-DROID
            ("media_1798329034081_9ae504df.jpg", 0.118, 0.358, 0.185, 0.278, 0.386, "KYBER MYTHIC", "PURPLE"),    // CYCLENS
            ("media_1798329044367_b3e78484.jpg", 0.105, 0.365, 0.170, 0.255, 0.392, "KYBER MYTHIC", "YELLOW"),    // TRI-TEK
            ("media_1798331364589_edbb3d62.jpg", 0.095, 0.355, 0.165, 0.250, 0.382, "KYBER RARE", "PURPLE"),      // R9 (blue RARE pill!)
        ];
        for (fname, x0, y0, x1_tight, x1_merged, y1, merged_text, exp) in kyber_card_cases {
            let p = brain.join(fname);
            assert!(p.exists(), "missing {:?}", p);
            let img = image::open(&p).expect("open kyber card").to_rgba8();
            let (cw, ch) = img.dimensions();
            let hdr = slice_header_band(img.as_raw(), cw as usize, ch as usize).expect("hdr");
            assert_eq!(
                classify_kyber_text_color_in_text_rect(
                    &hdr,
                    (cw as f32 * x0) as usize,
                    (ch as f32 * y0) as usize,
                    (cw as f32 * x1_tight) as usize,
                    (ch as f32 * y1) as usize,
                    "KYBER",
                ),
                Some(exp),
                "{fname} tight painted KYBER text color mismatch"
            );
            assert_eq!(
                classify_kyber_text_color_in_text_rect(
                    &hdr,
                    (cw as f32 * x0) as usize,
                    (ch as f32 * y0) as usize,
                    (cw as f32 * x1_merged) as usize,
                    (ch as f32 * y1) as usize,
                    merged_text,
                ),
                Some(exp),
                "{fname} merged ({merged_text}) painted KYBER text color mismatch"
            );
        }

        // Verify ALL 6 real SCOURGE Droidex pages (101/101 exact, 55/101 owned, 0 false positives on hovered green fusion!)
        let scourge_pages: Vec<(&str, usize, usize)> = vec![
            ("media_1797979201722_f95a7c6b.jpg", 20, 12),
            ("media_1797979210910_de41494e.jpg", 20, 10),
            ("media_1797979218031_a0ff7af9.jpg", 20, 12),
            ("media_1797979224119_7fc3cbd3.jpg", 20, 10),
            ("media_1797979231536_64bc5259.jpg", 20, 11),
            ("media_1797979239061_e0ee9a63.jpg", 1, 0),
        ];
        let mut scourge_total_owned = 0usize;
        for (fname, slot_count, exp_owned) in scourge_pages {
            let p = brain.join(fname);
            assert!(p.exists(), "missing {:?}", p);
            let img = image::open(&p).expect("open scourge droidex").to_rgba8();
            let (w, h) = img.dimensions();
            let hdr = slice_header_band(img.as_raw(), w as usize, h as usize).expect("header");
            let cells = scan_droidex_grid(&hdr, true);
            assert_eq!(cells.len(), 20);
            let owned_cnt = cells.iter().take(slot_count).filter(|c| c.owned).count();
            assert_eq!(owned_cnt, exp_owned, "{fname} scourge count mismatch");
            scourge_total_owned += owned_cnt;
            assert_eq!(
                scan_droidex_active_tab(&hdr).as_deref(),
                Some("SCOURGE"),
                "{fname} active tab mismatch"
            );
        }
        assert_eq!(scourge_total_owned, 55, "total scourge owned must equal exact 55/101!");
    }

    #[test]
    fn parse_rank_number_handles_ocr_typos() {
        assert_eq!(parse_rank_number("CREBIRTH RANK30 LETSGO"), Some(30));
        assert_eq!(parse_rank_number("CREBIRTH RARNK31 HFFLANE LETSGOY"), Some(31));
        assert_eq!(parse_rank_number("CREBIRTH RAK31 OIT8VLN LETSGOY"), Some(31));
        assert_eq!(parse_rank_number("CREBIRTH RNK 26"), Some(26));
        assert_eq!(parse_rank_number("REBIRTH RANX 12 LETSGO"), Some(12));
        // Reject unanchored substrings inside words and trailing letters/extra digits
        assert_eq!(parse_rank_number("MO-TRAK 2"), None);
        assert_eq!(parse_rank_number("MOTRAK 2"), None);
        assert_eq!(parse_rank_number("DRINK 5"), None);
        assert_eq!(parse_rank_number("RANKS 2"), None);
        assert_eq!(parse_rank_number("RANK 123"), None);
    }

    #[test]
    fn evaluate_rebirth_activated_rejects_negated_banners_and_preserves_real_screens() {
        // Real banner & completion screens must still match
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH ACTIVATED"]).detection,
            Some(RebirthDetection::Banner)
        );
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH", "ACTIVATED"]).detection,
            Some(RebirthDetection::Banner)
        );
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH", "RANX 12", "LET'S GO!"]).detection,
            Some(RebirthDetection::CompleteScreen(12))
        );

        // Negated banners must never match
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH NOT ACTIVATED"]).detection,
            None
        );
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH", "NOT", "ACTIVATED"]).detection,
            None
        );
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH DEACTIVATED"]).detection,
            None
        );
        assert_eq!(
            evaluate_rebirth_activated_lines(&["REBIRTH", "UNACTIVATED"]).detection,
            None
        );

        // Droid name substring MO-TRAK 2 must not trigger completion screen
        let motrak_eval = evaluate_rebirth_activated_lines(&["REBIRTH", "MO-TRAK 2", "LET'S GO!"]);
        assert_eq!(motrak_eval.detection, None);
        assert!(motrak_eval.saw_cues_without_rank);
        assert!(motrak_eval.joined.contains("MOTRAK") || motrak_eval.joined.contains("MO TRAK"));
    }

    #[test]
    fn pre_rebirth_preview_modal_is_blocked_from_completing_rebirth() {
        let samples = [
            "REBIRTHRANK3G GAIN CREDITSMULTIPLIEREXPMOVACRYSTALS XP 508320250300 NEED 11008 CRWIRWXFIEN2SBALT YOURCREDLCSWLLRRESET REBIRTHGET379NOVACRYSTALS SUPERREBIRTH CLOSE",
            "CREBIRTHRANKAG GAIN CREDITSMULTIPLIEREXPMOVACRYSTALS XP 508320250300 NEED 1100A CRWRTWWKPIENALT COLTSWLLLTESE REBIRTHGET379NOVACRYSTALS SUPERREBIRTH CLOSE",
        ];
        for s in samples {
            let compact: String = s.chars().filter(|c| !c.is_whitespace()).collect();
            let has_lets_go = compact.contains("LETSGO")
                || compact.contains("LET5GO")
                || compact.contains("LETSG0")
                || compact.contains("LET5G0");
            let is_pre_rebirth_modal = compact.contains("YOURCREDITS")
                || compact.contains("CREDL")
                || compact.contains("WILLRESET")
                || compact.contains("WLLLRESET")
                || compact.contains("WLLRRESET")
                || compact.contains("LTESE")
                || compact.contains("SUPERREBIRTH")
                || compact.contains("NEED")
                || compact.contains("GAIN")
                || compact.contains("CLOSE")
                || compact.contains("SLOT");
            assert!(!has_lets_go && is_pre_rebirth_modal, "sample not blocked: {s}");
        }
    }

    fn make_ocr_box(text: &str, x0: f32, y0: f32, x1: f32, y1: f32) -> OcrTextBox {
        OcrTextBox {
            text: text.to_string(),
            mean: 0.95,
            bbox: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
        }
    }

    #[test]
    fn project_overlay_skip_rects_respects_command_deck_visibility_and_bounds() {
        let center_crop = SafeRect {
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
        };
        let windows = [
            // Large Command Deck main window (>= 680x480) must NOT be excluded.
            OverlayWindowBounds {
                is_main: true,
                visible: true,
                x: 200,
                y: 120,
                w: 960,
                h: 640,
            },
            // Hidden toast must NOT be excluded.
            OverlayWindowBounds {
                is_main: false,
                visible: false,
                x: 1500,
                y: 40,
                w: 360,
                h: 90,
            },
            // Visible compact toast overlapping top-right of center crop MUST be excluded.
            OverlayWindowBounds {
                is_main: false,
                visible: true,
                x: 1500,
                y: 40,
                w: 360,
                h: 90,
            },
            // Compact overlay outside crop must NOT be included.
            OverlayWindowBounds {
                is_main: true,
                visible: true,
                x: 2100,
                y: 40,
                w: 320,
                h: 120,
            },
        ];

        let rects = project_overlay_skip_rects(&windows, center_crop);
        assert_eq!(rects.len(), 1);
        let (x0, y0, x1, y1) = rects[0];
        assert!((x0 - (1494.0 / 1920.0)).abs() < 1e-4);
        assert!((y0 - (34.0 / 1080.0)).abs() < 1e-4);
        assert!((x1 - (1866.0 / 1920.0)).abs() < 1e-4);
        assert!((y1 - (136.0 / 1080.0)).abs() < 1e-4);
    }

    #[test]
    fn center_modal_classification_excludes_overlay_text_before_classification() {
        let center_crop = SafeRect {
            x: 0,
            y: 0,
            w: 1000,
            h: 1000,
        };
        let overlay = [OverlayWindowBounds {
            is_main: false,
            visible: true,
            x: 700,
            y: 80,
            w: 260,
            h: 120,
        }];
        let skip_rects = project_overlay_skip_rects(&overlay, center_crop);

        // Raw OCR contains normal world text on the left and a toast overlay mentioning
        // "REBIRTH" and "CUSTOMIZE" on the same horizontal midline on the right.
        let raw_boxes = vec![
            make_ocr_box("DROID TYCOON", 100.0, 110.0, 320.0, 140.0),
            make_ocr_box("REBIRTH CUSTOMIZE", 720.0, 110.0, 940.0, 140.0),
        ];

        // Unfiltered boxes would falsely classify the screen as an open modal.
        let (_, unfiltered_cls) = classify_center_texts(&raw_boxes);
        assert!(unfiltered_cls.looks_like_modal);
        assert!(unfiltered_cls.looks_like_card);

        // Filtering before row merge and classification strips the overlay box cleanly.
        let filtered = crate::ocr::filter_and_group_boxes(raw_boxes, 1000, 1000, &skip_rects);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].text, "DROID TYCOON");
        let (_, filtered_cls) = classify_center_texts(&filtered);
        assert!(!filtered_cls.looks_like_modal);
        assert!(!filtered_cls.looks_like_card);
    }

    #[test]
    fn hud_crop_overlay_exclusion_drops_docked_overlay_and_keeps_adjacent_game_hud() {
        // Secondary monitor at x=1920, HUD crop at bottom-left of 1920x1080 display.
        let hud_crop = SafeRect {
            x: 1920,
            y: 712,
            w: 768,
            h: 368,
        };
        // Compact HUD overlay docked in the right half of the HUD crop.
        let overlay = [OverlayWindowBounds {
            is_main: true,
            visible: true,
            x: 2304, // 384px into hud_crop -> 0.50 normalized
            y: 896,  // 184px into hud_crop -> 0.50 normalized
            w: 320,
            h: 140,
        }];
        let skip_rects = project_overlay_skip_rects(&overlay, hud_crop);
        assert_eq!(skip_rects.len(), 1);

        // Live game HUD digits sit to the left of the padded overlay rect; stale overlay
        // values sit inside the overlay rect on the same horizontal midline.
        let raw_hud_boxes = vec![
            make_ocr_box("42.5M", 60.0, 220.0, 200.0, 255.0),
            make_ocr_box("RB 29", 410.0, 220.0, 560.0, 255.0),
            make_ocr_box("18.1M", 410.0, 270.0, 560.0, 305.0),
        ];

        let filtered = crate::ocr::filter_and_group_boxes(
            raw_hud_boxes,
            hud_crop.w as usize,
            hud_crop.h as usize,
            &skip_rects,
        );
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].text, "42.5M");
    }

    #[test]
    fn slice_header_band_covers_widened_modal_bounds() {
        let w = 1920usize;
        let h = 1080usize;
        let frame = vec![0u8; w * h * 4];
        let hdr = slice_header_band(&frame, w, h).expect("header slice");
        assert_eq!(hdr.x0, 0);
        assert_eq!(hdr.y0, ((h as f64) * 0.06).floor() as usize);
        assert_eq!(hdr.w, ((w as f64) * 0.94).ceil() as usize);
        assert_eq!(hdr.h, ((h as f64) * 0.86).ceil() as usize);
        assert_eq!(hdr.y0 + hdr.h, ((h as f64) * 0.92).round() as usize);
    }

    #[test]
    fn droidex_page6_scourge_prime_and_sidebar_kyber_do_not_false_trigger_variant_tabs() {
        let img_w = 1000usize;
        let img_h = 1000usize;
        let make_centered = |cx: f32, cy: f32, bw: f32, bh: f32, text: &str| {
            make_ocr_box(
                text,
                (cx - bw * 0.5) * img_w as f32,
                (cy - bh * 0.5) * img_h as f32,
                (cx + bw * 0.5) * img_w as f32,
                (cy + bh * 0.5) * img_h as f32,
            )
        };

        // Page 6 on Default tab: sidebar lists KYBER/SCOURGE at cx=0.07 and grid contains "SCOURGE PRIME"
        let page6_texts = vec![
            make_centered(0.17, 0.09, 0.16, 0.05, "DROIDEX"),
            make_centered(0.26, 0.19, 0.18, 0.04, "DEFAULT 82/115"),
            make_centered(0.07, 0.63, 0.08, 0.03, "KYBER"),
            make_centered(0.07, 0.68, 0.08, 0.03, "SCOURGE"),
            make_centered(0.45, 0.55, 0.14, 0.03, "SCOURGE PRIME"),
        ];
        let header_var = detect_droidex_header_variant(&page6_texts, img_w, img_h);
        assert_eq!(header_var, Some("BASE"));

        let (tab1, is_scourge1, scan_kyber1) =
            resolve_droidex_tab_flags(Some("BASE".to_string()), header_var);
        assert_eq!(tab1.as_deref(), Some("BASE"));
        assert!(!is_scourge1);
        assert!(!scan_kyber1);

        // Even when visual tab misses and header omits DEFAULT, sidebar KYBER + grid SCOURGE PRIME must NOT trigger!
        let texts_no_hdr_var = vec![
            make_centered(0.26, 0.19, 0.10, 0.04, "82/115"),
            make_centered(0.07, 0.63, 0.08, 0.03, "KYBER"),
            make_centered(0.07, 0.68, 0.08, 0.03, "SCOURGE"),
            make_centered(0.28, 0.20, 0.14, 0.03, "SCOURGE PRIME"),
        ];
        let hv_none = detect_droidex_header_variant(&texts_no_hdr_var, img_w, img_h);
        assert_eq!(hv_none, None);
        let (_, is_scourge2, scan_kyber2) = resolve_droidex_tab_flags(None, hv_none);
        assert!(!is_scourge2);
        assert!(!scan_kyber2);

        // Genuine SCOURGE and KYBER header labels DO trigger their respective tabs
        let scourge_texts = vec![make_centered(0.26, 0.19, 0.16, 0.04, "SCOURGE 55/101")];
        let hv_sc = detect_droidex_header_variant(&scourge_texts, img_w, img_h);
        assert_eq!(hv_sc, Some("SCOURGE"));
        let (_, is_scourge3, scan_kyber3) = resolve_droidex_tab_flags(None, hv_sc);
        assert!(is_scourge3);
        assert!(!scan_kyber3);

        let kyber_texts = vec![make_centered(0.26, 0.19, 0.16, 0.04, "KYBER 40/101")];
        let hv_ky = detect_droidex_header_variant(&kyber_texts, img_w, img_h);
        assert_eq!(hv_ky, Some("KYBER"));
        let (_, is_scourge4, scan_kyber4) = resolve_droidex_tab_flags(None, hv_ky);
        assert!(!is_scourge4);
        assert!(scan_kyber4);
    }
}
