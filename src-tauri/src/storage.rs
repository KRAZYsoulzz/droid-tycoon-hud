use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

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
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, &serialized).is_ok() {
        if fs::rename(&tmp, path).is_ok() {
            return true;
        }
        let _ = fs::remove_file(&tmp);
    }
    fs::write(path, serialized).is_ok()
}

pub fn patch_bounds(patch: Value) {
    let mut cur = read_json_file(&bounds_file()).unwrap_or_else(|| json!({}));
    if let (Some(dst), Some(src)) = (cur.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let _ = write_json_atomic(&bounds_file(), &cur);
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
