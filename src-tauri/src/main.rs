// 册（Roster）的桌面外壳。
//
// 三件事：把存档安全地写在磁盘上、把窗口摆到该在的位置、把全局快捷键
// 分派给对应动作。前端只管界面与数据，窗口和文件都在这里。

use chrono::Local;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    AppHandle, CustomMenuItem, GlobalShortcutManager, Manager, Runtime, SystemTray,
    SystemTrayEvent, SystemTrayMenu, WindowEvent,
};

const SHORTCUT_CAPTURE: &str = "Alt+Shift+Space";
const SHORTCUT_ORB: &str = "Alt+Shift+T";
const SHORTCUT_MAIN: &str = "Alt+Shift+O";
const SHORTCUT_PASSTHROUGH: &str = "Alt+Shift+L";

const ORB_SIZE: f64 = 80.0;
const DEFAULT_FLOATING_OPACITY: f64 = 0.82;
const MIN_FLOATING_OPACITY: f64 = 0.2;
const VAULT_FILE: &str = "vault.json";
const LEGACY_FILE: &str = "floating-todo.json";
const SNAPSHOT_DIR: &str = "snapshots";
const SCHEMA_PREFIX: &str = "roster.vault/";
/// 改名前写出的存档标识。只用于读取与导入，写回时一律用新标识。
const LEGACY_SCHEMA_PREFIX: &str = "liubai.todo/";
/// 改名前的应用数据目录名，按新到旧排列。
const LEGACY_DIRS: [&str; 2] = ["com.local.liubaitodo", "com.local.floatingtodo"];
const MAX_TASKS: usize = 100_000;
const MAX_TITLE_CHARS: usize = 10_000;
const MAX_IMPORT_BYTES: u64 = 50 * 1024 * 1024;
const SNAPSHOT_KEEP: usize = 30;

/* ------------------------------- 偏好与状态 ------------------------------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopPrefs {
    #[serde(default = "shortcut_capture")]
    quick_capture_shortcut: String,
    #[serde(default = "shortcut_orb")]
    floating_shortcut: String,
    #[serde(default = "shortcut_main")]
    main_window_shortcut: String,
    #[serde(default = "shortcut_passthrough")]
    click_through_shortcut: String,
    #[serde(default = "yes")]
    floating_always_on_top: bool,
    #[serde(default)]
    floating_click_through: bool,
    #[serde(default = "default_opacity")]
    floating_opacity: f64,
}

fn yes() -> bool {
    true
}
fn default_opacity() -> f64 {
    DEFAULT_FLOATING_OPACITY
}
fn shortcut_capture() -> String {
    SHORTCUT_CAPTURE.into()
}
fn shortcut_orb() -> String {
    SHORTCUT_ORB.into()
}
fn shortcut_main() -> String {
    SHORTCUT_MAIN.into()
}
fn shortcut_passthrough() -> String {
    SHORTCUT_PASSTHROUGH.into()
}

/// 已注册的快捷键，换绑时先全部注销，避免旧组合继续生效。
#[derive(Default)]
struct Hotkeys(Mutex<Vec<String>>);

/// Dock 图标再次点击时该把哪个窗口叫回来。
#[derive(Default)]
struct LastWindow(Mutex<Option<String>>);

#[derive(Clone, Copy)]
enum HotkeyAction {
    Capture,
    Orb,
    Main,
    Passthrough,
}

/* --------------------------------- 文件层 -------------------------------- */

fn app_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path_resolver().app_data_dir().ok_or("无法获取应用数据目录")?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    adopt_legacy_vault(&dir);
    Ok(dir)
}

/// 换过应用标识之后，数据目录跟着换了名字。第一次启动时把旧目录里的存档
/// 搬过来，用户看不到「任务全没了」这一幕。找不到就什么都不做。
fn adopt_legacy_vault(dir: &Path) {
    let target = dir.join(VAULT_FILE);
    if target.exists() {
        return;
    }
    let Some(parent) = dir.parent() else { return };
    for name in LEGACY_DIRS {
        let legacy = parent.join(name);
        for file in [VAULT_FILE, LEGACY_FILE] {
            let source = legacy.join(file);
            if !source.exists() {
                continue;
            }
            let Ok(bytes) = fs::read(&source) else { continue };
            if fs::write(&target, &bytes).is_ok() {
                eprintln!("已把 {name}/{file} 迁入新存档目录");
                return;
            }
        }
    }
}

fn vault_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join(VAULT_FILE))
}

/// 先写临时文件再改名，避免写到一半断电留下半个 JSON。
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let staging = path.with_extension("writing");
    fs::write(&staging, bytes).map_err(|error| error.to_string())?;
    fs::rename(&staging, path).map_err(|error| error.to_string())
}

fn encode(vault: &Value) -> Result<Vec<u8>, String> {
    serde_json::to_vec_pretty(vault).map_err(|error| error.to_string())
}

fn guard_vault(vault: &Value) -> Result<(), String> {
    let schema = vault.get("schema").and_then(Value::as_str).unwrap_or_default();
    if !(schema.starts_with(SCHEMA_PREFIX) || schema.starts_with(LEGACY_SCHEMA_PREFIX)) {
        return Err(format!("存档标识不正确，期望以 {SCHEMA_PREFIX} 开头"));
    }
    let tasks = vault.get("tasks").and_then(Value::as_array).ok_or("存档缺少 tasks 数组")?;
    if tasks.len() > MAX_TASKS {
        return Err(format!("任务数量超过 {MAX_TASKS} 条限制"));
    }
    for task in tasks {
        if task.get("id").and_then(Value::as_str).unwrap_or_default().is_empty() {
            return Err("任务缺少 id".into());
        }
        let text = task.get("text").and_then(Value::as_str).ok_or("任务缺少 text")?;
        if text.trim().is_empty() {
            return Err("任务正文为空".into());
        }
        if text.chars().count() > MAX_TITLE_CHARS {
            return Err("任务正文过长".into());
        }
    }
    Ok(())
}

/* --------------------------------- 窗口层 -------------------------------- */

fn reveal<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<(), String> {
    let window = app.get_window(label).ok_or_else(|| format!("窗口不存在：{label}"))?;
    #[cfg(target_os = "macos")]
    if label == "floating" {
        macos::show_floating(&window);
        return Ok(());
    }
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

fn remember<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if label != "main" && label != "floating" {
        return;
    }
    if let Ok(mut slot) = app.state::<LastWindow>().0.lock() {
        *slot = Some(label.to_string());
    }
}

fn toggle<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<(), String> {
    let window = app.get_window(label).ok_or_else(|| format!("窗口不存在：{label}"))?;
    if window.is_visible().map_err(|error| error.to_string())? {
        window.hide().map_err(|error| error.to_string())
    } else {
        reveal(app, label)
    }
}

fn handle_hotkey<R: Runtime>(app: &AppHandle<R>, action: HotkeyAction) {
    match action {
        HotkeyAction::Capture => {
            let _ = reveal(app, "quick-capture");
        }
        HotkeyAction::Orb => {
            let _ = toggle(app, "floating");
        }
        HotkeyAction::Main => {
            let _ = reveal(app, "main");
        }
        HotkeyAction::Passthrough => {
            if let Some(window) = app.get_window("floating") {
                let _ = window.set_ignore_cursor_events(false);
                let _ = window.emit("floating://passthrough-off", ());
                #[cfg(target_os = "macos")]
                macos::show_floating(&window);
                #[cfg(not(target_os = "macos"))]
                let _ = window.show();
            }
        }
    }
}

fn bind_hotkeys<R: Runtime>(app: &AppHandle<R>, prefs: DesktopPrefs) -> Result<(), String> {
    let registry = app.state::<Hotkeys>();
    if let Ok(previous) = registry.0.lock() {
        for key in previous.iter() {
            let _ = app.global_shortcut_manager().unregister(key);
        }
    }

    let plan: Vec<(String, HotkeyAction)> = vec![
        (prefs.quick_capture_shortcut, HotkeyAction::Capture),
        (prefs.floating_shortcut, HotkeyAction::Orb),
        (prefs.main_window_shortcut, HotkeyAction::Main),
        (prefs.click_through_shortcut, HotkeyAction::Passthrough),
    ];

    let mut bound = Vec::with_capacity(plan.len());
    let mut failures = Vec::new();
    for (combo, action) in plan {
        let handle = app.clone();
        let label = combo.clone();
        // 单个组合被别的应用占用时只记下来，不影响其余热键——整批失败等于全瘫。
        match app
            .global_shortcut_manager()
            .register(&combo, move || handle_hotkey(&handle, action))
        {
            Ok(()) => bound.push(combo),
            Err(error) => failures.push(format!("{label}（{error}）")),
        }
    }

    if let Ok(mut slot) = registry.0.lock() {
        *slot = bound;
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(format!("以下快捷键被占用：{}", failures.join("、")))
    }
}

/// 悬浮球启动时贴到主屏右下角；尺寸由 tauri.conf.json 固定，这里只算位置。
fn park_orb<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_window("floating") else { return };
    #[cfg(target_os = "macos")]
    {
        macos::strip_chrome(&window);
        macos::pin_floating(&window, true);
        macos::set_opacity(&window, DEFAULT_FLOATING_OPACITY);
    }

    let Ok(Some(monitor)) = window.current_monitor() else { return };
    let scale = monitor.scale_factor();
    let screen = monitor.size();
    let orb = (ORB_SIZE * scale).round() as u32;
    let inset_x = (24.0 * scale).round() as u32;
    let inset_y = (96.0 * scale).round() as u32;
    let x = screen.width.saturating_sub(orb + inset_x) as i32;
    let y = screen.height.saturating_sub(orb + inset_y) as i32;
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    #[cfg(target_os = "macos")]
    macos::show_floating(&window);
}

#[cfg(target_os = "macos")]
mod macos {
    use cocoa::base::{id, nil};
    use cocoa::foundation::{NSPoint, NSRect};
    use objc::declare::ClassDecl;
    use objc::runtime::{Class, Object, Sel, BOOL, NO, YES};
    use tauri::{Manager, Runtime, Window};

    static HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
    static PANEL_CLASS: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    static IME_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    /// 悬停借键盘的状态机：0 = 空闲，1 = 借来的焦点（松手要还），2 = 不用动（本 App 已激活且浮窗已是 key，或焦点已就位）。
    static HOVER_KEY_STATE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
    /// 悬停借键盘期间临时允许面板去掉 Nonactivating 掩码并成为 key/main，好接收 ⌘+ / ⌘- / ⌘0。
    static HOVER_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    /// 借焦点前的前台 App pid，松手后原样还回去。
    static HOVER_PREV_PID: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

    /// NSWindowStyleMaskNonactivatingPanel：点浮窗时不激活整个 App，避免把全屏空间切回主桌面；
    /// 当输入框聚焦时临时摘除此标志并单窗口激活进程，让 macOS 中文拼音输入法候选框正常挂接。
    const NONACTIVATING_PANEL_MASK: u64 = 1 << 7;
    /// NSApplicationActivateIgnoringOtherApps（不带 ActivateAllWindows，避免把主窗口一起拉到前台）。
    const NS_APP_ACTIVATE_IGNORING_OTHER_APPS: u64 = 1 << 1;
    /// NSStatusWindowLevel：高于普通窗口和全屏应用内容层，又不压住系统弹窗菜单与输入法候选框。
    const FLOATING_LEVEL: i64 = 25;

    extern "C" fn panel_can_become_key(_: &Object, _: Sel) -> BOOL {
        YES
    }

    extern "C" fn panel_can_become_main(_: &Object, _: Sel) -> BOOL {
        if IME_ACTIVE.load(std::sync::atomic::Ordering::Relaxed)
            || HOVER_ACTIVE.load(std::sync::atomic::Ordering::Relaxed)
        {
            YES
        } else {
            NO
        }
    }

    extern "C" fn panel_set_style_mask(this: &mut Object, _: Sel, mask: u64) {
        use objc::{class, msg_send, sel, sel_impl};
        unsafe {
            let borrowed = IME_ACTIVE.load(std::sync::atomic::Ordering::Relaxed)
                || HOVER_ACTIVE.load(std::sync::atomic::Ordering::Relaxed);
            let masked = if borrowed {
                mask & !NONACTIVATING_PANEL_MASK
            } else {
                mask | NONACTIVATING_PANEL_MASK
            };
            let _: () = msg_send![super(this, class!(NSPanel)), setStyleMask: masked];
        }
    }

    fn floating_panel_class() -> *const Class {
        let addr = *PANEL_CLASS.get_or_init(|| {
            use objc::{class, sel, sel_impl};
            if let Some(existing) = Class::get("RosterFloatingPanel") {
                return existing as *const Class as usize;
            }
            let Some(mut decl) = ClassDecl::new("RosterFloatingPanel", class!(NSPanel)) else {
                return class!(NSPanel) as *const Class as usize;
            };
            unsafe {
                decl.add_method(
                    sel!(canBecomeKeyWindow),
                    panel_can_become_key as extern "C" fn(&Object, Sel) -> BOOL,
                );
                decl.add_method(
                    sel!(canBecomeMainWindow),
                    panel_can_become_main as extern "C" fn(&Object, Sel) -> BOOL,
                );
                decl.add_method(
                    sel!(setStyleMask:),
                    panel_set_style_mask as extern "C" fn(&mut Object, Sel, u64),
                );
            }
            decl.register() as *const Class as usize
        });
        addr as *const Class
    }

    extern "C" {
        fn object_setClass(obj: *mut Object, cls: *const Class) -> *const Class;
    }

    /// 把 Tauri 创建的普通 NSWindow 升格为非激活 NSPanel。
    ///
    /// 有 Dock 图标的常规 App 里，普通 NSWindow 即使加了 CanJoinAllSpaces | FullScreenAuxiliary，
    /// 也会被 WindowServer 挡在别的应用全屏空间之外，点击时还会把整个桌面切回主窗口所在空间。
    /// 升格成 Nonactivating NSPanel 后，浮窗既能常驻所有桌面和全屏 App 上方，又能在面板内正常打字。
    unsafe fn ensure_panel(ns: *mut Object) -> bool {
        use objc::{msg_send, runtime, sel, sel_impl};
        let panel_cls = floating_panel_class();
        let current_cls = runtime::object_getClass(ns);
        if current_cls == panel_cls {
            return false;
        }
        if runtime::class_getInstanceSize(current_cls) == runtime::class_getInstanceSize(panel_cls) {
            object_setClass(ns, panel_cls);
            let mask: u64 = msg_send![ns, styleMask];
            let _: () = msg_send![ns, setStyleMask: mask | NONACTIVATING_PANEL_MASK];
            let _: () = msg_send![ns, setBecomesKeyOnlyIfNeeded: NO];
            let _: () = msg_send![ns, setWorksWhenModal: YES];
            return true;
        }
        false
    }

    /// 透明无边框窗口若保留原生底色与投影，圆球外面会多出一圈方框。
    pub fn strip_chrome<R: Runtime>(window: &Window<R>) {
        use objc::{class, msg_send, sel, sel_impl};
        let Ok(raw) = window.ns_window() else { return };
        if raw.is_null() {
            return;
        }
        unsafe {
            let ns = raw as *mut Object;
            let clear: *mut Object = msg_send![class!(NSColor), clearColor];
            let _: () = msg_send![ns, setOpaque: NO];
            let _: () = msg_send![ns, setHasShadow: NO];
            let _: () = msg_send![ns, setBackgroundColor: clear];
        }
    }

    /// 在窗口内容视图树里找 WKWebView（wry 把它挂在 WryWebViewParent 下面）。
    unsafe fn find_webview(view: id, depth: u8) -> Option<id> {
        use objc::{msg_send, sel, sel_impl};
        if view.is_null() || depth > 6 {
            return None;
        }
        let responds: BOOL = msg_send![view, respondsToSelector: sel!(setPageZoom:)];
        if responds == YES {
            return Some(view);
        }
        let subviews: id = msg_send![view, subviews];
        if subviews.is_null() {
            return None;
        }
        let count: usize = msg_send![subviews, count];
        for index in 0..count {
            let child: id = msg_send![subviews, objectAtIndex: index];
            if let Some(found) = find_webview(child, depth + 1) {
                return Some(found);
            }
        }
        None
    }

    /// 页面缩放（WKWebView pageZoom）。
    ///
    /// 不用 CSS zoom：原生 pageZoom 会按浏览器缩放那样重排布局，
    /// getBoundingClientRect、fixed 定位的弹层和 Teleport 出去的提示框都不会错位。
    pub fn set_page_zoom<R: Runtime>(window: &Window<R>, zoom: f64) {
        use objc::{msg_send, sel, sel_impl};
        let Ok(raw) = window.ns_window() else { return };
        if raw.is_null() {
            return;
        }
        unsafe {
            let ns = raw as id;
            let content: id = msg_send![ns, contentView];
            if let Some(webview) = find_webview(content, 0) {
                let factor = zoom.clamp(0.6, 2.0);
                let _: () = msg_send![webview, setPageZoom: factor];
            }
        }
    }

    /// 让浮窗真的「浮在所有桌面和全屏 App 上方」。
    ///
    /// `alwaysOnTop` 只管窗口层级，管不了它属于哪个空间：默认窗口只待在创建时的那一个桌面，
    /// 切 Space 就看不见，别人全屏时更是直接被挡在外面。要像系统小组件那样常驻，得升格为
    /// 非激活 NSPanel，设置 collectionBehavior，并且关掉「随 App 隐藏」——否则 ⌘H 一下它也跟着没了。
    pub fn pin_floating<R: Runtime>(window: &Window<R>, always_on_top: bool) {
        use objc::{msg_send, sel, sel_impl};
        let Ok(raw) = window.ns_window() else { return };
        if raw.is_null() {
            return;
        }
        unsafe {
            let ns = raw as *mut Object;
            let promoted = ensure_panel(ns);
            // CanJoinAllSpaces | IgnoresCycle | FullScreenAuxiliary
            // 不要加 Stationary：它会把窗口钉死在创建时的那一个 Space，
            // 反而抵消了 CanJoinAllSpaces。
            let behavior: u64 = (1 << 0) | (1 << 6) | (1 << 8);
            let _: () = msg_send![ns, setCollectionBehavior: behavior];
            let _: () = msg_send![ns, setHidesOnDeactivate: NO];
            let _: () = msg_send![ns, setCanHide: NO];
            let _: () = msg_send![ns, setFloatingPanel: if always_on_top { YES } else { NO }];
            let level: i64 = if always_on_top { FLOATING_LEVEL } else { 0 };
            let _: () = msg_send![ns, setLevel: level];
            // 刚从 NSWindow 升格为 NSPanel 时，若窗口已在屏幕上，重新 order 一次让 WindowServer 生效。
            if promoted {
                let visible: BOOL = msg_send![ns, isVisible];
                if visible == YES {
                    let _: () = msg_send![ns, orderOut: nil];
                    let _: () = msg_send![ns, orderFrontRegardless];
                }
            }
        }
    }

    /// 在当前桌面（包括全屏空间）直接把浮窗推到最前，不激活 App，不触发切桌面。
    pub fn show_floating<R: Runtime>(window: &Window<R>) {
        use objc::{msg_send, sel, sel_impl};
        let Ok(raw) = window.ns_window() else { return };
        if raw.is_null() {
            return;
        }
        unsafe {
            let ns = raw as *mut Object;
            let _: () = msg_send![ns, orderFrontRegardless];
        }
    }

    /// 原生窗口整体透明度，悬浮球与展开面板同步生效，不破坏磨砂模糊层。
    pub fn set_opacity<R: Runtime>(window: &Window<R>, opacity: f64) {
        use objc::{msg_send, sel, sel_impl};
        let Ok(raw) = window.ns_window() else { return };
        if raw.is_null() {
            return;
        }
        let clamped = if opacity.is_finite() {
            opacity.clamp(super::MIN_FLOATING_OPACITY, 1.0)
        } else {
            super::DEFAULT_FLOATING_OPACITY
        };
        unsafe {
            let ns = raw as *mut Object;
            let _: () = msg_send![ns, setAlphaValue: clamped];
        }
    }

    /// 切换浮窗输入法模式：
    /// - `active = true`：输入框获焦时在主线程临时移除 NonactivatingPanel 掩码、仅激活当前浮窗并唤醒 NSTextInputContext，使中文输入法候选框正常弹出；
    /// - `active = false`：结束输入或收起成球时恢复 NonactivatingPanel，保持点击不抢外部全屏焦点。
    pub fn set_ime_mode<R: Runtime>(window: &Window<R>, active: bool, always_on_top: bool) {
        use std::sync::atomic::Ordering;
        IME_ACTIVE.store(active, Ordering::Relaxed);
        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            use objc::{class, msg_send, sel, sel_impl};
            let Ok(raw) = win.ns_window() else { return };
            if raw.is_null() {
                return;
            }
            unsafe {
                let ns = raw as *mut Object;
                let _ = ensure_panel(ns);
                let mask: u64 = msg_send![ns, styleMask];
                let next_mask = if active {
                    mask & !NONACTIVATING_PANEL_MASK
                } else {
                    mask | NONACTIVATING_PANEL_MASK
                };
                let _: () = msg_send![ns, setStyleMask: next_mask];

                let behavior: u64 = (1 << 0) | (1 << 6) | (1 << 8);
                let _: () = msg_send![ns, setCollectionBehavior: behavior];
                let _: () = msg_send![ns, setHidesOnDeactivate: NO];
                let _: () = msg_send![ns, setCanHide: NO];
                let _: () = msg_send![ns, setFloatingPanel: if always_on_top { YES } else { NO }];
                let level: i64 = if always_on_top { FLOATING_LEVEL } else { 0 };
                let _: () = msg_send![ns, setLevel: level];

                if active {
                    let _: () = msg_send![ns, makeKeyAndOrderFront: nil];
                    let _: () = msg_send![ns, makeMainWindow];
                    let running_app: *mut Object =
                        msg_send![class!(NSRunningApplication), currentApplication];
                    if !running_app.is_null() {
                        let _: BOOL = msg_send![
                            running_app,
                            activateWithOptions: NS_APP_ACTIVATE_IGNORING_OTHER_APPS
                        ];
                    }
                    let _: () = msg_send![ns, makeKeyWindow];
                    let responder: *mut Object = msg_send![ns, firstResponder];
                    if !responder.is_null() {
                        let ctx: *mut Object = msg_send![responder, inputContext];
                        if !ctx.is_null() {
                            let _: () = msg_send![ctx, activate];
                        }
                    }
                }
            }
        });
    }

    /// 鼠标停在浮窗上按住 ⌘ 时，临时向系统借一下焦点（激活本 App、让浮窗成为 key），
    /// 这样 ⌘+ / ⌘- / ⌘0 才会落进浮窗的 WebView；松手或移开立刻把焦点还给原来的 App。
    ///
    /// 非激活 NSPanel 即使自己是 key，只要 App 没激活，WindowServer 也不会把键盘事件送过来；
    /// 所以这里只能短暂激活。只在 ⌘ 按下的那一下借，平时不抢前台输入。
    pub fn watch_hover_zoom(app: tauri::AppHandle) {
        std::thread::spawn(move || {
            use objc::{class, msg_send, sel, sel_impl};
            use std::sync::atomic::Ordering;
            /// NSEventModifierFlagCommand
            const CMD_MASK: u64 = 1 << 20;
            const IDLE: u8 = 0;
            const KEYED: u8 = 1;
            const ALREADY_ACTIVE: u8 = 2;
            loop {
                std::thread::sleep(std::time::Duration::from_millis(16));
                unsafe {
                    let Some(window) = app.get_window("floating") else { continue };
                    let Ok(raw) = window.ns_window() else { continue };
                    if raw.is_null() {
                        continue;
                    }
                    let ns = raw as *mut Object;
                    let visible: BOOL = msg_send![ns, isVisible];
                    let mut wanted = false;
                    if visible == YES && !IME_ACTIVE.load(Ordering::Relaxed) {
                        let flags: u64 = msg_send![class!(NSEvent), modifierFlags];
                        if flags & CMD_MASK != 0 {
                            let frame: NSRect = msg_send![ns, frame];
                            let pt: NSPoint = msg_send![class!(NSEvent), mouseLocation];
                            wanted = pt.x >= frame.origin.x
                                && pt.x <= frame.origin.x + frame.size.width
                                && pt.y >= frame.origin.y
                                && pt.y <= frame.origin.y + frame.size.height;
                        }
                    }
                    let state = HOVER_KEY_STATE.load(Ordering::Relaxed);
                    if wanted && state == IDLE {
                        if HOVER_KEY_STATE
                            .compare_exchange(IDLE, KEYED, Ordering::Relaxed, Ordering::Relaxed)
                            .is_err()
                        {
                            continue;
                        }
                        let win = window.clone();
                        let _ = window.run_on_main_thread(move || unsafe {
                            let Ok(raw) = win.ns_window() else {
                                HOVER_KEY_STATE.store(IDLE, Ordering::Relaxed);
                                return;
                            };
                            if raw.is_null() {
                                HOVER_KEY_STATE.store(IDLE, Ordering::Relaxed);
                                return;
                            }
                            let ns = raw as *mut Object;
                            let ns_app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
                            let active: BOOL = msg_send![ns_app, isActive];
                            let is_key: BOOL = msg_send![ns, isKeyWindow];
                            if active == YES && is_key == YES {
                                // 本 App 已激活且浮窗本来就是 key window；把第一响应者明确指到 WebView，
                                // 否则点过浮窗后焦点可能不在 WebView 上，⌘+ 会收不到。
                                let content: id = msg_send![ns, contentView];
                                if let Some(webview) = find_webview(content, 0) {
                                    let _: BOOL = msg_send![ns, makeFirstResponder: webview];
                                }
                                HOVER_KEY_STATE.store(ALREADY_ACTIVE, Ordering::Relaxed);
                                return;
                            }
                            if active == NO {
                                // 记下当前前台 App，松手后还回去。
                                let workspace: *mut Object =
                                    msg_send![class!(NSWorkspace), sharedWorkspace];
                                let front: *mut Object = msg_send![workspace, frontmostApplication];
                                if !front.is_null() {
                                    let pid: i32 = msg_send![front, processIdentifier];
                                    let me: *mut Object =
                                        msg_send![class!(NSRunningApplication), currentApplication];
                                    let self_pid: i32 = if me.is_null() {
                                        0
                                    } else {
                                        msg_send![me, processIdentifier]
                                    };
                                    if pid != self_pid {
                                        HOVER_PREV_PID.store(pid, Ordering::Relaxed);
                                    }
                                }
                            }
                            HOVER_ACTIVE.store(true, Ordering::Relaxed);
                            let mask: u64 = msg_send![ns, styleMask];
                            let _: () = msg_send![ns, setStyleMask: mask & !NONACTIVATING_PANEL_MASK];
                            let _: () = msg_send![ns, makeKeyAndOrderFront: nil];
                            let _: () = msg_send![ns, makeMainWindow];
                            if active == NO {
                                let running_app: *mut Object =
                                    msg_send![class!(NSRunningApplication), currentApplication];
                                if !running_app.is_null() {
                                    let _: BOOL = msg_send![
                                        running_app,
                                        activateWithOptions: NS_APP_ACTIVATE_IGNORING_OTHER_APPS
                                    ];
                                }
                            }
                            let content: id = msg_send![ns, contentView];
                            if let Some(webview) = find_webview(content, 0) {
                                let _: BOOL = msg_send![ns, makeFirstResponder: webview];
                            }
                            let _: () = msg_send![ns, makeKeyWindow];
                            let _ = win.emit("floating://hover-key", true);
                        });
                    } else if !wanted && state != IDLE {
                        let prev = HOVER_KEY_STATE.swap(IDLE, Ordering::Relaxed);
                        if prev != KEYED {
                            continue;
                        }
                        let win = window.clone();
                        let _ = window.run_on_main_thread(move || unsafe {
                            let Ok(raw) = win.ns_window() else { return };
                            if raw.is_null() {
                                return;
                            }
                            let ns = raw as *mut Object;
                            let prev_pid = HOVER_PREV_PID.swap(0, Ordering::Relaxed);
                            HOVER_ACTIVE.store(false, Ordering::Relaxed);
                            // 正在输入中文时面板自己就是 key/main，不能再把它降下来。
                            if !IME_ACTIVE.load(Ordering::Relaxed) {
                                let mask: u64 = msg_send![ns, styleMask];
                                let _: () = msg_send![ns, setStyleMask: mask | NONACTIVATING_PANEL_MASK];
                                let _: () = msg_send![ns, resignKeyWindow];
                            }
                            if prev_pid > 0 {
                                let prev_app: *mut Object = msg_send![
                                    class!(NSRunningApplication),
                                    runningApplicationWithProcessIdentifier: prev_pid
                                ];
                                if !prev_app.is_null() {
                                    let _: BOOL = msg_send![
                                        prev_app,
                                        activateWithOptions: NS_APP_ACTIVATE_IGNORING_OTHER_APPS
                                    ];
                                }
                            }
                            let _ = win.emit("floating://hover-key", false);
                        });
                    }
                }
            }
        });
    }

    /// 非激活 NSPanel 不会抢走前台 App 焦点，点回原本就处于激活状态的外部应用时不会触发失焦事件；
    /// 轮询全局鼠标按下边沿，点在展开后的浮窗矩形之外即通知前端收起成悬浮球。
    pub fn watch_outside_clicks(app: tauri::AppHandle) {
        std::thread::spawn(move || {
            use objc::{class, msg_send, sel, sel_impl};
            use std::sync::atomic::Ordering;
            let mut was_down = false;
            loop {
                std::thread::sleep(std::time::Duration::from_millis(45));
                unsafe {
                    let buttons: u64 = msg_send![class!(NSEvent), pressedMouseButtons];
                    let is_down = buttons != 0;
                    if is_down && !was_down {
                        if let Some(window) = app.get_window("floating") {
                            if let Ok(raw) = window.ns_window() {
                                if !raw.is_null() {
                                    let ns = raw as *mut Object;
                                    let visible: BOOL = msg_send![ns, isVisible];
                                    let frame: NSRect = msg_send![ns, frame];
                                    if visible == YES && frame.size.width > super::ORB_SIZE + 16.0 {
                                        let pt: NSPoint = msg_send![class!(NSEvent), mouseLocation];
                                        let inside = pt.x >= frame.origin.x
                                            && pt.x <= frame.origin.x + frame.size.width
                                            && pt.y >= frame.origin.y
                                            && pt.y <= frame.origin.y + frame.size.height;
                                        if !inside {
                                            if IME_ACTIVE.load(Ordering::Relaxed) {
                                                // 输入法候选框或原生日期/下拉弹窗可能超出浮窗矩形，但不会让本进程失活；
                                                // 只有真正点到外部应用使进程失活时才收起。
                                                std::thread::sleep(std::time::Duration::from_millis(35));
                                                let ns_app: *mut Object =
                                                    msg_send![class!(NSApplication), sharedApplication];
                                                let active: BOOL = msg_send![ns_app, isActive];
                                                if active == NO {
                                                    let _ = window.emit("floating://outside-click", ());
                                                }
                                            } else {
                                                let _ = window.emit("floating://outside-click", ());
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    was_down = is_down;
                }
            }
        });
    }

    extern "C" fn on_reopen(_: &Object, _: Sel, _: id, _: BOOL) -> BOOL {
        if let Some(app) = HANDLE.get() {
            let target = app
                .state::<super::LastWindow>()
                .0
                .lock()
                .ok()
                .and_then(|slot| slot.clone())
                .unwrap_or_else(|| "main".into());
            let _ = super::reveal(app, &target);
        }
        YES
    }

    /// 接管「点 Dock 图标」：窗口都关掉后仍能把上次用的那个叫回来。
    pub fn install_reopen(app: &tauri::AppHandle) {
        let _ = HANDLE.set(app.clone());
        unsafe {
            let class = objc::runtime::objc_getClass(b"TaoAppDelegate\0".as_ptr().cast());
            if class.is_null() {
                eprintln!("找不到 macOS 应用委托，Dock 重开未安装");
                return;
            }
            let selector = objc::runtime::sel_registerName(
                b"applicationShouldHandleReopen:hasVisibleWindows:\0".as_ptr().cast(),
            );
            let imp: objc::runtime::Imp = std::mem::transmute(
                on_reopen
                    as extern "C" fn(&Object, Sel, id, BOOL) -> BOOL,
            );
            #[cfg(target_arch = "aarch64")]
            let encoding = b"B@:@B\0";
            #[cfg(not(target_arch = "aarch64"))]
            let encoding = b"c@:@c\0";

            if objc::runtime::class_addMethod(class.cast_mut(), selector, imp, encoding.as_ptr().cast())
                == objc::runtime::NO
            {
                eprintln!("Dock 重开处理已存在，跳过");
            }
        }
    }
}

/* -------------------------------- 命令接口 ------------------------------- */

#[tauri::command]
fn agent_queue(app: AppHandle, ack: Option<String>) -> Result<Option<Value>, String> {
    let dir = app_dir(&app)?.join("agent-inbox");
    if !dir.exists() { return Ok(None); }
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let Some(key) = path.file_stem().and_then(|s| s.to_str()) else { continue };
        if path.extension().and_then(|s| s.to_str()) != Some("json")
            || key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) { continue; }
        if let Some(ref id) = ack {
            if key == id { fs::remove_file(path).map_err(|e| e.to_string())?; }
            continue;
        }
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        let Ok(batch) = serde_json::from_slice::<Value>(&bytes) else { continue };
        return Ok(Some(serde_json::json!({"key":key,"batch":batch})));
    }
    Ok(None)
}

#[tauri::command]
fn vault_read(app: AppHandle) -> Result<Option<Value>, String> {
    let path = vault_path(&app)?;
    if path.exists() {
        let bytes = fs::read(&path).map_err(|error| error.to_string())?;
        let vault: Value = serde_json::from_slice(&bytes).map_err(|error| format!("本地存档损坏：{error}"))?;
        return Ok(Some(vault));
    }
    // 首次升级：把旧版的 floating-todo.json 交给前端迁移，再由前端写回新路径。
    let legacy = app_dir(&app)?.join(LEGACY_FILE);
    if legacy.exists() {
        let bytes = fs::read(&legacy).map_err(|error| error.to_string())?;
        let value: Value = serde_json::from_slice(&bytes).map_err(|error| format!("旧版存档损坏：{error}"))?;
        return Ok(Some(value));
    }
    Ok(None)
}

#[tauri::command]
fn vault_write(app: AppHandle, vault: Value) -> Result<(), String> {
    guard_vault(&vault)?;
    write_atomic(&vault_path(&app)?, &encode(&vault)?)
}

#[tauri::command]
fn vault_snapshot(app: AppHandle, vault: Value) -> Result<String, String> {
    guard_vault(&vault)?;
    let dir = app_dir(&app)?.join(SNAPSHOT_DIR);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;

    let name = format!("roster-{}.json", Local::now().format("%Y%m%d-%H%M%S"));
    let path = dir.join(name);
    write_atomic(&path, &encode(&vault)?)?;

    let mut files = fs::read_dir(&dir)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .collect::<Vec<_>>();
    files.sort_by_key(|entry| entry.metadata().and_then(|meta| meta.modified()).ok());
    while files.len() > SNAPSHOT_KEEP {
        if let Some(oldest) = files.first() {
            let _ = fs::remove_file(oldest.path());
        }
        files.remove(0);
    }
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn vault_export(vault: Value, path: PathBuf) -> Result<String, String> {
    guard_vault(&vault)?;
    write_atomic(&path, &encode(&vault)?)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn vault_import(path: PathBuf) -> Result<Value, String> {
    let meta = fs::metadata(&path).map_err(|error| error.to_string())?;
    if meta.len() > MAX_IMPORT_BYTES {
        return Err("导入文件不能超过 50MB".into());
    }
    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes).map_err(|error| format!("JSON 格式错误：{error}"))
}

#[tauri::command]
fn window_reveal(app: AppHandle, label: String) -> Result<(), String> {
    match label.as_str() {
        "main" | "quick-capture" | "floating" => reveal(&app, &label),
        _ => Err("不允许的窗口名称".into()),
    }
}

#[tauri::command]
fn window_dismiss(app: AppHandle, label: String) -> Result<(), String> {
    match label.as_str() {
        "main" | "quick-capture" | "floating" => {
            remember(&app, &label);
            app.get_window(&label)
                .ok_or_else(|| format!("窗口不存在：{label}"))?
                .hide()
                .map_err(|error| error.to_string())
        }
        _ => Err("不允许的窗口名称".into()),
    }
}

#[tauri::command]
fn orb_passthrough(app: AppHandle, enabled: bool) -> Result<(), String> {
    app.get_window("floating")
        .ok_or("悬浮窗不存在")?
        .set_ignore_cursor_events(enabled)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn orb_pinned(app: AppHandle, enabled: bool) -> Result<(), String> {
    let window = app.get_window("floating").ok_or("悬浮窗不存在")?;
    // macOS 上层级和「常驻所有桌面」是一套设置，统一交给 pin_floating，
    // 否则 Tauri 的异步 set_level 会把刚设好的层级又冲掉。
    #[cfg(target_os = "macos")]
    macos::pin_floating(&window, enabled);
    #[cfg(not(target_os = "macos"))]
    window.set_always_on_top(enabled).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn orb_opacity(app: AppHandle, opacity: f64) -> Result<(), String> {
    let window = app.get_window("floating").ok_or("悬浮窗不存在")?;
    #[cfg(target_os = "macos")]
    macos::set_opacity(&window, opacity);
    #[cfg(not(target_os = "macos"))]
    let _ = (&window, opacity);
    Ok(())
}

#[tauri::command]
fn orb_ime(app: AppHandle, active: bool, always_on_top: Option<bool>) -> Result<(), String> {
    let window = app.get_window("floating").ok_or("悬浮窗不存在")?;
    #[cfg(target_os = "macos")]
    macos::set_ime_mode(&window, active, always_on_top.unwrap_or(true));
    #[cfg(not(target_os = "macos"))]
    let _ = (&window, active, always_on_top);
    Ok(())
}

#[tauri::command]
fn window_zoom(app: AppHandle, label: String, zoom: f64) -> Result<(), String> {
    if !matches!(label.as_str(), "main" | "quick-capture" | "floating") {
        return Err("不允许的窗口名称".into());
    }
    let window = app
        .get_window(&label)
        .ok_or_else(|| format!("窗口不存在：{label}"))?;
    #[cfg(target_os = "macos")]
    macos::set_page_zoom(&window, zoom);
    #[cfg(not(target_os = "macos"))]
    let _ = (&window, zoom);
    Ok(())
}

#[tauri::command]
fn desktop_apply(app: AppHandle, prefs: DesktopPrefs) -> Result<(), String> {
    if let Some(window) = app.get_window("floating") {
        #[cfg(target_os = "macos")]
        {
            macos::pin_floating(&window, prefs.floating_always_on_top);
            macos::set_opacity(&window, prefs.floating_opacity);
        }
        #[cfg(not(target_os = "macos"))]
        window
            .set_always_on_top(prefs.floating_always_on_top)
            .map_err(|error| error.to_string())?;
        window
            .set_ignore_cursor_events(prefs.floating_click_through)
            .map_err(|error| error.to_string())?;
    }
    bind_hotkeys(&app, prefs)
}

/* ---------------------------------- 入口 --------------------------------- */

fn tray() -> SystemTray {
    let menu = SystemTrayMenu::new()
        .add_item(CustomMenuItem::new("main", "打开册"))
        .add_item(CustomMenuItem::new("capture", "快速记录"))
        .add_item(CustomMenuItem::new("orb", "显示 / 隐藏悬浮球"))
        .add_native_item(tauri::SystemTrayMenuItem::Separator)
        .add_item(CustomMenuItem::new("quit", "退出"));
    SystemTray::new().with_menu(menu)
}

mod agent;
fn main() {
    if agent::cli() { return; }
    // 锁必须放在用户可写目录：LaunchServices 启动应用时工作目录是 `/`。
    let lock_path = std::env::temp_dir().join("one.royi.roster.lock");
    let guard = single_instance::SingleInstance::new(lock_path.to_string_lossy().as_ref())
        .expect("创建单实例锁失败");
    if !guard.is_single() {
        return;
    }

    let app = tauri::Builder::default()
        .manage(Hotkeys::default())
        .manage(LastWindow::default())
        .system_tray(tray())
        .on_system_tray_event(|app, event| {
            if let SystemTrayEvent::MenuItemClick { id, .. } = event {
                match id.as_str() {
                    "main" => {
                        let _ = reveal(app, "main");
                    }
                    "capture" => {
                        let _ = reveal(app, "quick-capture");
                    }
                    "orb" => {
                        let _ = toggle(app, "floating");
                    }
                    "quit" => app.exit(0),
                    _ => {}
                }
            }
        })
        .on_window_event(|event| {
            if let WindowEvent::CloseRequested { api, .. } = event.event() {
                api.prevent_close();
                remember(&event.window().app_handle(), event.window().label());
                let _ = event.window().hide();
            }
        })
        .setup(|app| {
            let handle = app.handle();
            #[cfg(target_os = "macos")]
            {
                macos::install_reopen(&handle);
                macos::watch_outside_clicks(handle.clone());
                macos::watch_hover_zoom(handle.clone());
                if let Some(capture) = handle.get_window("quick-capture") {
                    macos::strip_chrome(&capture);
                }
            }
            park_orb(&handle);
            if let Err(error) = bind_hotkeys(
                &handle,
                DesktopPrefs {
                    quick_capture_shortcut: shortcut_capture(),
                    floating_shortcut: shortcut_orb(),
                    main_window_shortcut: shortcut_main(),
                    click_through_shortcut: shortcut_passthrough(),
                    floating_always_on_top: true,
                    floating_click_through: false,
                    floating_opacity: DEFAULT_FLOATING_OPACITY,
                },
            ) {
                eprintln!("{error}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            agent_queue,
            agent::install_roster,
            vault_read,
            vault_write,
            vault_snapshot,
            vault_export,
            vault_import,
            window_reveal,
            window_dismiss,
            orb_passthrough,
            orb_pinned,
            orb_opacity,
            orb_ime,
            window_zoom,
            desktop_apply
        ])
        .build(tauri::generate_context!())
        .expect("启动册失败");

    app.run(|_handle, _event| {});
}
