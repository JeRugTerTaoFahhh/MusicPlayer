#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod backup;
mod commands;
mod db;
mod discord;
mod error;
mod files;
mod import;
mod inbox;
mod matching;
mod media;
mod playback;
mod player;
mod queue;
mod receiver;
mod secrets;
mod sheet;
mod spotify;
mod state;
mod tray;
mod window;
mod youtube;

use std::{env, path::PathBuf, sync::mpsc, thread};
use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;

/// Passed when Windows starts the app at sign-in: stay in the tray.
const IN_TRAY: &str = "--tray";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|a| a == IN_TRAY) {
                window::open(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![IN_TRAY])))
        .invoke_handler(tauri::generate_handler![
            commands::boot,
            commands::play_tracks,
            commands::queue_add,
            commands::queue_jump,
            commands::queue_remove,
            commands::queue_clear,
            commands::next,
            commands::previous,
            commands::set_shuffle,
            commands::set_repeat,
            commands::set_volume,
            commands::save_progress,
            commands::playback_started,
            commands::playback_failed,
            commands::tracks,
            commands::delete_tracks,
            commands::other_clips,
            commands::replace_clip,
            commands::local_play,
            commands::local_pause,
            commands::local_seek,
            commands::files_pick,
            commands::files_commit,
            commands::files_cancel,
            commands::playlist_create,
            commands::playlist_rename,
            commands::playlist_delete,
            commands::playlist_move,
            commands::playlist_add_track,
            commands::playlist_remove_track,
            commands::playlist_move_track,
            commands::theme_save,
            commands::theme_delete,
            commands::theme_export,
            commands::theme_import,
            commands::show_mini,
            commands::show_main,
            commands::set_autostart,
            commands::set_discord,
            commands::backup_latest,
            commands::backup_export,
            commands::backup_pick,
            commands::backup_restore,
            commands::set_theme,
            commands::set_api_key,
            commands::delete_api_key,
            commands::import_start,
            commands::import_resume,
            commands::import_commit,
            commands::import_cancel,
            commands::import_list,
            commands::spotify_pick,
            commands::spotify_compare,
            commands::spotify_summary,
            commands::spotify_search,
            commands::find_missing_clips,
            commands::spotify_stop,
            commands::spotify_questions,
            commands::spotify_answer,
            commands::spotify_commit,
            commands::spotify_cancel,
            commands::inbox_keep,
            commands::inbox_reject,
            commands::inbox_sync,
            commands::set_capture,
            commands::set_add_at_once,
            commands::set_inbox_playlist,
            commands::pair_extension,
        ])
        .setup(|app| {
            // MUSICPLAYER_DATA_DIR gives tests their own library and API key.
            let test_dir = env::var("MUSICPLAYER_DATA_DIR").ok();
            let suffix = test_dir.as_deref().map(|d| format!("/{d}")).unwrap_or_default();
            let data_dir = test_dir.map(PathBuf::from).map_or_else(|| app.path().app_data_dir(), Ok)?;
            let vault = state::Vault { app: app.config().identifier.clone(), suffix };
            let (signals, heard) = mpsc::channel();
            let (ask, jobs) = mpsc::channel();
            backup::rescue(&data_dir).map_err(|e| format!("{e:?}"))?;
            let library = data_dir.clone();
            let state = state::App::open(data_dir, vault, signals, ask).map_err(|e| format!("{e:?}"))?;
            app.manage(state);
            tray::build(app)?;
            let (wake, woken) = mpsc::channel();
            let _ = wake.send(());
            discord::start(app.handle(), wake, woken);
            if let Err(e) = media::start(app.handle()) {
                eprintln!("media keys will not work: {e}");
            }
            let handle = app.handle().clone();
            thread::spawn(move || playback::listen(handle, heard));
            if !env::args().any(|a| a == IN_TRAY) {
                window::open(app.handle());
            }
            let handle = app.handle().clone();
            thread::spawn(move || inbox::run(handle, jobs));
            let handle = app.handle().clone();
            thread::spawn(move || receiver::run(handle));
            thread::spawn(move || backup::run(&library));
            Ok(())
        })
        .on_window_event(window::on_event)
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| match event {
            // Closing the last window leaves the app in the tray; only "quit" has an exit code.
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            RunEvent::Exit => window::save_player(app),
            _ => {}
        });
}
