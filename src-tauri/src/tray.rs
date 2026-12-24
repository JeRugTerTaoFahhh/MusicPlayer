use crate::{inbox, state, window};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, Wry,
};

struct CaptureItem(CheckMenuItem<Wry>);

pub fn build(app: &App) -> tauri::Result<()> {
    let captures = inbox::captures(&app.state::<state::App>()).unwrap_or(true);
    let open = MenuItem::with_id(app, "open", "เปิดแอป", true, None::<&str>)?;
    let mini = MenuItem::with_id(app, "mini", "เปิดมินิเพลเยอร์", true, None::<&str>)?;
    let capture = CheckMenuItem::with_id(app, "capture", "เก็บเพลงจาก Chrome", true, captures, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "ออกจากแอป", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &mini, &capture, &quit])?;
    app.manage(CaptureItem(capture));
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("the icon is bundled").clone())
        .tooltip("เพลง")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => window::show(app, window::MAIN),
            "mini" => window::show(app, window::MINI),
            "capture" => toggle_capture(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                window::open(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn toggle_capture(app: &AppHandle) {
    let changed = inbox::captures(&app.state::<state::App>()).and_then(|on| inbox::set_capture(app, !on));
    if let Err(e) = changed {
        eprintln!("could not change what is collected: {e:?}");
    }
}

pub fn show_capture(app: &AppHandle, on: bool) {
    let _ = app.state::<CaptureItem>().0.set_checked(on);
}
