//! The keyboard's media keys and the media panel of Windows. Works with or without a window.

use crate::{commands, discord, state::App};
use std::{
    sync::{mpsc, Mutex},
    thread,
};
use tauri::{AppHandle, Emitter, Manager};
use windows::{
    core::{factory, w, HSTRING},
    Foundation::TypedEventHandler,
    Media::{MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls, SystemMediaTransportControlsButton as Button},
    Win32::{
        System::WinRT::ISystemMediaTransportControlsInterop,
        UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WS_OVERLAPPED},
    },
};

/// What Windows shows. Kept so it is only told about changes.
#[derive(Clone, PartialEq)]
struct Shown {
    title: String,
    artist: String,
    playing: bool,
    can_play: bool,
}

pub struct Media {
    controls: SystemMediaTransportControls,
    shown: Mutex<Option<Shown>>,
}

/// Must run on the main thread: its event loop also serves the window made here.
pub fn start(app: &AppHandle) -> windows::core::Result<()> {
    // The keys belong to a window, and those of the app are gone in the tray. This one is never shown.
    let owner = unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), None, WS_OVERLAPPED, 0, 0, 0, 0, None, None, None, None)? };
    let interop = factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()?;
    let controls: SystemMediaTransportControls = unsafe { interop.GetForWindow(owner)? };
    controls.SetIsEnabled(false)?;
    controls.SetIsPauseEnabled(true)?;
    controls.SetIsStopEnabled(true)?;
    controls.SetIsNextEnabled(true)?;
    controls.SetIsPreviousEnabled(true)?;
    // The sound device cannot be opened on the thread Windows calls from.
    let (pressed, presses) = mpsc::channel();
    let handle = app.clone();
    thread::spawn(move || presses.into_iter().for_each(|button| press(&handle, button)));
    controls.ButtonPressed(&TypedEventHandler::new(move |_, event: windows::core::Ref<'_, windows::Media::SystemMediaTransportControlsButtonPressedEventArgs>| {
        if let Some(event) = event.as_ref() {
            let _ = pressed.send(event.Button()?);
        }
        Ok(())
    }))?;
    app.manage(Media { controls, shown: Mutex::default() });
    show(app);
    Ok(())
}

fn press(app: &AppHandle, button: Button) {
    let key = match button {
        Button::Play => "play",
        Button::Pause | Button::Stop => "pause",
        Button::Next => "next",
        Button::Previous => "previous",
        _ => return,
    };
    let state = app.state::<App>();
    // A window on screen does what its own button would, YouTube included.
    if state.on_screen() {
        let _ = app.emit("media-key", key);
        return;
    }
    let (before, local) = {
        let core = state.core();
        let track = core.player.queue.current_track();
        (core.player.queue.current, track.is_some_and(|t| core.db.local_path(t).is_ok_and(|p| p.is_some())))
    };
    let result = match key {
        "next" => commands::next(app.clone(), state.clone(), false),
        "previous" => commands::previous(app.clone(), state.clone()),
        _ if !local => return,
        "play" => commands::local_play(app.clone(), state.clone()),
        _ => commands::local_pause(app.clone(), state.clone()),
    };
    match result {
        // A minimised window still has to follow. A YouTube song that stayed must not load again.
        Ok(view) if local || view["currentId"].as_i64() != before => {
            let _ = app.emit("player-changed", view);
        }
        Ok(_) => {}
        Err(e) => eprintln!("could not follow a media key: {e:?}"),
    }
}

/// Tells Windows and Discord what is playing now.
pub fn show(app: &AppHandle) {
    discord::look(app);
    let Some(media) = app.try_state::<Media>() else { return };
    let state = app.state::<App>();
    let now = {
        let on_screen = state.on_screen();
        let core = state.core();
        core.player.queue.current_track().and_then(|id| core.db.track(id).ok().flatten()).map(|track| {
            let can_play = track.can_play(on_screen);
            Shown { playing: core.player.wants_play && can_play, can_play, title: track.title, artist: track.artist }
        })
    };
    let mut shown = media.shown.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if *shown == now {
        return;
    }
    if let Err(e) = tell(&media.controls, shown.as_ref(), now.as_ref()) {
        eprintln!("could not update the media panel: {e}");
    }
    *shown = now;
}

fn tell(controls: &SystemMediaTransportControls, before: Option<&Shown>, now: Option<&Shown>) -> windows::core::Result<()> {
    let Some(now) = now else {
        controls.SetPlaybackStatus(MediaPlaybackStatus::Closed)?;
        return controls.SetIsEnabled(false);
    };
    controls.SetIsEnabled(true)?;
    controls.SetIsPlayEnabled(now.can_play)?;
    if before.is_none_or(|b| (&b.title, &b.artist) != (&now.title, &now.artist)) {
        let display = controls.DisplayUpdater()?;
        display.SetType(MediaPlaybackType::Music)?;
        display.MusicProperties()?.SetTitle(&HSTRING::from(&now.title))?;
        display.MusicProperties()?.SetArtist(&HSTRING::from(&now.artist))?;
        display.Update()?;
    }
    controls.SetPlaybackStatus(if now.playing { MediaPlaybackStatus::Playing } else { MediaPlaybackStatus::Paused })
}
