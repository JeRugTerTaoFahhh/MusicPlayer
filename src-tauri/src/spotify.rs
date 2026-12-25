//! Brings songs from a Spotify CSV into the library: first the library is searched, then YouTube.
//! Library songs without a clip go through the same search.

use crate::{
    db::spotify::{FoundClip, SpotifySong, SpotifySummary, Verdict},
    error::{Error, Result},
    matching::{self, Clip, Config, Song},
    sheet::{Columns, Row, Sheet},
    state::App,
    youtube::{api::{Api, Video}, link},
};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs};

/// Clips offered per song in the review.
const OFFERED: usize = 5;

/// Reads the matching limits, writing the usual ones the first time so there is a file to edit.
pub fn config(app: &App) -> Result<Config> {
    let path = app.data_dir.join("matching.json");
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).ok().filter(Config::is_usable).ok_or(Error::BadConfig),
        Err(_) => {
            let usual = Config::default();
            fs::write(path, serde_json::to_string_pretty(&usual).unwrap_or_default())?;
            Ok(usual)
        }
    }
}

pub fn summary(app: &App) -> Result<Option<SpotifySummary>> {
    let summary = app.core().db.spotify_summary()?;
    Ok(summary.map(|s| SpotifySummary { searching: app.searching(), ..s }))
}

/// Compares the songs of a file with the library and keeps the result for the next steps.
pub fn compare(app: &App, sheet: &Sheet, columns: &Columns) -> Result<()> {
    let config = config(app)?;
    let songs = sheet.songs(columns);
    if songs.is_empty() {
        return Err(Error::BadCsv);
    }
    let (tracks, linked, mut seen) = {
        let core = app.core();
        let linked = songs.iter().map(|s| core.db.spotify_link(s)).collect::<Result<Vec<_>>>()?;
        (core.db.tracks()?, linked, core.db.spotify_keys()?.into_iter().collect::<HashSet<_>>())
    };
    let library: Vec<(i64, Clip)> = tracks.iter().map(|t| (t.id, Clip::new(&t.title, &t.artist, t.duration_ms))).collect();
    let judged: Vec<(Row, Verdict)> = songs
        .into_iter()
        .zip(linked)
        .map(|(song, link)| {
            let keys = song.keys();
            let repeated = keys.iter().any(|k| seen.contains(k));
            seen.extend(keys);
            let verdict = match link {
                _ if repeated => Verdict::Duplicate(None),
                Some(track) => Verdict::Duplicate(Some(track)),
                None => judge(&song, &library, &config),
            };
            (song, verdict)
        })
        .collect();
    app.core().db.add_spotify_songs(&judged)
}

fn judge(row: &Row, library: &[(i64, Clip)], config: &Config) -> Verdict {
    let song = Song::new(&row.title, &row.artist, row.duration_ms);
    let best = library.iter().map(|(id, clip)| (*id, matching::score(&song, clip, config))).max_by(|a, b| a.1.total_cmp(&b.1));
    match best {
        Some((id, score)) if score >= config.accept => Verdict::Duplicate(Some(id)),
        Some((id, score)) if score >= config.review => Verdict::MaybeSame(id),
        _ => Verdict::Search,
    }
}

/// Searches YouTube for every song that needs it, until done or stopped. Each result is saved at once.
/// `changed` is told whether the song is one of the library's.
pub fn search_all(app: &App, api: &Api, changed: &dyn Fn(bool)) -> Result<()> {
    let config = config(app)?;
    while app.searching() {
        let Some(song) = app.core().db.next_to_search()? else { break };
        let wanted = Song::new(&song.title, &song.artist, song.duration_ms);
        // A clip of another library song would be refused.
        let taken = if song.for_track.is_some() { app.core().db.video_ids()? } else { HashSet::new() };
        let clips = find(api, &matching::query(&song.title, &song.artist), &wanted, &config, &|id| !taken.contains(id))?;
        let chosen = clips.first().filter(|c| c.score >= config.accept).map(|c| c.video_id.clone());
        app.core().db.save_search(song.id, &clips, chosen.as_deref())?;
        changed(song.for_track.is_some());
    }
    Ok(())
}

/// Searches once and returns the clips most like `wanted`, best first.
fn find(api: &Api, query: &str, wanted: &Song, config: &Config, allowed: &dyn Fn(&str) -> bool) -> Result<Vec<FoundClip>> {
    let ids = api.search(query)?;
    let mut found = api.videos(&ids)?;
    let mut clips: Vec<FoundClip> = ids
        .into_iter()
        .filter(|id| allowed(id))
        .filter_map(|id| found.remove(&id).filter(|v| v.status == "ok").map(|video| (id, video)))
        .map(|(video_id, video)| FoundClip { score: rate(wanted, &video, config), video_id, video })
        .collect();
    // Stable, so equal scores stay in YouTube's order.
    clips.sort_by(|a, b| b.score.total_cmp(&a.score));
    clips.truncate(OFFERED);
    Ok(clips)
}

/// Looks for other clips of a library song whose own cannot play. Costs one search.
pub fn other_clips(app: &App, api: &Api, track_id: i64) -> Result<Vec<Offer>> {
    let config = config(app)?;
    let (track, keeps_name) = {
        let core = app.core();
        (core.db.track(track_id)?.ok_or(Error::NotFound)?, core.db.keeps_name(track_id)?)
    };
    let (wanted, query) = if keeps_name {
        (Song::new(&track.title, &track.artist, track.duration_ms), matching::query(&track.title, &track.artist))
    } else {
        // Its name is a video's title, which usually says who sings. The channel may be anyone's.
        (Song::from_video(&track.title, &track.artist, track.duration_ms), track.title.clone())
    };
    let taken = app.core().db.video_ids()?;
    let clips = find(api, &query, &wanted, &config, &|id| !taken.contains(id))?;
    Ok(clips.into_iter().map(|clip| Offer::new(&wanted, clip)).collect())
}

/// Gives a library song the clip behind `url`.
pub fn replace_clip(app: &App, api: Result<Api>, track_id: i64, url: &str) -> Result<()> {
    let (video_id, video) = linked_video(api, url)?;
    app.core().db.replace_video(track_id, &video_id, &video)
}

/// A wrong link is reported before a missing key.
fn linked_video(api: Result<Api>, url: &str) -> Result<(String, Video)> {
    let video_id = link::parse(url).and_then(|l| l.video).ok_or(Error::BadVideoUrl)?;
    let video = api?.videos(std::slice::from_ref(&video_id))?.remove(&video_id).filter(|v| v.status == "ok").ok_or(Error::Unplayable)?;
    Ok((video_id, video))
}

fn rate(song: &Song, video: &Video, config: &Config) -> f64 {
    matching::rate(song, &Clip::new(&video.title, &video.channel, video.duration_ms), config)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    #[serde(flatten)]
    song: SpotifySong,
    clips: Vec<Offer>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    video_id: String,
    title: String,
    channel: String,
    duration_ms: Option<i64>,
    other_version: bool,
}

impl Offer {
    fn new(wanted: &Song, FoundClip { video_id, video: v, .. }: FoundClip) -> Self {
        Self {
            other_version: !matching::same_version(wanted, &Clip::new(&v.title, &v.channel, v.duration_ms)),
            video_id,
            title: v.title,
            channel: v.channel,
            duration_ms: v.duration_ms,
        }
    }
}

pub fn questions(app: &App) -> Result<Vec<Question>> {
    let core = app.core();
    core.db.songs_to_review()?.into_iter().map(|song| {
        let wanted = Song::new(&song.title, &song.artist, song.duration_ms);
        let clips = core.db.clips_of(song.id)?.into_iter().map(|clip| Offer::new(&wanted, clip));
        Ok(Question { clips: clips.collect(), song })
    }).collect()
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Answer {
    /// One of the clips on offer.
    Clip { video_id: String },
    /// A link the user pasted.
    Link { url: String },
    /// It is the library song the comparison found.
    Library,
    /// It is not that library song; look on YouTube.
    Search,
    Skip,
    /// Takes back the last answer.
    Undo,
}

pub fn answer(app: &App, id: i64, answer: Answer) -> Result<()> {
    let song = app.core().db.spotify_song(id)?;
    match answer {
        Answer::Clip { video_id } => {
            let mut core = app.core();
            let clip = core.db.clips_of(id)?.into_iter().find(|c| c.video_id == video_id).ok_or(Error::NotFound)?;
            core.db.choose_clip(id, &clip)
        }
        Answer::Link { url } => {
            let (video_id, video) = linked_video(app.api(), &url)?;
            let score = rate(&Song::new(&song.title, &song.artist, song.duration_ms), &video, &config(app)?);
            app.core().db.choose_clip(id, &FoundClip { video_id, video, score })
        }
        Answer::Library if song.track_id.is_none() => Err(Error::NotFound),
        Answer::Library => app.core().db.set_spotify_state(id, "duplicate"),
        Answer::Search => app.core().db.set_spotify_state(id, "search"),
        Answer::Skip => app.core().db.set_spotify_state(id, "skip"),
        Answer::Undo => app.core().db.set_spotify_state(id, "review"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::tests::{api, error, server};
    use serde_json::json;

    const CSV: &str = "Track URI,Track Name,Artist Name(s),Duration (ms)\n\
        spotify:track:aaaaaaaaaaaaaaaaaaaaaa,Yellow,Coldplay,200000\n\
        spotify:track:bbbbbbbbbbbbbbbbbbbbbb,ฝนตกไหม,Three Man Down,200000\n\
        spotify:track:cccccccccccccccccccccc,Clocks,Coldplay,200000\n\
        spotify:track:dddddddddddddddddddddd,yellow,Coldplay;Someone,200000\n";

    fn load(app: &App) {
        let sheet = Sheet::parse("a.csv".into(), CSV.as_bytes()).unwrap();
        compare(app, &sheet, &Columns { title: Some(1), artist: Some(2), duration: Some(3), id: Some(0) }).unwrap();
        app.set_searching(true);
    }
    /// The same song at another length.
    fn add_other_clocks(app: &App) {
        let song = crate::db::LocalSong { path: "clocks.mp3".into(), title: "Clocks".into(), artist: "Coldplay".into(), duration_ms: Some(300_000) };
        app.core().db.add_local_songs(&[song]).unwrap();
    }
    fn hits(ids: &[&str]) -> (u16, String) {
        (200, json!({ "items": ids.iter().map(|id| json!({ "id": { "videoId": id } })).collect::<Vec<_>>() }).to_string())
    }
    fn video(id: &str, title: &str, channel: &str) -> serde_json::Value {
        json!({ "id": id, "snippet": { "title": title, "channelTitle": channel, "categoryId": "10" },
            "contentDetails": { "duration": "PT3M20S" }, "status": { "embeddable": true, "privacyStatus": "public" } })
    }
    fn videos(all: &[serde_json::Value]) -> (u16, String) {
        (200, json!({ "items": all }).to_string())
    }
    fn counts(app: &App) -> (i64, i64, i64, i64) {
        summary(app).unwrap().map_or((0, 0, 0, 0), |s| (s.add, s.duplicate, s.review, s.search))
    }

    #[test]
    fn a_file_becomes_songs_without_searching_anything_twice() {
        let app = App::for_test("spotify");
        add_other_clocks(&app);
        load(&app);
        // The library song has another length, so the user decides. The last row repeats the first.
        assert_eq!(counts(&app), (0, 1, 1, 2));

        let (base, first) = server(vec![
            hits(&["live0000000", "yellow00000"]),
            videos(&[video("live0000000", "Yellow (Live)", "Coldplay"), video("yellow00000", "Coldplay - Yellow (Official Video)", "Coldplay")]),
            error(403, "quotaExceeded"),
        ]);
        assert_eq!(search_all(&app, &api(base), &|_| {}).unwrap_err(), Error::Quota);
        assert!(first.join().unwrap()[0].contains("Coldplay"));
        assert_eq!(counts(&app), (1, 1, 1, 1));

        // The next day only the song that is left is searched.
        let (base, second) = server(vec![hits(&["other000000"]), videos(&[video("other000000", "ฝนตกไหม cover", "ใครก็ไม่รู้")])]);
        search_all(&app, &api(base), &|_| {}).unwrap();
        assert_eq!(second.join().unwrap().len(), 2);
        assert_eq!(counts(&app), (1, 1, 2, 0));

        let asked = questions(&app).unwrap();
        assert!(asked[0].clips[0].other_version);
        answer(&app, asked[0].song.id, Answer::Clip { video_id: "other000000".into() }).unwrap();
        answer(&app, asked[1].song.id, Answer::Library).unwrap();
        assert_eq!(counts(&app), (2, 2, 0, 0));
        app.core().db.commit_spotify(false).unwrap();
        assert_eq!(summary(&app).unwrap(), None);
        let names: Vec<_> = app.core().db.tracks().unwrap().into_iter().map(|t| (t.title, t.artist)).collect();
        assert_eq!(names[..2], [("Yellow".into(), "Coldplay".into()), ("ฝนตกไหม".into(), "Three Man Down".into())]);

        load(&app);
        assert_eq!(counts(&app), (0, 4, 0, 0));
    }

    #[test]
    fn library_songs_without_a_clip_get_one() {
        let app = App::for_test("missing");
        load(&app);
        app.core().db.commit_spotify(true).unwrap();
        assert_eq!(summary(&app).unwrap(), None);
        let before = app.core().db.tracks().unwrap();
        assert!(before.iter().all(|t| t.status == "no_clip"));

        app.core().db.add_test_video("taken");
        for _ in 0..2 {
            app.core().db.queue_missing_clips().unwrap();
        }
        let waiting = summary(&app).unwrap().unwrap();
        assert_eq!((waiting.search, waiting.imported, waiting.unsearched), (3, 0, 0));
        // Adding a file's songs without searching must not add these a second time.
        app.core().db.commit_spotify(true).unwrap();
        assert_eq!(app.core().db.tracks().unwrap().len(), 4);

        let (base, asked) = server(vec![
            hits(&["taken______", "yellow00000"]),
            videos(&[video("taken______", "Coldplay - Yellow", "Coldplay"), video("yellow00000", "Coldplay - Yellow", "Coldplay")]),
            hits(&["other000000"]),
            videos(&[video("other000000", "ฝนตกไหม cover", "ใครก็ไม่รู้")]),
            error(403, "quotaExceeded"),
        ]);
        assert_eq!(search_all(&app, &api(base), &|in_library| assert!(in_library)).unwrap_err(), Error::Quota);
        assert_eq!(asked.join().unwrap().len(), 5);
        let track = |id| app.core().db.track(id).unwrap().unwrap();
        let yellow = track(before[0].id);
        assert_eq!((yellow.title.as_str(), yellow.video_id.as_deref(), yellow.status.as_str()), ("Yellow", Some("yellow00000"), "ok"));
        assert_eq!(counts(&app), (0, 0, 1, 1));

        let song = questions(&app).unwrap().remove(0).song;
        assert_eq!(song.for_track, Some(before[1].id));
        answer(&app, song.id, Answer::Skip).unwrap();
        answer(&app, song.id, Answer::Undo).unwrap();
        answer(&app, song.id, Answer::Clip { video_id: "other000000".into() }).unwrap();
        assert_eq!(track(before[1].id).video_id.as_deref(), Some("other000000"));
        assert_eq!(counts(&app), (0, 0, 0, 1));
        app.core().db.delete_tracks(&[before[2].id]).unwrap();
        assert_eq!(summary(&app).unwrap(), None);
    }

    #[test]
    fn answers_can_be_taken_back() {
        let app = App::for_test("answers");
        add_other_clocks(&app);
        load(&app);
        let id = questions(&app).unwrap()[0].song.id;
        answer(&app, id, Answer::Skip).unwrap();
        assert_eq!(summary(&app).unwrap().unwrap().skip, 1);
        answer(&app, id, Answer::Undo).unwrap();
        answer(&app, id, Answer::Search).unwrap();
        assert_eq!(counts(&app), (0, 1, 0, 3));
        answer(&app, id, Answer::Undo).unwrap();
        assert!(questions(&app).unwrap()[0].song.track_id.is_some());
        assert_eq!(answer(&app, id, Answer::Link { url: "https://www.youtube.com/playlist?list=PL1".into() }).unwrap_err(), Error::BadVideoUrl);
    }

    #[test]
    fn a_song_keeps_its_name_and_a_lost_clip_is_asked_about_again() {
        let app = App::for_test("refresh");
        load(&app);
        let (base, _server) = server(vec![hits(&["yellow00000"]), videos(&[video("yellow00000", "Coldplay - Yellow", "Coldplay")]), error(403, "quotaExceeded")]);
        let _ = search_all(&app, &api(base), &|_| {});
        let gone = ["yellow00000".to_owned()];
        app.core().db.refresh_clips(&gone, &Default::default(), 0).unwrap();
        assert_eq!(counts(&app), (0, 1, 1, 2));

        app.core().db.cancel_spotify().unwrap();
        load(&app);
        let (base, _server) = server(vec![hits(&["yellow00000"]), videos(&[video("yellow00000", "Coldplay - Yellow", "Coldplay")]), error(403, "quotaExceeded")]);
        let _ = search_all(&app, &api(base), &|_| {});
        let mut core = app.core();
        core.db.commit_spotify(false).unwrap();
        let renamed = crate::youtube::api::Video { title: "Yellow HD".into(), channel: "x".into(), duration_ms: Some(1), category_id: None, status: "ok" };
        core.db.refresh_videos(&gone, &[(gone[0].clone(), renamed)].into(), 0).unwrap();
        let track = core.db.tracks().unwrap().remove(0);
        assert_eq!((track.title.as_str(), track.duration_ms), ("Yellow", Some(1)));
    }

    #[test]
    fn a_song_gets_another_clip() {
        let app = App::for_test("other-clip");
        for name in ["taken", "broken"] {
            app.core().db.add_test_video(name);
        }
        let id = app.core().db.tracks().unwrap()[0].id;
        app.core().db.set_status(id, "removed").unwrap();
        let live = video("live0000000", "broken (Live)", "ch");
        let (base, asked) = server(vec![hits(&["live0000000", "taken______", "broken_____", "fresh000000"]), videos(&[live, video("taken______", "broken", "ch"), video("fresh000000", "broken", "ch")])]);
        let offers = other_clips(&app, &api(base), id).unwrap();
        assert_eq!(asked.join().unwrap().len(), 2);
        assert_eq!(offers.iter().map(|o| (o.video_id.as_str(), o.other_version)).collect::<Vec<_>>(), [("fresh000000", false), ("live0000000", true)]);

        let (base, _server) = server(vec![videos(&[video("fresh000000", "Broken HD", "New channel")]), videos(&[video("taken______", "taken", "ch")]), videos(&[])]);
        let api = || Ok(api(base.clone()));
        let link = |id: &str| format!("https://youtu.be/{id}");
        replace_clip(&app, api(), id, &link("fresh000000")).unwrap();
        let track = app.core().db.track(id).unwrap().unwrap();
        assert_eq!((track.title.as_str(), track.status.as_str(), track.video_id.as_deref()), ("Broken HD", "ok", Some("fresh000000")));
        // The old clip may not come back as a new song.
        assert_eq!(app.core().db.receive_videos(&["broken_____".into()], crate::db::inbox::Origin::Playlist).unwrap(), 0);
        assert_eq!(replace_clip(&app, api(), id, &link("taken______")).unwrap_err(), Error::InLibrary);
        assert_eq!(replace_clip(&app, api(), id, &link("gone0000000")).unwrap_err(), Error::Unplayable);
        assert_eq!(replace_clip(&app, api(), id, "https://example.com").unwrap_err(), Error::BadVideoUrl);
    }

    #[test]
    fn limits_can_be_edited_and_mistakes_are_reported() {
        let app = App::for_test("limits");
        assert_eq!(config(&app).unwrap(), Config::default());
        let file = app.data_dir.join("matching.json");
        fs::write(&file, r#"{ "accept": 0.95 }"#).unwrap();
        assert_eq!(config(&app).unwrap().accept, 0.95);
        fs::write(&file, "{ accept }").unwrap();
        assert_eq!(config(&app).unwrap_err(), Error::BadConfig);
    }
}
