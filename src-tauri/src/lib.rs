pub mod capture;
pub mod input_hooks;
pub mod ocr;
pub mod storage;
pub mod watcher;
pub mod window_mgr;

use capture::{
    invalidate_monitor_cache, invalidate_visibility_cache, list_monitors, list_monitors_fresh,
    resolve_monitor,
};
use ocr::{detect_file, get_status, init_engine, OcrDetectResult, PaddleEngineStatus};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;
use storage::{
    append_diag_log, diag_log_file, export_bug_report, logs_dir, read_json_file,
    read_state_atomic, save_state_atomic, templates_file, write_json_atomic,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;
use watcher::{capture_debug_snapshot, inspect_vision_snapshot, WatcherController};
use window_mgr::{
    apply_rounded_corners_for_size, close_buddy_window, find_monitor_for_point, hide_card_toast,
    init_main_window, init_toast_window, mark_buddy_ready, mark_toast_ready, open_buddy_window,
    resize_buddy_window, resize_card_toast, resize_hud, save_buddy_bounds, set_mode,
    set_window_capture_protection, set_window_click_through, set_window_opacity, set_window_topmost,
    show_card_toast, HudMode, WindowManagerState,
};

pub struct AppState {
    pub win_mgr: Mutex<WindowManagerState>,
    pub watcher: WatcherController,
    pub pending_update: Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>,
    pub close_in_progress: AtomicBool,
    pub close_flush_done: (Mutex<bool>, Condvar),
}

pub(crate) fn lock_or_recover<'a, T>(mutex: &'a Mutex<T>, lock_name: &str) -> MutexGuard<'a, T> {
    mutex.lock().unwrap_or_else(|e| {
        append_diag_log(
            "warn",
            "mutex",
            &format!("Recovered poisoned mutex lock: {lock_name}"),
            None,
        );
        e.into_inner()
    })
}

fn resolve_models_dir(app: &AppHandle) -> PathBuf {
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources").join("models");
        if bundled.join("ch_PP-OCRv4_det_infer.onnx").exists() {
            return bundled;
        }
        let flat = res_dir.join("models");
        if flat.join("ch_PP-OCRv4_det_infer.onnx").exists() {
            return flat;
        }
    }
    // Dev fallback relative to cargo manifest or cwd
    let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("models");
    if dev_path.join("ch_PP-OCRv4_det_infer.onnx").exists() {
        return dev_path;
    }
    PathBuf::from("src-tauri/resources/models")
}

#[tauri::command]
fn state_load() -> Option<Value> {
    read_state_atomic()
}

#[tauri::command]
fn state_save(state: Value) -> bool {
    save_state_atomic(&state)
}

#[tauri::command]
fn app_flush_complete(app_state: State<'_, AppState>) {
    let (lock, cvar) = &app_state.close_flush_done;
    let mut done = lock.lock().unwrap_or_else(|e| e.into_inner());
    *done = true;
    cvar.notify_all();
}

#[tauri::command]
fn window_set_mode(app: AppHandle, app_state: State<'_, AppState>, mode: String) {
    set_mode(&app, &app_state.win_mgr, &mode);
}

#[tauri::command]
fn window_resize_hud(
    app: AppHandle,
    app_state: State<'_, AppState>,
    width: f64,
    height: f64,
    finalize: bool,
    x: Option<f64>,
    y: Option<f64>,
) -> bool {
    resize_hud(&app, &app_state.win_mgr, width, height, finalize, x, y)
}

#[tauri::command]
fn window_set_click_through(app: AppHandle, app_state: State<'_, AppState>, enabled: bool) -> bool {
    let opacity = {
        let mut st = lock_or_recover(&app_state.win_mgr, "win_mgr");
        st.click_through = enabled;
        st.last_opacity
    };
    if let Some(win) = app.get_webview_window("main") {
        set_window_click_through(&win, enabled);
        set_window_opacity(&win, opacity);
    }
    let _ = app.emit("hud:click-through-changed", enabled);
    enabled
}

#[tauri::command]
fn window_set_always_on_top(app: AppHandle, enabled: bool) {
    if let Some(win) = app.get_webview_window("main") {
        set_window_topmost(&win, enabled);
    }
}

#[tauri::command]
fn window_set_opacity(app: AppHandle, app_state: State<'_, AppState>, opacity: f64) -> f64 {
    let clamped = opacity.clamp(0.35, 1.0);
    lock_or_recover(&app_state.win_mgr, "win_mgr").last_opacity = clamped;
    if let Some(win) = app.get_webview_window("main") {
        return set_window_opacity(&win, clamped);
    }
    clamped
}

#[tauri::command]
fn window_set_capture_protection(
    app: AppHandle,
    app_state: State<'_, AppState>,
    enabled: bool,
) -> bool {
    lock_or_recover(&app_state.win_mgr, "win_mgr").capture_protected = enabled;
    if let Some(toast) = app.get_webview_window("toast") {
        let _ = set_window_capture_protection(&toast, enabled);
    }
    if let Some(buddy) = app.get_webview_window("buddy") {
        let _ = set_window_capture_protection(&buddy, enabled);
    }
    if let Some(win) = app.get_webview_window("main") {
        return set_window_capture_protection(&win, enabled);
    }
    false
}

#[tauri::command]
fn window_minimize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn window_close(app: AppHandle, app_state: State<'_, AppState>) {
    // Wait for any in-flight state_save write to finish before exiting
    let _state_guard = storage::state_lock().lock().unwrap_or_else(|e| e.into_inner());
    drop(_state_guard);
    save_buddy_bounds(&app);
    storage::flush_pending_bounds();
    app_state.watcher.stop();
    input_hooks::stop_input_hooks();
    app.exit(0);
}

#[tauri::command]
async fn toast_show(
    app: AppHandle,
    app_state: State<'_, AppState>,
    payload: Value,
    monitor_index: i32,
) -> Result<bool, String> {
    Ok(show_card_toast(&app, &app_state.win_mgr, payload, monitor_index))
}

#[tauri::command]
fn toast_ready(app: AppHandle, app_state: State<'_, AppState>) -> Option<Value> {
    mark_toast_ready(&app, &app_state.win_mgr)
}

#[tauri::command]
fn toast_resize(
    app: AppHandle,
    app_state: State<'_, AppState>,
    height: f64,
    monitor_index: i32,
) -> i32 {
    resize_card_toast(&app, &app_state.win_mgr, height, monitor_index)
}

#[tauri::command]
fn toast_hide(app: AppHandle, app_state: State<'_, AppState>) -> bool {
    hide_card_toast(&app, &app_state.win_mgr)
}

#[tauri::command]
async fn buddy_open(app: AppHandle, app_state: State<'_, AppState>, payload: Value) -> Result<bool, String> {
    Ok(open_buddy_window(&app, &app_state.win_mgr, payload))
}

#[tauri::command]
fn buddy_update(app: AppHandle, app_state: State<'_, AppState>, payload: Value) -> bool {
    crate::window_mgr::update_buddy_window(&app, &app_state.win_mgr, payload)
}

#[tauri::command]
fn buddy_close(app: AppHandle) -> bool {
    close_buddy_window(&app)
}

#[tauri::command]
fn buddy_resize(
    app: AppHandle,
    width: f64,
    height: f64,
    finalize: Option<bool>,
    x: Option<f64>,
    y: Option<f64>,
) -> bool {
    resize_buddy_window(&app, width, height, finalize.unwrap_or(false), x, y)
}

#[tauri::command]
fn buddy_mark_ready(app: AppHandle, app_state: State<'_, AppState>) -> Option<Value> {
    mark_buddy_ready(&app, &app_state.win_mgr)
}

#[tauri::command]
fn scanner_monitors() -> Vec<Value> {
    list_monitors_fresh()
        .into_iter()
        .map(|m| {
            json!({
                "index": m.index,
                "id": m.id,
                "label": m.label,
                "primary": m.primary,
                "bounds": { "x": m.x, "y": m.y, "width": m.width, "height": m.height }
            })
        })
        .collect()
}

#[tauri::command]
fn scanner_start_stream(
    app: AppHandle,
    app_state: State<'_, AppState>,
    monitor_index: i32,
    input_triggers: bool,
) -> Value {
    let mon = resolve_monitor(monitor_index);
    input_hooks::start_input_hooks(app.clone());
    input_hooks::set_game_hooks_active(input_triggers);
    app_state.watcher.start(app, monitor_index);
    json!({
        "ok": true,
        "streaming": true,
        "monitorLabel": mon.label,
        "resKey": format!("{}x{}", mon.width, mon.height),
        "calibration": {}
    })
}

#[tauri::command]
fn scanner_stop_stream(app_state: State<'_, AppState>) -> Value {
    app_state.watcher.stop();
    input_hooks::set_game_hooks_active(false);
    json!({ "ok": true })
}

#[tauri::command]
fn scanner_scan_screen(app_state: State<'_, AppState>, monitor_index: i32) -> Value {
    let mon = resolve_monitor(monitor_index);
    app_state.watcher.trigger_manual_scan(monitor_index);
    json!({
        "ok": true,
        "monitorLabel": mon.label,
        "elapsedMs": 0,
        "screenKind": "hud",
        "rois": {}
    })
}

#[tauri::command]
fn scanner_retry_card_deep(app_state: State<'_, AppState>) -> Value {
    app_state.watcher.trigger_deep_retry();
    json!({ "ok": true })
}

#[tauri::command]
fn scanner_set_fps(app_state: State<'_, AppState>, fps: u32) -> Value {
    let clamped = fps.clamp(5, 30);
    app_state.watcher.set_target_fps(clamped);
    json!({ "ok": true, "fps": clamped })
}

#[tauri::command]
fn scanner_trigger_hud_refresh(app_state: State<'_, AppState>) -> Value {
    app_state.watcher.trigger_hud_refresh();
    json!({ "ok": true })
}

#[tauri::command]
fn scanner_mark_card_resolved(app_state: State<'_, AppState>, frame_hash: String) -> Value {
    app_state.watcher.mark_card_resolved(frame_hash);
    json!({ "ok": true })
}

#[tauri::command]
async fn scanner_capture_snapshot(monitor_index: i32) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || capture_debug_snapshot(monitor_index))
        .await
        .map_err(|e| format!("Snapshot worker failed: {e}"))
}

#[tauri::command]
async fn scanner_inspect_vision(monitor_index: i32) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_vision_snapshot(monitor_index))
        .await
        .map_err(|e| format!("Vision inspector worker failed: {e}"))
}

#[tauri::command]
fn scanner_start_input_hooks(app: AppHandle) -> Value {
    let ok = input_hooks::start_input_hooks(app);
    input_hooks::set_game_hooks_active(true);
    json!({ "ok": ok, "hooks": ok })
}

#[tauri::command]
fn scanner_stop_input_hooks() -> Value {
    input_hooks::set_game_hooks_active(false);
    json!({ "ok": true, "hooks": false })
}

#[tauri::command]
fn scanner_paddle_status() -> PaddleEngineStatus {
    get_status()
}

#[tauri::command]
async fn scanner_ocr_paddle_file(
    file_path: String,
    max_width: usize,
) -> Result<OcrDetectResult, String> {
    tauri::async_runtime::spawn_blocking(move || detect_file(&file_path, max_width))
        .await
        .map_err(|e| format!("Paddle OCR file worker failed: {e}"))
}

#[tauri::command]
async fn scanner_pick_file(app: AppHandle) -> Option<String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "bmp", "webp"])
        .blocking_pick_file();
    picked.map(|p| p.to_string())
}

#[tauri::command]
fn scanner_get_calibration() -> Value {
    read_json_file(&templates_file()).unwrap_or_else(|| json!({}))
}

#[tauri::command]
fn scanner_reset_calibration() -> Value {
    let _ = write_json_atomic(&templates_file(), &json!({}));
    json!({ "ok": true, "calibration": {} })
}

#[tauri::command]
fn diag_log(entry: Value) -> bool {
    let level = entry.get("level").and_then(|v| v.as_str()).unwrap_or("info");
    let cat = entry
        .get("category")
        .and_then(|v| v.as_str())
        .unwrap_or("runtime");
    let msg = entry.get("message").and_then(|v| v.as_str()).unwrap_or("");
    let data = entry.get("data");
    append_diag_log(level, cat, msg, data);
    true
}

#[tauri::command]
fn diag_get_info(app: AppHandle) -> Value {
    let displays: Vec<Value> = list_monitors()
        .into_iter()
        .map(|m| {
            json!({
                "id": m.id,
                "bounds": { "x": m.x, "y": m.y, "width": m.width, "height": m.height },
                "scaleFactor": m.scale_factor,
                "primary": m.primary
            })
        })
        .collect();
    json!({
        "version": app.package_info().version.to_string(),
        "platform": format!("win32 (Rust/Tauri v2)"),
        "isDesktop": true,
        "displays": displays,
        "logPath": diag_log_file().to_string_lossy().to_string()
    })
}

#[tauri::command]
fn diag_export_bundle(app: AppHandle, bundle: Value) -> Value {
    match export_bug_report(&bundle) {
        Ok((file_path, dir_path)) => {
            let _ = app.opener().open_path(&dir_path, None::<&str>);
            json!({ "ok": true, "filePath": file_path, "dirPath": dir_path })
        }
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

#[tauri::command]
fn diag_open_logs_folder(app: AppHandle) -> Value {
    let dir = logs_dir().to_string_lossy().to_string();
    let ok = app.opener().open_path(&dir, None::<&str>).is_ok();
    json!({ "ok": ok, "dirPath": dir })
}

#[tauri::command]
fn app_open_external(app: AppHandle, url: String) -> Value {
    let allowed = url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:");
    if !allowed {
        return json!({ "ok": false, "error": "Unsupported protocol" });
    }
    match app.opener().open_url(&url, None::<&str>) {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

async fn run_updater_check_internal(app: &AppHandle, silent_errors: bool) -> Value {
    let current_ver = app.package_info().version.to_string();
    if cfg!(debug_assertions) {
        let _ = app.emit(
            "updater:status",
            json!({ "state": "dev", "version": current_ver }),
        );
        return json!({ "ok": true, "version": current_ver });
    }

    let _ = app.emit("updater:status", json!({ "state": "checking" }));
    let updater = match app.updater() {
        Ok(u) => u,
        Err(e) => {
            let msg = format!("Updater unavailable: {e}");
            append_diag_log("warn", "updater", &msg, None);
            if !silent_errors {
                let _ = app.emit("updater:status", json!({ "state": "error", "message": msg }));
            }
            return json!({ "ok": false, "error": msg });
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let next_ver = update.version.clone();
            let _ = app.emit(
                "updater:status",
                json!({ "state": "available", "version": next_ver }),
            );
            let mut downloaded: u64 = 0;
            let mut last_pct: i32 = -1;
            let app_prog = app.clone();
            let ver_prog = next_ver.clone();
            let res = update
                .download(
                    move |chunk_len, content_len| {
                        downloaded += chunk_len as u64;
                        if let Some(total) = content_len {
                            if total > 0 {
                                let pct = ((downloaded as f64 / total as f64) * 100.0).round() as i32;
                                let clamped = pct.clamp(0, 100);
                                if clamped != last_pct && (clamped == 100 || clamped - last_pct >= 5) {
                                    last_pct = clamped;
                                    let _ = app_prog.emit(
                                        "updater:status",
                                        json!({
                                            "state": "downloading",
                                            "version": ver_prog,
                                            "progress": clamped
                                        }),
                                    );
                                }
                            }
                        }
                    },
                    || {},
                )
                .await;

            match res {
                Ok(bytes) => {
                    *lock_or_recover(&app.state::<AppState>().pending_update, "pending_update") =
                        Some((update, bytes));
                    let _ = app.emit(
                        "updater:status",
                        json!({ "state": "downloaded", "version": next_ver }),
                    );
                    append_diag_log(
                        "info",
                        "updater",
                        &format!("Downloaded update v{next_ver}"),
                        None,
                    );
                    json!({ "ok": true, "version": next_ver })
                }
                Err(e) => {
                    let msg = format!("Download failed: {e}");
                    append_diag_log("error", "updater", &msg, None);
                    if !silent_errors {
                        let _ = app.emit("updater:status", json!({ "state": "error", "message": msg }));
                    }
                    json!({ "ok": false, "error": msg })
                }
            }
        }
        Ok(None) => {
            let _ = app.emit(
                "updater:status",
                json!({ "state": "up-to-date", "version": current_ver }),
            );
            json!({ "ok": true, "version": current_ver })
        }
        Err(e) => {
            let msg = format!("Update check failed: {e}");
            append_diag_log("warn", "updater", &msg, None);
            if !silent_errors {
                let _ = app.emit("updater:status", json!({ "state": "error", "message": msg }));
            }
            json!({ "ok": false, "error": msg })
        }
    }
}

#[tauri::command]
async fn updater_check(app: AppHandle) -> Value {
    run_updater_check_internal(&app, false).await
}

#[tauri::command]
async fn updater_install(app: AppHandle, app_state: State<'_, AppState>) -> Result<(), String> {
    let pending = lock_or_recover(&app_state.pending_update, "pending_update").take();
    let Some((update, bytes)) = pending else {
        return Err("No downloaded update is ready to install".into());
    };
    let was_watching = app_state.watcher.is_running();
    let last_monitor = app_state.watcher.current_monitor_index();
    save_buddy_bounds(&app);
    storage::flush_pending_bounds();
    app_state.watcher.stop();
    input_hooks::stop_input_hooks();
    if let Err(e) = update.install(bytes) {
        input_hooks::start_input_hooks(app.clone());
        if was_watching {
            app_state.watcher.start(app.clone(), last_monitor);
        }
        let msg = format!("Install failed: {e}");
        let _ = app.emit("updater:status", json!({ "state": "error", "message": msg }));
        return Err(msg);
    }
    app.restart();
}

static LAST_F8_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static LAST_F9_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static LAST_F10_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) fn trigger_hotkey(app: &AppHandle, key: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let slot = match key {
        "F8" => &LAST_F8_MS,
        "F9" => &LAST_F9_MS,
        "F10" => &LAST_F10_MS,
        _ => return,
    };
    let prev = slot.load(std::sync::atomic::Ordering::Relaxed);
    if now.saturating_sub(prev) < 220 {
        return;
    }
    if slot
        .compare_exchange(
            prev,
            now,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::Relaxed,
        )
        .is_err()
    {
        return;
    }

    match key {
        "F8" => {
            let st_handle = app.state::<AppState>();
            let (next, opacity) = {
                let mut st = lock_or_recover(&st_handle.win_mgr, "win_mgr");
                st.click_through = !st.click_through;
                (st.click_through, st.last_opacity)
            };
            if let Some(win) = app.get_webview_window("main") {
                set_window_click_through(&win, next);
                set_window_opacity(&win, opacity);
            }
            let _ = app.emit("hud:click-through-changed", next);
        }
        "F9" => {
            let _ = app.emit("hud:trigger-scan", ());
        }
        "F10" => {
            append_diag_log("info", "hotkey", "Triggered F10", None);
            let _ = app.emit("hud:toggle-mode", ());
        }
        _ => {}
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let f8 = Shortcut::new(None, Code::F8);
                    let f9 = Shortcut::new(None, Code::F9);
                    let f10 = Shortcut::new(None, Code::F10);
                    if shortcut == &f8 {
                        trigger_hotkey(app, "F8");
                    } else if shortcut == &f9 {
                        trigger_hotkey(app, "F9");
                    } else if shortcut == &f10 {
                        trigger_hotkey(app, "F10");
                    }
                })
                .build(),
        )
        .manage(AppState {
            win_mgr: Mutex::new(WindowManagerState::default()),
            watcher: WatcherController::default(),
            pending_update: Mutex::new(None),
            close_in_progress: AtomicBool::new(false),
            close_flush_done: (Mutex::new(false), Condvar::new()),
        })
        .setup(|app| {
            let handle = app.handle().clone();

            if let Some(main_win) = app.get_webview_window("main") {
                init_main_window(&main_win);
                let win_for_ev = main_win.clone();
                let app_for_ev = handle.clone();
                main_win.on_window_event(move |ev| match ev {
                    tauri::WindowEvent::Moved(pos) => {
                        invalidate_visibility_cache();
                        if pos.x <= -10000 || pos.y <= -10000 {
                            return;
                        }
                        let st_handle = app_for_ev.state::<AppState>();
                        let mut st = lock_or_recover(&st_handle.win_mgr, "win_mgr");
                        let mode = st.mode;
                        if matches!(mode, HudMode::Hud | HudMode::Mini) {
                            st.last_hud_pos = Some((pos.x, pos.y));
                        }
                        drop(st);
                        let mon = find_monitor_for_point(pos.x + 20, pos.y + 20);
                        let scale = mon.scale_factor.max(0.5);
                        let dip_x = (pos.x as f64 / scale).round() as i32;
                        let dip_y = (pos.y as f64 / scale).round() as i32;
                        match mode {
                            HudMode::Hud | HudMode::Mini => {
                                storage::patch_bounds_debounced(json!({
                                    "x": dip_x, "y": dip_y,
                                    "physX": pos.x, "physY": pos.y,
                                    "monitorId": mon.id, "monitorIndex": mon.index,
                                }));
                            }
                            HudMode::Bar => {
                                storage::patch_bounds_debounced(json!({
                                    "barX": dip_x, "barY": dip_y,
                                    "barPhysX": pos.x, "barPhysY": pos.y,
                                    "barMonitorId": mon.id, "barMonitorIndex": mon.index,
                                }));
                            }
                            HudMode::Deck => {
                                storage::patch_bounds_debounced(json!({
                                    "deckX": dip_x, "deckY": dip_y,
                                    "deckPhysX": pos.x, "deckPhysY": pos.y,
                                    "deckMonitorId": mon.id, "deckMonitorIndex": mon.index,
                                }));
                            }
                        }
                    }
                    tauri::WindowEvent::Resized(size) => {
                        invalidate_visibility_cache();
                        if size.width > 0 && size.height > 0 {
                            apply_rounded_corners_for_size(
                                &win_for_ev,
                                size.width as i32,
                                size.height as i32,
                                18,
                            );
                        }
                    }
                    tauri::WindowEvent::ScaleFactorChanged { .. } => {
                        invalidate_monitor_cache();
                        invalidate_visibility_cache();
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let st_handle = app_for_ev.state::<AppState>();
                        if st_handle.close_in_progress.swap(true, Ordering::SeqCst) {
                            return;
                        }
                        {
                            let (lock, _) = &st_handle.close_flush_done;
                            let mut done = lock_or_recover(lock, "close_flush_done");
                            *done = false;
                        }
                        save_buddy_bounds(&app_for_ev);
                        storage::flush_pending_bounds();
                        let _ = app_for_ev.emit("app:flush-state-before-close", ());
                        let app_for_close = app_for_ev.clone();
                        let spawned = std::thread::Builder::new()
                            .name("close-flush-wait".into())
                            .spawn(move || {
                                let st = app_for_close.state::<AppState>();
                                let (lock, cvar) = &st.close_flush_done;
                                let done = lock_or_recover(lock, "close_flush_done");
                                let _ = cvar.wait_timeout_while(
                                    done,
                                    Duration::from_millis(500),
                                    |is_done| !*is_done,
                                );
                                // Wait for any in-flight state_save write to finish before exiting
                                let _state_guard =
                                    lock_or_recover(storage::state_lock(), "storage::STATE_LOCK");
                                drop(_state_guard);
                                st.watcher.stop();
                                input_hooks::stop_input_hooks();
                                app_for_close.exit(0);
                            });
                        if spawned.is_err() {
                            st_handle.watcher.stop();
                            input_hooks::stop_input_hooks();
                            app_for_ev.exit(0);
                        }
                    }
                    _ => {}
                });
            }

            // Pre-create hidden floating toast window during setup so scanning never blocks on WebView2;
            // Buddy window is created lazily from async `buddy_open` cleanly after startup.
            let win_mgr_state = &handle.state::<AppState>().win_mgr;
            let _ = init_toast_window(&handle, win_mgr_state);

            // Register global hotkeys F8/F9/F10 and keep WH_KEYBOARD_LL hook active as a conflict-proof backup
            input_hooks::start_input_hooks(handle.clone());
            let gs = app.global_shortcut();
            for (label, sc) in [
                ("F8", Shortcut::new(None, Code::F8)),
                ("F9", Shortcut::new(None, Code::F9)),
                ("F10", Shortcut::new(None, Code::F10)),
            ] {
                if let Err(err) = gs.register(sc) {
                    append_diag_log(
                        "warn",
                        "hotkey",
                        &format!("OS global_shortcut.register({label}) failed; WH_KEYBOARD_LL backup active: {err}"),
                        None,
                    );
                }
            }

            // Warm up native Rust PaddleOCR PP-OCRv4 ONNX engine on a background thread
            let models_dir = resolve_models_dir(&handle);
            std::thread::Builder::new()
                .name("rust-paddle-init".into())
                .spawn(move || {
                    match init_engine(&models_dir) {
                        Ok(ms) => append_diag_log(
                            "info",
                            "worker",
                            &format!("Native Rust PaddleOCR ONNX ready in {ms}ms"),
                            Some(&json!({ "modelsDir": models_dir.to_string_lossy() })),
                        ),
                        Err(e) => append_diag_log(
                            "error",
                            "worker",
                            "Native Rust PaddleOCR init failed",
                            Some(&json!({ "error": e })),
                        ),
                    }
                })
                .ok();

            if !cfg!(debug_assertions) {
                let upd_handle = handle.clone();
                std::thread::Builder::new()
                    .name("rust-updater-startup".into())
                    .spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(4));
                        tauri::async_runtime::block_on(run_updater_check_internal(&upd_handle, true));
                    })
                    .ok();
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            state_load,
            state_save,
            app_flush_complete,
            window_set_mode,
            window_resize_hud,
            window_set_click_through,
            window_set_always_on_top,
            window_set_opacity,
            window_set_capture_protection,
            window_minimize,
            window_close,
            toast_show,
            toast_ready,
            toast_resize,
            toast_hide,
            buddy_open,
            buddy_update,
            buddy_close,
            buddy_resize,
            buddy_mark_ready,
            scanner_monitors,
            scanner_start_stream,
            scanner_stop_stream,
            scanner_scan_screen,
            scanner_retry_card_deep,
            scanner_set_fps,
            scanner_trigger_hud_refresh,
            scanner_mark_card_resolved,
            scanner_capture_snapshot,
            scanner_inspect_vision,
            scanner_start_input_hooks,
            scanner_stop_input_hooks,
            scanner_paddle_status,
            scanner_ocr_paddle_file,
            scanner_pick_file,
            scanner_get_calibration,
            scanner_reset_calibration,
            diag_log,
            diag_get_info,
            diag_export_bundle,
            diag_open_logs_folder,
            app_open_external,
            updater_check,
            updater_install,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Droid Tycoon HUD");
}
