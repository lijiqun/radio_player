#[cfg(windows)]
mod inner {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager};

    pub struct SmtcController {
        controls: Mutex<Option<MediaControls>>,
        last_key: Mutex<String>,
        enabled: AtomicBool,
    }

    // MediaControls 仅在主线程或受互斥锁保护下更新
    unsafe impl Send for SmtcController {}
    unsafe impl Sync for SmtcController {}

    impl SmtcController {
        pub fn empty() -> Self {
            Self {
                controls: Mutex::new(None),
                last_key: Mutex::new(String::new()),
                enabled: AtomicBool::new(false),
            }
        }

        pub fn init_for_app(&self, app: &AppHandle) -> Result<(), String> {
            {
                let guard = self
                    .controls
                    .lock()
                    .map_err(|_| "SMTC mutex poisoned".to_string())?;
                if guard.is_some() {
                    return Ok(());
                }
            }

            let hwnd = app.get_webview_window("pet").and_then(|w| {
                w.window_handle().ok().and_then(|h| match h.as_raw() {
                    RawWindowHandle::Win32(win32) => {
                        Some(win32.hwnd.get() as *mut std::ffi::c_void)
                    }
                    _ => None,
                })
            });

            if hwnd.is_none() {
                return Err("未获取到 pet 窗口 Win32 HWND".to_string());
            }

            let config = PlatformConfig {
                dbus_name: "radio_player",
                display_name: "柴音音",
                hwnd,
            };

            let mut c = MediaControls::new(config)
                .map_err(|e| format!("MediaControls::new 失败: {:?}", e))?;
            let app_handle = app.clone();
            c.attach(move |ev: MediaControlEvent| {
                let cmd = match ev {
                    MediaControlEvent::Play => Some("play"),
                    MediaControlEvent::Pause => Some("pause"),
                    MediaControlEvent::Toggle => Some("toggle"),
                    MediaControlEvent::Next => Some("next"),
                    MediaControlEvent::Previous => Some("prev"),
                    _ => None,
                };
                if let Some(c) = cmd {
                    let _ = app_handle.emit("player:media-command", c);
                }
            })
            .map_err(|e| format!("MediaControls::attach 失败: {:?}", e))?;

            let mut guard = self
                .controls
                .lock()
                .map_err(|_| "SMTC mutex poisoned".to_string())?;
            *guard = Some(c);
            if let Ok(mut k) = self.last_key.lock() {
                k.clear();
            }
            Ok(())
        }

        pub fn set_enabled(&self, app: &AppHandle, enabled: bool) -> Result<(), String> {
            self.enabled.store(enabled, Ordering::SeqCst);
            if enabled {
                let need_init = self
                    .controls
                    .lock()
                    .map(|g| g.is_none())
                    .unwrap_or(false);
                if need_init {
                    self.init_for_app(app)?;
                }
                Ok(())
            } else {
                self.disable();
                Ok(())
            }
        }

        pub fn disable(&self) {
            self.enabled.store(false, Ordering::SeqCst);
            if let Ok(mut guard) = self.controls.lock() {
                if let Some(mut c) = guard.take() {
                    let _ = c.set_playback(MediaPlayback::Stopped);
                    drop(c);
                }
            }
            if let Ok(mut k) = self.last_key.lock() {
                k.clear();
            }
        }

        pub fn update(&self, title: &str, artist: &str, status: &str) {
            if !self.enabled.load(Ordering::Relaxed) {
                return;
            }
            let key = format!("{}|{}|{}", title, artist, status);
            if let Ok(mut k) = self.last_key.lock() {
                if *k == key {
                    return;
                }
                *k = key;
            }
            let Ok(mut guard) = self.controls.lock() else {
                return;
            };
            let Some(ref mut c) = *guard else {
                return;
            };
            let playback = match status {
                "playing" => MediaPlayback::Playing { progress: None },
                "paused" => MediaPlayback::Paused { progress: None },
                _ => MediaPlayback::Stopped,
            };
            let _ = c.set_playback(playback);
            if !title.is_empty() {
                let _ = c.set_metadata(MediaMetadata {
                    title: Some(title),
                    artist: if artist.is_empty() { None } else { Some(artist) },
                    album: Some("柴音音"),
                    cover_url: None,
                    duration: None,
                });
            }
        }
    }
}

#[cfg(not(windows))]
mod inner {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::AppHandle;

    pub struct SmtcController {
        enabled: AtomicBool,
    }

    impl SmtcController {
        pub fn empty() -> Self {
            Self {
                enabled: AtomicBool::new(false),
            }
        }

        pub fn init_for_app(&self, _app: &AppHandle) -> Result<(), String> {
            Ok(())
        }

        pub fn set_enabled(&self, _app: &AppHandle, enabled: bool) -> Result<(), String> {
            self.enabled.store(enabled, Ordering::SeqCst);
            Ok(())
        }

        pub fn disable(&self) {
            self.enabled.store(false, Ordering::SeqCst);
        }

        pub fn update(&self, _title: &str, _artist: &str, _status: &str) {}
    }
}

pub use inner::SmtcController;
