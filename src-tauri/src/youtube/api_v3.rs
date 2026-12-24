use crate::models::Track;
use crate::youtube::client::build_http_client;
use crate::youtube::parser::iso_duration;
use serde_json::Value;
use std::collections::HashMap;

pub async fn search_api_v3(
    q: &str,
    api_key: &str,
    page_token: &str,
    proxy_url: Option<&str>,
) -> Result<(Vec<Track>, String), String> {
    let client = build_http_client(proxy_url, 20)?;
    let mut url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=10&q={}&hl=zh-CN&key={}",
        urlencoding::encode(q),
        urlencoding::encode(api_key)
    );
    if !page_token.is_empty() {
        url.push_str("&pageToken=");
        url.push_str(&urlencoding::encode(page_token));
    }
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("API 请求失败: {}", e))?;
    let status = resp.status();
    let d: Value = resp
        .json()
        .await
        .map_err(|e| format!("API 响应解析失败: {}", e))?;
    if !status.is_success() {
        let msg = d
            .get("error")
            .and_then(|x| x.get("message"))
            .and_then(|x| x.as_str())
            .unwrap_or("YouTube API 错误");
        return Err(msg.to_string());
    }

    let next_token = d
        .get("nextPageToken")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();

    let mut base = Vec::new();
    let mut ids = Vec::new();
    if let Some(arr) = d.get("items").and_then(|x| x.as_array()) {
        for it in arr {
            let Some(vid) = it
                .get("id")
                .and_then(|x| x.get("videoId"))
                .and_then(|x| x.as_str())
            else {
                continue;
            };
            let title = it
                .get("snippet")
                .and_then(|x| x.get("title"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .replace("&amp;", "&")
                .replace("&#39;", "'")
                .replace("&quot;", "\"");
            let channel = it
                .get("snippet")
                .and_then(|x| x.get("channelTitle"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let pub_text = it
                .get("snippet")
                .and_then(|x| x.get("publishedAt"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            ids.push(vid.to_string());
            base.push(Track {
                video_id: vid.to_string(),
                title,
                channel,
                duration: String::new(),
                vc: 0,
                pub_text,
                source: "youtube".to_string(),
                thumb: String::new(),
                page: None,
                single_episode: None,
                local_path: None,
                local_folder: None,
                audio_url: None,
                feed_url: None,
            });
        }
    }

    if !ids.is_empty() {
        let dur_url = format!(
            "https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id={}&key={}",
            ids.join(","),
            urlencoding::encode(api_key)
        );
        if let Ok(r2) = client.get(dur_url).send().await {
            if let Ok(d2) = r2.json::<Value>().await {
                let mut dur_map = HashMap::new();
                if let Some(items) = d2.get("items").and_then(|x| x.as_array()) {
                    for v in items {
                        if let (Some(id), Some(iso)) = (
                            v.get("id").and_then(|x| x.as_str()),
                            v.get("contentDetails")
                                .and_then(|x| x.get("duration"))
                                .and_then(|x| x.as_str()),
                        ) {
                            dur_map.insert(id.to_string(), iso_duration(iso));
                        }
                    }
                }
                for t in &mut base {
                    if let Some(dur) = dur_map.get(&t.video_id) {
                        t.duration = dur.clone();
                    }
                }
            }
        }
    }

    Ok((base, next_token))
}
