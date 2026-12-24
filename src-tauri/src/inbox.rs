//! "เพลงใหม่": looks up what the extension and the Inbox playlist bring in, and keeps it for the user to decide.

use crate::{
    db::{
        inbox::{Checked, InboxItem, Origin},
        now, Db, Track,
    },
    error::{Error, Result},
    import,
    matching::{self, Clip, Song},
    spotify,
    state::App,
    tray,
    youtube::{
        api::{Api, Video, BATCH},
        link,
    },
};
use serde::Serialize;
use std::{
    sync::mpsc::Receiver,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

/// YouTube's category number for Music.
const MUSIC: i64 = 10;
const SYNC_EVERY: Duration = Duration::from_secs(30 * 60);
const REFRESH_EVERY: Duration = Duration::from_secs(12 * 60 * 60);
const STALE_AFTER: i64 = 25 * 86_400;
// YouTube playlists hold at most 5,000 videos.
const MAX_PAGES: usize = 100;

const CAPTURE: &str = "capture";
const ADD_AT_ONCE: &str = "add-at-once";
const PLAYLIST: &str = "inbox-playlist";

/// Work for the background thread.
#[derive(Clone, Copy, PartialEq)]
pub enum Job {
    /// Look up videos that have just arrived.
    Check,
    /// Read the Inbox playlist first.
    Sync,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    items: Vec<InboxItem>,
    /// Videos YouTube has not been asked about yet.
    waiting: i64,
    capture: bool,
    add_at_once: bool,
    playlist: Option<String>,
    paired: bool,
    /// False when another program holds the port the extension sends to.
    listening: bool,
    problem: Option<Error>,
}

fn is_on(db: &Db, key: &str, usual: bool) -> Result<bool> {
    Ok(db.setting(key)?.map_or(usual, |v| v == "true"))
}

pub fn view(app: &App) -> Result<View> {
    let (paired, listening, problem) = (app.token().is_some(), app.listening(), app.inbox_problem().clone());
    let db = &app.core().db;
    Ok(View {
        items: db.inbox()?,
        waiting: db.inbox_waiting()?,
        capture: is_on(db, CAPTURE, true)?,
        add_at_once: is_on(db, ADD_AT_ONCE, false)?,
        playlist: db.setting(PLAYLIST)?.filter(|id| !id.is_empty()),
        paired,
        listening,
        problem,
    })
}

pub fn tell(handle: &AppHandle) {
    if let Ok(view) = view(&handle.state::<App>()) {
        let _ = handle.emit("inbox-changed", view);
    }
}

pub fn captures(app: &App) -> Result<bool> {
    is_on(&app.core().db, CAPTURE, true)
}

/// Used by both the settings page and the tray menu, which show the same switch.
pub fn set_capture(handle: &AppHandle, on: bool) -> Result<()> {
    handle.state::<App>().core().db.set_setting(CAPTURE, &on.to_string())?;
    tray::show_capture(handle, on);
    tell(handle);
    Ok(())
}

pub fn set_add_at_once(app: &App, on: bool) -> Result<()> {
    app.core().db.set_setting(ADD_AT_ONCE, &on.to_string())
}

/// Checks that the playlist can be read before remembering it. An empty link forgets it.
pub fn set_playlist(app: &App, url: &str) -> Result<()> {
    let id = if url.is_empty() {
        String::new()
    } else {
        let id = link::parse(url).and_then(|l| l.playlist).filter(|id| !link::is_mix(id)).ok_or(Error::BadPlaylistUrl)?;
        app.api()?.playlist_page(&id, None)?;
        id
    };
    app.core().db.set_setting(PLAYLIST, &id)?;
    *app.inbox_problem() = None;
    Ok(())
}

/// Runs until the app quits. Sleeps between syncs unless something arrives.
pub fn run(handle: AppHandle, jobs: Receiver<Job>) {
    let app = handle.state::<App>();
    let (mut job, mut next_sync, mut next_refresh) = (Job::Sync, Instant::now(), Instant::now());
    loop {
        let started = Instant::now();
        if job == Job::Sync {
            next_sync = started + SYNC_EVERY;
        }
        let api = app.api();
        let result = match &api {
            Ok(api) => work(&app, api, job),
            Err(e) => (false, Some(e.clone())),
        };
        *app.inbox_problem() = result.1;
        let mut library_changed = result.0;
        if let (true, Ok(api)) = (started >= next_refresh, &api) {
            // Offline or out of quota: the next round tries again.
            if let Ok(changed) = import::refresh_stale(&app, api) {
                next_refresh = started + REFRESH_EVERY;
                library_changed |= changed;
            }
        }
        if library_changed {
            let _ = handle.emit("library-changed", ());
        }
        tell(&handle);
        job = jobs.recv_timeout(next_sync.saturating_duration_since(Instant::now())).unwrap_or(Job::Sync);
    }
}

/// Returns whether songs were added to the library, and the first problem met.
fn work(app: &App, api: &Api, job: Job) -> (bool, Option<Error>) {
    let synced = if job == Job::Sync { read_playlist(app, api) } else { Ok(()) };
    // An unreadable playlist must not hold up videos from Chrome.
    match check(app, api) {
        Ok(added) => (added, synced.err()),
        Err(e) => (false, synced.err().or(Some(e))),
    }
}

fn read_playlist(app: &App, api: &Api) -> Result<()> {
    let Some(playlist) = app.core().db.setting(PLAYLIST)?.filter(|id| !id.is_empty()) else { return Ok(()) };
    let mut token = None;
    for _ in 0..MAX_PAGES {
        let page = api.playlist_page(&playlist, token.as_deref())?;
        app.core().db.receive_videos(&page.video_ids, Origin::Playlist)?;
        token = page.next;
        if token.is_none() {
            break;
        }
    }
    Ok(())
}

/// Looks up everything that waits, 50 videos per request. Returns whether songs went straight to the library.
fn check(app: &App, api: &Api) -> Result<bool> {
    let mut added = false;
    loop {
        let waiting = app.core().db.inbox_to_check(now() - STALE_AFTER, BATCH)?;
        if waiting.is_empty() {
            return Ok(added);
        }
        let ids: Vec<String> = waiting.iter().map(|w| w.video_id.clone()).collect();
        let mut found = api.videos(&ids)?;
        let library = library(app)?;
        // Matching rules the user broke only cost the hint about similar songs.
        let config = spotify::config(app).unwrap_or_default();
        let at_once = is_on(&app.core().db, ADD_AT_ONCE, false)?;
        let checked: Vec<_> = waiting
            .into_iter()
            .map(|w| {
                let result = match found.remove(&w.video_id).filter(|v| v.status == "ok") {
                    None => Checked::Unplayable,
                    Some(video) => {
                        let music = video.category_id == Some(MUSIC);
                        let similar_to = similar(&library, &video, &config);
                        let add = at_once && w.first_time && music && similar_to.is_none();
                        added |= add;
                        Checked::Found { video, music, similar_to, add }
                    }
                };
                (w.video_id, result)
            })
            .collect();
        app.core().db.save_checked(&checked)?;
    }
}

fn library(app: &App) -> Result<Vec<(i64, Song)>> {
    let tracks = app.core().db.tracks()?;
    let song = |t: &Track| {
        let read = if t.video_id.is_some() { Song::from_video } else { Song::new };
        read(&t.title, &t.artist, t.duration_ms)
    };
    Ok(tracks.iter().map(|t| (t.id, song(t))).collect())
}

/// The library song this is most likely another clip of.
fn similar(library: &[(i64, Song)], video: &Video, config: &matching::Config) -> Option<i64> {
    let clip = Clip::new(&video.title, &video.channel, video.duration_ms);
    let scored = library.iter().map(|(id, song)| (*id, matching::score(song, &clip, config)));
    scored.filter(|(_, score)| *score >= config.accept).max_by(|a, b| a.1.total_cmp(&b.1)).map(|(id, _)| id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::tests::{api, error, server};

    fn id(name: &str) -> String {
        format!("{name:_<11}")
    }
    fn videos(all: &[(&str, &str, &str)]) -> (u16, String) {
        let items: Vec<_> = all
            .iter()
            .map(|(name, title, category)| serde_json::json!({ "id": id(name), "snippet": { "title": title, "channelTitle": "วงทดสอบ", "categoryId": category },
                "contentDetails": { "duration": "PT3M20S" }, "status": { "embeddable": true, "privacyStatus": "public" } }))
            .collect();
        (200, serde_json::json!({ "items": items }).to_string())
    }
    fn page(names: &[&str], next: Option<&str>) -> (u16, String) {
        let items: Vec<_> = names.iter().map(|n| serde_json::json!({ "contentDetails": { "videoId": id(n) } })).collect();
        (200, serde_json::json!({ "items": items, "nextPageToken": next }).to_string())
    }
    fn receive(app: &App, names: &[&str]) -> usize {
        let ids: Vec<_> = names.iter().map(|n| id(n)).collect();
        app.core().db.receive_videos(&ids, Origin::Chrome).unwrap()
    }
    fn titles(app: &App) -> Vec<String> {
        app.core().db.tracks().unwrap().into_iter().map(|t| t.title).collect()
    }

    #[test]
    fn music_waits_for_a_decision_and_other_categories_are_marked() {
        let app = App::for_test("inbox-check");
        assert_eq!(receive(&app, &["a", "b", "gone", "a"]), 3);
        let (base, _server) = server(vec![videos(&[("a", "ฝน", "10"), ("b", "ข่าวเช้า", "25")])]);
        assert!(!check(&app, &api(base)).unwrap());
        let view = view(&app).unwrap();
        let found: Vec<_> = view.items.iter().map(|i| (i.title.as_str(), i.music)).collect();
        assert_eq!(found, [("ข่าวเช้า", false), ("ฝน", true)]);
        assert_eq!(view.waiting, 0);
        assert!(titles(&app).is_empty());
    }

    #[test]
    fn a_deleted_song_never_comes_back_by_itself() {
        let app = App::for_test("inbox-reject");
        receive(&app, &["a", "b"]);
        let (base, _server) = server(vec![videos(&[("a", "ฝน", "10"), ("b", "ลม", "10")])]);
        check(&app, &api(base)).unwrap();
        app.core().db.reject_videos(&[id("a")]).unwrap();
        app.core().db.keep_videos(&[id("b")]).unwrap();
        assert_eq!(titles(&app), ["ลม"]);
        assert_eq!(receive(&app, &["a", "b"]), 0);

        // The same goes for one that was already in the library.
        let track = app.core().db.tracks().unwrap()[0].id;
        app.core().db.delete_tracks(&[track]).unwrap();
        assert_eq!(receive(&app, &["b"]), 0);
        // Importing it on purpose is another matter.
        app.core().db.add_test_video("b");
        assert_eq!(titles(&app).len(), 1);
        let track = app.core().db.tracks().unwrap()[0].id;
        app.core().db.delete_tracks(&[track]).unwrap();
        assert_eq!(receive(&app, &["b"]), 0);
    }

    #[test]
    fn adding_at_once_still_asks_about_other_categories_and_likely_duplicates() {
        let app = App::for_test("inbox-at-once");
        set_add_at_once(&app, true).unwrap();
        receive(&app, &["a"]);
        let (base, _server) = server(vec![videos(&[("a", "วงทดสอบ - ฝนทดสอบ [Official MV]", "10")])]);
        assert!(check(&app, &api(base)).unwrap());

        receive(&app, &["b", "c", "d"]);
        let answer = videos(&[("b", "ฝนทดสอบ (Lyric Video)", "10"), ("c", "ฝนทดสอบ (Live)", "10"), ("d", "รีวิวกล้อง", "28")]);
        let (base, _server) = server(vec![answer]);
        assert!(check(&app, &api(base)).unwrap());
        assert_eq!(titles(&app), ["ฝนทดสอบ (Live)", "วงทดสอบ - ฝนทดสอบ [Official MV]"]);
        let first = app.core().db.tracks().unwrap()[1].id;
        let items = view(&app).unwrap().items;
        assert_eq!(items.iter().map(|i| (i.music, i.similar_to)).collect::<Vec<_>>(), [(false, None), (true, Some(first))]);
    }

    #[test]
    fn the_playlist_is_read_to_the_end_and_a_failure_keeps_what_arrived() {
        let app = App::for_test("inbox-sync");
        app.core().db.set_setting(PLAYLIST, "PL1").unwrap();
        let (base, server_) = server(vec![page(&["a"], Some("P2")), error(403, "quotaExceeded"), error(403, "quotaExceeded")]);
        assert_eq!(work(&app, &api(base), Job::Sync), (false, Some(Error::Quota)));
        server_.join().unwrap();
        assert_eq!(view(&app).unwrap().waiting, 1);

        let (base, server_) = server(vec![page(&["a"], Some("P2")), page(&["b"], None), videos(&[("a", "ฝน", "10"), ("b", "ลม", "10")])]);
        assert_eq!(work(&app, &api(base), Job::Sync), (false, None));
        assert!(server_.join().unwrap()[1].contains("pageToken=P2"));
        assert_eq!(view(&app).unwrap().items.len(), 2);
    }

    #[test]
    fn a_mix_or_a_video_cannot_be_the_inbox() {
        let app = App::for_test("inbox-link");
        for url in ["https://www.youtube.com/watch?v=M7lc1UVf-VE", "https://www.youtube.com/playlist?list=RDx", "ไม่ใช่ลิงก์"] {
            assert_eq!(set_playlist(&app, url), Err(Error::BadPlaylistUrl));
        }
    }
}
