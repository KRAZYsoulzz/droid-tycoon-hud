use crate::capture::{list_monitors, resolve_monitor, MonitorInfo};
use crate::storage::{append_diag_log, bounds_file, patch_bounds, read_json_file};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(windows)]
use windows::Win32::Foundation::{COLORREF, HWND, RECT};
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongW, GetWindowRect, SetLayeredWindowAttributes, SetWindowDisplayAffinity,
    SetWindowLongW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST, LWA_ALPHA,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TRANSPARENT,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HudMode {
    Hud,
    Mini,
    Bar,
    Deck,
}

impl HudMode {
    pub fn from_str(s: &str) -> Self {
        match s {
            "deck" => HudMode::Deck,
            "mini" => HudMode::Mini,
            "bar" => HudMode::Bar,
            _ => HudMode::Hud,
        }
    }
}

pub struct WindowManagerState {
    pub mode: HudMode,
    pub click_through: bool,
    pub last_hud_pos: Option<(i32, i32)>,
    pub last_toast_height: i32,
    pub pending_toast_payload: Option<Value>,
    pub toast_ready: bool,
}

impl Default for WindowManagerState {
    fn default() -> Self {
        Self {
            mode: HudMode::Hud,
            click_through: false,
            last_hud_pos: None,
            last_toast_height: 140,
            pending_toast_payload: None,
            toast_ready: false,
        }
    }
}

#[cfg(windows)]
fn get_hwnd(win: &WebviewWindow) -> Option<HWND> {
    win.hwnd().ok().map(|h| HWND(h.0 as *mut std::ffi::c_void))
}

#[cfg(windows)]
pub fn apply_rounded_corners(win: &WebviewWindow, clear: bool, radius_px: i32) -> bool {
    let Some(hwnd) = get_hwnd(win) else {
        return false;
    };
    unsafe {
        if clear {
            let _ = SetWindowRgn(hwnd, None, false);
            return true;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return false;
        }
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w <= 0 || h <= 0 {
            return false;
        }
        let scale = win.scale_factor().unwrap_or(1.0);
        let d = ((radius_px as f64) * 2.0 * scale).round().max(2.0) as i32;
        let rgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, d, d);
        if rgn.is_invalid() {
            return false;
        }
        SetWindowRgn(hwnd, rgn, true) != 0
    }
}

#[cfg(not(windows))]
pub fn apply_rounded_corners(_win: &WebviewWindow, _clear: bool, _radius_px: i32) -> bool {
    true
}

#[cfg(windows)]
pub fn set_window_opacity(win: &WebviewWindow, opacity: f64) -> f64 {
    let clamped = opacity.clamp(0.35, 1.0);
    if let Some(hwnd) = get_hwnd(win) {
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let _ = SetWindowLongW(hwnd, GWL_EXSTYLE, ex | (WS_EX_LAYERED.0 as i32));
            let alpha = (clamped * 255.0).round() as u8;
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA);
        }
    }
    clamped
}

#[cfg(windows)]
pub fn set_window_click_through(win: &WebviewWindow, enabled: bool) {
    let _ = win.set_ignore_cursor_events(enabled);
    if let Some(hwnd) = get_hwnd(win) {
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let next = if enabled {
                ex | (WS_EX_TRANSPARENT.0 as i32) | (WS_EX_LAYERED.0 as i32)
            } else {
                ex & !(WS_EX_TRANSPARENT.0 as i32)
            };
            let _ = SetWindowLongW(hwnd, GWL_EXSTYLE, next);
        }
    }
}

#[cfg(windows)]
pub fn set_window_capture_protection(win: &WebviewWindow, enabled: bool) -> bool {
    let Some(hwnd) = get_hwnd(win) else {
        return false;
    };
    unsafe {
        let affinity = if enabled {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };
        SetWindowDisplayAffinity(hwnd, affinity).is_ok()
    }
}

#[cfg(windows)]
pub fn set_window_topmost(win: &WebviewWindow, enabled: bool) {
    let _ = win.set_always_on_top(enabled);
    if let Some(hwnd) = get_hwnd(win) {
        unsafe {
            let insert_after = if enabled { HWND_TOPMOST } else { HWND_NOTOPMOST };
            let _ = SetWindowPos(
                hwnd,
                insert_after,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(windows)]
pub fn make_toast_non_activating(win: &WebviewWindow) {
    if let Some(hwnd) = get_hwnd(win) {
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let _ = SetWindowLongW(
                hwnd,
                GWL_EXSTYLE,
                ex | (WS_EX_NOACTIVATE.0 as i32)
                    | (WS_EX_TRANSPARENT.0 as i32)
                    | (WS_EX_LAYERED.0 as i32),
            );
        }
    }
}

fn find_monitor_for_point(x: i32, y: i32) -> MonitorInfo {
    let mons = list_monitors();
    for m in &mons {
        if x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height {
            return m.clone();
        }
    }
    mons.into_iter()
        .find(|m| m.primary)
        .unwrap_or_else(|| resolve_monitor(-1))
}

fn saved_i32(bounds: &Option<Value>, key: &str) -> Option<i32> {
    bounds.as_ref()?.get(key)?.as_f64().map(|v| v.round() as i32)
}

pub fn init_main_window(win: &WebviewWindow) {
    let saved = read_json_file(&bounds_file());
    let primary = resolve_monitor(-1);
    let raw_w = saved_i32(&saved, "hudWidth").filter(|&v| v >= 280).unwrap_or(412);
    let raw_h = saved_i32(&saved, "hudHeight").filter(|&v| v >= 360).unwrap_or(700);
    let scale = win.scale_factor().unwrap_or(1.0);
    let w_phys = ((raw_w as f64) * scale).round() as i32;
    let h_phys = ((raw_h as f64) * scale).round() as i32;

    let (x, y, w, h) = if let (Some(sx), Some(sy)) = (saved_i32(&saved, "x"), saved_i32(&saved, "y")) {
        let sx_p = ((sx as f64) * scale).round() as i32;
        let sy_p = ((sy as f64) * scale).round() as i32;
        let m = find_monitor_for_point(sx_p + 40, sy_p + 40);
        let cw = w_phys.min((m.work_width - 16).max(280));
        let ch = h_phys.min((m.work_height - 16).max(360));
        let cx = sx_p.clamp(m.work_x, (m.work_x + m.work_width - cw).max(m.work_x));
        let cy = sy_p.clamp(m.work_y, (m.work_y + m.work_height - ch).max(m.work_y));
        (cx, cy, cw, ch)
    } else {
        let cw = w_phys.min((primary.work_width - 16).max(280));
        let ch = h_phys.min((primary.work_height - 16).max(360));
        let cx = primary.work_x + (primary.work_width - cw - 20).max(16);
        let cy = primary.work_y + 24;
        (cx, cy, cw, ch)
    };

    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    set_window_topmost(win, true);
    let ok = apply_rounded_corners(win, false, 18);
    append_diag_log(
        "info",
        "window",
        "Initialized native Tauri HUD window",
        Some(&json!({ "x": x, "y": y, "w": w, "h": h, "rounded": ok })),
    );
    let _ = win.show();
    let _ = apply_rounded_corners(win, false, 18);
}

pub fn set_mode(app: &AppHandle, state: &Mutex<WindowManagerState>, mode_str: &str) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let next_mode = HudMode::from_str(mode_str);
    let saved = read_json_file(&bounds_file());
    let scale = win.scale_factor().unwrap_or(1.0);
    let cur_pos = win.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let mon = find_monitor_for_point(cur_pos.x + 20, cur_pos.y + 20);

    let mut st = state.lock().unwrap();
    let prev_mode = st.mode;
    st.mode = next_mode;

    if matches!(prev_mode, HudMode::Hud | HudMode::Mini) && matches!(next_mode, HudMode::Deck | HudMode::Bar) {
        st.last_hud_pos = Some((cur_pos.x, cur_pos.y));
    }

    let (x, y, w, h) = match next_mode {
        HudMode::Deck => {
            let dw = ((saved_i32(&saved, "deckWidth").unwrap_or(1220) as f64) * scale).round() as i32;
            let dh = ((saved_i32(&saved, "deckHeight").unwrap_or(780) as f64) * scale).round() as i32;
            let w = dw.min((mon.work_width - 24).max(800));
            let h = dh.min((mon.work_height - 24).max(540));
            let x = cur_pos.x.clamp(mon.work_x + 12, (mon.work_x + mon.work_width - w - 12).max(mon.work_x + 12));
            let y = cur_pos.y.clamp(mon.work_y + 12, (mon.work_y + mon.work_height - h - 12).max(mon.work_y + 12));
            if st.click_through {
                st.click_through = false;
                set_window_click_through(&win, false);
                let _ = app.emit("hud:click-through-changed", false);
            }
            (x, y, w, h)
        }
        HudMode::Bar => {
            let default_w = (mon.work_width - 32).max(640);
            let bw = saved_i32(&saved, "barWidth")
                .map(|v| ((v as f64) * scale).round() as i32)
                .unwrap_or(default_w);
            let bh = ((saved_i32(&saved, "barHeight").unwrap_or(68) as f64) * scale).round() as i32;
            let w = bw.clamp(600, (mon.work_width - 16).max(600));
            let h = bh.clamp(52, 140);
            let x = mon.work_x + (mon.work_width - w) / 2;
            let y = mon.work_y + 12;
            (x, y, w, h)
        }
        HudMode::Mini => {
            let mw = ((saved_i32(&saved, "miniWidth").unwrap_or(236) as f64) * scale).round() as i32;
            let mh = ((saved_i32(&saved, "miniHeight").unwrap_or(360) as f64) * scale).round() as i32;
            let base = st.last_hud_pos.unwrap_or((cur_pos.x, cur_pos.y));
            let m = find_monitor_for_point(base.0 + 20, base.1 + 20);
            let w = mw.clamp(200, (480.0 * scale).round() as i32);
            let h = mh.clamp(220, (m.work_height - 16).max(220));
            let x = base.0.clamp(m.work_x, (m.work_x + m.work_width - w).max(m.work_x));
            let y = base.1.clamp(m.work_y, (m.work_y + m.work_height - h).max(m.work_y));
            (x, y, w, h)
        }
        HudMode::Hud => {
            let hw = ((saved_i32(&saved, "hudWidth").unwrap_or(412) as f64) * scale).round() as i32;
            let hh = ((saved_i32(&saved, "hudHeight").unwrap_or(700) as f64) * scale).round() as i32;
            let base = st.last_hud_pos.unwrap_or((cur_pos.x, cur_pos.y));
            let m = find_monitor_for_point(base.0 + 20, base.1 + 20);
            let w = hw.clamp(280, (680.0 * scale).round() as i32);
            let h = hh.clamp(360, (m.work_height - 16).max(360));
            let x = base.0.clamp(m.work_x, (m.work_x + m.work_width - w).max(m.work_x));
            let y = base.1.clamp(m.work_y, (m.work_y + m.work_height - h).max(m.work_y));
            (x, y, w, h)
        }
    };
    drop(st);

    if next_mode == HudMode::Deck {
        apply_rounded_corners(&win, true, 18);
    }
    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    apply_rounded_corners(&win, false, 18);
}

pub fn resize_hud(
    app: &AppHandle,
    state: &Mutex<WindowManagerState>,
    width_dip: f64,
    height_dip: f64,
    finalize: bool,
) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
    let mode = state.lock().unwrap().mode;
    if mode == HudMode::Deck {
        return false;
    }
    let scale = win.scale_factor().unwrap_or(1.0);
    let cur_pos = win.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let mon = find_monitor_for_point(cur_pos.x + 20, cur_pos.y + 20);
    let (min_w, max_w, min_h, max_h) = match mode {
        HudMode::Bar => (600, (mon.work_width - 16).max(600), 52, 140),
        HudMode::Mini => (200, ((480.0 * scale) as i32).min(mon.work_width - 16), 220, (mon.work_height - 16).max(220)),
        _ => (280, ((680.0 * scale) as i32).min(mon.work_width - 16), 360, (mon.work_height - 16).max(360)),
    };
    let w = ((width_dip * scale).round() as i32).clamp(min_w, max_w.max(min_w));
    let h = ((height_dip * scale).round() as i32).clamp(min_h, max_h.max(min_h));
    let x = cur_pos.x.clamp(mon.work_x, (mon.work_x + mon.work_width - w).max(mon.work_x));
    let y = cur_pos.y.clamp(mon.work_y, (mon.work_y + mon.work_height - h).max(mon.work_y));

    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    if finalize {
        let dip_w = (w as f64 / scale).round() as i32;
        let dip_h = (h as f64 / scale).round() as i32;
        let dip_x = (x as f64 / scale).round() as i32;
        let dip_y = (y as f64 / scale).round() as i32;
        match mode {
            HudMode::Bar => patch_bounds(json!({ "barWidth": dip_w, "barHeight": dip_h, "x": dip_x, "y": dip_y })),
            HudMode::Mini => patch_bounds(json!({ "miniWidth": dip_w, "miniHeight": dip_h, "x": dip_x, "y": dip_y })),
            _ => patch_bounds(json!({ "hudWidth": dip_w, "hudHeight": dip_h, "x": dip_x, "y": dip_y })),
        }
        apply_rounded_corners(&win, false, 18);
    }
    true
}

fn compute_toast_bounds(app: &AppHandle, state: &Mutex<WindowManagerState>, monitor_index: i32, height_px: i32) -> (i32, i32, i32, i32) {
    let mon = resolve_monitor(monitor_index);
    let aspect = (mon.width as f64) / (mon.height.max(1) as f64);
    let safe_w = if aspect > 1.85 {
        ((mon.height as f64) * (16.0 / 9.0)).round() as i32
    } else {
        mon.width
    };
    let safe_h = mon.height;
    let safe_x = if aspect > 1.85 {
        mon.x + (mon.width - safe_w) / 2
    } else {
        mon.x
    };
    let safe_y = mon.y;
    let w = ((safe_w as f64) * 0.27).round().clamp(300.0, 420.0) as i32;
    let h = height_px.clamp(44, 360);
    let button_center_x = (safe_x as f64) + (safe_w as f64) * 0.71;
    let x = (button_center_x - (w as f64) / 2.0)
        .round()
        .clamp((mon.work_x + 8) as f64, (mon.work_x + mon.work_width - w - 8).max(mon.work_x + 8) as f64) as i32;
    let mut y = (safe_y + (((safe_h as f64) * 0.04).round() as i32).max(8)).max(mon.work_y + 8);

    // Clear Top Bar mode if it's on the same monitor
    let is_bar = state.lock().unwrap().mode == HudMode::Bar;
    if is_bar {
        if let Some(main_win) = app.get_webview_window("main") {
            if main_win.is_visible().unwrap_or(false) {
                if let (Ok(bp), Ok(bs)) = (main_win.outer_position(), main_win.outer_size()) {
                    let same = bp.x < mon.x + mon.width
                        && bp.x + (bs.width as i32) > mon.x
                        && bp.y < mon.y + mon.height
                        && bp.y + (bs.height as i32) > mon.y;
                    if same {
                        y = y.max(bp.y + (bs.height as i32) + 6);
                    }
                }
            }
        }
    }
    (x, y, w, h)
}

fn ensure_toast_window(app: &AppHandle, state: &Mutex<WindowManagerState>, monitor_index: i32) -> Option<WebviewWindow> {
    if let Some(existing) = app.get_webview_window("toast") {
        return Some(existing);
    }
    let last_h = state.lock().unwrap().last_toast_height;
    let (x, y, w, h) = compute_toast_bounds(app, state, monitor_index, last_h);
    let win = WebviewWindowBuilder::new(app, "toast", WebviewUrl::App("index.html?window=toast".into()))
        .title("")
        .decorations(false)
        .transparent(false)
        .always_on_top(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .shadow(false)
        .focused(false)
        .visible(false)
        .inner_size(w as f64, h as f64)
        .build()
        .ok()?;
    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    set_window_topmost(&win, true);
    make_toast_non_activating(&win);
    set_window_opacity(&win, 0.96);
    set_window_capture_protection(&win, true);
    apply_rounded_corners(&win, false, 16);
    Some(win)
}

pub fn show_card_toast(app: &AppHandle, state: &Mutex<WindowManagerState>, payload: Value, monitor_index: i32) -> bool {
    let h = {
        let mut st = state.lock().unwrap();
        st.pending_toast_payload = Some(payload.clone());
        st.last_toast_height
    };
    let Some(win) = ensure_toast_window(app, state, monitor_index) else {
        return false;
    };
    let (x, y, w, hh) = compute_toast_bounds(app, state, monitor_index, h);
    let cur_pos = win.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let cur_size = win.outer_size().unwrap_or(PhysicalSize::new(0, 0));
    let moved_or_resized = cur_pos.x != x || cur_pos.y != y || cur_size.width as i32 != w || cur_size.height as i32 != hh;
    if moved_or_resized {
        let _ = win.set_size(PhysicalSize::new(w as u32, hh as u32));
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    let _ = win.emit("toast:data", payload);
    let was_vis = win.is_visible().unwrap_or(false);
    if !was_vis {
        let _ = win.show();
        set_window_topmost(&win, true);
        make_toast_non_activating(&win);
        apply_rounded_corners(&win, false, 16);
    } else if moved_or_resized {
        apply_rounded_corners(&win, false, 16);
    }
    true
}

pub fn resize_card_toast(app: &AppHandle, state: &Mutex<WindowManagerState>, height_dip: f64, monitor_index: i32) -> i32 {
    let Some(win) = app.get_webview_window("toast") else {
        return state.lock().unwrap().last_toast_height;
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let next_h = ((height_dip * scale).round() as i32).clamp(44, 360);
    {
        let mut st = state.lock().unwrap();
        if (next_h - st.last_toast_height).abs() < 2 {
            return st.last_toast_height;
        }
        st.last_toast_height = next_h;
    }
    let (x, y, w, h) = compute_toast_bounds(app, state, monitor_index, next_h);
    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    apply_rounded_corners(&win, false, 16);
    next_h
}

pub fn hide_card_toast(app: &AppHandle, state: &Mutex<WindowManagerState>) -> bool {
    state.lock().unwrap().pending_toast_payload = None;
    if let Some(win) = app.get_webview_window("toast") {
        let _ = win.hide();
    }
    true
}
