use tauri::AppHandle;

#[cfg(windows)]
mod inner {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager};

    pub struct SmtcController {
        controls: Mutex<Option<MediaControls>>,
    }

    // MediaControls 仅在主线程或受互斥锁保护下更新
    unsafe impl Send for SmtcController {}
    unsafe impl Sync for SmtcController {}

    impl SmtcController {
        pub fn new(app: &AppHandle) -> Self {
            let hwnd = app
                .get_webview_window("pet")
                .and_then(|w| w.window_handle().ok())
                .and_then(|h| match h.as_raw() {
                    RawWindowHandle::Win32(win32) => Some(win32.hwnd.get() as *mut std::ffi::c_void),
                    _ => None,
                });

            let config = PlatformConfig {
                dbus_name: "radio_player",
                display_name: "YouTube音频点唱机",
                hwnd,
            };

            let controls = match MediaControls::new(config) {
                Ok(mut c) => {
                    let app_handle = app.clone();
                    let _ = c.attach(move |ev: MediaControlEvent| {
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
                    });
                    Some(c)
                }
                Err(_) => None,
            };

            Self {
                controls: Mutex::new(controls),
            }
        }

        pub fn update(&self, title: &str, artist: &str, status: &str) {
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
                    album: Some("YouTube 音频点唱机"),
                    cover_url: None,
                    duration: None,
                });
            }
        }
    }
}

#[cfg(not(windows))]
mod inner {
    use tauri::AppHandle;

    pub struct SmtcController;

    impl SmtcController {
        pub fn new(_app: &AppHandle) -> Self {
            Self
        }

        pub fn update(&self, _title: &str, _artist: &str, _status: &str) {}
    }
}

pub use inner::SmtcController;

pub fn init_smtc(app: &AppHandle) -> SmtcController {
    SmtcController::new(app)
}
