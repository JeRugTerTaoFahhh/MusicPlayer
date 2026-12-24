use crate::{media, state::App};
use std::{sync::Mutex, thread, time::Duration};
use tauri::{
    webview::{Color, NewWindowResponse},
    AppHandle, Emitter, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, WebResourceRequestedEventHandler,
};
use windows::core::{w, HSTRING};

pub const MAIN: &str = "main";
pub const MINI: &str = "mini";

/// Brings the open window forward, or opens the main one.
pub fn open(app: &AppHandle) {
    let label = if app.get_webview_window(MINI).is_some() { MINI } else { MAIN };
    show(app, label);
}

/// Shows one of the two windows and closes the other, so there is never a second YouTube
/// player. Runs on its own thread because building a WebView2 window on the event loop deadlocks.
pub fn show(app: &AppHandle, label: &'static str) {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let app = app.clone();
    thread::spawn(move || {
        let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.unminimize();
            let _ = window.set_focus();
            return;
        }
        let other = if label == MAIN { MINI } else { MAIN };
        if let Some(window) = app.get_webview_window(other) {
            let _ = window.destroy();
            while app.get_webview_window(other).is_some() {
                thread::sleep(Duration::from_millis(10));
            }
        }
        match build(&app, label) {
            Ok(()) => {
                app.state::<App>().set_on_screen(true);
                media::show(&app);
            }
            Err(e) => eprintln!("could not open the window: {e}"),
        }
    });
}

/// The parts of the saved theme needed before the page can load.
fn look(app: &AppHandle) -> (Color, f64) {
    let theme = app.state::<App>().core().db.setting("theme").ok().flatten().unwrap_or_default();
    let design = serde_json::from_str::<serde_json::Value>(&theme).unwrap_or_default()["design"].take();
    let background = design["bg"].as_str().and_then(|c| u32::from_str_radix(c.strip_prefix('#')?, 16).ok());
    let [_, r, g, b] = background.unwrap_or(0x12332b).to_be_bytes();
    (Color(r, g, b, 255), design["size"].as_f64().unwrap_or(15.0))
}

fn build(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let (background, text_size) = look(app);
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::default()).title("เพลง");
    // Both leave room for a 480×270 player, the smallest size YouTube recommends.
    let builder = if label == MINI {
        let height = 270.0 + MINI_SHELF_REM * text_size;
        let builder = builder.inner_size(480.0, height).min_inner_size(480.0, height).always_on_top(true).maximizable(false);
        match mini_position(app)? {
            Some((x, y)) => builder.position(x, y),
            None => builder,
        }
    } else {
        builder.inner_size(1180.0, 720.0).min_inner_size(620.0, 680.0)
    };
    let window = builder
        .background_color(background)
        .use_https_scheme(true)
        .additional_browser_args(BROWSER_ARGS)
        .data_directory(app.state::<App>().data_dir.join("webview"))
        .on_navigation(is_app_page)
        .on_new_window(|url, _| {
            if url.scheme() == "https" {
                let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    send_identity(&window, format!("https://{}", app.config().identifier))
}

/// The first two are what Tauri passes unless told otherwise. Media keys are handled in media.rs, because
/// the browser's own handling knows nothing of the queue. The cache holds little more than covers.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling \
    --autoplay-policy=no-user-gesture-required --disk-cache-size=104857600";

/// Height of `.mini .shelf` in theme.css.
const MINI_SHELF_REM: f64 = 7.0;
const MINI_POSITION: &str = "mini-position";

/// Where the mini player was last, if that is still on a screen.
fn mini_position(app: &AppHandle) -> tauri::Result<Option<(f64, f64)>> {
    let saved = app.state::<App>().core().db.setting(MINI_POSITION).ok().flatten();
    let Some((x, y)) = saved.as_deref().and_then(|s| s.split_once(',')).and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?))) else {
        return Ok(None);
    };
    let screen = app.monitor_from_point(x + 40.0, y + 10.0)?;
    Ok(screen.map(|m| (x / m.scale_factor(), y / m.scale_factor())))
}

fn is_app_page(url: &Url) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => true,
        Some("127.0.0.1") => cfg!(debug_assertions),
        _ => false,
    }
}

/// YouTube requires desktop apps to name themselves in the Referer of embedded players.
fn send_identity(window: &WebviewWindow, identity: String) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        let install = || unsafe {
            let core = webview.controller().CoreWebView2()?;
            core.AddWebResourceRequestedFilter(w!("https://www.youtube.com/embed/*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
            let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| match args {
                Some(args) => args.Request()?.Headers()?.SetHeader(w!("Referer"), &HSTRING::from(&identity)),
                None => Ok(()),
            }));
            core.add_WebResourceRequested(&handler, &mut 0)
        };
        if let Err(e) = install() {
            eprintln!("could not set the YouTube Referer: {e}");
        }
    })
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::Resized(_) => {
            let minimized = window.is_minimized().unwrap_or(false);
            window.state::<App>().set_on_screen(!minimized);
            let _ = window.emit("minimized", minimized);
            media::show(window.app_handle());
        }
        WindowEvent::Moved(PhysicalPosition { x, y }) if window.label() == MINI && !window.is_minimized().unwrap_or(false) => {
            window.state::<App>().set_mini_position(*x, *y);
        }
        WindowEvent::Destroyed => {
            window.state::<App>().set_on_screen(false);
            save_player(window.app_handle());
            media::show(window.app_handle());
        }
        _ => {}
    }
}

pub fn save_player(app: &AppHandle) {
    let state = app.state::<App>();
    let mut core = state.core();
    core.sync_position();
    let mini = state.mini_position().map_or(Ok(()), |(x, y)| core.db.set_setting(MINI_POSITION, &format!("{x},{y}")));
    if let Err(e) = core.db.save_player(&core.player).and(mini) {
        eprintln!("could not save the player: {e:?}");
    }
}
