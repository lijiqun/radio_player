use once_cell::sync::OnceCell;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

static LOG_PATH: OnceCell<PathBuf> = OnceCell::new();

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 初始化轻量启动诊断日志（`<app_data_dir>/startup.log`）
pub fn init(app_data_dir: &Path) {
    let _ = fs::create_dir_all(app_data_dir);
    let path = app_data_dir.join("startup.log");
    let _ = LOG_PATH.set(path.clone());
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
    {
        let _ = writeln!(f, "[{}] [boot] radio_player startup log initialized", now_ms());
    }
}

/// 追加单行诊断日志；静默忽略 IO 错误，绝不 panic
pub fn log(tag: &str, msg: &str) {
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "[{}] [{}] {}", now_ms(), tag, msg);
    }
}
