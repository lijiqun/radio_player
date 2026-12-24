use crate::models::AppSettings;
use std::time::Duration;

/// 规范化代理地址，确保具备 scheme（默认 http://）
pub fn normalize_proxy_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // 兼容 Windows 注册表多协议格式："http=127.0.0.1:7890;https=127.0.0.1:7890"
    let candidate = if trimmed.contains('=') {
        let mut pick = None;
        for part in trimmed.split(';') {
            let p = part.trim();
            if let Some(rest) = p.strip_prefix("https=") {
                pick = Some(rest.trim());
                break;
            }
            if let Some(rest) = p.strip_prefix("http=") {
                pick = Some(rest.trim());
            } else if pick.is_none() {
                if let Some((_, rest)) = p.split_once('=') {
                    pick = Some(rest.trim());
                }
            }
        }
        pick.unwrap_or(trimmed)
    } else {
        trimmed
    };

    if candidate.is_empty() {
        return None;
    }
    if candidate.starts_with("http://")
        || candidate.starts_with("https://")
        || candidate.starts_with("socks5://")
        || candidate.starts_with("socks5h://")
    {
        Some(candidate.to_string())
    } else {
        Some(format!("http://{}", candidate))
    }
}

#[cfg(windows)]
pub fn detect_system_proxy() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
    {
        let enabled: u32 = hkcu.get_value("ProxyEnable").unwrap_or(0);
        if enabled == 1 {
            if let Ok(server) = hkcu.get_value::<String, _>("ProxyServer") {
                if let Some(url) = normalize_proxy_url(&server) {
                    return Some(url);
                }
            }
        }
    }
    env_proxy()
}

#[cfg(not(windows))]
pub fn detect_system_proxy() -> Option<String> {
    env_proxy()
}

fn env_proxy() -> Option<String> {
    for k in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"] {
        if let Ok(v) = std::env::var(k) {
            if let Some(url) = normalize_proxy_url(&v) {
                return Some(url);
            }
        }
    }
    None
}

pub fn resolve_effective_proxy(settings: &AppSettings) -> Option<String> {
    match settings.proxy_mode.as_str() {
        "direct" => None,
        "custom" => normalize_proxy_url(&settings.custom_proxy),
        _ => detect_system_proxy(),
    }
}

pub fn build_http_client_with_connect_timeout(
    proxy_url: Option<&str>,
    connect_timeout_secs: u64,
    timeout_secs: u64,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(connect_timeout_secs))
        .timeout(Duration::from_secs(timeout_secs))
        .pool_idle_timeout(Duration::from_secs(90))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");

    if let Some(p) = proxy_url {
        let proxy = reqwest::Proxy::all(p).map_err(|e| format!("代理地址无效 ({}): {}", p, e))?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }

    builder.build().map_err(|e| format!("初始化 HTTP 客户端失败: {}", e))
}

pub fn build_http_client(proxy_url: Option<&str>, timeout_secs: u64) -> Result<reqwest::Client, String> {
    build_http_client_with_connect_timeout(proxy_url, timeout_secs.min(6), timeout_secs)
}

/// 专用于长音频流转发的 HTTP 客户端：仅限制短建连超时（4s 防撞死节点卡死），不设总超时以免播放 60s 后断流
pub fn build_stream_http_client(proxy_url: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .pool_idle_timeout(Duration::from_secs(90))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");

    if let Some(p) = proxy_url {
        let proxy = reqwest::Proxy::all(p).map_err(|e| format!("代理地址无效 ({}): {}", p, e))?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }

    builder
        .build()
        .map_err(|e| format!("初始化音频流 HTTP 客户端失败: {}", e))
}
