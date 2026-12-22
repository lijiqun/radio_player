use crate::engine::local_server::{ProxiedStream, StreamRegistry};
use crate::models::{StreamResolveResult, YtdlpStatus};
use crate::youtube::client::build_http_client;
use once_cell::sync::Lazy;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::Mutex as AsyncMutex;

static YTDLP_DOWNLOAD_LOCK: Lazy<AsyncMutex<()>> = Lazy::new(|| AsyncMutex::new(()));
static BOT_BLOCKED_KEY: Lazy<std::sync::Mutex<Option<String>>> =
    Lazy::new(|| std::sync::Mutex::new(None));

pub fn clear_bot_block_cache() {
    if let Ok(mut guard) = BOT_BLOCKED_KEY.lock() {
        *guard = None;
    }
}

fn is_bot_check_error(msg: &str) -> bool {
    let lower = msg.to_lowercase();
    lower.contains("sign in to confirm") || lower.contains("not a bot")
}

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

pub fn cookies_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("cookies.txt")
}

pub fn auto_cookies_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("yt_web_cookies.txt")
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

/// 探测本机可用的 JS Runtime：deno 为 yt-dlp 默认启用（返回 None），仅在无 deno 且有 node 时返回 Some("node")
fn detect_js_runtime() -> Option<&'static str> {
    let paths = std::env::var("PATH").ok()?;
    let deno_name = if cfg!(windows) { "deno.exe" } else { "deno" };
    let node_name = if cfg!(windows) { "node.exe" } else { "node" };
    let mut has_node = false;
    for dir in std::env::split_paths(&paths) {
        if dir.join(deno_name).is_file() {
            return None;
        }
        if dir.join(node_name).is_file() {
            has_node = true;
        }
    }
    if has_node {
        Some("node")
    } else {
        None
    }
}

/// 确保本地 yt-dlp 可用；若缺失则加单飞锁自动下载一次
pub async fn ensure_ytdlp_ready(
    app: &AppHandle,
    app_data_dir: &Path,
    proxy_url: Option<&str>,
    notify_user: bool,
) -> Result<PathBuf, String> {
    if let Some(p) = find_ytdlp(app_data_dir) {
        return Ok(p);
    }

    let _guard = YTDLP_DOWNLOAD_LOCK.lock().await;
    if let Some(p) = find_ytdlp(app_data_dir) {
        return Ok(p);
    }

    if notify_user {
        let _ = app.emit(
            "toast:notify",
            serde_json::json!({
                "msg": "首次播放：正在自动安装纯音频引擎 yt-dlp（仅需一次）…",
                "level": "info"
            }),
        );
    }
    crate::diag::log(
        "ytdlp",
        &format!("auto downloading yt-dlp binary (proxy={:?})", proxy_url),
    );

    match update_ytdlp(app_data_dir, proxy_url).await {
        Ok(status) => {
            crate::diag::log(
                "ytdlp",
                &format!("auto download ok: version={:?}", status.version),
            );
            let _ = app.emit("ytdlp:status-changed", &status);
            if notify_user {
                let _ = app.emit(
                    "toast:notify",
                    serde_json::json!({
                        "msg": "纯音频引擎 yt-dlp 安装完成",
                        "level": "success"
                    }),
                );
            }
            find_ytdlp(app_data_dir).ok_or_else(|| "下载完成后未找到 yt-dlp 可执行文件".to_string())
        }
        Err(e) => {
            crate::diag::log("ytdlp", &format!("auto download failed: {}", e));
            Err(e)
        }
    }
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

fn extract_direct_stream(info: &Value) -> Option<(String, HashMap<String, String>, String)> {
    let chosen = info
        .get("url")
        .and_then(|x| x.as_str())
        .map(|u| (u, info))
        .or_else(|| {
            let first = info.get("requested_formats")?.as_array()?.first()?;
            let u = first.get("url")?.as_str()?;
            Some((u, first))
        })?;

    let (raw_url, meta_obj) = chosen;
    let url_lower = raw_url.to_lowercase();
    let proto = meta_obj
        .get("protocol")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    if url_lower.contains(".m3u8") || proto.contains("m3u8") {
        return None;
    }

    let mut headers = HashMap::new();
    if let Some(obj) = meta_obj
        .get("http_headers")
        .or_else(|| info.get("http_headers"))
        .and_then(|x| x.as_object())
    {
        for (k, v) in obj {
            if let Some(vs) = v.as_str() {
                headers.insert(k.clone(), vs.to_string());
            }
        }
    }

    let fmt_desc = format!(
        "format_id={} ext={} protocol={}",
        meta_obj.get("format_id").and_then(|x| x.as_str()).unwrap_or("?"),
        meta_obj.get("ext").and_then(|x| x.as_str()).unwrap_or("?"),
        proto
    );

    Some((raw_url.to_string(), headers, fmt_desc))
}

async fn run_ytdlp_json(
    ytdlp_path: &Path,
    watch_url: &str,
    format_spec: &str,
    proxy_url: Option<&str>,
    js_runtime: Option<&str>,
    extractor_args: Option<&str>,
    cookie_args: &[String],
    label: &str,
) -> Result<(Value, String, HashMap<String, String>), String> {
    let mut cmd = Command::new(ytdlp_path);
    cmd.args(["-f", format_spec, "--no-playlist", "-j", "--no-warnings"]);
    if let Some(rt) = js_runtime {
        cmd.args(["--js-runtimes", rt, "--remote-components", "ejs:github"]);
    }
    if let Some(ea) = extractor_args {
        cmd.args(["--extractor-args", ea]);
    }
    if !cookie_args.is_empty() {
        cmd.args(cookie_args);
    }
    if let Some(p) = proxy_url {
        cmd.args(["--proxy", p]);
    }
    cmd.arg(watch_url);
    apply_no_window(&mut cmd);

    let output = tokio::time::timeout(Duration::from_secs(24), cmd.output())
        .await
        .map_err(|_| format!("{}: yt-dlp 解析超时", label))?
        .map_err(|e| format!("{}: yt-dlp 启动失败: {}", label, e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let brief: String = stderr
            .lines()
            .last()
            .unwrap_or("风控或解析失败")
            .chars()
            .take(160)
            .collect();
        crate::diag::log("ytdlp", &format!("{} failed: {}", label, brief));
        return Err(brief);
    }

    let info = serde_json::from_slice::<Value>(&output.stdout)
        .map_err(|_| format!("{}: yt-dlp 返回 JSON 无效", label))?;

    let Some((raw_url, headers, fmt_desc)) = extract_direct_stream(&info) else {
        crate::diag::log("ytdlp", &format!("{} returned no direct non-m3u8 URL", label));
        return Err(format!("{}: 未提取到 HTTP 音频直链（已排除 m3u8）", label));
    };

    crate::diag::log("ytdlp", &format!("{} ok: {}", label, fmt_desc));
    Ok((info, raw_url, headers))
}

pub async fn resolve_audio_stream(
    app: &AppHandle,
    video_id: &str,
    engine_mode: &str,
    proxy_url: Option<&str>,
    cookie_source: &str,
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

    let mut cookie_args: Vec<String> = Vec::new();
    match cookie_source.trim() {
        "file" => {
            let cf = cookies_file_path(app_data_dir);
            if cf.is_file() {
                cookie_args.push("--cookies".to_string());
                cookie_args.push(cf.to_string_lossy().to_string());
            }
        }
        "firefox" | "edge" | "chrome" | "brave" => {
            cookie_args.push("--cookies-from-browser".to_string());
            cookie_args.push(cookie_source.trim().to_string());
        }
        _ => {
            let auto_cf = auto_cookies_file_path(app_data_dir);
            if auto_cf.is_file() {
                cookie_args.push("--cookies".to_string());
                cookie_args.push(auto_cf.to_string_lossy().to_string());
                crate::diag::log("ytdlp", "using auto-synced yt_web cookies");
            }
        }
    }

    let cookie_tag = if cookie_args.is_empty() {
        "none"
    } else {
        "with_cookies"
    };
    let cache_key = format!("{}|{}|{}", proxy_url.unwrap_or(""), cookie_source.trim(), cookie_tag);
    if engine_mode == "auto" {
        let cached = BOT_BLOCKED_KEY
            .lock()
            .ok()
            .map(|g| g.as_deref() == Some(cache_key.as_str()))
            .unwrap_or(false);
        if cached {
            crate::diag::log(
                "ytdlp",
                "ytdlp skipped (cached bot-check for current proxy/cookie), using yt_web directly",
            );
            return StreamResolveResult {
                engine: "iframe".to_string(),
                stream_url: None,
                title: None,
                channel: None,
                duration: None,
                fallback_reason: None,
            };
        }
    }

    let ytdlp_path = match find_ytdlp(app_data_dir) {
        Some(p) => p,
        None => match tokio::time::timeout(
            Duration::from_secs(75),
            ensure_ytdlp_ready(app, app_data_dir, proxy_url, true),
        )
        .await
        {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => {
                return StreamResolveResult {
                    engine: "iframe".to_string(),
                    stream_url: None,
                    title: None,
                    channel: None,
                    duration: None,
                    fallback_reason: Some(format!("自动安装 yt-dlp 失败（{}），已切至网页引擎", e)),
                };
            }
            Err(_) => {
                return StreamResolveResult {
                    engine: "iframe".to_string(),
                    stream_url: None,
                    title: None,
                    channel: None,
                    duration: None,
                    fallback_reason: Some("自动安装 yt-dlp 超时，已切至网页引擎".to_string()),
                };
            }
        },
    };

    let watch_url = format!("https://www.youtube.com/watch?v={}", video_id);
    let js_runtime = detect_js_runtime();

    let primary_fmt = "bestaudio[ext=m4a][protocol^=http]/bestaudio[ext=webm][protocol^=http]/bestaudio[protocol^=http]/best[ext=mp4][protocol^=http]/best[protocol^=http]";
    let attempt1 = run_ytdlp_json(
        &ytdlp_path,
        &watch_url,
        primary_fmt,
        proxy_url,
        js_runtime,
        None,
        &cookie_args,
        "attempt1",
    )
    .await;

    let (info, raw_url, headers) = match attempt1 {
        Ok(res) => res,
        Err(first_err) => {
            if first_err.contains("已排除 m3u8") {
                crate::diag::log("ytdlp", "attempt1 returned livestream m3u8; switching directly to yt_web");
                return StreamResolveResult {
                    engine: "iframe".to_string(),
                    stream_url: None,
                    title: None,
                    channel: None,
                    duration: None,
                    fallback_reason: Some("直播流自动切至网页引擎播放".to_string()),
                };
            }
            if is_bot_check_error(&first_err) {
                if let Ok(mut guard) = BOT_BLOCKED_KEY.lock() {
                    *guard = Some(cache_key.clone());
                }
                crate::diag::log("ytdlp", "attempt1 hit bot-check; skipping attempt2 and caching key");
                return StreamResolveResult {
                    engine: "iframe".to_string(),
                    stream_url: None,
                    title: None,
                    channel: None,
                    duration: None,
                    fallback_reason: Some("代理节点触发 YouTube 校验，已自动切至网页引擎播放".to_string()),
                };
            }
            let fallback_fmt = "bestaudio[protocol^=http]/best[ext=mp4][protocol^=http]/best[protocol^=http]";
            match run_ytdlp_json(
                &ytdlp_path,
                &watch_url,
                fallback_fmt,
                proxy_url,
                None,
                Some("youtube:player_client=android_vr,ios,web"),
                &cookie_args,
                "attempt2",
            )
            .await
            {
                Ok(res) => res,
                Err(second_err) => {
                    let combined = format!("{} | {}", first_err, second_err);
                    let reason = if is_bot_check_error(&second_err) || is_bot_check_error(&combined) {
                        if let Ok(mut guard) = BOT_BLOCKED_KEY.lock() {
                            *guard = Some(cache_key.clone());
                        }
                        "代理节点触发 YouTube 校验，已自动切至网页引擎播放".to_string()
                    } else {
                        let brief: String = combined.chars().take(90).collect();
                        format!("音频流解析失败（{}），已切至网页引擎", brief)
                    };
                    return StreamResolveResult {
                        engine: "iframe".to_string(),
                        stream_url: None,
                        title: None,
                        channel: None,
                        duration: None,
                        fallback_reason: Some(reason),
                    };
                }
            }
        }
    };

    let created_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let token = registry
        .register(ProxiedStream {
            target_url: raw_url,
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
