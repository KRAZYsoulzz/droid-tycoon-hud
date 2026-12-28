use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const BOUNDS_DEBOUNCE: Duration = Duration::from_millis(250);

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
static BOUNDS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static PENDING_BOUNDS: OnceLock<PendingBoundsState> = OnceLock::new();
static BOUNDS_FLUSHER_STARTED: OnceLock<()> = OnceLock::new();

struct PendingBoundsState {
    pending: Mutex<Option<(Value, Instant)>>,
    cv: Condvar,
}

fn bounds_lock() -> &'static Mutex<()> {
    BOUNDS_LOCK.get_or_init(|| Mutex::new(()))
}

fn pending_bounds_state() -> &'static PendingBoundsState {
    PENDING_BOUNDS.get_or_init(|| PendingBoundsState {
        pending: Mutex::new(None),
        cv: Condvar::new(),
    })
}

/// Uses the exact same %APPDATA%\droid-tycoon-hud directory as Electron v1 so
/// switching between v1 (Electron) and v2 (Rust/Tauri) preserves all saved droids & bounds.
pub fn data_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let dir = PathBuf::from(appdata).join("droid-tycoon-hud");
        let _ = fs::create_dir_all(&dir);
        return dir;
    }
    let dir = std::env::temp_dir().join("droid-tycoon-hud");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn state_file() -> PathBuf {
    data_dir().join("droid-tycoon-state.json")
}

pub fn bounds_file() -> PathBuf {
    data_dir().join("window-bounds.json")
}

pub fn templates_file() -> PathBuf {
    data_dir().join("anchor-templates.json")
}

pub fn logs_dir() -> PathBuf {
    let dir = data_dir().join("logs");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn diag_log_file() -> PathBuf {
    logs_dir().join("diagnostic.log")
}

pub fn bug_reports_dir() -> PathBuf {
    let dir = data_dir().join("bug-reports");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn read_json_file(path: &PathBuf) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn write_json_atomic(path: &PathBuf, value: &Value) -> bool {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let Ok(serialized) = serde_json::to_string(value) else {
        return false;
    };
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp = path.with_extension(format!("json.{pid}.{seq}.tmp"));
    if fs::write(&tmp, &serialized).is_ok() {
        if fs::rename(&tmp, path).is_ok() {
            return true;
        }
        let _ = fs::remove_file(&tmp);
    }
    fs::write(path, serialized).is_ok()
}

pub fn patch_bounds(patch: Value) {
    let _guard = bounds_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut cur = read_json_file(&bounds_file()).unwrap_or_else(|| json!({}));
    if let (Some(dst), Some(src)) = (cur.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let _ = write_json_atomic(&bounds_file(), &cur);
}

fn merge_json_object(target: &mut Value, patch: Value) {
    if let (Some(dst), Some(src)) = (target.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
}

fn wait_next_due_bounds(state: &PendingBoundsState) -> Value {
    let mut guard = state.pending.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        match guard.as_ref() {
            None => {
                // Sleep indefinitely until patch_bounds_debounced signals new work.
                guard = state.cv.wait(guard).unwrap_or_else(|e| e.into_inner());
            }
            Some((_, deadline)) => {
                let now = Instant::now();
                if now >= *deadline {
                    if let Some((patch, _)) = guard.take() {
                        return patch;
                    }
                } else {
                    let wait_dur = *deadline - now;
                    let (next_guard, _) = state
                        .cv
                        .wait_timeout(guard, wait_dur)
                        .unwrap_or_else(|e| e.into_inner());
                    guard = next_guard;
                }
            }
        }
    }
}

pub fn patch_bounds_debounced(patch: Value) {
    let state = pending_bounds_state();
    {
        let mut pending = state.pending.lock().unwrap_or_else(|e| e.into_inner());
        let deadline = Instant::now() + BOUNDS_DEBOUNCE;
        match pending.as_mut() {
            Some((existing, ts)) => {
                merge_json_object(existing, patch);
                *ts = deadline;
            }
            None => {
                *pending = Some((patch, deadline));
            }
        }
        state.cv.notify_one();
    }
    BOUNDS_FLUSHER_STARTED.get_or_init(|| {
        std::thread::Builder::new()
            .name("bounds-flusher".into())
            .spawn(|| loop {
                let patch = wait_next_due_bounds(pending_bounds_state());
                patch_bounds(patch);
            })
            .ok();
    });
}

pub fn flush_pending_bounds() {
    let state = pending_bounds_state();
    let pending_patch = {
        let mut pending = state.pending.lock().unwrap_or_else(|e| e.into_inner());
        let taken = pending.take().map(|(v, _)| v);
        if taken.is_some() {
            state.cv.notify_one();
        }
        taken
    };
    if let Some(patch) = pending_patch {
        patch_bounds(patch);
    }
}

fn now_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Compact ISO-like timestamp (epoch-based UTC without pulling chrono)
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_millis())
        .unwrap_or(0);
    format!("{secs}.{ms:03}Z")
}

pub fn append_diag_log(level: &str, category: &str, message: &str, data: Option<&Value>) {
    let log_path = diag_log_file();
    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > MAX_LOG_BYTES {
            let rotated = logs_dir().join("diagnostic.log.1");
            let _ = fs::remove_file(&rotated);
            let _ = fs::rename(&log_path, &rotated);
        }
    }
    let suffix = data
        .and_then(|d| serde_json::to_string(d).ok())
        .map(|s| format!(" {s}"))
        .unwrap_or_default();
    let line = format!(
        "[{}] [{}] [{}] {}{}\n",
        now_iso_utc(),
        level.to_uppercase(),
        category,
        message,
        suffix
    );
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = file.write_all(line.as_bytes());
    }
}

pub fn export_bug_report(bundle: &Value) -> Result<(String, String), String> {
    let dir = bug_reports_dir();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let file_path = dir.join(format!("bug-report-{ts}.json"));
    let pretty = serde_json::to_string_pretty(bundle).map_err(|e| e.to_string())?;
    fs::write(&file_path, pretty).map_err(|e| e.to_string())?;
    Ok((
        file_path.to_string_lossy().to_string(),
        dir.to_string_lossy().to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    #[test]
    fn condvar_bounds_flusher_debounces_and_has_zero_idle_wakeups() {
        let state = Arc::new(PendingBoundsState {
            pending: Mutex::new(None),
            cv: Condvar::new(),
        });
        let wakeups = Arc::new(AtomicUsize::new(0));
        let flushed: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));

        let t_state = Arc::clone(&state);
        let t_wakeups = Arc::clone(&wakeups);
        let t_flushed = Arc::clone(&flushed);

        std::thread::spawn(move || loop {
            let mut guard = t_state.pending.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                match guard.as_ref() {
                    None => {
                        guard = t_state.cv.wait(guard).unwrap_or_else(|e| e.into_inner());
                        t_wakeups.fetch_add(1, Ordering::SeqCst);
                    }
                    Some((_, deadline)) => {
                        let now = Instant::now();
                        if now >= *deadline {
                            if let Some((patch, _)) = guard.take() {
                                drop(guard);
                                t_flushed.lock().unwrap().push(patch);
                                break;
                            }
                        } else {
                            let wait_dur = *deadline - now;
                            let (next_guard, _) = t_state
                                .cv
                                .wait_timeout(guard, wait_dur)
                                .unwrap_or_else(|e| e.into_inner());
                            t_wakeups.fetch_add(1, Ordering::SeqCst);
                            guard = next_guard;
                        }
                    }
                }
            }
        });

        // Give the thread a moment to park in cv.wait() with zero pending bounds.
        std::thread::sleep(Duration::from_millis(50));
        let wakeups_before_idle = wakeups.load(Ordering::SeqCst);
        // Idle for 400 ms (previously ~5 wakeups at 80 ms polling); must record 0 wakeups.
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(
            wakeups.load(Ordering::SeqCst),
            wakeups_before_idle,
            "idle bounds-flusher must record zero wakeups"
        );

        // Push two rapid patches; they should merge and flush once after debounce.
        {
            let mut g = state.pending.lock().unwrap();
            *g = Some((json!({ "a": 1 }), Instant::now() + Duration::from_millis(80)));
            state.cv.notify_one();
        }
        std::thread::sleep(Duration::from_millis(20));
        {
            let mut g = state.pending.lock().unwrap();
            if let Some((existing, ts)) = g.as_mut() {
                merge_json_object(existing, json!({ "b": 2 }));
                *ts = Instant::now() + Duration::from_millis(80);
            }
            state.cv.notify_one();
        }

        std::thread::sleep(Duration::from_millis(200));
        {
            let items = flushed.lock().unwrap();
            assert_eq!(items.len(), 1);
            assert_eq!(items[0], json!({ "a": 1, "b": 2 }));
        }

        // After flushing, the flusher must park again with zero wakeups.
        let wakeups_after_flush = wakeups.load(Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(
            wakeups.load(Ordering::SeqCst),
            wakeups_after_flush,
            "bounds-flusher must record zero wakeups after returning to idle"
        );
    }
}
