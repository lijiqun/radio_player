use crate::AppState;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static CREATING_PANEL: AtomicBool = AtomicBool::new(false);
static CREATING_HUD: AtomicBool = AtomicBool::new(false);
static CREATING_TRAY_MENU: AtomicBool = AtomicBool::new(false);
static PANEL_LAST_CSS_HEIGHT: AtomicU32 = AtomicU32::new(220);
static PANEL_LAST_ZOOM_X1000: AtomicU32 = AtomicU32::new(0);

struct CreateGuard(&'static AtomicBool);

impl CreateGuard {
    fn try_acquire(flag: &'static AtomicBool) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Self(flag))
    }
}

impl Drop for CreateGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const PET_WIDTH: f64 = 82.0;
pub const PET_HEIGHT: f64 = 82.0;
pub const PET_EDGE_WIDTH: f64 = 50.0;
pub const PET_MINI_WIDTH: f64 = 46.0;
pub const PET_MINI_HEIGHT: f64 = 46.0;
pub const PET_MINI_EDGE_WIDTH: f64 = 32.0;
pub const PANEL_WIDTH: f64 = 384.0; // 360px 卡片 + 左右各 12px 阴影留白
pub const HUD_WIDTH: f64 = 268.0;
pub const HUD_HEIGHT: f64 = 46.0;
pub const TRAY_MENU_WIDTH: f64 = 308.0;
pub const TRAY_MENU_HEIGHT: f64 = 640.0;
pub const GAP: f64 = 8.0;
pub const SECONDARY_MONITOR_UI_ZOOM: f64 = 0.83;

#[derive(Clone, Copy, Debug)]
struct MonitorArea {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    sf: f64,
    is_primary: bool,
}

impl MonitorArea {
    fn ui_zoom(self) -> f64 {
        if self.is_primary {
            1.0
        } else {
            SECONDARY_MONITOR_UI_ZOOM
        }
    }
}

pub fn pet_logical_dims(pet_style: &str, edge_docked: bool) -> (f64, f64) {
    if pet_style == "full" {
        if edge_docked {
            (PET_EDGE_WIDTH, PET_HEIGHT)
        } else {
            (PET_WIDTH, PET_HEIGHT)
        }
    } else if edge_docked {
        (PET_MINI_EDGE_WIDTH, PET_MINI_HEIGHT)
    } else {
        (PET_MINI_WIDTH, PET_MINI_HEIGHT)
    }
}

#[cfg(windows)]
const WEBVIEW2_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling,MediaSessionService --autoplay-policy=no-user-gesture-required --disable-backgrounding-occluded-windows";

pub(crate) fn apply_platform_webview_args<'a, R: tauri::Runtime, M: tauri::Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(windows)]
    {
        builder.additional_browser_args(WEBVIEW2_ARGS)
    }
    #[cfg(not(windows))]
    {
        builder
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn primary_monitor_rect(win: &WebviewWindow) -> Option<(i32, i32, u32, u32)> {
    let pm = win.primary_monitor().ok().flatten()?;
    let pos = pm.position();
    let size = pm.size();
    Some((pos.x, pos.y, size.width, size.height))
}

fn monitor_to_area(
    mon: &tauri::Monitor,
    primary_rect: Option<(i32, i32, u32, u32)>,
) -> MonitorArea {
    let pos = mon.position();
    let size = mon.size();
    let is_primary = match primary_rect {
        Some((px, py, pw, ph)) => {
            pos.x == px && pos.y == py && size.width == pw && size.height == ph
        }
        None => pos.x == 0 && pos.y == 0,
    };
    let wa = mon.work_area();
    MonitorArea {
        x: wa.position.x,
        y: wa.position.y,
        w: wa.size.width as i32,
        h: wa.size.height as i32,
        sf: mon.scale_factor(),
        is_primary,
    }
}

/// 返回显示器可用工作区（扣除任务栏/Dock）的物理像素矩形、缩放因子与是否主屏
fn monitor_work_area_physical(win: &WebviewWindow) -> Option<MonitorArea> {
    let primary_rect = primary_monitor_rect(win);
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())?;
    Some(monitor_to_area(&mon, primary_rect))
}

/// 返回所有显示器可用工作区的物理像素矩形、缩放因子与是否主屏
fn available_work_areas(win: &WebviewWindow) -> Vec<MonitorArea> {
    let primary_rect = primary_monitor_rect(win);
    let mut areas = Vec::new();
    if let Ok(monitors) = win.available_monitors() {
        for mon in monitors {
            areas.push(monitor_to_area(&mon, primary_rect));
        }
    }
    if areas.is_empty() {
        if let Some(one) = monitor_work_area_physical(win) {
            areas.push(one);
        }
    }
    areas
}

fn find_monitor_for_point(areas: &[MonitorArea], px: i32, py: i32) -> Option<MonitorArea> {
    if areas.is_empty() {
        return None;
    }
    for &a in areas {
        if px >= a.x && px < a.x + a.w && py >= a.y && py < a.y + a.h {
            return Some(a);
        }
    }
    let mut best = areas[0];
    let mut best_dist = i64::MAX;
    for &a in areas {
        let cx = clamp_i32(px, a.x, a.x + a.w);
        let cy = clamp_i32(py, a.y, a.y + a.h);
        let dx = (px - cx) as i64;
        let dy = (py - cy) as i64;
        let d2 = dx * dx + dy * dy;
        if d2 < best_dist {
            best_dist = d2;
            best = a;
        }
    }
    Some(best)
}

fn monitor_for_pet(pet: &WebviewWindow) -> Option<MonitorArea> {
    let areas = available_work_areas(pet);
    if let (Ok(pos), Ok(size)) = (pet.outer_position(), pet.outer_size()) {
        let cx = pos.x + size.width as i32 / 2;
        let cy = pos.y + size.height as i32 / 2;
        if let Some(m) = find_monitor_for_point(&areas, cx, cy) {
            return Some(m);
        }
    }
    monitor_work_area_physical(pet)
}

fn has_left_neighbor(areas: &[MonitorArea], cur: MonitorArea) -> bool {
    areas.iter().any(|&o| {
        if (o.x, o.y, o.w, o.h) == (cur.x, cur.y, cur.w, cur.h) {
            return false;
        }
        o.x + o.w <= cur.x + 40 && o.y < cur.y + cur.h && o.y + o.h > cur.y
    })
}

fn has_right_neighbor(areas: &[MonitorArea], cur: MonitorArea) -> bool {
    areas.iter().any(|&o| {
        if (o.x, o.y, o.w, o.h) == (cur.x, cur.y, cur.w, cur.h) {
            return false;
        }
        o.x >= cur.x + cur.w - 40 && o.y < cur.y + cur.h && o.y + o.h > cur.y
    })
}

fn has_top_neighbor(areas: &[MonitorArea], cur: MonitorArea) -> bool {
    areas.iter().any(|&o| {
        if (o.x, o.y, o.w, o.h) == (cur.x, cur.y, cur.w, cur.h) {
            return false;
        }
        o.y + o.h <= cur.y + 40 && o.x < cur.x + cur.w && o.x + o.w > cur.x
    })
}

fn has_bottom_neighbor(areas: &[MonitorArea], cur: MonitorArea) -> bool {
    areas.iter().any(|&o| {
        if (o.x, o.y, o.w, o.h) == (cur.x, cur.y, cur.w, cur.h) {
            return false;
        }
        o.y >= cur.y + cur.h - 40 && o.x < cur.x + cur.w && o.x + o.w > cur.x
    })
}

fn to_phys(logical: f64, sf: f64) -> i32 {
    (logical * sf).round() as i32
}

fn to_phys_ceil(logical: f64, sf: f64) -> i32 {
    (logical * sf).ceil() as i32
}

fn clamp_i32(val: i32, min: i32, max: i32) -> i32 {
    if max < min {
        min
    } else {
        val.clamp(min, max)
    }
}

/// 在 `app.manage(AppState)` 之后启动时仅创建 `pet` 窗口；
/// `panel` / `hud` / `tray_menu` 改为首次打开时按需懒创建，零开机隐藏 WebView2 内存开销
pub fn create_app_windows(
    app: &AppHandle,
    saved_x: Option<f64>,
    saved_y: Option<f64>,
    edge_docked: bool,
    pet_style: &str,
) {
    let (init_w, init_h) = pet_logical_dims(pet_style, edge_docked);
    let pet_builder = apply_platform_webview_args(
        WebviewWindowBuilder::new(app, "pet", WebviewUrl::App("pet.html".into()))
            .title("柴音音")
            .inner_size(init_w, init_h)
            .transparent(true)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .visible(false),
    );
    match pet_builder.build() {
        Ok(_) => crate::diag::log("window", "created pet"),
        Err(e) => crate::diag::log("window", &format!("failed to create pet: {}", e)),
    }

    position_pet_initial(app, saved_x, saved_y, edge_docked, pet_style);
}

fn ensure_panel_window(app: &AppHandle, initial_open: Option<&str>) -> Option<(WebviewWindow, bool)> {
    if let Some(win) = app.get_webview_window("panel") {
        return Some((win, false));
    }
    let Some(_guard) = CreateGuard::try_acquire(&CREATING_PANEL) else {
        return app.get_webview_window("panel").map(|w| (w, false));
    };
    if let Some(win) = app.get_webview_window("panel") {
        return Some((win, false));
    }
    let path = match initial_open {
        Some("search") => "panel.html?open=search",
        Some("settings") => "panel.html?open=settings",
        _ => "panel.html",
    };
    let panel_builder = apply_platform_webview_args(
        WebviewWindowBuilder::new(app, "panel", WebviewUrl::App(path.into()))
            .title("柴音音")
            .inner_size(PANEL_WIDTH, 220.0)
            .transparent(true)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .visible(false),
    );
    match panel_builder.build() {
        Ok(win) => {
            PANEL_LAST_ZOOM_X1000.store(0, Ordering::Relaxed);
            crate::diag::log("window", &format!("lazy-created panel ({})", path));
            Some((win, true))
        }
        Err(e) => {
            crate::diag::log("window", &format!("failed to create panel: {}", e));
            None
        }
    }
}

fn ensure_hud_window(app: &AppHandle) -> Option<(WebviewWindow, bool)> {
    if let Some(win) = app.get_webview_window("hud") {
        return Some((win, false));
    }
    let Some(_guard) = CreateGuard::try_acquire(&CREATING_HUD) else {
        return app.get_webview_window("hud").map(|w| (w, false));
    };
    if let Some(win) = app.get_webview_window("hud") {
        return Some((win, false));
    }
    let hud_builder = apply_platform_webview_args(
        WebviewWindowBuilder::new(app, "hud", WebviewUrl::App("hud.html".into()))
            .title("柴音音微控制条")
            .inner_size(HUD_WIDTH, HUD_HEIGHT)
            .transparent(true)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focusable(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .visible(false),
    );
    match hud_builder.build() {
        Ok(win) => {
            crate::diag::log("window", "lazy-created hud");
            Some((win, true))
        }
        Err(e) => {
            crate::diag::log("window", &format!("failed to create hud: {}", e));
            None
        }
    }
}

fn ensure_tray_menu_window(
    app: &AppHandle,
    caret_x: f64,
    caret_pos: &str,
    pet_visible: bool,
    show_tray_icon: bool,
) -> Option<(WebviewWindow, bool)> {
    if let Some(win) = app.get_webview_window("tray_menu") {
        return Some((win, false));
    }
    let Some(_guard) = CreateGuard::try_acquire(&CREATING_TRAY_MENU) else {
        return app.get_webview_window("tray_menu").map(|w| (w, false));
    };
    if let Some(win) = app.get_webview_window("tray_menu") {
        return Some((win, false));
    }
    let path = format!(
        "tray-menu.html?caretX={:.0}&caretPos={}&petVisible={}&showTray={}",
        caret_x,
        caret_pos,
        if pet_visible { 1 } else { 0 },
        if show_tray_icon { 1 } else { 0 }
    );
    let tray_menu_builder = apply_platform_webview_args(
        WebviewWindowBuilder::new(app, "tray_menu", WebviewUrl::App(path.into()))
            .title("托盘菜单")
            .inner_size(TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT)
            .transparent(true)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .visible(false),
    );
    match tray_menu_builder.build() {
        Ok(win) => {
            crate::diag::log("window", "lazy-created tray_menu");
            Some((win, true))
        }
        Err(e) => {
            crate::diag::log("window", &format!("failed to create tray_menu: {}", e));
            None
        }
    }
}

pub fn position_pet_initial(
    app: &AppHandle,
    saved_x: Option<f64>,
    saved_y: Option<f64>,
    edge_docked: bool,
    pet_style: &str,
) {
    let Some(pet) = app.get_webview_window("pet") else {
        crate::diag::log("window", "position_pet_initial: pet missing");
        return;
    };

    let target_area = match (saved_x, saved_y) {
        (Some(sx), Some(sy)) => {
            let areas = available_work_areas(&pet);
            find_monitor_for_point(&areas, sx.round() as i32, sy.round() as i32)
                .or_else(|| monitor_work_area_physical(&pet))
        }
        _ => monitor_work_area_physical(&pet),
    };

    if let Some(area) = target_area {
        let (lw, lh) = pet_logical_dims(pet_style, edge_docked);
        let pw = to_phys(lw, area.sf);
        let ph = to_phys(lh, area.sf);
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));

        let default_x = area.x + area.w - pw - to_phys(24.0, area.sf);
        let default_y = area.y + area.h - ph - to_phys(16.0, area.sf);
        let mut x = saved_x.map(|v| v.round() as i32).unwrap_or(default_x);
        let mut y = saved_y.map(|v| v.round() as i32).unwrap_or(default_y);

        if edge_docked {
            x = area.x + area.w - pw;
        } else {
            x = clamp_i32(x, area.x, area.x + area.w - pw);
        }
        y = clamp_i32(y, area.y, area.y + area.h - ph);

        let _ = pet.set_position(PhysicalPosition::new(x, y));
    }

    let _ = pet.unminimize();
    let _ = pet.show();
    let _ = pet.set_always_on_top(true);

    let pos = pet.outer_position().ok();
    let size = pet.outer_size().ok();
    let vis = pet.is_visible().unwrap_or(false);
    crate::diag::log(
        "window",
        &format!(
            "pet initial shown: visible={} pos={:?} size={:?}",
            vis, pos, size
        ),
    );
}

pub fn reset_pet_position(app: &AppHandle, pet_style: &str) -> (f64, f64) {
    let Some(pet) = app.get_webview_window("pet") else {
        return (0.0, 0.0);
    };
    let mut out = (0.0, 0.0);
    let mon = pet
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| pet.current_monitor().ok().flatten());
    if let Some(m) = mon {
        let sf = m.scale_factor();
        let wa = m.work_area();
        let (lw, lh) = pet_logical_dims(pet_style, false);
        let pw = to_phys(lw, sf);
        let ph = to_phys(lh, sf);
        let x = wa.position.x + wa.size.width as i32 - pw - to_phys(24.0, sf);
        let y = wa.position.y + wa.size.height as i32 - ph - to_phys(16.0, sf);
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));
        let _ = pet.set_position(PhysicalPosition::new(x, y));
        out = (x as f64, y as f64);
    }
    let _ = pet.unminimize();
    let _ = pet.show();
    let _ = pet.set_always_on_top(true);
    let _ = app.emit("pet:dock-changed", false);
    crate::diag::log("window", &format!("pet reset to {:?}", out));
    out
}

pub fn anchor_panel_above_pet(app: &AppHandle, requested_height: Option<f64>) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };

    if let Some(h) = requested_height {
        PANEL_LAST_CSS_HEIGHT.store(h.clamp(156.0, 980.0).round() as u32, Ordering::Relaxed);
    }

    if let (Some(area), Ok(pet_pos), Ok(pet_size)) = (
        monitor_for_pet(&pet),
        pet.outer_position(),
        pet.outer_size(),
    ) {
        let ui_zoom = area.ui_zoom();
        let eff_sf = area.sf * ui_zoom;
        let base_h_css = requested_height
            .unwrap_or_else(|| PANEL_LAST_CSS_HEIGHT.load(Ordering::Relaxed) as f64)
            .clamp(156.0, 980.0);
        let max_h_css = ((area.h as f64 / eff_sf) - 24.0).max(160.0);
        let target_h_css = base_h_css.min(max_h_css);

        let panel_w = to_phys_ceil(PANEL_WIDTH, eff_sf);
        let panel_h = to_phys_ceil(target_h_css, eff_sf);

        let px = pet_pos.x;
        let py = pet_pos.y;
        let pw = pet_size.width as i32;
        let ph = pet_size.height as i32;
        let margin_x = to_phys(4.0, area.sf);
        let margin_y = to_phys(8.0, area.sf);
        let gap = to_phys(GAP, area.sf);
        let shadow_pad = to_phys(12.0, eff_sf);

        // 水平方向以桌宠右缘对齐，严格夹紧在可用工作区内
        let mut x = px + pw - panel_w + shadow_pad;
        x = clamp_i32(x, area.x + margin_x, area.x + area.w - panel_w - margin_x);

        // 垂直方向优先锚定在桌宠正上方 8px，顶部不够则翻至下方或夹紧
        let mut y = py - panel_h - gap + shadow_pad;
        if y < area.y + margin_y {
            let below = py + ph + gap - shadow_pad;
            if below + panel_h <= area.y + area.h - margin_y {
                y = below;
            } else {
                y = clamp_i32(
                    area.y + area.h - panel_h - margin_y,
                    area.y + margin_y,
                    area.y + area.h - panel_h - margin_y,
                );
            }
        }
        let cur_pos = panel.outer_position().ok();
        let cur_size = panel.outer_size().ok();
        let next_w = panel_w as u32;
        let next_h = panel_h as u32;
        let size_changed = cur_size.map(|s| s.width != next_w || s.height != next_h).unwrap_or(true);
        let pos_changed = cur_pos.map(|p| p.x != x || p.y != y).unwrap_or(true);
        let shrinking_h = cur_size.map(|s| next_h < s.height).unwrap_or(false);

        // 缩高时先缩尺寸再移位，增高时先移位再扩尺寸，减少可见态切换浮窗的错位帧
        if shrinking_h {
            if size_changed {
                let _ = panel.set_size(PhysicalSize::new(next_w, next_h));
            }
            if pos_changed {
                let _ = panel.set_position(PhysicalPosition::new(x, y));
            }
        } else {
            if pos_changed {
                let _ = panel.set_position(PhysicalPosition::new(x, y));
            }
            if size_changed {
                let _ = panel.set_size(PhysicalSize::new(next_w, next_h));
            }
        }

        let zoom_key = (ui_zoom * 1000.0).round() as u32;
        if PANEL_LAST_ZOOM_X1000.swap(zoom_key, Ordering::Relaxed) != zoom_key {
            let _ = panel.set_zoom(ui_zoom);
        }
    } else if let Some(h) = requested_height {
        let sf = panel.scale_factor().unwrap_or(1.0);
        let _ = panel.set_size(PhysicalSize::new(
            to_phys_ceil(PANEL_WIDTH, sf) as u32,
            to_phys_ceil(h.clamp(156.0, 980.0), sf) as u32,
        ));
    }
}

/// 前端触发重算高度时调用：始终记录最新未缩放 CSS 高度；
/// 若主面板已隐藏，则绝不触碰 Win32 set_position/set_size/set_zoom，防止 DWM 闪烁残影
pub fn resize_panel_if_visible(app: &AppHandle, height: f64) {
    PANEL_LAST_CSS_HEIGHT.store(height.clamp(156.0, 980.0).round() as u32, Ordering::Relaxed);
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    if !panel.is_visible().unwrap_or(false) {
        return;
    }
    anchor_panel_above_pet(app, Some(height));
}

pub fn anchor_hud_near_pet(app: &AppHandle) {
    let Some(hud) = app.get_webview_window("hud") else {
        return;
    };
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    if let (Some(area), Ok(pet_pos), Ok(pet_size)) = (
        monitor_for_pet(&pet),
        pet.outer_position(),
        pet.outer_size(),
    ) {
        let ui_zoom = area.ui_zoom();
        let eff_sf = area.sf * ui_zoom;
        let hud_w = to_phys_ceil(HUD_WIDTH, eff_sf);
        let hud_h = to_phys_ceil(HUD_HEIGHT, eff_sf);

        let px = pet_pos.x;
        let py = pet_pos.y;
        let pw = pet_size.width as i32;
        let ph = pet_size.height as i32;
        let pad = to_phys(4.0, area.sf);
        let offset = to_phys(2.0, area.sf);

        let x = clamp_i32(
            px + (pw - hud_w) / 2,
            area.x + pad,
            area.x + area.w - hud_w - pad,
        );
        // 贴顶自动翻转至桌宠下方
        let mut y = py - hud_h - offset;
        if y < area.y + pad {
            y = (py + ph + offset).min(area.y + area.h - hud_h - pad);
        }
        let _ = hud.set_position(PhysicalPosition::new(x, y));
        let _ = hud.set_size(PhysicalSize::new(hud_w as u32, hud_h as u32));
        let _ = hud.set_zoom(ui_zoom);
    }
}

/// 统一展示主面板（首次按需懒创建）并记录展示时间戳，配合 400ms 失焦宽限期防止被托盘/菜单退场秒藏
fn present_panel_with_open(app: &AppHandle, initial_open: Option<&str>) {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visibility-changed", false);
    }
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            hide_panel(app);
        }
    }
    let Some((panel, created)) = ensure_panel_window(app, initial_open) else {
        return;
    };
    if !created {
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(snap) = st.playback.try_lock() {
                let _ = app.emit_to("panel", "player:snapshot", &*snap);
            }
        }
    }
    anchor_panel_above_pet(app, None);
    if let Some(st) = app.try_state::<AppState>() {
        *st.last_panel_show_ms.lock().unwrap() = now_ms();
    }
    let _ = panel.unminimize();
    let _ = panel.show();
    let _ = panel.set_always_on_top(true);
    let _ = panel.set_focus();
    let _ = app.emit("panel:visibility-changed", true);
    if !created {
        match initial_open {
            Some("search") => {
                let _ = app.emit_to("panel", "shortcut:open-search", ());
            }
            Some("settings") => {
                let _ = app.emit_to("panel", "shortcut:open-settings", ());
            }
            _ => {}
        }
    }
    let mon_info = app
        .get_webview_window("pet")
        .and_then(|p| monitor_for_pet(&p))
        .map(|a| format!("primary={} zoom={:.2}", a.is_primary, a.ui_zoom()))
        .unwrap_or_else(|| "primary=? zoom=?".to_string());
    crate::diag::log(
        "panel",
        &format!(
            "present_panel: created={} visible={} {} pos={:?} size={:?}",
            created,
            panel.is_visible().unwrap_or(false),
            mon_info,
            panel.outer_position().ok(),
            panel.outer_size().ok()
        ),
    );
}

pub fn present_panel(app: &AppHandle) {
    present_panel_with_open(app, None);
}

pub fn toggle_panel_visibility(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            hide_panel(app);
            return;
        }
    }

    // 180ms 防抖：避免点桌宠时先触发 panel blur 隐藏、紧接着 click 又立刻弹出
    if let Some(st) = app.try_state::<AppState>() {
        let last_blur = *st.last_panel_blur_ms.lock().unwrap();
        if now_ms().saturating_sub(last_blur) < 180 {
            return;
        }
    }

    present_panel(app);
}

pub fn show_hud(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            return;
        }
    }
    let Some((hud, created)) = ensure_hud_window(app) else {
        return;
    };
    if !created {
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(snap) = st.playback.try_lock() {
                let _ = app.emit_to("hud", "player:snapshot", &*snap);
            }
        }
    }
    anchor_hud_near_pet(app);
    let _ = hud.show();
    let _ = app.emit("hud:visibility-changed", true);
}

pub fn hide_panel(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.hide();
    }
    let _ = app.emit("theme:restore-preview", ());
    let _ = app.emit("panel:visibility-changed", false);
}

pub fn hide_tray_menu(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("tray_menu") {
        let _ = win.hide();
    }
}

pub fn toggle_tray_menu_at(app: &AppHandle, click_x: f64, click_y: f64) {
    if let Some(win) = app.get_webview_window("tray_menu") {
        if win.is_visible().unwrap_or(false) {
            hide_tray_menu(app);
            return;
        }
    }

    // 200ms 防抖：避免右键点托盘关闭菜单时触发 blur 后立刻再次弹出
    if let Some(st) = app.try_state::<AppState>() {
        let last_blur = *st.last_tray_blur_ms.lock().unwrap();
        if now_ms().saturating_sub(last_blur) < 200 {
            return;
        }
    }

    let cx = click_x.round() as i32;
    let cy = click_y.round() as i32;
    let area = app.get_webview_window("pet").and_then(|pet| {
        let areas = available_work_areas(&pet);
        find_monitor_for_point(&areas, cx, cy).or_else(|| monitor_work_area_physical(&pet))
    });

    let mut caret_x_in_card = 126.0_f64;
    let mut caret_pos = "bottom";
    let mut target_rect: Option<(i32, i32, u32, u32)> = None;
    let mut ui_zoom = 1.0_f64;

    if let Some(area) = area {
        ui_zoom = area.ui_zoom();
        let eff_sf = area.sf * ui_zoom;
        let menu_w = to_phys_ceil(TRAY_MENU_WIDTH, eff_sf);
        let menu_h = to_phys_ceil(TRAY_MENU_HEIGHT, eff_sf);

        let gap_y = to_phys(10.0, area.sf);
        let pad_y = to_phys(4.0, area.sf);
        let space_above = cy - gap_y - (area.y + pad_y);
        let space_below = (area.y + area.h - pad_y) - (cy + gap_y);
        let y = if cy < area.y + to_phys(8.0, area.sf) {
            caret_pos = "top";
            area.y + to_phys(2.0, area.sf)
        } else if space_above >= menu_h || space_above >= space_below {
            caret_pos = "bottom";
            let anchor_bottom = if cy >= area.y + area.h - to_phys(8.0, area.sf) {
                area.y + area.h - to_phys(2.0, area.sf)
            } else {
                cy - gap_y
            };
            clamp_i32(
                anchor_bottom - menu_h,
                area.y + pad_y,
                area.y + area.h - menu_h - to_phys(2.0, area.sf),
            )
        } else {
            caret_pos = "top";
            clamp_i32(
                cy + gap_y,
                area.y + pad_y,
                area.y + area.h - menu_h - to_phys(2.0, area.sf),
            )
        };

        let margin_x = to_phys(4.0, area.sf);
        let x = clamp_i32(
            cx - menu_w / 2,
            area.x + margin_x,
            area.x + area.w - menu_w - margin_x,
        );
        caret_x_in_card = (((cx - x) as f64 / eff_sf) - 12.0).clamp(20.0, 264.0);
        target_rect = Some((x, y, menu_w as u32, menu_h as u32));

        crate::diag::log(
            "tray",
            &format!(
                "show tray_menu click=({},{}) wa=({},{},{},{}) sf={} primary={} zoom={:.2} pos=({},{}) caret=({:.1},{})",
                cx, cy, area.x, area.y, area.w, area.h, area.sf, area.is_primary, ui_zoom, x, y, caret_x_in_card, caret_pos
            ),
        );
    }

    let pet_visible = app
        .get_webview_window("pet")
        .and_then(|p| p.is_visible().ok())
        .unwrap_or(true);

    let init_show_tray = app
        .try_state::<AppState>()
        .and_then(|st| st.persisted.try_lock().ok().map(|g| g.settings.show_tray_icon))
        .unwrap_or(false);

    let Some((win, _created)) = ensure_tray_menu_window(
        app,
        caret_x_in_card,
        caret_pos,
        pet_visible,
        init_show_tray,
    ) else {
        return;
    };

    if let Some((x, y, mw, mh)) = target_rect {
        let _ = win.set_position(PhysicalPosition::new(x, y));
        let _ = win.set_size(PhysicalSize::new(mw, mh));
        let _ = win.set_zoom(ui_zoom);
    }

    if let Some(st) = app.try_state::<AppState>() {
        *st.last_tray_show_ms.lock().unwrap() = now_ms();
    }

    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visibility-changed", false);
    }
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            hide_panel(app);
        }
    }

    let mut need_async_sync = false;
    let mut payload = serde_json::json!({
        "caretX": caret_x_in_card,
        "caretPos": caret_pos,
        "petVisible": pet_visible,
    });
    if let Some(st) = app.try_state::<AppState>() {
        if let Ok(guard) = st.persisted.try_lock() {
            payload["autostart"] = serde_json::json!(guard.settings.autostart);
            payload["theme"] = serde_json::json!(guard.settings.theme);
            payload["trayIcon"] = serde_json::json!(guard.settings.tray_icon);
            payload["showTrayIcon"] = serde_json::json!(guard.settings.show_tray_icon);
            payload["petStyle"] = serde_json::json!(guard.settings.pet_style);
        } else {
            need_async_sync = true;
        }
        if let Ok(snap) = st.playback.try_lock() {
            payload["playing"] = serde_json::json!(snap.status == "playing");
        } else {
            need_async_sync = true;
        }
    }
    let _ = app.emit_to("tray_menu", "tray-menu:open", payload);

    if need_async_sync {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let st = app_clone.state::<AppState>();
            let (autostart, theme, tray_icon, show_tray_icon, pet_style) = {
                let guard = st.persisted.lock().await;
                (
                    guard.settings.autostart,
                    guard.settings.theme.clone(),
                    guard.settings.tray_icon.clone(),
                    guard.settings.show_tray_icon,
                    guard.settings.pet_style.clone(),
                )
            };
            let playing = st.playback.lock().await.status == "playing";
            let _ = app_clone.emit_to(
                "tray_menu",
                "tray-menu:open",
                serde_json::json!({
                    "caretX": caret_x_in_card,
                    "caretPos": caret_pos,
                    "petVisible": pet_visible,
                    "autostart": autostart,
                    "playing": playing,
                    "theme": theme,
                    "trayIcon": tray_icon,
                    "showTrayIcon": show_tray_icon,
                    "petStyle": pet_style,
                }),
            );
        });
    }

    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();
}

pub fn show_panel_for_search(app: &AppHandle) {
    present_panel_with_open(app, Some("search"));
}

pub fn show_panel_for_settings(app: &AppHandle) {
    present_panel_with_open(app, Some("settings"));
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PetCycleAction {
    ShowFull,
    SwitchMini,
    Hide,
}

pub fn next_pet_cycle_action(pet_visible: bool, current_style: &str) -> PetCycleAction {
    if !pet_visible {
        PetCycleAction::ShowFull
    } else if current_style == "full" {
        PetCycleAction::SwitchMini
    } else {
        PetCycleAction::Hide
    }
}

pub async fn cycle_pet_mode(app: AppHandle) {
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    let Some(st) = app.try_state::<AppState>() else {
        return;
    };

    let restore_tray_icon: Option<String> = {
        let mut guard = st.persisted.lock().await;
        let pet_visible = pet.is_visible().unwrap_or(true);
        let cur_style = guard.settings.pet_style.clone();
        let edge_docked = guard.settings.pet_edge_docked;
        match next_pet_cycle_action(pet_visible, &cur_style) {
            PetCycleAction::SwitchMini => {
                crate::diag::log("hotkey", "Alt+P cycle -> mini");
                let new_pos = apply_pet_style_resize(&app, "mini", edge_docked);
                guard.settings.pet_style = "mini".to_string();
                if let Some((x, y)) = new_pos {
                    guard.settings.pet_x = Some(x);
                    guard.settings.pet_y = Some(y);
                }
                let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                let _ = app.emit("pet:style-changed", "mini");
                None
            }
            PetCycleAction::Hide => {
                crate::diag::log("hotkey", "Alt+P cycle -> hide");
                let _ = pet.hide();
                if let Some(hud) = app.get_webview_window("hud") {
                    let _ = hud.hide();
                    let _ = app.emit("hud:visibility-changed", false);
                }
                hide_panel(&app);
                let _ = app.emit("pet:visibility-changed", false);
                if !guard.settings.show_tray_icon {
                    guard.settings.show_tray_icon = true;
                    let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                    Some(guard.settings.tray_icon.clone())
                } else {
                    None
                }
            }
            PetCycleAction::ShowFull => {
                crate::diag::log("hotkey", "Alt+P cycle -> show full");
                if cur_style != "full" {
                    let new_pos = apply_pet_style_resize(&app, "full", edge_docked);
                    guard.settings.pet_style = "full".to_string();
                    if let Some((x, y)) = new_pos {
                        guard.settings.pet_x = Some(x);
                        guard.settings.pet_y = Some(y);
                    }
                    let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                    let _ = app.emit("pet:style-changed", "full");
                }
                let _ = pet.unminimize();
                let _ = pet.show();
                let _ = pet.set_always_on_top(true);
                let _ = app.emit("pet:visibility-changed", true);
                None
            }
        }
    };

    if let Some(icon_id) = restore_tray_icon {
        let _ = crate::system::tray::set_tray_visible(&app, true, &icon_id);
    }
}

pub fn toggle_pet_visibility(app: &AppHandle) {
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    if pet.is_visible().unwrap_or(true) {
        let _ = pet.hide();
        if let Some(hud) = app.get_webview_window("hud") {
            let _ = hud.hide();
            let _ = app.emit("hud:visibility-changed", false);
        }
        hide_panel(app);
        let _ = app.emit("pet:visibility-changed", false);
        // 防失踪护栏：若通知栏图标当前处于隐藏态，隐藏桌面宠物时自动恢复通知栏图标
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(st) = app_clone.try_state::<AppState>() else {
                return;
            };
            let icon_id = {
                let mut guard = st.persisted.lock().await;
                if guard.settings.show_tray_icon {
                    return;
                }
                guard.settings.show_tray_icon = true;
                let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                guard.settings.tray_icon.clone()
            };
            let _ = crate::system::tray::set_tray_visible(&app_clone, true, &icon_id);
        });
    } else {
        let _ = pet.unminimize();
        let _ = pet.show();
        let _ = pet.set_always_on_top(true);
        let _ = app.emit("pet:visibility-changed", true);
    }
}

pub fn apply_pet_style_resize(
    app: &AppHandle,
    pet_style: &str,
    edge_docked: bool,
) -> Option<(f64, f64)> {
    let pet = app.get_webview_window("pet")?;
    let area = monitor_for_pet(&pet)?;
    let pos = pet.outer_position().ok()?;
    let cur_size = pet.outer_size().ok()?;
    let (lw, lh) = pet_logical_dims(pet_style, edge_docked);
    let new_pw = to_phys(lw, area.sf);
    let new_ph = to_phys(lh, area.sf);
    let right_edge = pos.x + cur_size.width as i32;
    let bottom_edge = pos.y + cur_size.height as i32;
    let x = if edge_docked {
        area.x + area.w - new_pw
    } else {
        clamp_i32(right_edge - new_pw, area.x, area.x + area.w - new_pw)
    };
    let y = clamp_i32(bottom_edge - new_ph, area.y, area.y + area.h - new_ph);
    let _ = pet.set_size(PhysicalSize::new(new_pw as u32, new_ph as u32));
    let _ = pet.set_position(PhysicalPosition::new(x, y));
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            anchor_panel_above_pet(app, None);
        }
    }
    if let Some(hud) = app.get_webview_window("hud") {
        if hud.is_visible().unwrap_or(false) {
            anchor_hud_near_pet(app);
        }
    }
    Some((x as f64, y as f64))
}

pub fn set_pet_edge_dock(app: &AppHandle, dock: bool, pet_style: &str) -> (f64, f64, bool) {
    let Some(pet) = app.get_webview_window("pet") else {
        return (0.0, 0.0, false);
    };
    let Some(area) = monitor_for_pet(&pet) else {
        return (0.0, 0.0, dock);
    };
    let (lw, lh) = pet_logical_dims(pet_style, dock);
    let pw = to_phys(lw, area.sf);
    let ph = to_phys(lh, area.sf);
    let cur_pos = pet.outer_position().unwrap_or_default();
    let py = clamp_i32(cur_pos.y, area.y, area.y + area.h - ph);

    if dock {
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));
        let x = area.x + area.w - pw;
        let _ = pet.set_position(PhysicalPosition::new(x, py));
        (x as f64, py as f64, true)
    } else {
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));
        let x = clamp_i32(
            area.x + area.w - pw - to_phys(16.0, area.sf),
            area.x,
            area.x + area.w - pw,
        );
        let _ = pet.set_position(PhysicalPosition::new(x, py));
        (x as f64, py as f64, false)
    }
}

/// 返回鼠标物理坐标相对于桌宠窗口左上角的偏移 `(offset_x, offset_y)`，彻底避免跨屏不同 DPI 漂移
pub fn get_pet_drag_origin(app: &AppHandle) -> Option<(i32, i32)> {
    let pet = app.get_webview_window("pet")?;
    let pos = pet.outer_position().ok()?;
    let cur = pet.cursor_position().ok()?;
    Some((cur.x.round() as i32 - pos.x, cur.y.round() as i32 - pos.y))
}

/// 贴边最小化态起拖时：保持当前右缘与 Y 坐标原地展开为完整桌宠，并返回新的鼠标抓点偏移
pub fn expand_pet_for_drag(app: &AppHandle, pet_style: &str) -> Option<(i32, i32)> {
    let pet = app.get_webview_window("pet")?;
    let area = monitor_for_pet(&pet)?;
    let pos = pet.outer_position().ok()?;
    let cur_size = pet.outer_size().ok()?;
    let (lw, lh) = pet_logical_dims(pet_style, false);
    let full_pw = to_phys(lw, area.sf);
    let full_ph = to_phys(lh, area.sf);
    let right_edge = pos.x + cur_size.width as i32;
    let x = clamp_i32(right_edge - full_pw, area.x, area.x + area.w - full_pw);
    let y = clamp_i32(pos.y, area.y, area.y + area.h - full_ph);
    let _ = pet.set_size(PhysicalSize::new(full_pw as u32, full_ph as u32));
    let _ = pet.set_position(PhysicalPosition::new(x, y));
    let _ = app.emit("pet:dock-changed", false);
    let cur = pet.cursor_position().ok()?;
    let off_x = cur.x.round() as i32 - x;
    let off_y = cur.y.round() as i32 - y;
    crate::diag::log(
        "window",
        &format!(
            "expand_pet_for_drag: x={} y={} sf={} off=({},{})",
            x, y, area.sf, off_x, off_y
        ),
    );
    Some((off_x, off_y))
}

/// 基于真实物理鼠标坐标跨屏自由拖动；仅在外侧屏幕边缘夹紧，相邻显示器接缝自由穿过
pub fn move_pet_window(app: &AppHandle, offset_x: i32, offset_y: i32) {
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    let (Ok(cur), Ok(size)) = (pet.cursor_position(), pet.outer_size()) else {
        return;
    };
    let cur_x = cur.x.round() as i32;
    let cur_y = cur.y.round() as i32;
    let raw_x = cur_x - offset_x;
    let raw_y = cur_y - offset_y;
    let pw = size.width as i32;
    let ph = size.height as i32;

    let areas = available_work_areas(&pet);
    if let Some(target) = find_monitor_for_point(&areas, cur_x, cur_y) {
        let v_min_x = areas.iter().map(|a| a.x).min().unwrap_or(target.x);
        let v_max_x = areas.iter().map(|a| a.x + a.w).max().unwrap_or(target.x + target.w);
        let v_min_y = areas.iter().map(|a| a.y).min().unwrap_or(target.y);
        let v_max_y = areas.iter().map(|a| a.y + a.h).max().unwrap_or(target.y + target.h);

        let min_x = if has_left_neighbor(&areas, target) { v_min_x } else { target.x };
        let max_x = if has_right_neighbor(&areas, target) { v_max_x - pw } else { target.x + target.w - pw };
        let min_y = if has_top_neighbor(&areas, target) { v_min_y } else { target.y };
        let max_y = if has_bottom_neighbor(&areas, target) { v_max_y - ph } else { target.y + target.h - ph };

        let x = clamp_i32(raw_x, min_x, max_x);
        let y = clamp_i32(raw_y, min_y, max_y);
        let _ = pet.set_position(PhysicalPosition::new(x, y));
    } else {
        let _ = pet.set_position(PhysicalPosition::new(raw_x, raw_y));
    }
}

pub fn should_edge_dock_after_drag(app: &AppHandle, pet_style: &str) -> Option<(f64, f64, bool)> {
    let pet = app.get_webview_window("pet")?;
    let areas = available_work_areas(&pet);
    let pos = pet.outer_position().ok()?;
    let size = pet.outer_size().ok()?;
    let cx = pos.x + size.width as i32 / 2;
    let cy = pos.y + size.height as i32 / 2;
    let target = find_monitor_for_point(&areas, cx, cy).or_else(|| monitor_work_area_physical(&pet))?;
    let (lw, lh) = pet_logical_dims(pet_style, false);
    let full_pw = to_phys(lw, target.sf);
    let full_ph = to_phys(lh, target.sf);
    let pw = size.width as i32;
    let py = clamp_i32(pos.y, target.y, target.y + target.h - full_ph);
    let dist_right = (target.x + target.w) - (pos.x + pw);
    let threshold = to_phys(32.0, target.sf);
    let right_neighbor = has_right_neighbor(&areas, target);
    let should_dock = !right_neighbor && dist_right <= threshold;
    crate::diag::log(
        "window",
        &format!(
            "finish_pet_drag: pos=({},{}) size=({},{}) wa=({},{},{},{}) right_neighbor={} dist_right={} thresh={} dock={}",
            pos.x, pos.y, pw, size.height, target.x, target.y, target.w, target.h, right_neighbor, dist_right, threshold, should_dock
        ),
    );
    if should_dock {
        Some(set_pet_edge_dock(app, true, pet_style))
    } else {
        let _ = pet.set_size(PhysicalSize::new(full_pw as u32, full_ph as u32));
        let clamped_x = clamp_i32(pos.x, target.x, target.x + target.w - full_pw);
        let _ = pet.set_position(PhysicalPosition::new(clamped_x, py));
        Some((clamped_x as f64, py as f64, false))
    }
}

#[cfg(test)]
mod tests {
    use super::{next_pet_cycle_action, PetCycleAction};

    #[test]
    fn pet_cycle_follows_full_mini_hide_show_full() {
        assert_eq!(next_pet_cycle_action(true, "full"), PetCycleAction::SwitchMini);
        assert_eq!(next_pet_cycle_action(true, "mini"), PetCycleAction::Hide);
        assert_eq!(next_pet_cycle_action(false, "mini"), PetCycleAction::ShowFull);
        assert_eq!(next_pet_cycle_action(false, "full"), PetCycleAction::ShowFull);
        assert_eq!(next_pet_cycle_action(true, "unknown"), PetCycleAction::Hide);
    }
}
