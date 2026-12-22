use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW, PostThreadMessageW,
    SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, HHOOK, KBDLLHOOKSTRUCT, MSG,
    MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_LBUTTONDOWN, WM_QUIT,
    WM_SYSKEYDOWN,
};

#[derive(Debug, Clone, Serialize)]
pub struct RawInputEventPayload {
    pub push: bool,
    pub event: &'static str,
    pub kind: &'static str,
    pub x: i32,
    pub y: i32,
    pub ts: u64,
}

enum HookEvent {
    Hotkey(&'static str),
    RawInput {
        kind: &'static str,
        x: i32,
        y: i32,
        ts: u64,
    },
}

static HOOK_APP: OnceLock<AppHandle> = OnceLock::new();
static HOOK_TX: OnceLock<mpsc::SyncSender<HookEvent>> = OnceLock::new();
static HOOK_RUNNING: AtomicBool = AtomicBool::new(false);
static GAME_HOOKS_ACTIVE: AtomicBool = AtomicBool::new(false);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static LAST_MOUSE_X: AtomicU32 = AtomicU32::new(0);
static LAST_MOUSE_Y: AtomicU32 = AtomicU32::new(0);
static LAST_FG_HWND: AtomicIsize = AtomicIsize::new(0);
static LAST_FG_IS_FORTNITE: AtomicBool = AtomicBool::new(false);
static LAST_FG_CHECK_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn is_fortnite_foreground() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        let raw = fg.0 as isize;
        let now = now_ms();
        if raw == LAST_FG_HWND.load(Ordering::Relaxed)
            && now.saturating_sub(LAST_FG_CHECK_MS.load(Ordering::Relaxed)) < 500
        {
            return LAST_FG_IS_FORTNITE.load(Ordering::Relaxed);
        }
        let is_fn = crate::capture::is_fortnite_hwnd(fg);
        LAST_FG_HWND.store(raw, Ordering::Relaxed);
        LAST_FG_IS_FORTNITE.store(is_fn, Ordering::Relaxed);
        LAST_FG_CHECK_MS.store(now, Ordering::Relaxed);
        is_fn
    }
}

#[cfg(not(windows))]
fn is_fortnite_foreground() -> bool {
    false
}

fn queue_hook_event(event: HookEvent) {
    if let Some(tx) = HOOK_TX.get() {
        // Non-blocking send so WH_KEYBOARD_LL / WH_MOUSE_LL never stall on mutexes or IPC
        let _ = tx.try_send(event);
    }
}

fn dispatch_raw_input(kind: &'static str, x: i32, y: i32, ts: u64) {
    if !HOOK_RUNNING.load(Ordering::Relaxed)
        || !GAME_HOOKS_ACTIVE.load(Ordering::Relaxed)
        || !is_fortnite_foreground()
    {
        return;
    }
    if let Some(app) = HOOK_APP.get() {
        let delay_ms = if kind == "key_esc" { 80 } else { 130 };
        if let Some(st) = app.try_state::<crate::AppState>() {
            st.watcher.notify_input_activity(delay_ms);
        }
        let payload = RawInputEventPayload {
            push: true,
            event: "raw_input",
            kind,
            x,
            y,
            ts,
        };
        let _ = app.emit("scanner:event", payload);
    }
}

#[cfg(windows)]
unsafe extern "system" fn mouse_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && wparam.0 as u32 == WM_LBUTTONDOWN && GAME_HOOKS_ACTIVE.load(Ordering::Relaxed) {
        let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let x = info.pt.x;
        let y = info.pt.y;
        LAST_MOUSE_X.store(x as u32, Ordering::Relaxed);
        LAST_MOUSE_Y.store(y as u32, Ordering::Relaxed);
        queue_hook_event(HookEvent::RawInput {
            kind: "lbutton_down",
            x,
            y,
            ts: now_ms(),
        });
    }
    CallNextHookEx(HHOOK::default(), code, wparam, lparam)
}

#[cfg(windows)]
unsafe fn has_hotkey_modifier() -> bool {
    let down = |vk: i32| ((GetAsyncKeyState(vk) as u16) & 0x8000) != 0;
    down(VK_CONTROL.0 as i32) || down(VK_MENU.0 as i32) || down(VK_SHIFT.0 as i32)
}

#[cfg(windows)]
unsafe extern "system" fn keyboard_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let msg = wparam.0 as u32;
    if code >= 0 && (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        match info.vkCode {
            0x77 | 0x78 | 0x79 if !has_hotkey_modifier() => {
                let key = match info.vkCode {
                    0x77 => "F8",
                    0x78 => "F9",
                    _ => "F10",
                };
                queue_hook_event(HookEvent::Hotkey(key));
            }
            0x77 | 0x78 | 0x79 => {}
            _ if GAME_HOOKS_ACTIVE.load(Ordering::Relaxed) => {
                let kind = match info.vkCode {
                    0x51 => Some("key_q"),      // Q (Scourgedex prev page)
                    0x45 => Some("key_e"),      // E (Interact / Scourgedex next page)
                    0x46 => Some("key_f"),      // F
                    0x0D => Some("key_enter"),  // Enter
                    0x20 => Some("key_space"),  // Space
                    0x1B => Some("key_esc"),    // Esc
                    _ => None,
                };
                if let Some(k) = kind {
                    let x = LAST_MOUSE_X.load(Ordering::Relaxed) as i32;
                    let y = LAST_MOUSE_Y.load(Ordering::Relaxed) as i32;
                    queue_hook_event(HookEvent::RawInput {
                        kind: k,
                        x,
                        y,
                        ts: now_ms(),
                    });
                }
            }
            _ => {}
        }
    }
    CallNextHookEx(HHOOK::default(), code, wparam, lparam)
}

pub fn set_game_hooks_active(active: bool) {
    GAME_HOOKS_ACTIVE.store(active, Ordering::SeqCst);
}

pub fn start_input_hooks(app: AppHandle) -> bool {
    let _ = HOOK_APP.set(app);
    HOOK_TX.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<HookEvent>(64);
        std::thread::Builder::new()
            .name("win32-input-dispatch".into())
            .spawn(move || {
                while let Ok(ev) = rx.recv() {
                    match ev {
                        HookEvent::Hotkey(key) => {
                            if let Some(app) = HOOK_APP.get() {
                                crate::trigger_hotkey(app, key);
                            }
                        }
                        HookEvent::RawInput { kind, x, y, ts } => {
                            dispatch_raw_input(kind, x, y, ts);
                        }
                    }
                }
            })
            .ok();
        tx
    });
    if HOOK_RUNNING.swap(true, Ordering::SeqCst) {
        return true;
    }

    #[cfg(windows)]
    {
        std::thread::Builder::new()
            .name("win32-input-hooks".into())
            .spawn(|| unsafe {
                let tid = windows::Win32::System::Threading::GetCurrentThreadId();
                HOOK_THREAD_ID.store(tid, Ordering::SeqCst);

                let m_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), None, 0);
                let k_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook_proc), None, 0);

                let mut msg = MSG::default();
                while HOOK_RUNNING.load(Ordering::Relaxed) && GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                if let Ok(h) = m_hook {
                    let _ = UnhookWindowsHookEx(h);
                }
                if let Ok(h) = k_hook {
                    let _ = UnhookWindowsHookEx(h);
                }
                HOOK_THREAD_ID.store(0, Ordering::SeqCst);
            })
            .ok();
        true
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn stop_input_hooks() -> bool {
    HOOK_RUNNING.store(false, Ordering::SeqCst);
    #[cfg(windows)]
    {
        let tid = HOOK_THREAD_ID.load(Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
    true
}
