// Declaring the commands makes Tauri check the files in capabilities for each of them.
const COMMANDS: &[&str] = &[
    "boot", "play_tracks", "queue_add", "queue_jump", "queue_remove", "queue_clear",
    "next", "previous", "set_shuffle", "set_repeat", "set_volume", "save_progress",
    "playback_started", "playback_failed", "tracks", "delete_tracks", "other_clips", "replace_clip", "local_play", "local_pause",
    "local_seek", "files_pick", "files_commit", "files_cancel", "playlist_create", "playlist_rename",
    "playlist_delete", "playlist_move", "playlist_add_track", "playlist_remove_track", "playlist_move_track", "theme_save",
    "theme_delete", "theme_export", "theme_import", "show_mini", "show_main", "set_autostart", "set_discord",
    "backup_latest", "backup_export", "backup_pick", "backup_restore",
    "set_theme", "set_api_key", "delete_api_key", "import_start", "import_resume", "import_commit",
    "import_cancel", "import_list", "spotify_pick", "spotify_compare", "spotify_summary", "spotify_search",
    "find_missing_clips", "spotify_stop", "spotify_questions", "spotify_answer", "spotify_commit", "spotify_cancel",
    "inbox_keep", "inbox_reject", "inbox_sync", "set_capture", "set_add_at_once", "set_inbox_playlist",
    "pair_extension",
];

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build failed");
}
