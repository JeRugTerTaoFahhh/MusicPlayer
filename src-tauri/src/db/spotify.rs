//! Songs from a Spotify CSV on their way into the library, and library songs that wait for a clip.

use super::{give_video, now, Db};
use crate::{error::Result, matching::Song, sheet::Row, youtube::api::Video};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::Serialize;
use std::collections::HashMap;

/// Where a new song goes after it has been compared with the library.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Verdict {
    /// Already here; the track is unknown when it only repeats a row of the import itself.
    Duplicate(Option<i64>),
    MaybeSame(i64),
    Search,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SpotifySummary {
    pub add: i64,
    pub duplicate: i64,
    pub review: i64,
    pub search: i64,
    pub skip: i64,
    /// How many come from a CSV.
    pub imported: i64,
    /// Library songs still waiting for a clip.
    pub clipless: i64,
    /// Songs from a CSV that YouTube was not searched for.
    pub unsearched: i64,
    pub searching: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifySong {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
    pub track_id: Option<i64>,
    /// The library song that waits for the clip.
    pub for_track: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FoundClip {
    pub video_id: String,
    pub video: Video,
    pub score: f64,
}

/// The names under which a song can be found again.
fn keys(title: &str, artist: &str, spotify_id: Option<&str>) -> Vec<String> {
    spotify_id.map(|id| format!("id:{id}")).into_iter().chain([format!("name:{}", Song::key(title, artist))]).collect()
}

impl Row {
    pub fn keys(&self) -> Vec<String> {
        keys(&self.title, &self.artist, self.spotify_id.as_deref())
    }
}

fn read_song(r: &rusqlite::Row) -> rusqlite::Result<SpotifySong> {
    Ok(SpotifySong { id: r.get(0)?, title: r.get(1)?, artist: r.get(2)?, duration_ms: r.get(3)?, track_id: r.get(4)?, for_track: r.get(5)? })
}

const SELECT_SONG: &str = "SELECT id, title, artist, duration_ms, track_id, for_track FROM spotify_songs";

impl Db {
    /// The library song a Spotify song became in an earlier import.
    pub fn spotify_link(&self, song: &Row) -> Result<Option<i64>> {
        let mut statement = self.0.prepare_cached("SELECT track_id FROM spotify_links WHERE key = ?1")?;
        for key in song.keys() {
            if let Some(track) = statement.query_row([key], |r| r.get(0)).optional()? {
                return Ok(Some(track));
            }
        }
        Ok(None)
    }

    /// The names of all songs being imported.
    pub fn spotify_keys(&self) -> Result<Vec<String>> {
        let mut statement = self.0.prepare("SELECT title, artist, spotify_id FROM spotify_songs")?;
        let rows = statement.query_map([], |r| Ok(keys(&r.get::<_, String>(0)?, &r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?.as_deref())))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?.into_iter().flatten().collect())
    }

    pub fn add_spotify_songs(&mut self, songs: &[(Row, Verdict)]) -> Result<()> {
        let tx = self.0.transaction()?;
        for (song, verdict) in songs {
            let (state, track) = match *verdict {
                Verdict::Duplicate(track) => ("duplicate", track),
                Verdict::MaybeSame(track) => ("review", Some(track)),
                Verdict::Search => ("search", None),
            };
            tx.execute(
                "INSERT INTO spotify_songs (title, artist, duration_ms, spotify_id, state, track_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![song.title, song.artist, song.duration_ms, song.spotify_id, state, track],
            )?;
        }
        Ok(tx.commit()?)
    }

    /// `None` when no Spotify import is under way. `searching` is left for the caller to fill in.
    pub fn spotify_summary(&self) -> Result<Option<SpotifySummary>> {
        Ok(self.0.query_row(
            "SELECT count(*), count(*) FILTER (WHERE state = 'duplicate'), count(*) FILTER (WHERE state = 'review'),
                    count(*) FILTER (WHERE state = 'search'), count(*) FILTER (WHERE state = 'skip'),
                    count(*) FILTER (WHERE state = 'add'), count(DISTINCT video_id) FILTER (WHERE state = 'add'),
                    count(*) FILTER (WHERE for_track IS NULL), count(*) FILTER (WHERE state = 'search' AND for_track IS NULL),
                    count(*) FILTER (WHERE state <> 'skip' AND for_track IS NOT NULL)
             FROM spotify_songs",
            [],
            |r| {
                let (all, duplicate): (i64, i64) = (r.get(0)?, r.get(1)?);
                let (chosen, add): (i64, i64) = (r.get(5)?, r.get(6)?);
                // Two rows that chose the same clip become one song.
                let summary = SpotifySummary {
                    add,
                    duplicate: duplicate + chosen - add,
                    review: r.get(2)?,
                    search: r.get(3)?,
                    skip: r.get(4)?,
                    imported: r.get(7)?,
                    unsearched: r.get(8)?,
                    clipless: r.get(9)?,
                    searching: false,
                };
                Ok((all > 0).then_some(summary))
            },
        )?)
    }

    /// Lines up every library song without a clip that is not lined up yet, in the library's order.
    pub fn queue_missing_clips(&self) -> Result<()> {
        self.0.execute(
            "INSERT OR IGNORE INTO spotify_songs (title, artist, duration_ms, state, for_track)
             SELECT title, replace(artist, ', ', ';'), duration_ms, 'search', id FROM tracks
             WHERE id NOT IN (SELECT track_id FROM youtube_sources) AND id NOT IN (SELECT track_id FROM local_files)
             ORDER BY id DESC",
            [],
        )?;
        // One that was skipped is looked for again only when it is asked for again.
        self.0.execute("UPDATE spotify_songs SET state = 'search' WHERE state = 'skip' AND for_track IS NOT NULL", [])?;
        Ok(())
    }

    pub fn next_to_search(&self) -> Result<Option<SpotifySong>> {
        Ok(self
            .0
            .query_row(&format!("{SELECT_SONG} WHERE state = 'search' ORDER BY id LIMIT 1"), [], read_song)
            .optional()?)
    }

    pub fn spotify_song(&self, id: i64) -> Result<SpotifySong> {
        Ok(self.0.query_row(&format!("{SELECT_SONG} WHERE id = ?1"), [id], read_song)?)
    }

    pub fn songs_to_review(&self) -> Result<Vec<SpotifySong>> {
        let mut statement = self.0.prepare(&format!("{SELECT_SONG} WHERE state = 'review' ORDER BY id"))?;
        let rows = statement.query_map([], read_song)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The clips found for a song, best first.
    pub fn clips_of(&self, song_id: i64) -> Result<Vec<FoundClip>> {
        let mut statement = self.0.prepare_cached(
            "SELECT video_id, title, channel, duration_ms, category_id, score FROM spotify_clips WHERE song_id = ?1 ORDER BY score DESC, video_id",
        )?;
        let rows = statement.query_map([song_id], |r| {
            let video = Video { title: r.get(1)?, channel: r.get(2)?, duration_ms: r.get(3)?, category_id: r.get(4)?, status: "ok" };
            Ok(FoundClip { video_id: r.get(0)?, video, score: r.get(5)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Saves what a search found together with its outcome, so it never has to be repeated.
    pub fn save_search(&mut self, song_id: i64, clips: &[FoundClip], chosen: Option<&str>) -> Result<()> {
        let tx = self.0.transaction()?;
        if tx.execute("UPDATE spotify_songs SET state = 'review', track_id = NULL WHERE id = ?1 AND state = 'search'", [song_id])? == 0 {
            return Ok(()); // Cancelled while YouTube was answering.
        }
        for clip in clips {
            save_clip(&tx, song_id, clip)?;
        }
        if let Some(clip) = clips.iter().find(|c| Some(c.video_id.as_str()) == chosen) {
            choose(&tx, song_id, clip)?;
        }
        Ok(tx.commit()?)
    }

    /// Uses a clip the user chose, saving it first if the search did not find it.
    pub fn choose_clip(&mut self, song_id: i64, clip: &FoundClip) -> Result<()> {
        let tx = self.0.transaction()?;
        save_clip(&tx, song_id, clip)?;
        choose(&tx, song_id, clip)?;
        Ok(tx.commit()?)
    }

    pub fn set_spotify_state(&self, song_id: i64, state: &str) -> Result<()> {
        self.0.execute("UPDATE spotify_songs SET state = ?2, video_id = NULL WHERE id = ?1", params![song_id, state])?;
        Ok(())
    }

    /// Adds the songs that are decided, and with `unsearched` also those YouTube was not searched for,
    /// which then have no clip. The rest stay for later.
    pub fn commit_spotify(&mut self, unsearched: bool) -> Result<()> {
        let tx = self.0.transaction()?;
        {
            // Newest first in the library, so insert backwards to keep the file's order.
            let mut chosen = tx.prepare(
                "SELECT s.id, s.title, s.artist, c.video_id, iif(c.video_id IS NULL, s.duration_ms, c.duration_ms), c.category_id, c.fetched_at
                 FROM spotify_songs s LEFT JOIN spotify_clips c ON c.song_id = s.id AND c.video_id = s.video_id
                 WHERE (s.state = 'add' AND c.video_id IS NOT NULL) OR (s.state = 'search' AND s.for_track IS NULL AND ?1) ORDER BY s.id DESC",
            )?;
            let mut rows = chosen.query([unsearched])?;
            while let Some(r) = rows.next()? {
                let video_id: Option<String> = r.get(3)?;
                let known: Option<i64> = tx.query_row("SELECT track_id FROM youtube_sources WHERE video_id = ?1", [&video_id], |r| r.get(0)).optional()?;
                let track = match known {
                    Some(track) => track,
                    None => {
                        tx.execute(
                            "INSERT INTO tracks (title, artist, duration_ms, added_at) VALUES (?1, ?2, ?3, ?4)",
                            params![r.get::<_, String>(1)?, r.get::<_, String>(2)?.replace(';', ", "), r.get::<_, Option<i64>>(4)?, now()],
                        )?;
                        let track = tx.last_insert_rowid();
                        if let Some(video_id) = video_id {
                            tx.execute(
                                "INSERT INTO youtube_sources (track_id, video_id, category_id, fetched_at, keeps_name) VALUES (?1, ?2, ?3, ?4, 1)",
                                params![track, video_id, r.get::<_, Option<i64>>(5)?, r.get::<_, i64>(6)?],
                            )?;
                        }
                        track
                    }
                };
                tx.execute("UPDATE spotify_songs SET track_id = ?2 WHERE id = ?1", params![r.get::<_, i64>(0)?, track])?;
            }
            if unsearched {
                tx.execute("UPDATE spotify_songs SET state = 'add' WHERE state = 'search' AND for_track IS NULL", [])?;
            }
            let mut linked = tx.prepare("SELECT title, artist, spotify_id, track_id FROM spotify_songs WHERE state IN ('add', 'duplicate') AND track_id IS NOT NULL")?;
            let mut rows = linked.query([])?;
            while let Some(r) = rows.next()? {
                for key in keys(&r.get::<_, String>(0)?, &r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?.as_deref()) {
                    tx.execute("INSERT OR REPLACE INTO spotify_links (key, track_id) VALUES (?1, ?2)", params![key, r.get::<_, i64>(3)?])?;
                }
            }
        }
        tx.execute("DELETE FROM spotify_songs WHERE state IN ('add', 'duplicate', 'skip')", [])?;
        Ok(tx.commit()?)
    }

    pub fn cancel_spotify(&self) -> Result<()> {
        self.0.execute("DELETE FROM spotify_songs", [])?;
        Ok(())
    }

    pub fn stale_clips(&self, before: i64, limit: usize) -> Result<Vec<String>> {
        let mut statement = self.0.prepare("SELECT DISTINCT video_id FROM spotify_clips WHERE fetched_at < ?1 LIMIT ?2")?;
        let rows = statement.query_map(params![before, limit as i64], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Stores fresh API data. A song whose chosen clip can no longer be played goes back to the user.
    pub fn refresh_clips(&mut self, asked: &[String], found: &HashMap<String, Video>, at: i64) -> Result<()> {
        let tx = self.0.transaction()?;
        for id in asked {
            if let Some(v) = found.get(id).filter(|v| v.status == "ok") {
                tx.execute(
                    "UPDATE spotify_clips SET title = ?2, channel = ?3, duration_ms = ?4, category_id = ?5, fetched_at = ?6 WHERE video_id = ?1",
                    params![id, v.title, v.channel, v.duration_ms, v.category_id, at],
                )?;
            } else {
                tx.execute("DELETE FROM spotify_clips WHERE video_id = ?1", [id])?;
                tx.execute("UPDATE spotify_songs SET state = 'review', video_id = NULL WHERE video_id = ?1 AND state = 'add'", [id])?;
            }
        }
        Ok(tx.commit()?)
    }
}

fn save_clip(tx: &Transaction, song_id: i64, clip: &FoundClip) -> Result<()> {
    let v = &clip.video;
    tx.execute(
        "INSERT OR REPLACE INTO spotify_clips (song_id, video_id, title, channel, duration_ms, category_id, score, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![song_id, clip.video_id, v.title, v.channel, v.duration_ms, v.category_id, clip.score, now()],
    )?;
    Ok(())
}

/// Marks a song to be added with this clip, or as a duplicate if the clip is already in the library.
/// A library song gets the clip at once and is done.
fn choose(tx: &Transaction, song_id: i64, FoundClip { video_id, video, .. }: &FoundClip) -> Result<()> {
    let waiting: Option<i64> = tx.query_row("SELECT for_track FROM spotify_songs WHERE id = ?1", [song_id], |r| r.get(0))?;
    if let Some(track) = waiting {
        return give_video(tx, track, video_id, video);
    }
    let known: Option<i64> = tx.query_row("SELECT track_id FROM youtube_sources WHERE video_id = ?1", [video_id], |r| r.get(0)).optional()?;
    tx.execute(
        "UPDATE spotify_songs SET video_id = ?2, track_id = ?3, state = CASE WHEN ?3 IS NULL THEN 'add' ELSE 'duplicate' END WHERE id = ?1",
        params![song_id, video_id, known],
    )?;
    Ok(())
}
