use crate::models::Track;
use lofty::prelude::{Accessor, AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const SUPPORTED_EXTENSIONS: &[&str] = &["mp3", "flac", "m4a", "wav"];
const MAX_SCAN_DEPTH: usize = 12;
const MAX_SCAN_FILES: usize = 2000;

pub fn is_supported_audio_path(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    SUPPORTED_EXTENSIONS.iter().any(|&x| x == lower)
}

pub fn mime_type_for_path(path: &Path) -> &'static str {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return "application/octet-stream";
    };
    match ext.to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

/// FNV-1a 64-bit 稳定路径哈希，跨重启保持本地曲目 ID 与断点续播一致
pub fn stable_local_id(path: &Path) -> String {
    let mut normalized = path.to_string_lossy().replace('/', "\\");
    if cfg!(windows) || normalized.contains('\\') {
        normalized = normalized.to_lowercase();
    }
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in normalized.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("local:{:016x}", hash)
}

pub fn format_duration(secs: u64) -> String {
    if secs == 0 {
        return String::new();
    }
    let h = secs / 3600;
    let m = (secs % 3600) / 60;
    let s = secs % 60;
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

fn collect_recursive(dir: &Path, depth: usize, out: &mut Vec<PathBuf>, seen: &mut HashSet<String>) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_SCAN_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|x| x.path())).collect();
    paths.sort();
    for p in paths {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        if p.is_dir() {
            collect_recursive(&p, depth + 1, out, seen);
        } else if p.is_file() && is_supported_audio_path(&p) {
            let key = stable_local_id(&p);
            if seen.insert(key) {
                out.push(p);
            }
        }
    }
}

pub fn scan_audio_paths(inputs: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for input in inputs {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        if input.is_dir() {
            collect_recursive(input, 0, &mut out, &mut seen);
        } else if input.is_file() && is_supported_audio_path(input) {
            let key = stable_local_id(input);
            if seen.insert(key) {
                out.push(input.clone());
            }
        }
    }
    out
}

fn collect_recursive_entries(
    dir: &Path,
    depth: usize,
    out: &mut Vec<(PathBuf, String)>,
    seen: &mut HashSet<String>,
) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_SCAN_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|x| x.path())).collect();
    paths.sort();
    for p in paths {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        if p.is_dir() {
            collect_recursive_entries(&p, depth + 1, out, seen);
        } else if p.is_file() && is_supported_audio_path(&p) {
            let key = stable_local_id(&p);
            if seen.insert(key) {
                let folder = p
                    .parent()
                    .map(|parent| parent.to_string_lossy().to_string())
                    .unwrap_or_default();
                out.push((p, folder));
            }
        }
    }
}

pub fn scan_audio_entries(inputs: &[PathBuf]) -> Vec<(PathBuf, String)> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for input in inputs {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        if input.is_dir() {
            collect_recursive_entries(input, 0, &mut out, &mut seen);
        } else if input.is_file() && is_supported_audio_path(input) {
            let key = stable_local_id(input);
            if seen.insert(key) {
                out.push((input.clone(), String::new()));
            }
        }
    }
    out
}

pub fn read_duration_secs(path: &Path) -> u64 {
    Probe::open(path)
        .and_then(|p| p.read())
        .map(|f| f.properties().duration().as_secs())
        .unwrap_or(0)
}

pub fn track_from_local_path(path: &Path) -> Option<Track> {
    if !path.is_file() || !is_supported_audio_path(path) {
        return None;
    }
    let fallback_title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "未命名本地音频".to_string());

    let mut title = fallback_title.clone();
    let mut artist = String::new();
    let mut duration_secs: u64 = 0;

    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        duration_secs = tagged.properties().duration().as_secs();
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                title = t;
            }
            if let Some(a) = tag.artist().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                artist = a;
            }
        }
        // tagged 在此处 drop，立即释放 Windows 文件句柄
    }

    if artist.is_empty() {
        artist = "本地音频".to_string();
    }

    Some(Track {
        video_id: stable_local_id(path),
        title,
        channel: artist,
        duration: format_duration(duration_secs),
        vc: 0,
        pub_text: String::new(),
        source: "local".to_string(),
        thumb: String::new(),
        page: None,
        single_episode: None,
        local_path: Some(path.to_string_lossy().to_string()),
        local_folder: None,
        audio_url: None,
        feed_url: None,
    })
}

pub fn check_missing_ids(library: &[Track]) -> Vec<String> {
    library
        .iter()
        .filter(|t| {
            t.local_path
                .as_deref()
                .map(|p| p.trim().is_empty() || !Path::new(p).is_file())
                .unwrap_or(true)
        })
        .map(|t| t.video_id.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn extensions_and_mime_mapping() {
        assert!(is_supported_audio_path(Path::new("a/b/song.MP3")));
        assert!(is_supported_audio_path(Path::new("track.flac")));
        assert!(is_supported_audio_path(Path::new("pod.M4a")));
        assert!(is_supported_audio_path(Path::new("loop.wav")));
        assert!(!is_supported_audio_path(Path::new("cover.jpg")));
        assert!(!is_supported_audio_path(Path::new("readme.txt")));

        assert_eq!(mime_type_for_path(Path::new("a.mp3")), "audio/mpeg");
        assert_eq!(mime_type_for_path(Path::new("a.FLAC")), "audio/flac");
        assert_eq!(mime_type_for_path(Path::new("a.m4a")), "audio/mp4");
        assert_eq!(mime_type_for_path(Path::new("a.wav")), "audio/wav");
    }

    #[test]
    fn stable_local_id_is_deterministic_and_case_normalized() {
        let a = stable_local_id(Path::new("C:/Music/Demo.MP3"));
        let b = stable_local_id(Path::new("c:\\music\\demo.mp3"));
        assert!(a.starts_with("local:"));
        assert_eq!(a, b);
    }

    #[test]
    fn scan_filters_supported_files_and_checks_missing() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rp_local_scan_{}", nonce));
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let mp3 = dir.join("alpha.mp3");
        let flac = sub.join("beta.FLAC");
        let txt = sub.join("note.txt");
        fs::write(&mp3, b"fake").unwrap();
        fs::write(&flac, b"fake").unwrap();
        fs::write(&txt, b"ignore").unwrap();

        let found = scan_audio_paths(&[dir.clone()]);
        assert_eq!(found.len(), 2);

        let track = track_from_local_path(&mp3).expect("track fallback");
        assert_eq!(track.title, "alpha");
        assert_eq!(track.channel, "本地音频");
        assert_eq!(track.source, "local");
        assert!(check_missing_ids(&[track.clone()]).is_empty());

        let _ = fs::remove_dir_all(&dir);
        assert_eq!(check_missing_ids(&[track]), vec![stable_local_id(&mp3)]);
    }

    #[test]
    fn scan_audio_entries_distinguishes_folder_and_loose_files() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rp_local_entries_{}", nonce));
        let sub = dir.join("album");
        let loose_dir = std::env::temp_dir().join(format!("rp_local_loose_{}", nonce));
        fs::create_dir_all(&sub).unwrap();
        fs::create_dir_all(&loose_dir).unwrap();
        let in_dir = sub.join("track1.mp3");
        let loose = loose_dir.join("single.mp3");
        fs::write(&in_dir, b"fake").unwrap();
        fs::write(&loose, b"fake").unwrap();

        let entries = scan_audio_entries(&[dir.clone(), loose.clone()]);
        assert_eq!(entries.len(), 2);

        let dir_entry = entries.iter().find(|(p, _)| p == &in_dir).unwrap();
        assert!(!dir_entry.1.is_empty());
        assert_eq!(dir_entry.1, sub.to_string_lossy().to_string());

        let loose_entry = entries.iter().find(|(p, _)| p == &loose).unwrap();
        assert_eq!(loose_entry.1, "");

        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&loose_dir);
    }
}
