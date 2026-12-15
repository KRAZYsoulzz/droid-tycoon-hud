use serde::Serialize;

#[cfg(windows)]
use windows::Win32::Foundation::{BOOL, LPARAM, RECT};
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, EnumDisplayMonitors,
    GetDC, GetMonitorInfoW, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, SRCCOPY,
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
        });
    }
    BOOL(1)
}

pub fn list_monitors() -> Vec<MonitorInfo> {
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
    }]
}

pub fn resolve_monitor(monitor_index: i32) -> MonitorInfo {
    let mons = list_monitors();
    if monitor_index >= 0 && (monitor_index as usize) < mons.len() {
        return mons[monitor_index as usize].clone();
    }
    mons.iter()
        .find(|m| m.primary)
        .cloned()
        .unwrap_or_else(|| mons[0].clone())
}

#[derive(Debug, Clone, Copy)]
pub struct SafeRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Computes the centered 16:9 safe modal viewport inside any monitor (handles 16:9, 16:10, 21:9, 32:9).
pub fn get_modal_safe_rect(w: i32, h: i32) -> SafeRect {
    let aspect = (w as f64) / (h.max(1) as f64);
    if aspect > 1.85 {
        let safe_w = ((h as f64) * (16.0 / 9.0)).round() as i32;
        let x0 = ((w - safe_w) / 2).max(0);
        return SafeRect {
            x: x0,
            y: 0,
            w: w.min(safe_w),
            h,
        };
    }
    SafeRect { x: 0, y: 0, w, h }
}

/// Fast native Win32 GDI BitBlt capture writing top-down RGBA bytes into a reusable buffer.
#[cfg(windows)]
pub fn capture_rect_rgba_into(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    rgba: &mut Vec<u8>,
) -> bool {
    if width <= 0 || height <= 0 {
        return false;
    }
    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return false;
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_invalid() {
            let _ = ReleaseDC(None, screen_dc);
            return false;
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
                let _ = ReleaseDC(None, screen_dc);
                return false;
            }
        };
        let old = SelectObject(mem_dc, hbm);
        let blt_ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY).is_ok();
        let byte_len = (width as usize) * (height as usize) * 4;
        if blt_ok {
            let src = std::slice::from_raw_parts(bits as *const u8, byte_len);
            rgba.resize(byte_len, 0);
            // Convert BGRA -> RGBA in a tight linear loop
            for (s, d) in src.chunks_exact(4).zip(rgba.chunks_exact_mut(4)) {
                d[0] = s[2];
                d[1] = s[1];
                d[2] = s[0];
                d[3] = 255;
            }
        }
        let _ = SelectObject(mem_dc, old);
        let _ = DeleteObject(hbm);
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);
        blt_ok
    }
}

#[cfg(not(windows))]
pub fn capture_rect_rgba_into(
    _x: i32,
    _y: i32,
    _width: i32,
    _height: i32,
    _rgba: &mut Vec<u8>,
) -> bool {
    false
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

/// Smooth white + neon-green HUD text isolator matching textFirstParser.ts `isolateHudTextRgba`.
/// Turns low-contrast tan sand / orange walls to black while preserving crisp white and green HUD digits.
pub fn isolate_hud_text_rgba(rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; rgba.len()];
    let clamp01 = |x: f32| x.clamp(0.0, 1.0);
    for (s, d) in rgba.chunks_exact(4).zip(out.chunks_exact_mut(4)) {
        let r = s[0] as f32;
        let g = s[1] as f32;
        let b = s[2] as f32;
        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);

        let w_lum = clamp01((min_c - 172.0) / 50.0);
        let w_sat = clamp01((65.0 - (max_c - min_c)) / 38.0);
        let white_score = w_lum * w_sat;

        let g_dom = clamp01(((g - r.max(b)) - 22.0) / 48.0);
        let g_lum = clamp01((g - 132.0) / 56.0);
        let green_score = g_dom * g_lum;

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
