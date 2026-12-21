use crate::engine::local_server::{ProxiedStream, StreamRegistry};
use crate::models::{StreamResolveResult, YtdlpStatus};
use crate::youtube::client::build_http_client;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn apply_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

pub fn app_ytdlp_path(app_data_dir: &Path) -> PathBuf {
    if cfg!(windows) {
        app_data_dir.join("bin").join("yt-dlp.exe")
    } else {
        app_data_dir.join("bin").join("yt-dlp")
    }
}

pub fn find_ytdlp(app_data_dir: &Path) -> Option<PathBuf> {
    let bin_name = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };

    // 1. 可执行文件同目录 binaries/
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p1 = dir.join("binaries").join(bin_name);
            if p1.is_file() {
                return Some(p1);
            }
            let p2 = dir.join(bin_name);
            if p2.is_file() {
                return Some(p2);
            }
        }
    }

    // 2. 用户数据目录 bin/
    let p_data = app_ytdlp_path(app_data_dir);
    if p_data.is_file() {
        return Some(p_data);
    }

    // 3. 系统 PATH
    if let Ok(paths) = std::env::var("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

pub async fn check_status(app_data_dir: &Path) -> YtdlpStatus {
    let Some(path) = find_ytdlp(app_data_dir) else {
        return YtdlpStatus {
            installed: false,
            path: None,
            version: None,
        };
    };

    let mut cmd = Command::new(&path);
    cmd.arg("--version");
    apply_no_window(&mut cmd);

    let version = match tokio::time::timeout(Duration::from_secs(6), cmd.output()).await {
        Ok(Ok(out)) if out.status.success() => {
            let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if v.is_empty() { None } else { Some(v) }
        }
        _ => None,
    };

    YtdlpStatus {
        installed: true,
        path: Some(path.to_string_lossy().to_string()),
        version,
    }
}

pub async fn resolve_audio_stream(
    video_id: &str,
    engine_mode: &str,
    proxy_url: Option<&str>,
    app_data_dir: &Path,
    local_port: u16,
    registry: &StreamRegistry,
) -> StreamResolveResult {
    if engine_mode == "iframe" {
        return StreamResolveResult {
            engine: "iframe".to_string(),
            stream_url: None,
            title: None,
            channel: None,
            duration: None,
            fallback_reason: None,
        };
    }

    let Some(ytdlp_path) = find_ytdlp(app_data_dir) else {
        return StreamResolveResult {
            engine: "iframe".to_string(),
            stream_url: None,
            title: None,
            channel: None,
            duration: None,
            fallback_reason: Some("未检测到 yt-dlp，已切换内嵌兼容模式".to_string()),
        };
    };

    let watch_url = format!("https://www.youtube.com/watch?v={}", video_id);
    let mut cmd = Command::new(&ytdlp_path);
    cmd.args([
        "-f",
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
        "--no-playlist",
        "-j",
        "--no-warnings",
    ]);
    if let Some(p) = proxy_url {
        cmd.args(["--proxy", p]);
    }
    cmd.arg(&watch_url);
    apply_no_window(&mut cmd);

    let output = match tokio::time::timeout(Duration::from_secs(22), cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => {
            return StreamResolveResult {
                engine: "iframe".to_string(),
                stream_url: None,
                title: None,
                channel: None,
                duration: None,
                fallback_reason: Some(format!("yt-dlp 启动失败: {}", e)),
            };
        }
        Err(_) => {
            return StreamResolveResult {
                engine: "iframe".to_string(),
                stream_url: None,
                title: None,
                channel: None,
                duration: None,
                fallback_reason: Some("yt-dlp 解析超时，已自动降级内嵌兼容".to_string()),
            };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let brief: String = stderr.lines().last().unwrap_or("风控或解析失败").chars().take(80).collect();
        return StreamResolveResult {
            engine: "iframe".to_string(),
            stream_url: None,
            title: None,
            channel: None,
            duration: None,
            fallback_reason: Some(format!("音频流解析失败（{}），已切换内嵌兜底", brief)),
        };
    }

    let Ok(info) = serde_json::from_slice::<Value>(&output.stdout) else {
        return StreamResolveResult {
            engine: "iframe".to_string(),
            stream_url: None,
            title: None,
            channel: None,
            duration: None,
            fallback_reason: Some("yt-dlp 返回数据无效，已切换内嵌兜底".to_string()),
        };
    };

    let Some(raw_url) = info.get("url").and_then(|x| x.as_str()) else {
        return StreamResolveResult {
            engine: "iframe".to_string(),
            stream_url: None,
            title: None,
            channel: None,
            duration: None,
            fallback_reason: Some("未提取到音频直链，已切换内嵌兜底".to_string()),
        };
    };

    let mut headers = HashMap::new();
    if let Some(obj) = info.get("http_headers").and_then(|x| x.as_object()) {
        for (k, v) in obj {
            if let Some(vs) = v.as_str() {
                headers.insert(k.clone(), vs.to_string());
            }
        }
    }

    let created_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let token = registry
        .register(ProxiedStream {
            target_url: raw_url.to_string(),
            headers,
            proxy_url: proxy_url.map(|s| s.to_string()),
            created_at,
        })
        .await;

    let stream_url = format!("http://127.0.0.1:{}/stream?token={}", local_port, token);
    let title = info.get("title").and_then(|x| x.as_str()).map(|s| s.to_string());
    let channel = info
        .get("uploader")
        .or_else(|| info.get("channel"))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string());
    let duration = info.get("duration").and_then(|x| x.as_u64());

    StreamResolveResult {
        engine: "stream".to_string(),
        stream_url: Some(stream_url),
        title,
        channel,
        duration,
        fallback_reason: None,
    }
}

pub async fn update_ytdlp(app_data_dir: &Path, proxy_url: Option<&str>) -> Result<YtdlpStatus, String> {
    let target = app_ytdlp_path(app_data_dir);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("创建引擎目录失败: {}", e))?;
    }

    let dl_url = if cfg!(windows) {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    } else {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    };

    let client = build_http_client(proxy_url, 120)?;
    let resp = client
        .get(dl_url)
        .send()
        .await
        .map_err(|e| format!("下载 yt-dlp 失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("下载 yt-dlp 失败: HTTP {}", resp.status().as_u16()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取 yt-dlp 下载内容失败: {}", e))?;
    if bytes.len() < 100_000 {
        return Err("下载的 yt-dlp 文件异常偏小，请检查网络/代理".to_string());
    }

    let tmp = target.with_extension("download.tmp");
    let mut file = fs::File::create(&tmp)
        .await
        .map_err(|e| format!("创建临时文件失败: {}", e))?;
    file.write_all(&bytes)
        .await
        .map_err(|e| format!("写入 yt-dlp 失败: {}", e))?;
    file.flush().await.ok();
    drop(file);

    if target.exists() {
        let _ = fs::remove_file(&target).await;
    }
    fs::rename(&tmp, &target)
        .await
        .map_err(|e| format!("替换 yt-dlp 失败: {}", e))?;

    Ok(check_status(app_data_dir).await)
}
