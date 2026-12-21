use crate::youtube::client::build_http_client;
use serde_json::Value;

pub async fn fetch_suggest(q: &str, proxy_url: Option<&str>) -> Result<Vec<String>, String> {
    let client = build_http_client(proxy_url, 8)?;
    let url = format!(
        "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=zh-CN&q={}",
        urlencoding::encode(q)
    );
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("联想请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let val: Value = resp
        .json()
        .await
        .map_err(|e| format!("联想解析失败: {}", e))?;
    let list = val
        .get(1)
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .filter(|s| !s.is_empty())
                .take(8)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(list)
}
