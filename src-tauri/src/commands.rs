use crate::{
    backup,
    db::{spotify::SpotifySummary, ImportSummary, LocalSong, Playlist, Theme, Track},
    error::{Error, Result},
    discord, files, import,
    inbox::{self, Job},
    media,
    playback,
    player::Player,
    queue::Repeat,
    sheet::{Columns, Preview, Sheet},
    spotify,
    state::{random, App, Core},
    window,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashSet, fs, thread};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

type Shared<'a> = State<'a, App>;

fn view(player: &Player) -> Value {
    json!(player.view())
}

impl Core {
    /// Changes the queue's contents, saves it and returns the new state for the UI.
    fn edit_queue(&mut self, change: impl FnOnce(&mut Player)) -> Result<Value> {
        change(&mut self.player);
        self.db.save_queue(&self.player)?;
        Ok(view(&self.player))
    }

    /// Changes everything but the queue's contents.
    fn edit_player(&mut self, change: impl FnOnce(&mut Player)) -> Result<Value> {
        change(&mut self.player);
        self.db.save_player(&self.player)?;
        Ok(view(&self.player))
    }
}

/// Changes the player, then starts, stops or replaces the sound of a local file to match.
/// `change` returns whether the current song should start again even if it is the same one.
fn play(handle: &AppHandle, app: &App, change: impl FnOnce(&mut Core, bool) -> Result<bool>) -> Result<Value> {
    let on_screen = app.on_screen();
    let mut core = app.core();
    core.sync_position();
    let before = core.player.queue.current;
    let restart = change(&mut core, on_screen)?;
    let problems = if restart || core.player.queue.current != before { core.follow_queue(on_screen)? } else { vec![] };
    let result = view(&core.player);
    drop(core);
    media::show(handle);
    playback::report(handle, problems);
    Ok(result)
}

#[tauri::command]
pub fn boot(handle: AppHandle, app: Shared) -> Result<Value> {
    let has_key = app.has_key()?;
    let spotify = spotify::summary(&app)?;
    let inbox = inbox::view(&app)?;
    let discord = discord::view(&handle)?;
    let mut core = app.core();
    core.sync_position();
    Ok(json!({
        "discord": discord,
        "spotify": spotify,
        "inbox": inbox,
        "tracks": core.db.tracks()?,
        "player": core.player.view(),
        "imports": core.db.import_summaries()?,
        "playlists": core.db.playlists()?,
        "themes": core.db.themes()?,
        "theme": core.db.setting("theme")?,
        "hasApiKey": has_key,
        "autostart": handle.autolaunch().is_enabled().unwrap_or(false),
    }))
}

#[tauri::command(async)]
pub fn play_tracks(handle: AppHandle, app: Shared, track_ids: Vec<i64>, start: usize) -> Result<Value> {
    play(&handle, &app, |core, _| {
        core.edit_queue(|p| {
            p.queue.replace(&track_ids, start, &mut random);
            p.start();
        })?;
        Ok(true)
    })
}

#[tauri::command]
pub fn queue_add(app: Shared, track_id: i64, next: bool) -> Result<Value> {
    app.core().edit_queue(|p| if next { p.queue.insert_next(track_id) } else { p.queue.push(track_id) })
}

#[tauri::command(async)]
pub fn queue_jump(handle: AppHandle, app: Shared, entry_id: i64) -> Result<Value> {
    play(&handle, &app, |core, _| {
        let known = core.player.queue.jump(entry_id);
        if known {
            core.player.start();
        }
        Ok(known)
    })
}

#[tauri::command]
pub fn queue_remove(app: Shared, entry_id: i64) -> Result<Value> {
    app.core().edit_queue(|p| p.queue.remove(|e| e.id == entry_id))
}

#[tauri::command]
pub fn queue_clear(app: Shared) -> Result<Value> {
    app.core().edit_queue(|p| {
        let current = p.queue.current;
        p.queue.remove(|e| Some(e.id) != current);
    })
}

#[tauri::command(async)]
pub fn next(handle: AppHandle, app: Shared, ended: bool) -> Result<Value> {
    play(&handle, &app, |core, on_screen| {
        let playable = core.db.playable(on_screen)?;
        Ok(core.player.advance(ended, &|t| playable.contains(&t)))
    })
}

#[tauri::command(async)]
pub fn previous(handle: AppHandle, app: Shared) -> Result<Value> {
    play(&handle, &app, |core, on_screen| {
        let playable = core.db.playable(on_screen)?;
        let p = &mut core.player;
        // Like most players: the first press restarts a song that is already under way.
        if p.position_ms > 3_000 || !p.queue.previous(&|t| playable.contains(&t)) {
            p.position_ms = 0;
        } else {
            p.start();
        }
        Ok(true)
    })
}

/// Continues the current local file. YouTube songs are controlled by the player in the window.
#[tauri::command(async)]
pub fn local_play(handle: AppHandle, app: Shared) -> Result<Value> {
    play(&handle, &app, |core, _| {
        core.player.wants_play = true;
        core.player.started();
        Ok(true)
    })
}

#[tauri::command(async)]
pub fn local_pause(handle: AppHandle, app: Shared) -> Result<Value> {
    play(&handle, &app, |core, _| {
        core.player.wants_play = false;
        Ok(true)
    })
}

#[tauri::command(async)]
pub fn local_seek(handle: AppHandle, app: Shared, position_ms: i64) -> Result<Value> {
    play(&handle, &app, |core, _| {
        core.player.position_ms = position_ms.max(0);
        Ok(true)
    })
}

#[tauri::command]
pub fn set_shuffle(app: Shared, on: bool) -> Result<Value> {
    app.core().edit_queue(|p| p.queue.set_shuffle(on, &mut random))
}

#[tauri::command]
pub fn set_repeat(app: Shared, mode: Repeat) -> Result<Value> {
    app.core().edit_player(|p| p.queue.repeat = mode)
}

#[tauri::command]
pub fn set_volume(app: Shared, volume: u8) -> Result<()> {
    let mut core = app.core();
    core.edit_player(|p| p.volume = volume.min(100))?;
    core.audio.set_volume(core.player.volume);
    Ok(())
}

/// Called every second while playing, so it stays in memory until the window closes.
#[tauri::command]
pub fn save_progress(handle: AppHandle, app: Shared, entry_id: i64, position_ms: i64, wants_play: bool) {
    {
        let player = &mut app.core().player;
        if player.queue.current == Some(entry_id) {
            player.position_ms = position_ms.max(0);
            player.wants_play = wants_play;
        }
    }
    media::show(&handle);
}

#[tauri::command]
pub fn playback_started(app: Shared, entry_id: i64) -> Result<()> {
    let mut core = app.core();
    if core.player.queue.current == Some(entry_id) {
        core.player.started();
        if let Some(track) = core.player.queue.current_track() {
            core.db.set_status(track, "ok")?;
        }
    }
    Ok(())
}

/// Finds out why a video failed, then moves on. The player's own error codes are not
/// enough: it reports 150 for removed videos as well as for blocked embeds.
#[tauri::command(async)]
pub fn playback_failed(handle: AppHandle, app: Shared, entry_id: i64, code: i64) -> Result<Value> {
    let (track, video) = {
        let core = app.core();
        let track = core.player.queue.current_track().filter(|_| core.player.queue.current == Some(entry_id));
        let Some(track) = track else { return Ok(json!({ "player": view(&core.player) })) };
        (track, core.db.video_id(track)?)
    };
    let looked_up = video.and_then(|id| {
        let found = app.api().ok()?.videos(std::slice::from_ref(&id)).ok()?;
        Some(found.get(&id).map_or("removed", |v| v.status))
    });
    let status = match looked_up {
        // YouTube lists it as embeddable, but its owner still refuses this player.
        Some("ok") if matches!(code, 101 | 150) => Some("embed_blocked"),
        Some("ok") => None,
        other => other,
    };
    let (mut continues, mut gave_up) = (true, false);
    let player = play(&handle, &app, |core, on_screen| {
        if let Some(status) = status {
            core.db.set_status(track, status)?;
        }
        if core.player.queue.current == Some(entry_id) {
            let playable = core.db.playable(on_screen)?;
            continues = core.player.failed(&|t| playable.contains(&t));
            gave_up = core.player.gave_up();
        }
        Ok(false)
    })?;
    Ok(json!({ "player": player, "trackId": track, "status": status, "continues": continues, "gaveUp": gave_up }))
}

#[tauri::command]
pub fn tracks(app: Shared) -> Result<Vec<Track>> {
    app.core().db.tracks()
}

#[tauri::command(async)]
pub fn other_clips(app: Shared, track_id: i64) -> Result<Vec<spotify::Offer>> {
    spotify::other_clips(&app, &app.api()?, track_id)
}

#[tauri::command(async)]
pub fn replace_clip(handle: AppHandle, app: Shared, track_id: i64, url: String) -> Result<Vec<Track>> {
    spotify::replace_clip(&app, app.api(), track_id, &url)?;
    media::show(&handle);
    app.core().db.tracks()
}

/// Takes songs out of the library. Local files themselves are left alone.
#[tauri::command(async)]
pub fn delete_tracks(handle: AppHandle, app: Shared, track_ids: HashSet<i64>) -> Result<Value> {
    play(&handle, &app, |core, _| {
        core.db.delete_tracks(&track_ids.iter().copied().collect::<Vec<_>>())?;
        core.edit_queue(|p| {
            let was_current = p.queue.current_track().is_some_and(|t| track_ids.contains(&t));
            p.queue.remove(|e| track_ids.contains(&e.track_id));
            if was_current {
                p.position_ms = 0;
            }
        })?;
        Ok(false)
    })
}

#[derive(Serialize)]
pub struct Found {
    add: usize,
    duplicate: usize,
    unreadable: usize,
}

/// Lets the user choose files or a folder and reads them. Nothing is saved until `files_commit`.
#[tauri::command(async)]
pub fn files_pick(handle: AppHandle, window: WebviewWindow, app: Shared, folder: bool) -> Result<Option<Found>> {
    let Some(picked) = files::ask_for_music(&window, folder) else { return Ok(None) };
    let mut found = Found { add: 0, duplicate: 0, unreadable: 0 };
    let mut songs: Vec<LocalSong> = vec![];
    for (i, path) in files::find(picked).into_iter().enumerate() {
        if app.core().db.has_local_path(&path)? {
            found.duplicate += 1;
        } else if let Some(song) = files::read(path) {
            songs.push(song);
        } else {
            found.unreadable += 1;
        }
        if i % 25 == 24 {
            report(&handle, i + 1);
        }
    }
    found.add = songs.len();
    *app.picked() = songs;
    Ok(Some(found))
}

#[tauri::command]
pub fn files_commit(app: Shared) -> Result<Vec<Track>> {
    let songs = std::mem::take(&mut *app.picked());
    let mut core = app.core();
    core.db.add_local_songs(&songs)?;
    core.db.tracks()
}

#[tauri::command]
pub fn files_cancel(app: Shared) {
    app.picked().clear();
}

/// Runs a change to the playlists and returns them all.
fn playlists(app: &App, change: impl FnOnce(&mut Core) -> Result<()>) -> Result<Vec<Playlist>> {
    let mut core = app.core();
    change(&mut core)?;
    core.db.playlists()
}

#[tauri::command]
pub fn playlist_create(app: Shared, name: String, track_id: Option<i64>) -> Result<Vec<Playlist>> {
    playlists(&app, |core| {
        let id = core.db.create_playlist(name.trim())?;
        track_id.map_or(Ok(()), |track| core.db.add_to_playlist(id, track))
    })
}

#[tauri::command]
pub fn playlist_rename(app: Shared, id: i64, name: String) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.rename_playlist(id, name.trim()))
}

#[tauri::command]
pub fn playlist_delete(app: Shared, id: i64) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.delete_playlist(id))
}

#[tauri::command]
pub fn playlist_move(app: Shared, id: i64, to: usize) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.move_playlist(id, to))
}

#[tauri::command]
pub fn playlist_add_track(app: Shared, id: i64, track_id: i64) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.add_to_playlist(id, track_id))
}

#[tauri::command]
pub fn playlist_remove_track(app: Shared, id: i64, track_id: i64) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.remove_from_playlist(id, track_id))
}

#[tauri::command]
pub fn playlist_move_track(app: Shared, id: i64, track_id: i64, to: usize) -> Result<Vec<Playlist>> {
    playlists(&app, |core| core.db.move_in_playlist(id, track_id, to))
}

/// Remembers the theme in use. The window reads its background and text size before the page loads.
#[tauri::command]
pub fn set_theme(app: Shared, theme: Value) -> Result<()> {
    app.core().db.set_setting("theme", &theme.to_string())
}

#[derive(Serialize)]
pub struct SavedTheme {
    id: i64,
    themes: Vec<Theme>,
}

#[tauri::command]
pub fn theme_save(app: Shared, id: Option<i64>, name: String, design: Value) -> Result<SavedTheme> {
    let core = app.core();
    let id = core.db.save_theme(id, name.trim(), &design)?;
    Ok(SavedTheme { id, themes: core.db.themes()? })
}

#[tauri::command]
pub fn theme_delete(app: Shared, id: i64) -> Result<Vec<Theme>> {
    let core = app.core();
    core.db.delete_theme(id)?;
    core.db.themes()
}

/// Returns false when the user cancels.
#[tauri::command(async)]
pub fn theme_export(window: WebviewWindow, name: String, content: String) -> Result<bool> {
    let Some(path) = files::ask_where_to_save(&window, &name) else { return Ok(false) };
    fs::write(path, content)?;
    Ok(true)
}

const MAX_THEME_BYTES: u64 = 64 * 1024;

/// Returns the text of a file the user picks. The UI checks what is in it.
#[tauri::command(async)]
pub fn theme_import(window: WebviewWindow) -> Result<Option<String>> {
    let Some(path) = files::ask_for_theme(&window) else { return Ok(None) };
    if fs::metadata(&path)?.len() > MAX_THEME_BYTES {
        return Err(Error::BadFile);
    }
    fs::read_to_string(path).map(Some).map_err(|_| Error::BadFile)
}

#[tauri::command]
pub fn show_mini(handle: AppHandle) {
    window::show(&handle, window::MINI);
}

#[tauri::command]
pub fn show_main(handle: AppHandle) {
    window::show(&handle, window::MAIN);
}

#[tauri::command]
pub fn set_autostart(handle: AppHandle, on: bool) -> Result<()> {
    let launch = handle.autolaunch();
    let result = if on { launch.enable() } else { launch.disable() };
    result.map_err(|e| Error::Internal(e.to_string()))
}

#[tauri::command]
pub fn backup_latest(app: Shared) -> Option<String> {
    backup::latest(&app.data_dir)
}

/// Returns false when the user cancels.
#[tauri::command(async)]
pub fn backup_export(window: WebviewWindow, app: Shared) -> Result<bool> {
    let day = app.core().db.local_time("%Y-%m-%d")?;
    let Some(path) = files::ask_where_to_back_up(&window, &format!("คลังเพลง {day}.db")) else { return Ok(false) };
    if path == app.data_dir.join("library.db") {
        return Err(Error::Internal("that file is the library itself".into()));
    }
    backup::save(&app.core().db, &path)?;
    Ok(true)
}

/// Tells what is in a copy the user picks. Nothing is replaced until `backup_restore`.
#[tauri::command(async)]
pub fn backup_pick(window: WebviewWindow, app: Shared) -> Result<Option<backup::Content>> {
    let Some(path) = files::ask_for_backup(&window, &backup::folder(&app.data_dir)) else { return Ok(None) };
    backup::pick(&app.data_dir, &path).map(Some)
}

#[tauri::command(async)]
pub fn backup_restore(handle: AppHandle) -> Result<()> {
    backup::restore(&handle)
}

#[tauri::command]
pub fn set_discord(handle: AppHandle, id: String, on: bool) -> Result<()> {
    discord::set(&handle, &id, on)
}

/// Checks the key with a one-unit request before storing it.
#[tauri::command(async)]
pub fn set_api_key(app: Shared, key: String) -> Result<()> {
    let key = key.trim();
    if key.is_empty() || !key.is_ascii() {
        return Err(Error::BadKey);
    }
    crate::youtube::api::Api::new(key.into()).videos(&["M7lc1UVf-VE".into()])?;
    app.save_key(key)?;
    app.ask(Job::Sync);
    Ok(())
}

#[tauri::command]
pub fn delete_api_key(app: Shared) -> Result<()> {
    app.delete_key()
}

#[tauri::command(async)]
pub fn import_start(handle: AppHandle, app: Shared, url: String) -> Result<import::Started> {
    import::start(&app, &app.api()?, &url, &|count| report(&handle, count))
}

#[tauri::command(async)]
pub fn import_resume(handle: AppHandle, app: Shared, id: i64) -> Result<ImportSummary> {
    import::read_pages(&app, &app.api()?, id, &|count| report(&handle, count))
}

fn report(handle: &AppHandle, count: usize) {
    let _ = handle.emit("import-progress", count);
}

#[tauri::command]
pub fn import_commit(app: Shared, id: i64) -> Result<Vec<Track>> {
    let mut core = app.core();
    core.db.commit_import(id)?;
    core.db.tracks()
}

#[tauri::command]
pub fn import_cancel(app: Shared, id: i64) -> Result<()> {
    app.core().db.delete_import(id)
}

#[tauri::command]
pub fn import_list(app: Shared) -> Result<Vec<ImportSummary>> {
    app.core().db.import_summaries()
}

/// Lets the user choose a CSV and shows its columns. Nothing is saved until `spotify_compare`.
#[tauri::command(async)]
pub fn spotify_pick(window: WebviewWindow, app: Shared) -> Result<Option<Preview>> {
    let Some(path) = files::ask_for_csv(&window) else { return Ok(None) };
    let sheet = Sheet::open(&path)?;
    let preview = sheet.preview();
    *app.sheet() = Some(sheet);
    Ok(Some(preview))
}

#[tauri::command(async)]
pub fn spotify_compare(app: Shared, columns: Columns) -> Result<Option<SpotifySummary>> {
    let mut sheet = app.sheet();
    spotify::compare(&app, sheet.as_ref().ok_or(Error::BadCsv)?, &columns)?;
    *sheet = None;
    spotify::summary(&app)
}

#[tauri::command]
pub fn spotify_summary(app: Shared) -> Result<Option<SpotifySummary>> {
    spotify::summary(&app)
}

/// Starts searching on its own thread, so it goes on when the window is closed.
#[tauri::command(async)]
pub fn spotify_search(handle: AppHandle, app: Shared) -> Result<Option<SpotifySummary>> {
    let api = app.api()?;
    if !app.set_searching(true) {
        thread::spawn(move || {
            let app = handle.state::<App>();
            let _turn = app.search_turn.lock();
            let tell = |error: Option<Error>| {
                let _ = handle.emit("spotify-changed", json!({ "summary": spotify::summary(&app).ok().flatten(), "error": error }));
            };
            let result = spotify::search_all(&app, &api, &|in_library| {
                if in_library {
                    let _ = handle.emit("library-changed", ());
                    media::show(&handle);
                }
                tell(None);
            });
            app.set_searching(false);
            tell(result.err());
        });
    }
    spotify::summary(&app)
}

/// Searches for every library song that has no clip.
#[tauri::command(async)]
pub fn find_missing_clips(handle: AppHandle, app: Shared) -> Result<Option<SpotifySummary>> {
    app.api()?;
    app.core().db.queue_missing_clips()?;
    spotify_search(handle, app)
}

/// The search ends after the song it is on.
#[tauri::command]
pub fn spotify_stop(app: Shared) {
    app.set_searching(false);
}

#[tauri::command]
pub fn spotify_questions(app: Shared) -> Result<Vec<spotify::Question>> {
    spotify::questions(&app)
}

#[tauri::command(async)]
pub fn spotify_answer(app: Shared, id: i64, answer: spotify::Answer) -> Result<Option<SpotifySummary>> {
    spotify::answer(&app, id, answer)?;
    spotify::summary(&app)
}

#[tauri::command]
pub fn spotify_commit(app: Shared, unsearched: bool) -> Result<Vec<Track>> {
    if unsearched {
        app.set_searching(false);
    }
    let mut core = app.core();
    core.db.commit_spotify(unsearched)?;
    core.db.tracks()
}

#[tauri::command]
pub fn spotify_cancel(app: Shared) -> Result<()> {
    app.set_searching(false);
    app.core().db.cancel_spotify()
}

/// Moves new songs into the library.
#[tauri::command]
pub fn inbox_keep(handle: AppHandle, app: Shared, video_ids: Vec<String>) -> Result<Vec<Track>> {
    let tracks = {
        let mut core = app.core();
        core.db.keep_videos(&video_ids)?;
        core.db.tracks()?
    };
    inbox::tell(&handle);
    Ok(tracks)
}

#[tauri::command]
pub fn inbox_reject(handle: AppHandle, app: Shared, video_ids: Vec<String>) -> Result<()> {
    app.core().db.reject_videos(&video_ids)?;
    inbox::tell(&handle);
    Ok(())
}

/// Looks for new songs now instead of at the next half hour.
#[tauri::command]
pub fn inbox_sync(app: Shared) {
    app.ask(Job::Sync);
}

#[tauri::command]
pub fn set_capture(handle: AppHandle, on: bool) -> Result<()> {
    inbox::set_capture(&handle, on)
}

#[tauri::command]
pub fn set_add_at_once(handle: AppHandle, app: Shared, on: bool) -> Result<()> {
    inbox::set_add_at_once(&app, on)?;
    inbox::tell(&handle);
    Ok(())
}

#[tauri::command(async)]
pub fn set_inbox_playlist(handle: AppHandle, app: Shared, url: String) -> Result<()> {
    inbox::set_playlist(&app, url.trim())?;
    inbox::tell(&handle);
    app.ask(Job::Sync);
    Ok(())
}

/// Returns the new pairing code. This is the only time it can be seen.
#[tauri::command]
pub fn pair_extension(handle: AppHandle, app: Shared) -> Result<String> {
    let token = app.new_token()?;
    inbox::tell(&handle);
    Ok(token)
}
