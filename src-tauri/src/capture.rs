use base64::Engine as _;
use image::codecs::jpeg::JpegEncoder;
use image::ExtendedColorType;
use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
#[cfg(windows)]
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
#[cfg(windows)]
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    BitBlt, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
    EnumDisplayMonitors, GetDC, GetMonitorInfoW, ReleaseDC, SelectObject, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, SRCCOPY,
};
#[cfg(windows)]
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetClientRect, GetForegroundWindow, GetWindowLongW, GetWindowRect,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE,
    WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub index: usize,
    pub id: i64,
    pub label: String,
    pub primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: i32,
    pub work_height: i32,
    pub scale_factor: f64,
}

#[cfg(windows)]
unsafe extern "system" fn monitor_enum_proc(
    hmon: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    data: LPARAM,
) -> BOOL {
    let list = &mut *(data.0 as *mut Vec<MonitorInfo>);
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if GetMonitorInfoW(hmon, &mut info).as_bool() {
        let idx = list.len();
        let r = info.rcMonitor;
        let w = (r.right - r.left).max(1);
        let h = (r.bottom - r.top).max(1);
        let wa = info.rcWork;
        let primary = (info.dwFlags & 1) != 0; // MONITORINFOF_PRIMARY = 1
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        let scale_factor = if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y).is_ok()
            && dpi_x >= 48
        {
            (dpi_x as f64) / 96.0
        } else {
            1.0
        };
        list.push(MonitorInfo {
            index: idx,
            id: hmon.0 as isize as i64,
            label: format!(
                "Display {} ({}x{}){}",
                idx + 1,
                w,
                h,
                if primary { " · Primary" } else { "" }
            ),
            primary,
            x: r.left,
            y: r.top,
            width: w,
            height: h,
            work_x: wa.left,
            work_y: wa.top,
            work_width: (wa.right - wa.left).max(1),
            work_height: (wa.bottom - wa.top).max(1),
            scale_factor,
        });
    }
    BOOL(1)
}

const MONITOR_CACHE_TTL: Duration = Duration::from_millis(2000);
const VISIBILITY_CACHE_TTL: Duration = Duration::from_millis(250);
#[cfg(any(windows, test))]
const FOREGROUND_CACHE_TTL_MS: u64 = 500;

#[derive(Default)]
struct MonitorCache {
    monitors: Option<Vec<MonitorInfo>>,
    fetched_at: Option<Instant>,
    generation: u64,
}

impl MonitorCache {
    fn get_cached(&self, now: Instant, ttl: Duration) -> Option<&[MonitorInfo]> {
        let fetched_at = self.fetched_at?;
        if now.saturating_duration_since(fetched_at) < ttl {
            self.monitors.as_deref()
        } else {
            None
        }
    }

    fn store(&mut self, monitors: Vec<MonitorInfo>, now: Instant) {
        self.monitors = Some(monitors);
        self.fetched_at = Some(now);
    }

    fn invalidate(&mut self) {
        self.monitors = None;
        self.fetched_at = None;
        self.generation = self.generation.wrapping_add(1);
    }

    #[cfg(test)]
    fn get_or_refresh<F>(&mut self, now: Instant, ttl: Duration, mut enumerate: F) -> Vec<MonitorInfo>
    where
        F: FnMut() -> Vec<MonitorInfo>,
    {
        if let Some(mons) = self.get_cached(now, ttl) {
            return mons.to_vec();
        }
        let mons = enumerate();
        self.store(mons.clone(), now);
        mons
    }
}

static MONITOR_CACHE: OnceLock<Mutex<MonitorCache>> = OnceLock::new();

fn monitor_cache() -> &'static Mutex<MonitorCache> {
    MONITOR_CACHE.get_or_init(|| Mutex::new(MonitorCache::default()))
}

fn list_monitors_uncached() -> Vec<MonitorInfo> {
    #[cfg(windows)]
    {
        let mut mons: Vec<MonitorInfo> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(
                None,
                None,
                Some(monitor_enum_proc),
                LPARAM(&mut mons as *mut Vec<MonitorInfo> as isize),
            );
        }
        if !mons.is_empty() {
            return mons;
        }
    }
    vec![MonitorInfo {
        index: 0,
        id: 1,
        label: "Display 1 (1920x1080) · Primary".into(),
        primary: true,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        work_x: 0,
        work_y: 0,
        work_width: 1920,
        work_height: 1040,
        scale_factor: 1.0,
    }]
}

pub fn invalidate_monitor_cache() {
    if let Ok(mut cache) = monitor_cache().lock() {
        cache.invalidate();
    }
}

pub fn list_monitors_fresh() -> Vec<MonitorInfo> {
    let mons = list_monitors_uncached();
    let now = Instant::now();
    if let Ok(mut cache) = monitor_cache().lock() {
        cache.store(mons.clone(), now);
    }
    mons
}

pub fn list_monitors() -> Vec<MonitorInfo> {
    let now = Instant::now();
    let gen_before = if let Ok(cache) = monitor_cache().lock() {
        if let Some(mons) = cache.get_cached(now, MONITOR_CACHE_TTL) {
            return mons.to_vec();
        }
        Some(cache.generation)
    } else {
        None
    };

    let mons = list_monitors_uncached();
    let fetched_at = Instant::now();
    if let (Some(gen_before), Ok(mut cache)) = (gen_before, monitor_cache().lock()) {
        if cache.generation == gen_before {
            cache.store(mons.clone(), fetched_at);
        }
    }
    mons
}

fn select_monitor(mons: &[MonitorInfo], monitor_index: i32) -> MonitorInfo {
    if monitor_index >= 0 && (monitor_index as usize) < mons.len() {
        return mons[monitor_index as usize].clone();
    }
    mons.iter()
        .find(|m| m.primary)
        .cloned()
        .unwrap_or_else(|| mons[0].clone())
}

pub fn resolve_monitor(monitor_index: i32) -> MonitorInfo {
    let now = Instant::now();
    let gen_before = if let Ok(cache) = monitor_cache().lock() {
        if let Some(mons) = cache.get_cached(now, MONITOR_CACHE_TTL) {
            return select_monitor(mons, monitor_index);
        }
        Some(cache.generation)
    } else {
        None
    };

    let mons = list_monitors_uncached();
    let selected = select_monitor(&mons, monitor_index);
    let fetched_at = Instant::now();
    if let (Some(gen_before), Ok(mut cache)) = (gen_before, monitor_cache().lock()) {
        if cache.generation == gen_before {
            cache.store(mons, fetched_at);
        }
    }
    selected
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SafeRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Computes the centered 16:9 safe modal viewport inside any viewport
/// (handles 16:9, 16:10, 4:3, 21:9, 32:9 via vertical letterboxing or horizontal pillarboxing).
pub fn get_modal_safe_rect(w: i32, h: i32) -> SafeRect {
    const TARGET_ASPECT: f64 = 16.0 / 9.0;
    const ASPECT_EPS: f64 = 0.02;
    let w = w.max(1);
    let h = h.max(1);
    let aspect = (w as f64) / (h as f64);
    if aspect > TARGET_ASPECT + ASPECT_EPS {
        let safe_w = ((h as f64) * TARGET_ASPECT).round() as i32;
        let clamped_w = w.min(safe_w).max(1);
        let x0 = ((w - clamped_w) / 2).max(0);
        return SafeRect {
            x: x0,
            y: 0,
            w: clamped_w,
            h,
        };
    }
    if aspect < TARGET_ASPECT - ASPECT_EPS {
        let safe_h = ((w as f64) / TARGET_ASPECT).round() as i32;
        let clamped_h = h.min(safe_h).max(1);
        let y0 = ((h - clamped_h) / 2).max(0);
        return SafeRect {
            x: 0,
            y: y0,
            w,
            h: clamped_h,
        };
    }
    SafeRect { x: 0, y: 0, w, h }
}

/// Resolves the monitor-relative `(game_rect, center_safe_rect, hud_rect, is_game_ultrawide)`
/// anchored to Fortnite's actual window rect on `mon` when known (falling back to the full monitor).
/// Fixes 49" 5120x1440 ultrawide monitors playing centered 2560x1440 so HUD crops start at `game.x`
/// instead of hardcoding `sx = 0` from the monitor's 32:9 aspect ratio.
pub fn compute_game_crop_regions(
    mon_w: i32,
    mon_h: i32,
    fn_local: Option<SafeRect>,
) -> (SafeRect, SafeRect, SafeRect, bool) {
    let mw = mon_w.max(64);
    let mh = mon_h.max(64);
    let game = match fn_local {
        Some(r) => {
            let gx = r.x.clamp(0, mw - 1);
            let gy = r.y.clamp(0, mh - 1);
            let gw = r.w.clamp(64.min(mw - gx), mw - gx);
            let gh = r.h.clamp(64.min(mh - gy), mh - gy);
            SafeRect {
                x: gx,
                y: gy,
                w: gw,
                h: gh,
            }
        }
        None => SafeRect {
            x: 0,
            y: 0,
            w: mw,
            h: mh,
        },
    };

    let inner_safe = get_modal_safe_rect(game.w, game.h);
    let safe = SafeRect {
        x: game.x + inner_safe.x,
        y: game.y + inner_safe.y,
        w: inner_safe.w,
        h: inner_safe.h,
    };

    let is_game_ultrawide = (game.w as f64) / (game.h.max(1) as f64) > 1.85;
    let hud_x = if is_game_ultrawide { game.x } else { safe.x };
    let hud_y = (safe.y + ((safe.h as f64) * 0.66).floor() as i32).clamp(0, mh - 1);
    let max_hud_w = (game.x + game.w - hud_x).max(1).min((mw - hud_x).max(1));
    let raw_hud_w = if is_game_ultrawide {
        inner_safe.x + ((safe.w as f64) * 0.36).ceil() as i32
    } else {
        ((safe.w as f64) * 0.40).ceil() as i32
    };
    let hud_w = raw_hud_w.min(max_hud_w).max(64.min(max_hud_w));

    let max_hud_h = (game.y + game.h - hud_y).max(1).min((mh - hud_y).max(1));
    let hud_h = (((safe.h as f64) * 0.26).ceil() as i32)
        .min(max_hud_h)
        .max(64.min(max_hud_h));

    let hud_rect = SafeRect {
        x: hud_x,
        y: hud_y,
        w: hud_w,
        h: hud_h,
    };

    (game, safe, hud_rect, is_game_ultrawide)
}

/// Samples a small BT.601 luma grid directly from a native Win32 top-down `BGRA` buffer
/// within `sub` (`~0.001ms`, zero heap allocations, zero full-frame BGRA->RGBA conversion!).
pub fn sample_grid_bgra_subrect(
    bgra: &[u8],
    stride_w: usize,
    stride_h: usize,
    sub: SafeRect,
    x0_frac: f32,
    x_span_frac: f32,
    y0_frac: f32,
    y_span_frac: f32,
    gw: usize,
    gh: usize,
    out: &mut [u8],
) {
    if stride_w == 0
        || stride_h == 0
        || sub.w <= 0
        || sub.h <= 0
        || bgra.len() < stride_w * stride_h * 4
        || out.len() < gw * gh
    {
        return;
    }
    let sub_x = (sub.x.max(0) as usize).min(stride_w - 1);
    let sub_y = (sub.y.max(0) as usize).min(stride_h - 1);
    let sub_w = (sub.w as usize).min(stride_w - sub_x).max(1);
    let sub_h = (sub.h as usize).min(stride_h - sub_y).max(1);

    let x_start = ((sub_w as f32) * x0_frac) as usize;
    let x_span = (((sub_w as f32) * x_span_frac) as usize).max(1);
    let y_start = ((sub_h as f32) * y0_frac) as usize;
    let y_span = (((sub_h as f32) * y_span_frac) as usize).max(1);

    let mut idx = 0usize;
    for gy in 0..gh {
        let py_local = (y_start + ((gy * 2 + 1) * y_span) / (gh * 2)).min(sub_h - 1);
        let row_off = (sub_y + py_local) * stride_w;
        for gx in 0..gw {
            let px_local = (x_start + ((gx * 2 + 1) * x_span) / (gw * 2)).min(sub_w - 1);
            let off = (row_off + sub_x + px_local) * 4;
            let b = bgra[off] as u32;
            let g = bgra[off + 1] as u32;
            let r = bgra[off + 2] as u32;
            let luma = (77u32 * r + 150u32 * g + 29u32 * b) >> 8;
            out[idx] = luma as u8;
            idx += 1;
        }
    }
}

/// Converts ONLY the requested `sub` rectangle from a Win32 `BGRA` buffer into packed `RGBA` bytes.
pub fn convert_bgra_subrect_to_rgba(
    bgra: &[u8],
    stride_w: usize,
    stride_h: usize,
    sub: SafeRect,
    dst_rgba: &mut Vec<u8>,
) -> bool {
    if stride_w == 0 || stride_h == 0 || sub.w <= 0 || sub.h <= 0 {
        return false;
    }
    if bgra.len() < stride_w * stride_h * 4 {
        return false;
    }
    let sx = sub.x.max(0) as usize;
    let sy = sub.y.max(0) as usize;
    let sw = sub.w as usize;
    let sh = sub.h as usize;
    if sx + sw > stride_w || sy + sh > stride_h {
        return false;
    }
    dst_rgba.resize(sw * sh * 4, 0);
    for row in 0..sh {
        let src_off = ((sy + row) * stride_w + sx) * 4;
        let dst_off = row * sw * 4;
        let src_row = &bgra[src_off..src_off + sw * 4];
        let dst_row = &mut dst_rgba[dst_off..dst_off + sw * 4];
        for (s, d) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = 255;
        }
    }
    true
}

/// Reusable thread-local Win32 GDI DIB/DC cache so 15–30 FPS polling never allocates
/// and frees an 8–15 MB kernel bitmap every single frame.
#[cfg(windows)]
struct CachedGdiCapture {
    mem_dc: HDC,
    hbm: windows::Win32::Graphics::Gdi::HBITMAP,
    old_obj: windows::Win32::Graphics::Gdi::HGDIOBJ,
    bits: *mut u8,
    width: i32,
    height: i32,
}

#[cfg(windows)]
impl Drop for CachedGdiCapture {
    fn drop(&mut self) {
        unsafe {
            if !self.mem_dc.is_invalid() && !self.old_obj.is_invalid() {
                let _ = SelectObject(self.mem_dc, self.old_obj);
            }
            if !self.hbm.is_invalid() {
                let _ = DeleteObject(self.hbm);
            }
            if !self.mem_dc.is_invalid() {
                let _ = DeleteDC(self.mem_dc);
            }
        }
    }
}

#[cfg(windows)]
thread_local! {
    static GDI_CACHE: std::cell::RefCell<Option<CachedGdiCapture>> = const { std::cell::RefCell::new(None) };
}

#[cfg(any(windows, test))]
fn with_cached_capture_slot<C, R, Create, Blit, Use>(
    slot: &mut Option<C>,
    needs_recreate: impl FnOnce(&C) -> bool,
    create: Create,
    blit: Blit,
    use_capture: Use,
) -> Option<R>
where
    Create: FnOnce() -> Option<C>,
    Blit: FnOnce(&C) -> bool,
    Use: FnOnce(&C) -> R,
{
    let should_recreate = match slot.as_ref() {
        Some(existing) => needs_recreate(existing),
        None => true,
    };
    if should_recreate {
        *slot = None;
        *slot = create();
    }
    let ok = {
        let cache = slot.as_ref()?;
        blit(cache)
    };
    if !ok {
        *slot = None;
        return None;
    }
    let cache = slot.as_ref()?;
    Some(use_capture(cache))
}

/// Captures `(x, y, width, height)` via cached thread-local Win32 GDI `BitBlt` into raw top-down `BGRA`
/// memory and invokes `f(bgra_slice, width, height)` WITHOUT copying or converting full-frame pixels.
#[cfg(windows)]
pub fn with_captured_bgra<R, F>(x: i32, y: i32, width: i32, height: i32, f: F) -> Option<R>
where
    F: FnOnce(&[u8], usize, usize) -> R,
{
    if width <= 0 || height <= 0 {
        return None;
    }
    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return None;
        }
        let out = GDI_CACHE.with(|cell| {
            let mut slot = cell.borrow_mut();
            with_cached_capture_slot(
                &mut slot,
                |c| {
                    c.width != width
                        || c.height != height
                        || c.mem_dc.is_invalid()
                        || c.bits.is_null()
                },
                || {
                    let mem_dc = CreateCompatibleDC(screen_dc);
                    if mem_dc.is_invalid() {
                        return None;
                    }
                    let bmi = BITMAPINFO {
                        bmiHeader: BITMAPINFOHEADER {
                            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                            biWidth: width,
                            biHeight: -height, // top-down DIB
                            biPlanes: 1,
                            biBitCount: 32,
                            biCompression: BI_RGB.0,
                            ..Default::default()
                        },
                        ..Default::default()
                    };
                    let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
                    let hbm = match CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                        Ok(h) if !h.is_invalid() && !bits.is_null() => h,
                        _ => {
                            let _ = DeleteDC(mem_dc);
                            return None;
                        }
                    };
                    let old_obj = SelectObject(mem_dc, hbm);
                    Some(CachedGdiCapture {
                        mem_dc,
                        hbm,
                        old_obj,
                        bits: bits as *mut u8,
                        width,
                        height,
                    })
                },
                |cache| BitBlt(cache.mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY).is_ok(),
                |cache| {
                    let byte_len = (width as usize) * (height as usize) * 4;
                    let src = std::slice::from_raw_parts(cache.bits as *const u8, byte_len);
                    f(src, width as usize, height as usize)
                },
            )
        });
        let _ = ReleaseDC(None, screen_dc);
        if out.is_none() {
            invalidate_monitor_cache();
        }
        out
    }
}

#[cfg(not(windows))]
pub fn with_captured_bgra<R, F>(_x: i32, _y: i32, _width: i32, _height: i32, _f: F) -> Option<R>
where
    F: FnOnce(&[u8], usize, usize) -> R,
{
    None
}

/// Fast native Win32 GDI BitBlt capture writing top-down RGBA bytes into a reusable buffer.
pub fn capture_rect_rgba_into(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    rgba: &mut Vec<u8>,
) -> bool {
    with_captured_bgra(x, y, width, height, |bgra, w, h| {
        convert_bgra_subrect_to_rgba(
            bgra,
            w,
            h,
            SafeRect {
                x: 0,
                y: 0,
                w: w as i32,
                h: h as i32,
            },
            rgba,
        )
    })
    .unwrap_or(false)
}

/// Fast native Win32 GDI BitBlt capture returning top-down RGBA bytes (4 bytes/pixel).
pub fn capture_rect_rgba(x: i32, y: i32, width: i32, height: i32) -> Option<Vec<u8>> {
    let mut buf = Vec::new();
    if capture_rect_rgba_into(x, y, width, height, &mut buf) {
        Some(buf)
    } else {
        None
    }
}

/// Fast pure-Rust bilinear RGBA resize (used for both 384x216 probe downsampling and PaddleOCR crops).
pub fn resize_rgba_bilinear(src: &[u8], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<u8> {
    if sw == dw && sh == dh {
        return src.to_vec();
    }
    let mut dst = vec![0u8; dw * dh * 4];
    let x_ratio = (sw as f32) / (dw as f32);
    let y_ratio = (sh as f32) / (dh as f32);

    for dy in 0..dh {
        let sy_f = ((dy as f32) + 0.5) * y_ratio - 0.5;
        let sy0 = sy_f.floor().clamp(0.0, (sh - 1) as f32) as usize;
        let sy1 = (sy0 + 1).min(sh - 1);
        let fy = (sy_f - sy0 as f32).clamp(0.0, 1.0);
        let fy0 = 1.0 - fy;
        let row0 = sy0 * sw * 4;
        let row1 = sy1 * sw * 4;
        let dst_row = dy * dw * 4;

        for dx in 0..dw {
            let sx_f = ((dx as f32) + 0.5) * x_ratio - 0.5;
            let sx0 = sx_f.floor().clamp(0.0, (sw - 1) as f32) as usize;
            let sx1 = (sx0 + 1).min(sw - 1);
            let fx = (sx_f - sx0 as f32).clamp(0.0, 1.0);
            let fx0 = 1.0 - fx;

            let i00 = row0 + sx0 * 4;
            let i01 = row0 + sx1 * 4;
            let i10 = row1 + sx0 * 4;
            let i11 = row1 + sx1 * 4;

            let w00 = fx0 * fy0;
            let w01 = fx * fy0;
            let w10 = fx0 * fy;
            let w11 = fx * fy;

            let di = dst_row + dx * 4;
            for c in 0..3 {
                let v = src[i00 + c] as f32 * w00
                    + src[i01 + c] as f32 * w01
                    + src[i10 + c] as f32 * w10
                    + src[i11 + c] as f32 * w11;
                dst[di + c] = v.round().clamp(0.0, 255.0) as u8;
            }
            dst[di + 3] = 255;
        }
    }
    dst
}

/// Smooth white + neon-green HUD text isolator.
/// Turns low-contrast tan sand / orange walls to black while preserving crisp white and green HUD digits.
pub fn isolate_hud_text_rgba(rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; rgba.len()];
    let clamp01 = |x: f64| x.clamp(0.0, 1.0);
    for (s, d) in rgba.chunks_exact(4).zip(out.chunks_exact_mut(4)) {
        let r = s[0] as f64;
        let g = s[1] as f64;
        let b = s[2] as f64;
        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);

        let w_lum = clamp01((min_c - 172.0) / 50.0);
        let w_sat = clamp01((65.0 - (max_c - min_c)) / 38.0);
        let white_score = w_lum * w_sat;

        let g_lum = clamp01((g - 145.0) / 55.0);
        let g_dom_r = clamp01((g - r - 18.0) / 32.0);
        let g_dom_b = clamp01((g - b - 14.0) / 28.0);
        let green_score = g_lum * g_dom_r * g_dom_b;

        let v = (white_score.max(green_score) * 255.0).round().clamp(0.0, 255.0) as u8;
        d[0] = v;
        d[1] = v;
        d[2] = v;
        d[3] = 255;
    }
    out
}

/// Auto-stretched purple-channel isolator for low-contrast SCOURGE / GALACTIC tier text
/// sitting on hot-pink Mythic or bright-orange Legendary card headers.
pub fn isolate_purple_tier_rgba(rgba: &[u8]) -> Vec<u8> {
    let px_count = rgba.len() / 4;
    if px_count == 0 {
        return Vec::new();
    }
    let mut scores = vec![0.0f32; px_count];
    let mut min_s = f32::INFINITY;
    let mut max_s = f32::NEG_INFINITY;
    for (p, s) in rgba.chunks_exact(4).enumerate() {
        let val = (s[2] as f32) - 0.55 * (s[0] as f32) - 0.45 * (s[1] as f32);
        scores[p] = val;
        if val < min_s {
            min_s = val;
        }
        if val > max_s {
            max_s = val;
        }
    }
    let span = (max_s - min_s).max(1.0);
    let mut out = vec![0u8; rgba.len()];
    for (p, d) in out.chunks_exact_mut(4).enumerate() {
        let norm = (scores[p] - min_s) / span;
        let v = (((norm - 0.45) / 0.55).clamp(0.0, 1.0) * 255.0).round() as u8;
        d[0] = v;
        d[1] = v;
        d[2] = v;
        d[3] = 255;
    }
    out
}

/// Encodes an RGBA image slice into a compact `data:image/jpeg;base64,...` data URL.
pub fn encode_rgba_to_jpeg_data_url(
    rgba: &[u8],
    width: usize,
    height: usize,
    quality: u8,
) -> Option<String> {
    if width == 0 || height == 0 || rgba.len() < width * height * 4 {
        return None;
    }
    let mut rgb = Vec::with_capacity(width * height * 3);
    for px in rgba[..width * height * 4].chunks_exact(4) {
        rgb.push(px[0]);
        rgb.push(px[1]);
        rgb.push(px[2]);
    }
    let mut buf: Vec<u8> = Vec::with_capacity(width * height / 3);
    let mut enc = JpegEncoder::new_with_quality(&mut buf, quality.clamp(30, 95));
    if enc
        .encode(&rgb, width as u32, height as u32, ExtendedColorType::Rgb8)
        .is_err()
    {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    Some(format!("data:image/jpeg;base64,{b64}"))
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorVisibility {
    pub fortnite_found: bool,
    pub fortnite_on_monitor: bool,
    pub center_visible: bool,
    pub hud_visible: bool,
    pub fortnite_rect: Option<SafeRect>,
}

#[cfg(windows)]
fn rect_area(r: &RECT) -> i64 {
    let w = (r.right - r.left).max(0) as i64;
    let h = (r.bottom - r.top).max(0) as i64;
    w * h
}

#[cfg(windows)]
fn rect_intersection_area(a: &RECT, b: &RECT) -> i64 {
    let left = a.left.max(b.left);
    let top = a.top.max(b.top);
    let right = a.right.min(b.right);
    let bottom = a.bottom.min(b.bottom);
    if right <= left || bottom <= top {
        0
    } else {
        ((right - left) as i64) * ((bottom - top) as i64)
    }
}

#[cfg(windows)]
fn is_window_cloaked(hwnd: HWND) -> bool {
    unsafe {
        let mut cloaked: u32 = 0;
        let ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok();
        ok && cloaked != 0
    }
}

#[cfg(any(windows, test))]
fn is_utf16_whitespace(u: u16) -> bool {
    u <= 0x20 || char::from_u32(u as u32).is_some_and(char::is_whitespace)
}

#[cfg(any(windows, test))]
fn utf16_trim(mut buf: &[u16]) -> &[u16] {
    while let Some(&first) = buf.first() {
        if is_utf16_whitespace(first) {
            buf = &buf[1..];
        } else {
            break;
        }
    }
    while let Some(&last) = buf.last() {
        if is_utf16_whitespace(last) {
            buf = &buf[..buf.len() - 1];
        } else {
            break;
        }
    }
    buf
}

#[cfg(any(windows, test))]
fn utf16_eq_ascii(buf: &[u16], ascii: &str) -> bool {
    buf.len() == ascii.len() && buf.iter().zip(ascii.bytes()).all(|(&u, b)| u == b as u16)
}

#[cfg(any(windows, test))]
fn utf16_eq_ignore_ascii_case(buf: &[u16], ascii: &str) -> bool {
    buf.len() == ascii.len()
        && buf
            .iter()
            .zip(ascii.bytes())
            .all(|(&u, b)| u <= 0x7F && (u as u8).eq_ignore_ascii_case(&b))
}

#[cfg(any(windows, test))]
fn utf16_starts_with_ignore_ascii_case(buf: &[u16], ascii: &str) -> bool {
    buf.len() >= ascii.len() && utf16_eq_ignore_ascii_case(&buf[..ascii.len()], ascii)
}

#[cfg(any(windows, test))]
fn is_fortnite_class_and_title_utf16(class_buf: &[u16], title_buf: &[u16]) -> bool {
    if class_buf.is_empty() || title_buf.is_empty() {
        return false;
    }
    let trimmed = utf16_trim(title_buf);
    (utf16_eq_ignore_ascii_case(class_buf, "UnrealWindow")
        && utf16_starts_with_ignore_ascii_case(trimmed, "Fortnite"))
        || utf16_eq_ignore_ascii_case(trimmed, "Fortnite")
}

#[cfg(any(windows, test))]
fn is_ignored_occluder_class_utf16(class_buf: &[u16]) -> bool {
    utf16_eq_ascii(class_buf, "Progman")
        || utf16_eq_ascii(class_buf, "WorkerW")
        || utf16_eq_ascii(class_buf, "Shell_TrayWnd")
        || utf16_eq_ascii(class_buf, "Shell_SecondaryTrayWnd")
        || utf16_eq_ascii(class_buf, "SmoothShell")
        || utf16_eq_ascii(class_buf, "WindowsSoul")
}

#[cfg(any(windows, test))]
struct ForegroundCache {
    state: Mutex<(isize, bool, u64)>,
}

#[cfg(any(windows, test))]
impl ForegroundCache {
    const fn new() -> Self {
        Self {
            state: Mutex::new((0, false, 0)),
        }
    }

    fn check<F>(&self, raw_hwnd: isize, now_ms: u64, ttl_ms: u64, check_fn: F) -> bool
    where
        F: FnOnce() -> bool,
    {
        if raw_hwnd == 0 {
            let mut guard = crate::lock_or_recover(&self.state, "capture::FOREGROUND_CACHE");
            *guard = (0, false, 0);
            return false;
        }
        {
            let guard = crate::lock_or_recover(&self.state, "capture::FOREGROUND_CACHE");
            let (last_hwnd, last_is_fortnite, last_check_ms) = *guard;
            if raw_hwnd == last_hwnd && now_ms.saturating_sub(last_check_ms) < ttl_ms {
                return last_is_fortnite;
            }
        }
        let is_fn = check_fn();
        let mut guard = crate::lock_or_recover(&self.state, "capture::FOREGROUND_CACHE");
        *guard = (raw_hwnd, is_fn, now_ms);
        is_fn
    }
}

#[cfg(windows)]
static FOREGROUND_CACHE: ForegroundCache = ForegroundCache::new();

#[cfg(windows)]
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
pub fn is_fortnite_foreground_cached() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        let raw = fg.0 as isize;
        FOREGROUND_CACHE.check(raw, now_ms(), FOREGROUND_CACHE_TTL_MS, || {
            is_fortnite_hwnd(fg)
        })
    }
}

#[cfg(not(windows))]
pub fn is_fortnite_foreground_cached() -> bool {
    false
}

/// Fast Win32 check (zero OpenProcess handles — 100% EasyAntiCheat-friendly)
/// verifying whether `hwnd` is the live Unreal Engine Fortnite client window.
#[cfg(windows)]
pub fn is_fortnite_hwnd(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return false;
        }

        let mut class_buf = [0u16; 64];
        let class_len = (GetClassNameW(hwnd, &mut class_buf) as usize).min(class_buf.len());
        if class_len == 0 {
            return false;
        }

        let mut title_buf = [0u16; 64];
        let title_len = (GetWindowTextW(hwnd, &mut title_buf) as usize).min(title_buf.len());
        if title_len == 0 {
            return false;
        }

        is_fortnite_class_and_title_utf16(&class_buf[..class_len], &title_buf[..title_len])
    }
}

#[cfg(windows)]
struct VisibilityScanCtx {
    self_pid: u32,
    fortnite_found: bool,
    fortnite_rect: Option<RECT>,
    occluders_above: Vec<RECT>,
}

#[cfg(test)]
fn is_ignored_occluder_class(cname: &str) -> bool {
    matches!(
        cname,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "SmoothShell"
            | "WindowsSoul"
    )
}

#[cfg(windows)]
unsafe extern "system" fn visibility_enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut VisibilityScanCtx);
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() || is_window_cloaked(hwnd) {
        return BOOL(1);
    }

    let mut rect = RECT::default();
    if GetWindowRect(hwnd, &mut rect).is_err() {
        return BOOL(1);
    }
    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if w < 120 || h < 80 {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == ctx.self_pid {
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TRANSPARENT.0) != 0 {
            return BOOL(1);
        }
        // Ignore our compact HUD, Mini, Bar, Toast, Buddy, and click-through Radar overlays;
        // ONLY treat non-click-through Command Deck (large workspace >= 680x480) as an occluder!
        if w >= 680 && h >= 480 {
            ctx.occluders_above.push(rect);
        }
        return BOOL(1);
    }

    let mut class_buf = [0u16; 64];
    let class_len = (GetClassNameW(hwnd, &mut class_buf) as usize).min(class_buf.len());
    let mut title_buf = [0u16; 64];
    let title_len = (GetWindowTextW(hwnd, &mut title_buf) as usize).min(title_buf.len());

    if pid != 0 && is_fortnite_class_and_title_utf16(&class_buf[..class_len], &title_buf[..title_len])
    {
        let mut game_rect = rect;
        let mut client = RECT::default();
        let mut pt = POINT { x: 0, y: 0 };
        if GetClientRect(hwnd, &mut client).is_ok()
            && (client.right - client.left) >= 640
            && (client.bottom - client.top) >= 480
            && ClientToScreen(hwnd, &mut pt).as_bool()
        {
            game_rect = RECT {
                left: pt.x,
                top: pt.y,
                right: pt.x + (client.right - client.left),
                bottom: pt.y + (client.bottom - client.top),
            };
        }
        ctx.fortnite_found = true;
        ctx.fortnite_rect = Some(game_rect);
        // Stop enumerating once we reach Fortnite in top-to-bottom Z-order;
        // anything below Fortnite cannot occlude it!
        return BOOL(0);
    }

    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if (ex_style & WS_EX_TRANSPARENT.0) != 0 {
        return BOOL(1);
    }

    if (ex_style & WS_EX_TOOLWINDOW.0) != 0 && (w < 480 || h < 320) {
        return BOOL(1);
    }

    // Ignore the desktop wallpaper/shell background host windows
    if class_len > 0 && is_ignored_occluder_class_utf16(&class_buf[..class_len]) {
        return BOOL(1);
    }

    ctx.occluders_above.push(rect);
    BOOL(1)
}

struct VisibilityCacheEntry {
    monitor_id: i64,
    fg_hwnd: isize,
    visibility: MonitorVisibility,
    fetched_at: Instant,
}

#[derive(Default)]
struct VisibilityCache {
    last_fg_hwnd: isize,
    entries: Vec<VisibilityCacheEntry>,
    generation: u64,
}

impl VisibilityCache {
    fn lookup(&mut self, monitor_id: i64, fg_hwnd: isize, now: Instant, ttl: Duration) -> Option<MonitorVisibility> {
        if self.last_fg_hwnd != fg_hwnd {
            self.entries.clear();
            self.last_fg_hwnd = fg_hwnd;
            self.generation = self.generation.wrapping_add(1);
            return None;
        }
        self.entries
            .iter()
            .find(|e| e.monitor_id == monitor_id)
            .and_then(|e| {
                if e.fg_hwnd == fg_hwnd && now.saturating_duration_since(e.fetched_at) < ttl {
                    Some(e.visibility)
                } else {
                    None
                }
            })
    }

    fn store(&mut self, monitor_id: i64, fg_hwnd: isize, visibility: MonitorVisibility, now: Instant) {
        if self.last_fg_hwnd != fg_hwnd {
            self.entries.clear();
            self.last_fg_hwnd = fg_hwnd;
        }
        if let Some(entry) = self.entries.iter_mut().find(|e| e.monitor_id == monitor_id) {
            entry.fg_hwnd = fg_hwnd;
            entry.visibility = visibility;
            entry.fetched_at = now;
        } else {
            self.entries.push(VisibilityCacheEntry {
                monitor_id,
                fg_hwnd,
                visibility,
                fetched_at: now,
            });
        }
    }

    fn invalidate(&mut self) {
        self.entries.clear();
        self.generation = self.generation.wrapping_add(1);
    }

    #[cfg(test)]
    fn get_or_scan<F>(
        &mut self,
        monitor_id: i64,
        fg_hwnd: isize,
        now: Instant,
        ttl: Duration,
        mut scan: F,
    ) -> MonitorVisibility
    where
        F: FnMut() -> MonitorVisibility,
    {
        if let Some(vis) = self.lookup(monitor_id, fg_hwnd, now, ttl) {
            return vis;
        }
        let vis = scan();
        self.store(monitor_id, fg_hwnd, vis, now);
        vis
    }
}

static VISIBILITY_CACHE: OnceLock<Mutex<VisibilityCache>> = OnceLock::new();

fn visibility_cache() -> &'static Mutex<VisibilityCache> {
    VISIBILITY_CACHE.get_or_init(|| Mutex::new(VisibilityCache::default()))
}

pub fn invalidate_visibility_cache() {
    if let Ok(mut cache) = visibility_cache().lock() {
        cache.invalidate();
    }
}

fn current_foreground_hwnd_raw() -> isize {
    #[cfg(windows)]
    unsafe {
        GetForegroundWindow().0 as isize
    }
    #[cfg(not(windows))]
    {
        0
    }
}

fn check_fortnite_visibility_on_monitor_uncached(mon: &MonitorInfo) -> MonitorVisibility {
    #[cfg(windows)]
    {
        let mut ctx = VisibilityScanCtx {
            self_pid: std::process::id(),
            fortnite_found: false,
            fortnite_rect: None,
            occluders_above: Vec::with_capacity(12),
        };
        unsafe {
            let _ = EnumWindows(
                Some(visibility_enum_proc),
                LPARAM(&mut ctx as *mut VisibilityScanCtx as isize),
            );
        }

        let Some(fn_rect) = ctx.fortnite_rect else {
            return MonitorVisibility {
                fortnite_found: false,
                fortnite_on_monitor: false,
                center_visible: false,
                hud_visible: false,
                fortnite_rect: None,
            };
        };

        let mon_rect = RECT {
            left: mon.x,
            top: mon.y,
            right: mon.x + mon.width,
            bottom: mon.y + mon.height,
        };
        let fn_area = rect_area(&fn_rect).max(1);
        let fn_overlap = rect_intersection_area(&fn_rect, &mon_rect);
        let ix0 = fn_rect.left.max(mon_rect.left);
        let iy0 = fn_rect.top.max(mon_rect.top);
        let ix1 = fn_rect.right.min(mon_rect.right);
        let iy1 = fn_rect.bottom.min(mon_rect.bottom);
        let iw = ix1 - ix0;
        let ih = iy1 - iy0;

        // Require majority of Fortnite's window (>= 50% of fn_area) and at least 640x480 visible on `mon`
        // so windowed 1920x1080 or centered 2560x1440 on a 49" 5120x1440 display is always recognized!
        if (fn_overlap as f64) < (fn_area as f64) * 0.50 || iw < 640 || ih < 480 {
            return MonitorVisibility {
                fortnite_found: true,
                fortnite_on_monitor: false,
                center_visible: false,
                hud_visible: false,
                fortnite_rect: None,
            };
        }

        let fn_local = SafeRect {
            x: ix0 - mon.x,
            y: iy0 - mon.y,
            w: iw,
            h: ih,
        };
        let (_game, safe, hud_rect, _is_game_ultrawide) =
            compute_game_crop_regions(mon.width, mon.height, Some(fn_local));

        let sx0 = mon.x + safe.x;
        let sy0 = mon.y + safe.y;

        let center_zone = RECT {
            left: sx0 + ((safe.w as f64) * 0.22).round() as i32,
            top: sy0 + ((safe.h as f64) * 0.18).round() as i32,
            right: sx0 + ((safe.w as f64) * 0.78).round() as i32,
            bottom: sy0 + ((safe.h as f64) * 0.82).round() as i32,
        };
        let hud_zone = RECT {
            left: mon.x + hud_rect.x,
            top: mon.y + hud_rect.y,
            right: (mon.x + hud_rect.x + hud_rect.w).min(mon.x + mon.width),
            bottom: (mon.y + hud_rect.y + hud_rect.h).min(mon.y + mon.height),
        };

        let center_area = rect_area(&center_zone).max(1) as f64;
        let hud_area = rect_area(&hud_zone).max(1) as f64;

        let mut center_occ = 0.0f64;
        let mut hud_occ = 0.0f64;
        for occ in &ctx.occluders_above {
            let co = rect_intersection_area(occ, &center_zone) as f64;
            let ho = rect_intersection_area(occ, &hud_zone) as f64;
            center_occ += co;
            if ho > hud_occ {
                hud_occ = ho;
            }
        }

        MonitorVisibility {
            fortnite_found: true,
            fortnite_on_monitor: true,
            center_visible: (center_occ / center_area) < 0.25,
            hud_visible: (hud_occ / hud_area) < 0.18,
            fortnite_rect: Some(fn_local),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = mon;
        MonitorVisibility {
            fortnite_found: true,
            fortnite_on_monitor: true,
            center_visible: true,
            hud_visible: true,
            fortnite_rect: None,
        }
    }
}

/// Checks whether Fortnite is visible on `mon` (supports dual-monitor unfocused play)
/// and whether non-overlay windows (e.g. Command Deck, browser, Discord) cover its Center or HUD zones.
/// Cached for 250ms per monitor and invalidated immediately when the foreground HWND changes.
pub fn check_fortnite_visibility_on_monitor(mon: &MonitorInfo) -> MonitorVisibility {
    let fg_hwnd = current_foreground_hwnd_raw();
    let now = Instant::now();
    let gen_before = if let Ok(mut cache) = visibility_cache().lock() {
        if let Some(vis) = cache.lookup(mon.id, fg_hwnd, now, VISIBILITY_CACHE_TTL) {
            return vis;
        }
        Some(cache.generation)
    } else {
        None
    };

    let vis = check_fortnite_visibility_on_monitor_uncached(mon);
    let fetched_at = Instant::now();
    if let (Some(gen_before), Ok(mut cache)) = (gen_before, visibility_cache().lock()) {
        if cache.generation == gen_before {
            cache.store(mon.id, fg_hwnd, vis, fetched_at);
        }
    }
    vis
}

/// Fresh visibility scan bypassing the 250ms cache (used by debug & Vision Inspector snapshots).
pub fn check_fortnite_visibility_on_monitor_fresh(mon: &MonitorInfo) -> MonitorVisibility {
    let fg_hwnd = current_foreground_hwnd_raw();
    let vis = check_fortnite_visibility_on_monitor_uncached(mon);
    let fetched_at = Instant::now();
    if let Ok(mut cache) = visibility_cache().lock() {
        cache.store(mon.id, fg_hwnd, vis, fetched_at);
    }
    vis
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centered_2560x1440_on_49in_5120x1440_anchors_hud_to_fortnite_window() {
        let fn_centered = SafeRect {
            x: 1280,
            y: 0,
            w: 2560,
            h: 1440,
        };
        let (game, safe, hud, is_uw) =
            compute_game_crop_regions(5120, 1440, Some(fn_centered));
        assert_eq!(game, fn_centered);
        assert!(!is_uw, "2560x1440 window on 5120x1440 monitor is 16:9, not ultrawide");
        assert_eq!(safe.x, 1280);
        assert_eq!(safe.w, 2560);
        assert_eq!(hud.x, 1280, "HUD crop must start at Fortnite's left edge (1280), never 0");
        assert_eq!(hud.w, 1024);

        // Fullscreen 5120x1440 still preserves ultrawide left-edge HUD expansion
        let fn_full = SafeRect {
            x: 0,
            y: 0,
            w: 5120,
            h: 1440,
        };
        let (_g2, safe2, hud2, is_uw2) = compute_game_crop_regions(5120, 1440, Some(fn_full));
        assert!(is_uw2);
        assert_eq!(safe2.x, 1280);
        assert_eq!(hud2.x, 0);
        assert_eq!(hud2.w, 1280 + ((2560.0f64 * 0.36).ceil() as i32));
    }

    #[test]
    fn bgra_direct_grid_sampling_and_subrect_conversion_match_rgba_luma() {
        let w = 64usize;
        let h = 48usize;
        let mut bgra = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let off = (y * w + x) * 4;
                let r = ((x * 3 + y) & 0xFF) as u8;
                let g = ((x + y * 5) & 0xFF) as u8;
                let b = ((x * 7 + y * 2) & 0xFF) as u8;
                bgra[off] = b;
                bgra[off + 1] = g;
                bgra[off + 2] = r;
                bgra[off + 3] = 255;
            }
        }
        let sub = SafeRect {
            x: 8,
            y: 6,
            w: 40,
            h: 30,
        };
        let mut grid_direct = [0u8; 16 * 9];
        sample_grid_bgra_subrect(
            &bgra,
            w,
            h,
            sub,
            0.14,
            0.72,
            0.10,
            0.80,
            16,
            9,
            &mut grid_direct,
        );

        let mut sub_rgba = Vec::new();
        assert!(convert_bgra_subrect_to_rgba(&bgra, w, h, sub, &mut sub_rgba));
        assert_eq!(sub_rgba.len(), 40 * 30 * 4);

        // Verify converted RGBA pixel (0, 0) equals original BGRA pixel (8, 6)
        let orig_off = (6 * w + 8) * 4;
        assert_eq!(sub_rgba[0], bgra[orig_off + 2]); // R
        assert_eq!(sub_rgba[1], bgra[orig_off + 1]); // G
        assert_eq!(sub_rgba[2], bgra[orig_off]); // B
        assert_eq!(sub_rgba[3], 255);

        // Compute RGBA reference luma grid over sub_rgba and confirm 100% identical bytes
        let sw = 40usize;
        let sh = 30usize;
        let x_start = ((sw as f32) * 0.14) as usize;
        let x_span = (((sw as f32) * 0.72) as usize).max(1);
        let y_start = ((sh as f32) * 0.10) as usize;
        let y_span = (((sh as f32) * 0.80) as usize).max(1);
        let mut idx = 0usize;
        for gy in 0..9 {
            let py = (y_start + ((gy * 2 + 1) * y_span) / 18).min(sh - 1);
            for gx in 0..16 {
                let px = (x_start + ((gx * 2 + 1) * x_span) / 32).min(sw - 1);
                let off = (py * sw + px) * 4;
                let luma = (77u32 * sub_rgba[off] as u32
                    + 150u32 * sub_rgba[off + 1] as u32
                    + 29u32 * sub_rgba[off + 2] as u32)
                    >> 8;
                assert_eq!(grid_direct[idx], luma as u8);
                idx += 1;
            }
        }
    }

    #[test]
    fn ignored_occluder_classes_include_windows_soul_and_smooth_shell() {
        assert!(is_ignored_occluder_class("WindowsSoul"));
        assert!(is_ignored_occluder_class("SmoothShell"));
        assert!(is_ignored_occluder_class("Shell_TrayWnd"));
        assert!(!is_ignored_occluder_class("Chrome_WidgetWin_1"));
    }

    #[test]
    fn cached_capture_slot_invalidates_on_bitblt_failure_and_recreates_next_tick() {
        use std::cell::Cell;
        use std::rc::Rc;

        struct FakeCapture {
            id: usize,
            w: i32,
            h: i32,
            drops: Rc<Cell<usize>>,
        }
        impl Drop for FakeCapture {
            fn drop(&mut self) {
                self.drops.set(self.drops.get() + 1);
            }
        }

        let drops = Rc::new(Cell::new(0usize));
        let mut slot: Option<FakeCapture> = None;
        let mut creates = 0usize;

        // Tick 1: creates cache #1 and succeeds
        let res1 = with_cached_capture_slot(
            &mut slot,
            |c| c.w != 1920 || c.h != 1080,
            || {
                creates += 1;
                Some(FakeCapture {
                    id: creates,
                    w: 1920,
                    h: 1080,
                    drops: Rc::clone(&drops),
                })
            },
            |_| true,
            |c| c.id,
        );
        assert_eq!(res1, Some(1));
        assert_eq!(creates, 1);
        assert_eq!(drops.get(), 0);

        // Tick 2: matching dimensions reuse cache #1 without recreating
        let res2 = with_cached_capture_slot(
            &mut slot,
            |c| c.w != 1920 || c.h != 1080,
            || {
                creates += 1;
                Some(FakeCapture {
                    id: creates,
                    w: 1920,
                    h: 1080,
                    drops: Rc::clone(&drops),
                })
            },
            |_| true,
            |c| c.id,
        );
        assert_eq!(res2, Some(1));
        assert_eq!(creates, 1);

        // Tick 3: BitBlt fails -> returns None, drops stale cache #1, no same-tick retry
        let res3 = with_cached_capture_slot(
            &mut slot,
            |c| c.w != 1920 || c.h != 1080,
            || {
                creates += 1;
                Some(FakeCapture {
                    id: creates,
                    w: 1920,
                    h: 1080,
                    drops: Rc::clone(&drops),
                })
            },
            |_| false,
            |c| c.id,
        );
        assert_eq!(res3, None);
        assert!(slot.is_none(), "GDI_CACHE must be cleared on BitBlt failure");
        assert_eq!(creates, 1, "must not spin/retry recreation within the failed tick");
        assert_eq!(drops.get(), 1, "stale CachedGdiCapture must be dropped");

        // Tick 4: next tick recreates cache #2 once and succeeds
        let res4 = with_cached_capture_slot(
            &mut slot,
            |c| c.w != 1920 || c.h != 1080,
            || {
                creates += 1;
                Some(FakeCapture {
                    id: creates,
                    w: 1920,
                    h: 1080,
                    drops: Rc::clone(&drops),
                })
            },
            |_| true,
            |c| c.id,
        );
        assert_eq!(res4, Some(2));
        assert_eq!(creates, 2);
        assert!(slot.is_some());
    }

    fn make_test_monitor(id: i64, width: i32, height: i32) -> MonitorInfo {
        MonitorInfo {
            index: 0,
            id,
            label: format!("Display 1 ({width}x{height}) · Primary"),
            primary: true,
            x: 0,
            y: 0,
            width,
            height,
            work_x: 0,
            work_y: 0,
            work_width: width,
            work_height: height - 40,
            scale_factor: 1.0,
        }
    }

    fn to_utf16(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn monitor_cache_hits_within_ttl_and_refreshes_on_expiry_or_invalidation() {
        let mut cache = MonitorCache::default();
        let t0 = Instant::now();
        let mut calls = 0usize;

        let m1 = cache.get_or_refresh(t0, MONITOR_CACHE_TTL, || {
            calls += 1;
            vec![make_test_monitor(101, 1920, 1080)]
        });
        assert_eq!(calls, 1);
        assert_eq!(m1[0].id, 101);

        // Within 2000ms TTL -> cache hit, no re-enumeration
        let m2 = cache.get_or_refresh(t0 + Duration::from_millis(1999), MONITOR_CACHE_TTL, || {
            calls += 1;
            vec![make_test_monitor(202, 2560, 1440)]
        });
        assert_eq!(calls, 1);
        assert_eq!(m2[0].id, 101);

        // At/past 2000ms TTL -> cache expired, re-enumerates
        let m3 = cache.get_or_refresh(t0 + Duration::from_millis(2000), MONITOR_CACHE_TTL, || {
            calls += 1;
            vec![make_test_monitor(202, 2560, 1440)]
        });
        assert_eq!(calls, 2);
        assert_eq!(m3[0].id, 202);

        // Explicit invalidation forces immediate refresh inside TTL
        cache.invalidate();
        let m4 = cache.get_or_refresh(t0 + Duration::from_millis(2050), MONITOR_CACHE_TTL, || {
            calls += 1;
            vec![make_test_monitor(303, 3840, 2160)]
        });
        assert_eq!(calls, 3);
        assert_eq!(m4[0].id, 303);
    }

    #[test]
    fn visibility_cache_hits_within_ttl_and_invalidates_on_fg_hwnd_change_or_explicit_invalidation() {
        let mut cache = VisibilityCache::default();
        let t0 = Instant::now();
        let mut scans = 0usize;

        let visible = MonitorVisibility {
            fortnite_found: true,
            fortnite_on_monitor: true,
            center_visible: true,
            hud_visible: true,
            fortnite_rect: None,
        };
        let covered = MonitorVisibility {
            fortnite_found: true,
            fortnite_on_monitor: true,
            center_visible: false,
            hud_visible: false,
            fortnite_rect: None,
        };

        let v1 = cache.get_or_scan(1, 1001, t0, VISIBILITY_CACHE_TTL, || {
            scans += 1;
            visible
        });
        assert_eq!(scans, 1);
        assert!(v1.center_visible);

        // Same foreground HWND within 250ms -> cache hit
        let v2 = cache.get_or_scan(1, 1001, t0 + Duration::from_millis(200), VISIBILITY_CACHE_TTL, || {
            scans += 1;
            covered
        });
        assert_eq!(scans, 1);
        assert!(v2.center_visible);

        // Foreground HWND changes inside TTL -> immediate invalidation & rescan
        let v3 = cache.get_or_scan(1, 2002, t0 + Duration::from_millis(210), VISIBILITY_CACHE_TTL, || {
            scans += 1;
            covered
        });
        assert_eq!(scans, 2);
        assert!(!v3.center_visible);

        // Explicit invalidation inside TTL -> immediate rescan
        cache.invalidate();
        let v4 = cache.get_or_scan(1, 2002, t0 + Duration::from_millis(220), VISIBILITY_CACHE_TTL, || {
            scans += 1;
            visible
        });
        assert_eq!(scans, 3);
        assert!(v4.center_visible);

        // Expiry after 250ms -> rescan
        let v5 = cache.get_or_scan(1, 2002, t0 + Duration::from_millis(470), VISIBILITY_CACHE_TTL, || {
            scans += 1;
            covered
        });
        assert_eq!(scans, 4);
        assert!(!v5.center_visible);
    }

    #[test]
    fn foreground_cache_hits_within_ttl_and_invalidates_on_hwnd_change() {
        let cache = ForegroundCache::new();
        let mut checks = 0usize;

        assert!(cache.check(42, 1000, FOREGROUND_CACHE_TTL_MS, || {
            checks += 1;
            true
        }));
        assert_eq!(checks, 1);

        // Same HWND within 500ms -> cached
        assert!(cache.check(42, 1499, FOREGROUND_CACHE_TTL_MS, || {
            checks += 1;
            false
        }));
        assert_eq!(checks, 1);

        // Different HWND -> immediate re-check
        assert!(!cache.check(99, 1500, FOREGROUND_CACHE_TTL_MS, || {
            checks += 1;
            false
        }));
        assert_eq!(checks, 2);

        // Null HWND -> false immediately without calling check_fn
        assert!(!cache.check(0, 1510, FOREGROUND_CACHE_TTL_MS, || {
            checks += 1;
            true
        }));
        assert_eq!(checks, 2);

        // Same HWND after TTL expiry -> re-check
        assert!(cache.check(42, 2100, FOREGROUND_CACHE_TTL_MS, || {
            checks += 1;
            true
        }));
        assert_eq!(checks, 3);
    }

    #[test]
    fn foreground_cache_avoids_torn_reads_across_threads_and_recovers_from_poison() {
        use std::sync::Arc;

        let cache = Arc::new(ForegroundCache::new());
        let mut handles = Vec::new();
        for t in 0..4usize {
            let cache_cl = Arc::clone(&cache);
            handles.push(std::thread::spawn(move || {
                // Even threads check Fortnite HWND 100 (true); odd threads check non-Fortnite HWND 200 (false).
                // With an atomic tuple under Mutex, HWND 100 must NEVER observe `false` and HWND 200 must NEVER observe `true`.
                let (hwnd, expected) = if t % 2 == 0 { (100isize, true) } else { (200isize, false) };
                for i in 0..200u64 {
                    let got = cache_cl.check(hwnd, 1000 + i, FOREGROUND_CACHE_TTL_MS, || expected);
                    assert_eq!(
                        got, expected,
                        "torn read detected for hwnd {hwnd}: expected {expected}, got {got}"
                    );
                }
            }));
        }
        for h in handles {
            h.join().expect("thread should not panic");
        }

        // Poison the internal mutex and verify lock_or_recover keeps working
        let cache_poison = Arc::clone(&cache);
        let _ = std::thread::spawn(move || {
            let _g = cache_poison.state.lock().unwrap();
            panic!("intentional poison");
        })
        .join();
        assert!(cache.state.is_poisoned());
        assert!(cache.check(300, 5000, FOREGROUND_CACHE_TTL_MS, || true));
    }

    #[test]
    fn utf16_stack_matching_fortnite_and_ignored_occluders() {
        assert!(is_fortnite_class_and_title_utf16(
            &to_utf16("UnrealWindow"),
            &to_utf16("Fortnite  ")
        ));
        assert!(is_fortnite_class_and_title_utf16(
            &to_utf16("unrealwindow"),
            &to_utf16("  FORTNITE (DX12)")
        ));
        assert!(is_fortnite_class_and_title_utf16(
            &to_utf16("SomeOtherClass"),
            &to_utf16(" Fortnite ")
        ));
        assert!(!is_fortnite_class_and_title_utf16(
            &to_utf16("Chrome_WidgetWin_1"),
            &to_utf16("Fortnite Wiki - Google Chrome")
        ));
        assert!(!is_fortnite_class_and_title_utf16(&[], &to_utf16("Fortnite")));
        assert!(!is_fortnite_class_and_title_utf16(
            &to_utf16("UnrealWindow"),
            &[]
        ));

        for cls in [
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
            "SmoothShell",
            "WindowsSoul",
        ] {
            assert!(
                is_ignored_occluder_class_utf16(&to_utf16(cls)),
                "expected {cls} to be ignored"
            );
        }
        assert!(!is_ignored_occluder_class_utf16(&to_utf16("Chrome_WidgetWin_1")));
    }

    #[test]
    fn simulated_100_tick_loop_enumerates_once_per_ttl_window() {
        let mut mon_cache = MonitorCache::default();
        let mut vis_cache = VisibilityCache::default();
        let t0 = Instant::now();
        let mut mon_enums = 0usize;
        let mut vis_enums = 0usize;

        let vis_result = MonitorVisibility {
            fortnite_found: true,
            fortnite_on_monitor: true,
            center_visible: true,
            hud_visible: true,
            fortnite_rect: None,
        };

        // 100 ticks within a single 200ms window (< 250ms visibility TTL and < 2000ms monitor TTL)
        for tick in 0..100u64 {
            let now = t0 + Duration::from_millis(tick * 2);
            let mons = mon_cache.get_or_refresh(now, MONITOR_CACHE_TTL, || {
                mon_enums += 1;
                vec![make_test_monitor(1, 1920, 1080)]
            });
            let _ = vis_cache.get_or_scan(mons[0].id, 777, now, VISIBILITY_CACHE_TTL, || {
                vis_enums += 1;
                vis_result
            });
        }

        assert_eq!(
            mon_enums, 1,
            "monitor enumeration must run at most once inside a TTL window"
        );
        assert_eq!(
            vis_enums, 1,
            "visibility enumeration must run at most once inside a TTL window"
        );
    }

    #[test]
    fn isolate_hud_text_rgba_matches_typescript_glare_formula() {
        let sample: [u8; 24] = [
            220, 180, 110, 255, // tan sand -> 0
            240, 110, 30, 255,  // orange wall -> 0
            250, 250, 250, 255, // white HUD text -> 255
            60, 235, 80, 255,   // neon green RB text -> 255
            120, 175, 130, 255, // mid-tone green -> 139
            130, 165, 145, 255, // muted olive green -> 11
        ];
        let iso = isolate_hud_text_rgba(&sample);
        let vals: Vec<u8> = (0..6).map(|p| iso[p * 4]).collect();
        assert_eq!(vals, vec![0, 0, 255, 255, 139, 11]);
    }

    #[test]
    fn get_modal_safe_rect_centers_16_9_across_16_10_4_3_16_9_and_ultrawide() {
        assert_eq!(
            get_modal_safe_rect(1920, 1200),
            SafeRect { x: 0, y: 60, w: 1920, h: 1080 }
        );
        assert_eq!(
            get_modal_safe_rect(2560, 1600),
            SafeRect { x: 0, y: 80, w: 2560, h: 1440 }
        );
        assert_eq!(
            get_modal_safe_rect(1600, 1200),
            SafeRect { x: 0, y: 150, w: 1600, h: 900 }
        );
        assert_eq!(
            get_modal_safe_rect(1920, 1080),
            SafeRect { x: 0, y: 0, w: 1920, h: 1080 }
        );
        assert_eq!(
            get_modal_safe_rect(3440, 1440),
            SafeRect { x: 440, y: 0, w: 2560, h: 1440 }
        );
    }
}
