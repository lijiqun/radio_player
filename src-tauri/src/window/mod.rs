use crate::AppState;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewWindow};

pub const PET_WIDTH: f64 = 96.0;
pub const PET_HEIGHT: f64 = 96.0;
pub const PET_EDGE_WIDTH: f64 = 44.0;
pub const PANEL_WIDTH: f64 = 324.0; // 300px 卡片 + 左右各 12px 阴影留白
pub const HUD_WIDTH: f64 = 236.0;
pub const HUD_HEIGHT: f64 = 54.0;
pub const GAP: f64 = 8.0;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn monitor_bounds_logical(win: &WebviewWindow) -> Option<(f64, f64, f64, f64, f64)> {
    let mon = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten())?;
    let sf = mon.scale_factor();
    let pos = mon.position();
    let size = mon.size();
    let lx = pos.x as f64 / sf;
    let ly = pos.y as f64 / sf;
    let lw = size.width as f64 / sf;
    let lh = size.height as f64 / sf;
    Some((lx, ly, lw, lh, sf))
}

pub fn position_pet_initial(app: &AppHandle, saved_x: Option<f64>, saved_y: Option<f64>, edge_docked: bool) {
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    let w = if edge_docked { PET_EDGE_WIDTH } else { PET_WIDTH };
    let _ = pet.set_size(LogicalSize::new(w, PET_HEIGHT));

    if let Some((mx, my, mw, mh, _)) = monitor_bounds_logical(&pet) {
        let mut x = saved_x.unwrap_or(mx + mw - w - 24.0);
        let mut y = saved_y.unwrap_or(my + mh - PET_HEIGHT - 64.0);
        if edge_docked {
            x = mx + mw - PET_EDGE_WIDTH;
        } else {
            x = x.clamp(mx, mx + mw - w);
        }
        y = y.clamp(my, my + mh - PET_HEIGHT);
        let _ = pet.set_position(LogicalPosition::new(x, y));
    }
}

pub fn anchor_panel_above_pet(app: &AppHandle, requested_height: Option<f64>) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };

    let current_h = panel
        .outer_size()
        .ok()
        .zip(panel.scale_factor().ok())
        .map(|(s, sf)| s.height as f64 / sf)
        .unwrap_or(220.0);
    let mut target_h = requested_height.unwrap_or(current_h).clamp(136.0, 620.0);

    if let (Some((mx, my, mw, mh, sf)), Ok(pet_pos), Ok(pet_size)) =
        (monitor_bounds_logical(&pet), pet.outer_position(), pet.outer_size())
    {
        let px = pet_pos.x as f64 / sf;
        let py = pet_pos.y as f64 / sf;
        let pw = pet_size.width as f64 / sf;
        let ph = pet_size.height as f64 / sf;

        // 限制面板高度不超出屏幕可用空间
        target_h = target_h.min((mh - 48.0).max(160.0));
        let _ = panel.set_size(LogicalSize::new(PANEL_WIDTH, target_h));

        // 水平方向以桌宠右缘对齐（避开右缘溢出，同时不挡右侧边框）
        let mut x = px + pw - PANEL_WIDTH + 12.0;
        x = x.clamp(mx + 4.0, mx + mw - PANEL_WIDTH - 4.0);

        // 垂直方向优先锚定在桌宠正上方 8px，顶部不够则翻至下方或夹紧
        let mut y = py - target_h - GAP + 12.0;
        if y < my + 8.0 {
            let below = py + ph + GAP - 12.0;
            if below + target_h <= my + mh - 8.0 {
                y = below;
            } else {
                y = (my + mh - target_h - 8.0).max(my + 8.0);
            }
        }
        let _ = panel.set_position(LogicalPosition::new(x, y));
    } else if let Some(h) = requested_height {
        let _ = panel.set_size(LogicalSize::new(PANEL_WIDTH, h.clamp(136.0, 620.0)));
    }
}

pub fn anchor_hud_near_pet(app: &AppHandle) {
    let Some(hud) = app.get_webview_window("hud") else {
        return;
    };
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    if let (Some((mx, my, mw, mh, sf)), Ok(pet_pos), Ok(pet_size)) =
        (monitor_bounds_logical(&pet), pet.outer_position(), pet.outer_size())
    {
        let px = pet_pos.x as f64 / sf;
        let py = pet_pos.y as f64 / sf;
        let pw = pet_size.width as f64 / sf;
        let ph = pet_size.height as f64 / sf;

        let mut x = px + (pw - HUD_WIDTH) / 2.0;
        x = x.clamp(mx + 4.0, mx + mw - HUD_WIDTH - 4.0);

        // 贴顶自动翻转至桌宠下方
        let mut y = py - HUD_HEIGHT - 2.0;
        if y < my + 4.0 {
            y = (py + ph + 2.0).min(my + mh - HUD_HEIGHT - 4.0);
        }
        let _ = hud.set_position(LogicalPosition::new(x, y));
    }
}

pub fn toggle_panel_visibility(app: &AppHandle) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    let is_vis = panel.is_visible().unwrap_or(false);
    if is_vis {
        hide_panel(app);
        return;
    }

    // 180ms 防抖：避免点桌宠时先触发 panel blur 隐藏、紧接着 click 又立刻弹出
    let st = app.state::<AppState>();
    let last_blur = *st.last_panel_blur_ms.lock().unwrap();
    if now_ms().saturating_sub(last_blur) < 180 {
        return;
    }

    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
    }
    anchor_panel_above_pet(app, None);
    let _ = panel.show();
    let _ = panel.set_focus();
    let _ = app.emit("panel:visibility-changed", true);
}

pub fn hide_panel(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.hide();
    }
    let _ = app.emit("theme:restore-preview", ());
    let _ = app.emit("panel:visibility-changed", false);
}

pub fn show_panel_for_search(app: &AppHandle) {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
    }
    anchor_panel_above_pet(app, None);
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.show();
        let _ = panel.set_focus();
    }
    let _ = app.emit("shortcut:open-search", ());
}

pub fn show_panel_for_settings(app: &AppHandle) {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
    }
    anchor_panel_above_pet(app, None);
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.show();
        let _ = panel.set_focus();
    }
    let _ = app.emit("shortcut:open-settings", ());
}

pub fn toggle_pet_visibility(app: &AppHandle) {
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    if pet.is_visible().unwrap_or(true) {
        let _ = pet.hide();
        if let Some(hud) = app.get_webview_window("hud") {
            let _ = hud.hide();
        }
        hide_panel(app);
    } else {
        let _ = pet.show();
    }
}

pub fn set_pet_edge_dock(app: &AppHandle, dock: bool) -> (f64, f64, bool) {
    let Some(pet) = app.get_webview_window("pet") else {
        return (0.0, 0.0, false);
    };
    let Some((mx, my, mw, mh, sf)) = monitor_bounds_logical(&pet) else {
        return (0.0, 0.0, dock);
    };
    let cur_pos = pet.outer_position().unwrap_or_default();
    let py = (cur_pos.y as f64 / sf).clamp(my, my + mh - PET_HEIGHT);

    if dock {
        let _ = pet.set_size(LogicalSize::new(PET_EDGE_WIDTH, PET_HEIGHT));
        let x = mx + mw - PET_EDGE_WIDTH;
        let _ = pet.set_position(LogicalPosition::new(x, py));
        (x, py, true)
    } else {
        let _ = pet.set_size(LogicalSize::new(PET_WIDTH, PET_HEIGHT));
        let x = (mx + mw - PET_WIDTH - 16.0).clamp(mx, mx + mw - PET_WIDTH);
        let _ = pet.set_position(LogicalPosition::new(x, py));
        (x, py, false)
    }
}

pub fn should_edge_dock_after_drag(app: &AppHandle) -> Option<(f64, f64, bool)> {
    let pet = app.get_webview_window("pet")?;
    let (mx, my, mw, mh, sf) = monitor_bounds_logical(&pet)?;
    let pos = pet.outer_position().ok()?;
    let size = pet.outer_size().ok()?;
    let px = pos.x as f64 / sf;
    let py = (pos.y as f64 / sf).clamp(my, my + mh - PET_HEIGHT);
    let pw = size.width as f64 / sf;
    let dist_right = (mx + mw) - (px + pw);
    if dist_right <= 24.0 {
        Some(set_pet_edge_dock(app, true))
    } else {
        let clamped_x = px.clamp(mx, mx + mw - PET_WIDTH);
        let _ = pet.set_position(LogicalPosition::new(clamped_x, py));
        Some((clamped_x, py, false))
    }
}
