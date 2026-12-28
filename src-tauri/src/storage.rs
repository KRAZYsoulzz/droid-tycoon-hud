use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const BOUNDS_DEBOUNCE: Duration = Duration::from_millis(250);
const RENAME_MAX_ATTEMPTS: usize = 5;
const RENAME_RETRY_DELAY: Duration = Duration::from_millis(20);

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
static STATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static BOUNDS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static PENDING_BOUNDS: OnceLock<Mutex<Option<(Value, Instant)>>> = OnceLock::new();
static BOUNDS_FLUSHER_STARTED: OnceLock<()> = OnceLock::new();

pub fn state_lock() -> &'static Mutex<()> {
    STATE_LOCK.get_or_init(|| Mutex::new(()))
}

fn bounds_lock() -> &'static Mutex<()> {
    BOUNDS_LOCK.get_or_init(|| Mutex::new(()))
}

fn pending_bounds() -> &'static Mutex<Option<(Value, Instant)>> {
    PENDING_BOUNDS.get_or_init(|| Mutex::new(None))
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

fn is_transient_rename_error(err: &std::io::Error) -> bool {
    matches!(
        err.kind(),
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
    ) || matches!(err.raw_os_error(), Some(5 | 32 | 33))
}

fn write_json_atomic_with_rename<F>(path: &PathBuf, value: &Value, mut rename_fn: F) -> bool
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let Ok(serialized) = serde_json::to_string(value) else {
        return false;
    };
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp = path.with_extension(format!("json.{pid}.{seq}.tmp"));
    if fs::write(&tmp, &serialized).is_err() {
        let _ = fs::remove_file(&tmp);
        return false;
    }
    for attempt in 0..RENAME_MAX_ATTEMPTS {
        match rename_fn(&tmp, path) {
            Ok(()) => return true,
            Err(err) if attempt + 1 < RENAME_MAX_ATTEMPTS && is_transient_rename_error(&err) => {
                std::thread::sleep(RENAME_RETRY_DELAY);
            }
            Err(_) => break,
        }
    }
    let _ = fs::remove_file(&tmp);
    false
}

pub fn write_json_atomic(path: &PathBuf, value: &Value) -> bool {
    write_json_atomic_with_rename(path, value, |src, dst| fs::rename(src, dst))
}

pub fn read_state_atomic() -> Option<Value> {
    let _guard = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    read_json_file(&state_file())
}

pub fn save_state_to_path(path: &PathBuf, value: &Value) -> bool {
    let _guard = state_lock().lock().unwrap_or_else(|e| e.into_inner());
    write_json_atomic(path, value)
}

pub fn save_state_atomic(value: &Value) -> bool {
    save_state_to_path(&state_file(), value)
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

pub fn patch_bounds_debounced(patch: Value) {
    {
        let mut pending = pending_bounds().lock().unwrap_or_else(|e| e.into_inner());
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
    }
    BOUNDS_FLUSHER_STARTED.get_or_init(|| {
        std::thread::Builder::new()
            .name("bounds-flusher".into())
            .spawn(|| loop {
                std::thread::sleep(Duration::from_millis(80));
                let due = {
                    let mut pending = pending_bounds().lock().unwrap_or_else(|e| e.into_inner());
                    match pending.as_ref() {
                        Some((_, ts)) if Instant::now() >= *ts => pending.take().map(|(v, _)| v),
                        _ => None,
                    }
                };
                if let Some(patch) = due {
                    patch_bounds(patch);
                }
            })
            .ok();
    });
}

pub fn flush_pending_bounds() {
    let pending_patch = {
        let mut pending = pending_bounds().lock().unwrap_or_else(|e| e.into_inner());
        pending.take().map(|(v, _)| v)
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
    use std::io;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    fn make_temp_test_dir(name: &str) -> PathBuf {
        let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "droid-tycoon-storage-test-{name}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    fn count_tmp_files(dir: &Path) -> usize {
        fs::read_dir(dir)
            .expect("read test dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .ends_with(".tmp")
            })
            .count()
    }

    #[test]
    fn write_json_atomic_writes_valid_json_and_cleans_tmp() {
        let dir = make_temp_test_dir("basic");
        let target = dir.join("droid-tycoon-state.json");
        let payload = json!({ "currentRebirth": 14, "cycleId": "RBC2" });

        assert!(write_json_atomic(&target, &payload));
        assert_eq!(read_json_file(&target), Some(payload));
        assert_eq!(count_tmp_files(&dir), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_json_atomic_retries_transient_rename_errors() {
        let dir = make_temp_test_dir("retry");
        let target = dir.join("droid-tycoon-state.json");
        let initial = json!({ "currentRebirth": 1 });
        assert!(write_json_atomic(&target, &initial));

        let updated = json!({ "currentRebirth": 9, "inventory": [{ "droidId": "R2-D2" }] });
        let attempts = AtomicUsize::new(0);
        let ok = write_json_atomic_with_rename(&target, &updated, |src, dst| {
            let n = attempts.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                Err(io::Error::new(io::ErrorKind::PermissionDenied, "locked"))
            } else if n == 1 {
                Err(io::Error::from_raw_os_error(32))
            } else {
                fs::rename(src, dst)
            }
        });

        assert!(ok);
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
        assert_eq!(read_json_file(&target), Some(updated));
        assert_eq!(count_tmp_files(&dir), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_json_atomic_preserves_existing_file_when_rename_fails() {
        let dir = make_temp_test_dir("preserve");
        let target = dir.join("droid-tycoon-state.json");
        let original = json!({ "currentRebirth": 25, "inventory": [{ "uid": "keep-me" }] });
        assert!(write_json_atomic(&target, &original));
        let original_raw = fs::read_to_string(&target).expect("read original");

        let failed_update = json!({ "currentRebirth": 99 });
        let attempts = AtomicUsize::new(0);
        let ok = write_json_atomic_with_rename(&target, &failed_update, |_src, _dst| {
            attempts.fetch_add(1, Ordering::SeqCst);
            Err(io::Error::new(io::ErrorKind::PermissionDenied, "persistent lock"))
        });

        assert!(!ok);
        assert_eq!(attempts.load(Ordering::SeqCst), RENAME_MAX_ATTEMPTS);
        assert_eq!(fs::read_to_string(&target).expect("read after fail"), original_raw);
        assert_eq!(read_json_file(&target), Some(original));
        assert_eq!(count_tmp_files(&dir), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_state_to_path_serializes_concurrent_writes() {
        let dir = make_temp_test_dir("concurrent");
        let target = Arc::new(dir.join("droid-tycoon-state.json"));
        let mut handles = Vec::new();

        for thread_id in 0..8usize {
            let target_clone = Arc::clone(&target);
            handles.push(std::thread::spawn(move || {
                for iter in 0..20usize {
                    let payload = json!({
                        "thread": thread_id,
                        "iter": iter,
                        "inventory": vec!["R2-D2", "BB-8", "CHOPPER"],
                    });
                    assert!(save_state_to_path(&target_clone, &payload));
                }
            }));
        }

        for h in handles {
            h.join().expect("thread join");
        }

        let final_val = read_json_file(&target).expect("final file must be valid JSON");
        assert!(final_val.get("thread").and_then(|v| v.as_u64()).is_some());
        assert!(final_val.get("iter").and_then(|v| v.as_u64()).is_some());
        assert_eq!(count_tmp_files(&dir), 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
