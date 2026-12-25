use crate::models::{PersistedState, Track};
use once_cell::sync::Lazy;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CandidateOrigin {
    OfficialRelated,
    KeywordSearch,
}

#[derive(Debug, Clone)]
pub struct SimilarCandidate {
    pub track: Track,
    pub origin: CandidateOrigin,
    pub origin_rank: usize,
}

static STOP_WORDS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "the", "and", "for", "with", "from", "that", "this", "your", "you", "are", "was", "were",
        "have", "has", "not", "but", "into", "about", "how", "why", "what", "when", "who",
        "playlist", "official", "video", "audio", "music", "mv", "pv", "hd", "4k", "full", "live",
        "ver", "version", "mix", "part", "ep", "vol", "feat", "ft", "youtube", "bilibili",
        "完整版", "纯享", "纯享版", "合集", "视频", "音频", "分享", "高清", "超清", "现场",
        "现场版", "官方", "正片", "最新", "精选", "推荐", "合辑", "播放列表", "含倒计时", "倒计时",
        "适合", "拍照手机", "视频手机", "免费", "上传", "sharing", "camera", "phone", "free", "upload",
    ]
    .into_iter()
    .collect()
});

static GENERIC_QUERY_TAGS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "bgm", "音乐", "视频", "生活", "日常", "记录", "vlog", "原创", "分享", "自制", "综合",
        "娱乐", "知识", "科技", "社会", "热点", "直播", "回放", "合集", "翻唱", "推荐", "playlist",
        "music", "official", "mv", "live", "full", "4k", "hd",
    ]
    .into_iter()
    .collect()
});

pub fn parse_duration_to_secs(raw: &str) -> u64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    let parts: Vec<u64> = trimmed
        .split(':')
        .filter_map(|p| p.trim().parse::<u64>().ok())
        .collect();
    match parts.len() {
        2 => parts[0] * 60 + parts[1],
        3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
        _ => 0,
    }
}

fn is_cjk(ch: char) -> bool {
    matches!(ch as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF
    )
}

fn is_date_or_episode_noise(tok: &str) -> bool {
    let lower = tok.to_ascii_lowercase();
    if lower.chars().all(|c| c.is_ascii_digit()) {
        return true;
    }
    if lower.len() == 8 && lower.chars().all(|c| c.is_ascii_digit()) {
        return true;
    }
    if let Some(rest) = lower.strip_prefix('p').or_else(|| lower.strip_prefix("ep")).or_else(|| lower.strip_prefix("vol")) {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    false
}

fn is_stop_word(tok: &str) -> bool {
    let lower = tok.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    STOP_WORDS.contains(lower.as_str()) || is_date_or_episode_noise(&lower)
}

/// 从标题/描述中提取低噪声中英文关键词（保留顺序并去重）
pub fn extract_keywords(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    let mut push_tok = |raw: &str| {
        let tok = raw.trim().to_ascii_lowercase();
        let char_len = tok.chars().count();
        if char_len < 2 || char_len > 14 || is_stop_word(&tok) {
            return;
        }
        if seen.insert(tok.clone()) {
            out.push(tok);
        }
    };

    let mut cur_ascii = String::new();
    let mut cur_cjk = String::new();

    let flush_ascii = |buf: &mut String, push: &mut dyn FnMut(&str)| {
        if !buf.is_empty() {
            push(buf);
            buf.clear();
        }
    };

    let flush_cjk = |buf: &mut String, push: &mut dyn FnMut(&str)| {
        if buf.is_empty() {
            return;
        }
        let chars: Vec<char> = buf.chars().collect();
        let n = chars.len();
        if (2..=6).contains(&n) {
            let s: String = chars.iter().collect();
            push(&s);
        } else if n > 6 {
            // 长句切取首段 2~4 字及滑窗 2 字核心词，最多 4 个避免噪声淹没
            let mut added = 0usize;
            for step in (0..n.saturating_sub(2)).step_by(2) {
                if added >= 4 {
                    break;
                }
                let end = (step + 3).min(n);
                let s: String = chars[step..end].iter().collect();
                if !is_stop_word(&s) {
                    push(&s);
                    added += 1;
                }
            }
        }
        buf.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' {
            flush_cjk(&mut cur_cjk, &mut push_tok);
            cur_ascii.push(ch);
        } else if is_cjk(ch) {
            flush_ascii(&mut cur_ascii, &mut push_tok);
            cur_cjk.push(ch);
        } else {
            flush_ascii(&mut cur_ascii, &mut push_tok);
            flush_cjk(&mut cur_cjk, &mut push_tok);
        }
    }
    flush_ascii(&mut cur_ascii, &mut push_tok);
    flush_cjk(&mut cur_cjk, &mut push_tok);

    out.truncate(16);
    out
}

/// 生成顶部可点击标签胶囊列表：优先官方标签，不足时用标题关键词补齐
pub fn build_display_tags(
    official_tags: &[String],
    seed_title: &str,
    max_tags: usize,
) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    for t in official_tags {
        let trimmed = t.trim().trim_start_matches('#').trim();
        let len = trimmed.chars().count();
        if len < 2 || len > 14 {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if is_stop_word(&lower) {
            continue;
        }
        if seen.insert(lower) {
            out.push(trimmed.to_string());
            if out.len() >= max_tags {
                return out;
            }
        }
    }

    for kw in extract_keywords(seed_title) {
        if seen.insert(kw.clone()) {
            out.push(kw);
            if out.len() >= max_tags {
                break;
            }
        }
    }

    out
}

/// 生成扩展搜索 query（过滤泛词噪声，控制在 36 字符内）
pub fn build_expansion_query(official_tags: &[String], seed_title: &str) -> String {
    let mut picked: Vec<String> = Vec::new();
    let mut seen = HashSet::new();

    fn try_add_word(
        picked: &mut Vec<String>,
        seen: &mut HashSet<String>,
        raw: &str,
        allow_generic: bool,
    ) -> bool {
        let s = raw.trim().trim_start_matches('#').trim();
        let len = s.chars().count();
        if len < 2 || len > 12 {
            return false;
        }
        let lower = s.to_ascii_lowercase();
        if is_stop_word(&lower) {
            return false;
        }
        if !allow_generic && GENERIC_QUERY_TAGS.contains(lower.as_str()) {
            return false;
        }
        if !seen.insert(lower) {
            return false;
        }
        let cur_len: usize = picked.iter().map(|x| x.chars().count() + 1).sum();
        if !picked.is_empty() && cur_len + len > 36 {
            return false;
        }
        picked.push(s.to_string());
        true
    }

    for t in official_tags {
        try_add_word(&mut picked, &mut seen, t, false);
        if picked.len() >= 3 {
            break;
        }
    }
    if picked.len() < 2 {
        for kw in extract_keywords(seed_title) {
            try_add_word(&mut picked, &mut seen, &kw, false);
            if picked.len() >= 3 {
                break;
            }
        }
    }
    if picked.is_empty() {
        for t in official_tags {
            if try_add_word(&mut picked, &mut seen, t, true) && picked.len() >= 2 {
                break;
            }
        }
    }
    if picked.is_empty() {
        for kw in extract_keywords(seed_title) {
            if try_add_word(&mut picked, &mut seen, &kw, true) && picked.len() >= 2 {
                break;
            }
        }
    }
    picked.join(" ")
}

#[derive(Debug, Clone, Default)]
pub struct TasteProfile {
    pub author_weights: HashMap<String, f64>,
    pub token_weights: HashMap<String, f64>,
    pub preferred_duration_secs: Option<u64>,
    pub known_ids: HashSet<String>,
    pub recent_ids: HashSet<String>,
}

fn track_source_norm(t: &Track) -> &str {
    if t.source.trim().is_empty() {
        "youtube"
    } else {
        t.source.trim()
    }
}

fn normalize_author_key(author: &str) -> String {
    author.trim().to_ascii_lowercase()
}

fn add_track_to_profile(
    t: &Track,
    base_weight: f64,
    target_source: &str,
    author_weights: &mut HashMap<String, f64>,
    token_weights: &mut HashMap<String, f64>,
    durations: &mut Vec<u64>,
) {
    let same_src = track_source_norm(t).eq_ignore_ascii_case(target_source);
    let w = if same_src { base_weight } else { base_weight * 0.4 };

    let author_key = normalize_author_key(&t.channel);
    if !author_key.is_empty() {
        *author_weights.entry(author_key).or_insert(0.0) += w;
    }

    for kw in extract_keywords(&t.title) {
        *token_weights.entry(kw).or_insert(0.0) += w;
    }

    if same_src {
        let secs = parse_duration_to_secs(&t.duration);
        if secs > 0 {
            durations.push(secs);
        }
    }
}

impl TasteProfile {
    pub fn from_state(state: &PersistedState, target_source: &str) -> Self {
        let mut author_weights = HashMap::new();
        let mut token_weights = HashMap::new();
        let mut durations = Vec::new();
        let mut known_ids = HashSet::new();
        let mut recent_ids = HashSet::new();

        for t in &state.favorites {
            if !t.video_id.is_empty() {
                known_ids.insert(t.video_id.clone());
            }
            add_track_to_profile(t, 3.0, target_source, &mut author_weights, &mut token_weights, &mut durations);
        }
        for t in &state.queue {
            if !t.video_id.is_empty() {
                known_ids.insert(t.video_id.clone());
            }
            add_track_to_profile(t, 1.5, target_source, &mut author_weights, &mut token_weights, &mut durations);
        }
        for t in &state.recent_history {
            if !t.video_id.is_empty() && !known_ids.contains(&t.video_id) {
                recent_ids.insert(t.video_id.clone());
            }
            add_track_to_profile(t, 2.0, target_source, &mut author_weights, &mut token_weights, &mut durations);
        }

        let max_author = author_weights.values().copied().fold(0.0_f64, f64::max);
        if max_author > 0.0 {
            for v in author_weights.values_mut() {
                *v /= max_author;
            }
        }
        let max_tok = token_weights.values().copied().fold(0.0_f64, f64::max);
        if max_tok > 0.0 {
            for v in token_weights.values_mut() {
                *v /= max_tok;
            }
        }

        let preferred_duration_secs = if durations.is_empty() {
            None
        } else {
            durations.sort_unstable();
            Some(durations[durations.len() / 2])
        };

        Self {
            author_weights,
            token_weights,
            preferred_duration_secs,
            known_ids,
            recent_ids,
        }
    }
}

struct MergedCandidate {
    track: Track,
    has_official: bool,
    has_search: bool,
    best_official_rank: usize,
    best_search_rank: usize,
}

fn duration_affinity(cand_secs: u64, ref_secs: u64) -> f64 {
    if cand_secs == 0 || ref_secs == 0 {
        return 0.0;
    }
    let ratio = (cand_secs as f64 / ref_secs as f64).ln().abs();
    if ratio <= 0.65 {
        1.0 - (ratio / 0.65)
    } else {
        0.0
    }
}

/// 合并双路候选、过滤已知/种子曲目、按本地喜好画像重排并做同作者多样性限频
pub fn rank_similar_candidates(
    seed_video_id: &str,
    seed_title: &str,
    seed_duration_secs: u64,
    official_tags: &[String],
    candidates: Vec<SimilarCandidate>,
    profile: &TasteProfile,
    limit: usize,
) -> (Vec<Track>, usize) {
    let mut merged: HashMap<String, MergedCandidate> = HashMap::new();
    let mut filtered_ids = HashSet::new();

    for c in candidates {
        let vid = c.track.video_id.trim();
        if vid.is_empty() || vid == seed_video_id {
            continue;
        }
        if profile.known_ids.contains(vid) {
            filtered_ids.insert(vid.to_string());
            continue;
        }
        let entry = merged.entry(vid.to_string()).or_insert_with(|| MergedCandidate {
            track: c.track.clone(),
            has_official: false,
            has_search: false,
            best_official_rank: usize::MAX,
            best_search_rank: usize::MAX,
        });
        if entry.track.thumb.is_empty() && !c.track.thumb.is_empty() {
            entry.track.thumb = c.track.thumb.clone();
        }
        if entry.track.duration.is_empty() && !c.track.duration.is_empty() {
            entry.track.duration = c.track.duration.clone();
        }
        if entry.track.vc == 0 && c.track.vc > 0 {
            entry.track.vc = c.track.vc;
        }
        if entry.track.pub_text.is_empty() && !c.track.pub_text.is_empty() {
            entry.track.pub_text = c.track.pub_text.clone();
        }
        match c.origin {
            CandidateOrigin::OfficialRelated => {
                entry.has_official = true;
                entry.best_official_rank = entry.best_official_rank.min(c.origin_rank);
            }
            CandidateOrigin::KeywordSearch => {
                entry.has_search = true;
                entry.best_search_rank = entry.best_search_rank.min(c.origin_rank);
            }
        }
    }

    let seed_tag_lowers: Vec<String> = official_tags
        .iter()
        .map(|s| s.trim().trim_start_matches('#').to_ascii_lowercase())
        .filter(|s| s.chars().count() >= 2)
        .collect();
    let seed_kws = extract_keywords(seed_title);

    let mut scored: Vec<(f64, Track)> = merged
        .into_values()
        .map(|m| {
            let mut score = 0.0_f64;
            if m.has_official {
                score += (40.0 - (m.best_official_rank as f64) * 0.7).max(14.0);
            }
            if m.has_search {
                score += (28.0 - (m.best_search_rank as f64) * 0.8).max(10.0);
            }
            if m.has_official && m.has_search {
                score += 18.0;
            }

            let title_lower = m.track.title.to_ascii_lowercase();
            let mut kw_score = 0.0_f64;
            for tag in &seed_tag_lowers {
                if title_lower.contains(tag.as_str()) {
                    kw_score += 7.0;
                }
            }
            for kw in &seed_kws {
                if title_lower.contains(kw.as_str()) {
                    kw_score += 4.0;
                }
            }
            score += kw_score.min(28.0);

            let author_key = normalize_author_key(&m.track.channel);
            if !author_key.is_empty() {
                if let Some(&aw) = profile.author_weights.get(&author_key) {
                    score += aw * 16.0;
                }
            }

            let mut taste_tok_score = 0.0_f64;
            for kw in extract_keywords(&m.track.title) {
                if let Some(&tw) = profile.token_weights.get(&kw) {
                    taste_tok_score += tw * 9.0;
                }
            }
            score += taste_tok_score.min(24.0);

            let cand_dur = parse_duration_to_secs(&m.track.duration);
            let dur_aff = duration_affinity(cand_dur, seed_duration_secs)
                .max(profile.preferred_duration_secs.map(|d| duration_affinity(cand_dur, d)).unwrap_or(0.0));
            score += dur_aff * 8.0;

            if profile.recent_ids.contains(&m.track.video_id) {
                score -= 18.0;
            }

            (score, m.track)
        })
        .collect();

    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    // 多样性限频：前 10 位内同作者最多 2 条，整体最多 4 条，其余顺延
    let mut picked: Vec<Track> = Vec::with_capacity(limit);
    let mut deferred: Vec<Track> = Vec::new();
    let mut author_counts: HashMap<String, usize> = HashMap::new();

    for (_, tr) in scored {
        if picked.len() >= limit {
            break;
        }
        let ak = normalize_author_key(&tr.channel);
        if ak.is_empty() {
            picked.push(tr);
            continue;
        }
        let cnt = *author_counts.get(&ak).unwrap_or(&0);
        let cap = if picked.len() < 10 { 2 } else { 4 };
        if cnt < cap {
            author_counts.insert(ak, cnt + 1);
            picked.push(tr);
        } else {
            deferred.push(tr);
        }
    }

    for tr in deferred {
        if picked.len() >= limit {
            break;
        }
        let ak = normalize_author_key(&tr.channel);
        let cnt = *author_counts.get(&ak).unwrap_or(&0);
        if ak.is_empty() || cnt < 4 {
            if !ak.is_empty() {
                author_counts.insert(ak, cnt + 1);
            }
            picked.push(tr);
        }
    }

    (picked, filtered_ids.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_track(id: &str, title: &str, channel: &str, dur: &str, source: &str) -> Track {
        Track {
            video_id: id.to_string(),
            title: title.to_string(),
            channel: channel.to_string(),
            duration: dur.to_string(),
            vc: 1000,
            pub_text: "1天前".to_string(),
            source: source.to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: None,
            feed_url: None,
        }
    }

    #[test]
    fn filters_seed_and_known_tracks_and_counts_filtered() {
        let mut st = PersistedState::default();
        st.favorites.push(mk_track("fav1", "木吉他 治愈 纯音乐", "作者A", "30:00", "bilibili"));
        st.queue.push(mk_track("q1", "海浪声 钢琴", "作者B", "25:00", "bilibili"));
        let profile = TasteProfile::from_state(&st, "bilibili");

        let cands = vec![
            SimilarCandidate {
                track: mk_track("seed", "当前种子", "作者X", "30:00", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: 0,
            },
            SimilarCandidate {
                track: mk_track("fav1", "木吉他 治愈 纯音乐", "作者A", "30:00", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: 1,
            },
            SimilarCandidate {
                track: mk_track("q1", "海浪声 钢琴", "作者B", "25:00", "bilibili"),
                origin: CandidateOrigin::KeywordSearch,
                origin_rank: 0,
            },
            SimilarCandidate {
                track: mk_track("new1", "木吉他 暮色 纯音乐", "作者C", "28:00", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: 2,
            },
        ];

        let (ranked, filtered) = rank_similar_candidates(
            "seed",
            "木吉他 海浪声 纯音乐",
            1800,
            &["木吉他".to_string()],
            cands,
            &profile,
            10,
        );
        assert_eq!(filtered, 2);
        assert_eq!(ranked.len(), 1);
        assert_eq!(ranked[0].video_id, "new1");
    }

    #[test]
    fn taste_profile_and_dual_hit_boost_preferred_tracks() {
        let mut st = PersistedState::default();
        st.favorites.push(mk_track("f1", "木吉他 治愈 夜雨", "最爱UP", "30:00", "bilibili"));
        st.favorites.push(mk_track("f2", "木吉他 安静 读书", "最爱UP", "32:00", "bilibili"));
        let profile = TasteProfile::from_state(&st, "bilibili");

        let cands = vec![
            SimilarCandidate {
                track: mk_track("generic", "完全无关的新闻剪辑", "陌生UP", "02:00", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: 0,
            },
            SimilarCandidate {
                track: mk_track("match", "木吉他 治愈 深夜读书", "最爱UP", "30:30", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: 5,
            },
            SimilarCandidate {
                track: mk_track("match", "木吉他 治愈 深夜读书", "最爱UP", "30:30", "bilibili"),
                origin: CandidateOrigin::KeywordSearch,
                origin_rank: 1,
            },
        ];

        let (ranked, _) = rank_similar_candidates(
            "seed",
            "木吉他 治愈",
            1800,
            &["木吉他".to_string(), "治愈".to_string()],
            cands,
            &profile,
            10,
        );
        assert_eq!(ranked[0].video_id, "match");
    }

    #[test]
    fn caps_same_author_in_top_ten_for_diversity() {
        let profile = TasteProfile::default();
        let mut cands = Vec::new();
        for i in 0..5 {
            cands.push(SimilarCandidate {
                track: mk_track(&format!("same_{}", i), "木吉他 治愈", "霸屏UP", "30:00", "bilibili"),
                origin: CandidateOrigin::OfficialRelated,
                origin_rank: i,
            });
        }
        for i in 0..9 {
            cands.push(SimilarCandidate {
                track: mk_track(&format!("other_{}", i), "木吉他 音乐", &format!("作者{}", i), "30:00", "bilibili"),
                origin: CandidateOrigin::KeywordSearch,
                origin_rank: i,
            });
        }

        let (ranked, _) = rank_similar_candidates("seed", "木吉他", 1800, &[], cands, &profile, 15);
        let top10_same = ranked.iter().take(10).filter(|t| t.channel == "霸屏UP").count();
        assert!(top10_same <= 2, "top10 same author count should be <= 2, got {}", top10_same);
    }

    #[test]
    fn keyword_extraction_and_query_filter_noise_and_dates() {
        let kws = extract_keywords("【Playlist】木吉他纯音乐 20261223 EP12 完整版 Official HD");
        assert!(!kws.iter().any(|k| k == "20261223" || k == "playlist" || k == "official" || k == "hd"));
        assert!(!kws.iter().any(|k| k == "ep12" || k == "完整版"));

        let q = build_expansion_query(
            &["BGM".to_string(), "治愈".to_string(), "木吉他".to_string(), "纯音乐".to_string()],
            "暮色浸于塞纳河",
        );
        assert!(q.contains("治愈"));
        assert!(q.contains("木吉他"));
        assert!(!q.contains("BGM"));
    }
}
