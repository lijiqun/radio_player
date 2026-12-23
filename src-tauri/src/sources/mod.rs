pub mod local;
pub mod podcast;

/// 统一规范化音源类型，兼容旧数据通过 videoId 前缀自动推断
#[allow(dead_code)]
pub fn normalize_source(raw: &str, video_id: &str) -> &'static str {
    let s = raw.trim().to_ascii_lowercase();
    match s.as_str() {
        "bilibili" => "bilibili",
        "youtube" => "youtube",
        "local" => "local",
        "podcast" => "podcast",
        _ => {
            if video_id.starts_with("local:") {
                "local"
            } else if video_id.starts_with("pod:") {
                "podcast"
            } else if crate::bilibili::is_bvid(video_id) {
                "bilibili"
            } else {
                "youtube"
            }
        }
    }
}
