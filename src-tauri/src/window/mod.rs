use crate::AppState;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static CREATING_PANEL: AtomicBool = AtomicBool::new(false);
static CREATING_HUD: AtomicBool = AtomicBool::new(false);
static CREATING_TRAY_MENU: AtomicBool = AtomicBool::new(false);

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
pub const TRAY_MENU_HEIGHT: f64 = 568.0;
pub const GAP: f64 = 8.0;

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
const WEBVIEW2_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-backgrounding-occluded-windows";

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

/// 返回显示器可用工作区（扣除任务栏/Dock）的物理像素矩形与缩放因子：
/// `(wa_x, wa_y, wa_w, wa_h, scale_factor)`
fn monitor_work_area_physical(win: &WebviewWindow) -> Option<(i32, i32, i32, i32, f64)> {
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())?;
    let sf = mon.scale_factor();
    let wa = mon.work_area();
    Some((
        wa.position.x,
        wa.position.y,
        wa.size.width as i32,
        wa.size.height as i32,
        sf,
    ))
}

/// 返回所有显示器可用工作区的物理像素矩形与缩放因子：
/// `(wa_x, wa_y, wa_w, wa_h, scale_factor)`
fn available_work_areas(win: &WebviewWindow) -> Vec<(i32, i32, i32, i32, f64)> {
    let mut areas = Vec::new();
    if let Ok(monitors) = win.available_monitors() {
        for mon in monitors {
            let sf = mon.scale_factor();
            let wa = mon.work_area();
            areas.push((
                wa.position.x,
                wa.position.y,
                wa.size.width as i32,
                wa.size.height as i32,
                sf,
            ));
        }
    }
    if areas.is_empty() {
        if let Some(one) = monitor_work_area_physical(win) {
            areas.push(one);
        }
    }
    areas
}

fn find_monitor_for_point(
    areas: &[(i32, i32, i32, i32, f64)],
    px: i32,
    py: i32,
) -> Option<(i32, i32, i32, i32, f64)> {
    if areas.is_empty() {
        return None;
    }
    for &a in areas {
        let (x, y, w, h, _) = a;
        if px >= x && px < x + w && py >= y && py < y + h {
            return Some(a);
        }
    }
    let mut best = areas[0];
    let mut best_dist = i64::MAX;
    for &a in areas {
        let (x, y, w, h, _) = a;
        let cx = clamp_i32(px, x, x + w);
        let cy = clamp_i32(py, y, y + h);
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

fn monitor_for_pet(pet: &WebviewWindow) -> Option<(i32, i32, i32, i32, f64)> {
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

fn has_left_neighbor(areas: &[(i32, i32, i32, i32, f64)], cur: (i32, i32, i32, i32, f64)) -> bool {
    let (x, y, w, h, _) = cur;
    areas.iter().any(|&(ox, oy, ow, oh, _)| {
        if (ox, oy, ow, oh) == (x, y, w, h) {
            return false;
        }
        ox + ow <= x + 40 && oy < y + h && oy + oh > y
    })
}

fn has_right_neighbor(areas: &[(i32, i32, i32, i32, f64)], cur: (i32, i32, i32, i32, f64)) -> bool {
    let (x, y, w, h, _) = cur;
    areas.iter().any(|&(ox, oy, ow, oh, _)| {
        if (ox, oy, ow, oh) == (x, y, w, h) {
            return false;
        }
        ox >= x + w - 40 && oy < y + h && oy + oh > y
    })
}

fn has_top_neighbor(areas: &[(i32, i32, i32, i32, f64)], cur: (i32, i32, i32, i32, f64)) -> bool {
    let (x, y, w, h, _) = cur;
    areas.iter().any(|&(ox, oy, ow, oh, _)| {
        if (ox, oy, ow, oh) == (x, y, w, h) {
            return false;
        }
        oy + oh <= y + 40 && ox < x + w && ox + ow > x
    })
}

fn has_bottom_neighbor(areas: &[(i32, i32, i32, i32, f64)], cur: (i32, i32, i32, i32, f64)) -> bool {
    let (x, y, w, h, _) = cur;
    areas.iter().any(|&(ox, oy, ow, oh, _)| {
        if (ox, oy, ow, oh) == (x, y, w, h) {
            return false;
        }
        oy >= y + h - 40 && ox < x + w && ox + ow > x
    })
}

fn to_phys(logical: f64, sf: f64) -> i32 {
    (logical * sf).round() as i32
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
        "tray-menu.html?caretX={:.0}&caretPos={}&petVisible={}",
        caret_x,
        caret_pos,
        if pet_visible { 1 } else { 0 }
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

    if let Some((wa_x, wa_y, wa_w, wa_h, sf)) = target_area {
        let (lw, lh) = pet_logical_dims(pet_style, edge_docked);
        let pw = to_phys(lw, sf);
        let ph = to_phys(lh, sf);
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));

        let default_x = wa_x + wa_w - pw - to_phys(24.0, sf);
        let default_y = wa_y + wa_h - ph - to_phys(16.0, sf);
        let mut x = saved_x.map(|v| v.round() as i32).unwrap_or(default_x);
        let mut y = saved_y.map(|v| v.round() as i32).unwrap_or(default_y);

        if edge_docked {
            x = wa_x + wa_w - pw;
        } else {
            x = clamp_i32(x, wa_x, wa_x + wa_w - pw);
        }
        y = clamp_i32(y, wa_y, wa_y + wa_h - ph);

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

    if let (Some((wa_x, wa_y, wa_w, wa_h, sf)), Ok(pet_pos), Ok(pet_size)) = (
        monitor_for_pet(&pet),
        pet.outer_position(),
        pet.outer_size(),
    ) {
        let current_h_logical = panel
            .outer_size()
            .ok()
            .map(|s| s.height as f64 / sf)
            .unwrap_or(220.0);
        let mut target_h_logical = requested_height.unwrap_or(current_h_logical).clamp(156.0, 760.0);
        let max_h_logical = ((wa_h as f64 / sf) - 24.0).max(160.0);
        target_h_logical = target_h_logical.min(max_h_logical);

        let panel_w = to_phys(PANEL_WIDTH, sf);
        let panel_h = to_phys(target_h_logical, sf);
        let _ = panel.set_size(PhysicalSize::new(panel_w as u32, panel_h as u32));

        let px = pet_pos.x;
        let py = pet_pos.y;
        let pw = pet_size.width as i32;
        let ph = pet_size.height as i32;
        let margin_x = to_phys(4.0, sf);
        let margin_y = to_phys(8.0, sf);
        let gap = to_phys(GAP, sf);
        let shadow_pad = to_phys(12.0, sf);

        // 水平方向以桌宠右缘对齐，严格夹紧在可用工作区内
        let mut x = px + pw - panel_w + shadow_pad;
        x = clamp_i32(x, wa_x + margin_x, wa_x + wa_w - panel_w - margin_x);

        // 垂直方向优先锚定在桌宠正上方 8px，顶部不够则翻至下方或夹紧
        let mut y = py - panel_h - gap + shadow_pad;
        if y < wa_y + margin_y {
            let below = py + ph + gap - shadow_pad;
            if below + panel_h <= wa_y + wa_h - margin_y {
                y = below;
            } else {
                y = clamp_i32(wa_y + wa_h - panel_h - margin_y, wa_y + margin_y, wa_y + wa_h - panel_h - margin_y);
            }
        }
        let _ = panel.set_position(PhysicalPosition::new(x, y));
    } else if let Some(h) = requested_height {
        let sf = panel.scale_factor().unwrap_or(1.0);
        let _ = panel.set_size(PhysicalSize::new(
            to_phys(PANEL_WIDTH, sf) as u32,
            to_phys(h.clamp(156.0, 760.0), sf) as u32,
        ));
    }
}

pub fn anchor_hud_near_pet(app: &AppHandle) {
    let Some(hud) = app.get_webview_window("hud") else {
        return;
    };
    let Some(pet) = app.get_webview_window("pet") else {
        return;
    };
    if let (Some((wa_x, wa_y, wa_w, wa_h, sf)), Ok(pet_pos), Ok(pet_size)) = (
        monitor_for_pet(&pet),
        pet.outer_position(),
        pet.outer_size(),
    ) {
        let hud_w = to_phys(HUD_WIDTH, sf);
        let hud_h = to_phys(HUD_HEIGHT, sf);
        let _ = hud.set_size(PhysicalSize::new(hud_w as u32, hud_h as u32));

        let px = pet_pos.x;
        let py = pet_pos.y;
        let pw = pet_size.width as i32;
        let ph = pet_size.height as i32;
        let pad = to_phys(4.0, sf);
        let offset = to_phys(2.0, sf);

        let x = clamp_i32(
            px + (pw - hud_w) / 2,
            wa_x + pad,
            wa_x + wa_w - hud_w - pad,
        );
        // 贴顶自动翻转至桌宠下方
        let mut y = py - hud_h - offset;
        if y < wa_y + pad {
            y = (py + ph + offset).min(wa_y + wa_h - hud_h - pad);
        }
        let _ = hud.set_position(PhysicalPosition::new(x, y));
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
    crate::diag::log(
        "panel",
        &format!(
            "present_panel: created={} visible={} pos={:?} size={:?}",
            created,
            panel.is_visible().unwrap_or(false),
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

    if let Some((wa_x, wa_y, wa_w, wa_h, sf)) = area {
        let menu_w = to_phys(TRAY_MENU_WIDTH, sf);
        let menu_h = to_phys(TRAY_MENU_HEIGHT, sf);

        let gap_y = to_phys(10.0, sf);
        let pad_y = to_phys(4.0, sf);
        let space_above = cy - gap_y - (wa_y + pad_y);
        let space_below = (wa_y + wa_h - pad_y) - (cy + gap_y);
        let y = if cy < wa_y + to_phys(8.0, sf) {
            caret_pos = "top";
            wa_y + to_phys(2.0, sf)
        } else if space_above >= menu_h || space_above >= space_below {
            caret_pos = "bottom";
            let anchor_bottom = if cy >= wa_y + wa_h - to_phys(8.0, sf) {
                wa_y + wa_h - to_phys(2.0, sf)
            } else {
                cy - gap_y
            };
            clamp_i32(
                anchor_bottom - menu_h,
                wa_y + pad_y,
                wa_y + wa_h - menu_h - to_phys(2.0, sf),
            )
        } else {
            caret_pos = "top";
            clamp_i32(
                cy + gap_y,
                wa_y + pad_y,
                wa_y + wa_h - menu_h - to_phys(2.0, sf),
            )
        };

        let margin_x = to_phys(4.0, sf);
        let x = clamp_i32(cx - menu_w / 2, wa_x + margin_x, wa_x + wa_w - menu_w - margin_x);
        caret_x_in_card = (((cx - x) as f64 / sf) - 12.0).clamp(20.0, 264.0);
        target_rect = Some((x, y, menu_w as u32, menu_h as u32));

        crate::diag::log(
            "tray",
            &format!(
                "show tray_menu click=({},{}) wa=({},{},{},{}) sf={} pos=({},{}) caret=({:.1},{})",
                cx, cy, wa_x, wa_y, wa_w, wa_h, sf, x, y, caret_x_in_card, caret_pos
            ),
        );
    }

    let pet_visible = app
        .get_webview_window("pet")
        .and_then(|p| p.is_visible().ok())
        .unwrap_or(true);

    let Some((win, _created)) = ensure_tray_menu_window(app, caret_x_in_card, caret_pos, pet_visible)
    else {
        return;
    };

    if let Some((x, y, mw, mh)) = target_rect {
        let _ = win.set_size(PhysicalSize::new(mw, mh));
        let _ = win.set_position(PhysicalPosition::new(x, y));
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
            let (autostart, theme, tray_icon, pet_style) = {
                let guard = st.persisted.lock().await;
                (
                    guard.settings.autostart,
                    guard.settings.theme.clone(),
                    guard.settings.tray_icon.clone(),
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
    } else {
        let _ = pet.unminimize();
        let _ = pet.show();
        let _ = pet.set_always_on_top(true);
    }
}

pub fn apply_pet_style_resize(
    app: &AppHandle,
    pet_style: &str,
    edge_docked: bool,
) -> Option<(f64, f64)> {
    let pet = app.get_webview_window("pet")?;
    let (wa_x, wa_y, wa_w, wa_h, sf) = monitor_for_pet(&pet)?;
    let pos = pet.outer_position().ok()?;
    let cur_size = pet.outer_size().ok()?;
    let (lw, lh) = pet_logical_dims(pet_style, edge_docked);
    let new_pw = to_phys(lw, sf);
    let new_ph = to_phys(lh, sf);
    let right_edge = pos.x + cur_size.width as i32;
    let bottom_edge = pos.y + cur_size.height as i32;
    let x = if edge_docked {
        wa_x + wa_w - new_pw
    } else {
        clamp_i32(right_edge - new_pw, wa_x, wa_x + wa_w - new_pw)
    };
    let y = clamp_i32(bottom_edge - new_ph, wa_y, wa_y + wa_h - new_ph);
    let _ = pet.set_size(PhysicalSize::new(new_pw as u32, new_ph as u32));
    let _ = pet.set_position(PhysicalPosition::new(x, y));
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            anchor_panel_above_pet(app, None);
        }
    }
    Some((x as f64, y as f64))
}

pub fn set_pet_edge_dock(app: &AppHandle, dock: bool, pet_style: &str) -> (f64, f64, bool) {
    let Some(pet) = app.get_webview_window("pet") else {
        return (0.0, 0.0, false);
    };
    let Some((wa_x, wa_y, wa_w, wa_h, sf)) = monitor_for_pet(&pet) else {
        return (0.0, 0.0, dock);
    };
    let (lw, lh) = pet_logical_dims(pet_style, dock);
    let pw = to_phys(lw, sf);
    let ph = to_phys(lh, sf);
    let cur_pos = pet.outer_position().unwrap_or_default();
    let py = clamp_i32(cur_pos.y, wa_y, wa_y + wa_h - ph);

    if dock {
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));
        let x = wa_x + wa_w - pw;
        let _ = pet.set_position(PhysicalPosition::new(x, py));
        (x as f64, py as f64, true)
    } else {
        let _ = pet.set_size(PhysicalSize::new(pw as u32, ph as u32));
        let x = clamp_i32(wa_x + wa_w - pw - to_phys(16.0, sf), wa_x, wa_x + wa_w - pw);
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
    let (wa_x, wa_y, wa_w, wa_h, sf) = monitor_for_pet(&pet)?;
    let pos = pet.outer_position().ok()?;
    let cur_size = pet.outer_size().ok()?;
    let (lw, lh) = pet_logical_dims(pet_style, false);
    let full_pw = to_phys(lw, sf);
    let full_ph = to_phys(lh, sf);
    let right_edge = pos.x + cur_size.width as i32;
    let x = clamp_i32(right_edge - full_pw, wa_x, wa_x + wa_w - full_pw);
    let y = clamp_i32(pos.y, wa_y, wa_y + wa_h - full_ph);
    let _ = pet.set_size(PhysicalSize::new(full_pw as u32, full_ph as u32));
    let _ = pet.set_position(PhysicalPosition::new(x, y));
    let _ = app.emit("pet:dock-changed", false);
    let cur = pet.cursor_position().ok()?;
    let off_x = cur.x.round() as i32 - x;
    let off_y = cur.y.round() as i32 - y;
    crate::diag::log(
        "window",
        &format!("expand_pet_for_drag: x={} y={} sf={} off=({},{})", x, y, sf, off_x, off_y),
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
        let (wa_x, wa_y, wa_w, wa_h, _) = target;
        let v_min_x = areas.iter().map(|a| a.0).min().unwrap_or(wa_x);
        let v_max_x = areas.iter().map(|a| a.0 + a.2).max().unwrap_or(wa_x + wa_w);
        let v_min_y = areas.iter().map(|a| a.1).min().unwrap_or(wa_y);
        let v_max_y = areas.iter().map(|a| a.1 + a.3).max().unwrap_or(wa_y + wa_h);

        let min_x = if has_left_neighbor(&areas, target) { v_min_x } else { wa_x };
        let max_x = if has_right_neighbor(&areas, target) { v_max_x - pw } else { wa_x + wa_w - pw };
        let min_y = if has_top_neighbor(&areas, target) { v_min_y } else { wa_y };
        let max_y = if has_bottom_neighbor(&areas, target) { v_max_y - ph } else { wa_y + wa_h - ph };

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
    let (wa_x, wa_y, wa_w, wa_h, sf) = target;
    let (lw, lh) = pet_logical_dims(pet_style, false);
    let full_pw = to_phys(lw, sf);
    let full_ph = to_phys(lh, sf);
    let pw = size.width as i32;
    let py = clamp_i32(pos.y, wa_y, wa_y + wa_h - full_ph);
    let dist_right = (wa_x + wa_w) - (pos.x + pw);
    let threshold = to_phys(32.0, sf);
    let right_neighbor = has_right_neighbor(&areas, target);
    let should_dock = !right_neighbor && dist_right <= threshold;
    crate::diag::log(
        "window",
        &format!(
            "finish_pet_drag: pos=({},{}) size=({},{}) wa=({},{},{},{}) right_neighbor={} dist_right={} thresh={} dock={}",
            pos.x, pos.y, pw, size.height, wa_x, wa_y, wa_w, wa_h, right_neighbor, dist_right, threshold, should_dock
        ),
    );
    if should_dock {
        Some(set_pet_edge_dock(app, true, pet_style))
    } else {
        let _ = pet.set_size(PhysicalSize::new(full_pw as u32, full_ph as u32));
        let clamped_x = clamp_i32(pos.x, wa_x, wa_x + wa_w - full_pw);
        let _ = pet.set_position(PhysicalPosition::new(clamped_x, py));
        Some((clamped_x as f64, py as f64, false))
    }
}
