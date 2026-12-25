//! Every SQL statement in the app.

pub mod inbox;
pub mod spotify;

use crate::{
    error::{Error, Result},
    player::Player,
    queue::{Entry, Queue, Repeat},
    youtube::api::Video,
};
use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension, Transaction};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const MIGRATIONS: [&str; 5] = [
    include_str!("../migrations/001_library.sql"),
    include_str!("../migrations/002_playlists_files_themes.sql"),
    include_str!("../migrations/003_spotify.sql"),
    include_str!("../migrations/004_inbox.sql"),
    include_str!("../migrations/005_missing_clips.sql"),
];

pub struct Db(Connection);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
    /// Absent for a file on this computer and for a song without a clip.
    pub video_id: Option<String>,
    /// `no_clip` for a Spotify song that was added without searching YouTube.
    pub status: String,
}

impl Track {
    /// YouTube may only play while its player is on screen.
    pub fn can_play(&self, on_screen: bool) -> bool {
        self.status != "no_clip" && (on_screen || self.video_id.is_none())
    }
}

#[derive(Debug, Clone)]
pub struct LocalSong {
    pub path: PathBuf,
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub track_ids: Vec<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Theme {
    pub id: i64,
    pub name: String,
    pub design: serde_json::Value,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub id: i64,
    pub complete: bool,
    pub add: i64,
    pub duplicate: i64,
    pub unavailable: i64,
}

pub struct ImportCursor {
    pub playlist: String,
    pub token: Option<String>,
    pub complete: bool,
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        Self::prepare(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self::prepare(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn prepare(mut db: Connection) -> Result<Self> {
        db.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -1024;")?;
        let version: usize = db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? as usize;
        if version > MIGRATIONS.len() {
            return Err(Error::Internal("the library was made by a newer version of the app".into()));
        }
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = db.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", i as i64 + 1)?;
            tx.commit()?;
        }
        Ok(Self(db))
    }

    /// Refuses a file that is not a whole library this version of the app can read. Does not change it.
    pub fn check(path: &Path) -> Result<()> {
        let sound = || -> rusqlite::Result<bool> {
            let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
            let state: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
            db.query_row("SELECT count(*) FROM tracks", [], |r| r.get::<_, i64>(0))?;
            Ok(state == "ok" && (1..=MIGRATIONS.len() as i64).contains(&version))
        };
        if sound().unwrap_or(false) { Ok(()) } else { Err(Error::BadBackup) }
    }

    /// Writes a copy to a file that does not exist yet.
    pub fn copy_to(&self, path: &Path) -> Result<()> {
        self.0.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
        Ok(())
    }

    /// Replaces everything here with what is in `other`.
    pub fn fill_from(&mut self, other: &Db) -> Result<()> {
        Ok(Backup::new(&other.0, &mut self.0)?.run_to_completion(1000, std::time::Duration::ZERO, None)?)
    }

    /// The time now where the user is, in SQLite's `strftime` format.
    pub fn local_time(&self, format: &str) -> Result<String> {
        Ok(self.0.query_row("SELECT strftime(?1, 'now', 'localtime')", [format], |r| r.get(0))?)
    }

    pub fn tracks(&self) -> Result<Vec<Track>> {
        let mut statement = self.0.prepare(&format!("{SELECT_TRACK} ORDER BY t.id DESC"))?;
        let rows = statement.query_map([], read_track)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn track(&self, id: i64) -> Result<Option<Track>> {
        Ok(self.0.prepare_cached(&format!("{SELECT_TRACK} WHERE t.id = ?1"))?.query_row([id], read_track).optional()?)
    }

    /// Songs that can play now. YouTube needs its player on screen.
    pub fn playable(&self, on_screen: bool) -> Result<HashSet<i64>> {
        let mut statement = self.0.prepare(
            "SELECT track_id FROM local_files WHERE status = 'ok'
             UNION ALL SELECT track_id FROM youtube_sources WHERE status = 'ok' AND ?1",
        )?;
        let rows = statement.query_map([on_screen], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn local_path(&self, track_id: i64) -> Result<Option<PathBuf>> {
        let path: Option<String> =
            self.0.query_row("SELECT path FROM local_files WHERE track_id = ?1", [track_id], |r| r.get(0)).optional()?;
        Ok(path.map(PathBuf::from))
    }

    pub fn has_local_path(&self, path: &Path) -> Result<bool> {
        Ok(self.0.query_row("SELECT EXISTS (SELECT 1 FROM local_files WHERE path = ?1)", [path.to_string_lossy()], |r| r.get(0))?)
    }

    pub fn add_local_songs(&mut self, songs: &[LocalSong]) -> Result<()> {
        let tx = self.0.transaction()?;
        // Newest first in the library, so insert backwards to keep the order of the files.
        for song in songs.iter().rev() {
            tx.execute(
                "INSERT INTO tracks (title, artist, duration_ms, added_at) VALUES (?1, ?2, ?3, ?4)",
                params![song.title, song.artist, song.duration_ms, now()],
            )?;
            tx.execute(
                "INSERT INTO local_files (track_id, path) VALUES (?1, ?2)",
                params![tx.last_insert_rowid(), song.path.to_string_lossy()],
            )?;
        }
        Ok(tx.commit()?)
    }

    pub fn video_id(&self, track_id: i64) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row("SELECT video_id FROM youtube_sources WHERE track_id = ?1", [track_id], |r| r.get(0))
            .optional()?)
    }

    pub fn video_ids(&self) -> Result<HashSet<String>> {
        let mut statement = self.0.prepare("SELECT video_id FROM youtube_sources")?;
        let rows = statement.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Whether the song came from Spotify and is not named after its clip.
    pub fn keeps_name(&self, track_id: i64) -> Result<bool> {
        Ok(self.0.query_row("SELECT keeps_name FROM youtube_sources WHERE track_id = ?1", [track_id], |r| r.get(0)).optional()?.unwrap_or(true))
    }

    /// Gives a song a clip, or another one. The old one is never offered as a new song again.
    pub fn replace_video(&mut self, track_id: i64, video_id: &str, video: &Video) -> Result<()> {
        let tx = self.0.transaction()?;
        give_video(&tx, track_id, video_id, video)?;
        Ok(tx.commit()?)
    }

    pub fn set_status(&self, track_id: i64, status: &str) -> Result<()> {
        for table in ["youtube_sources", "local_files"] {
            self.0.execute(&format!("UPDATE {table} SET status = ?2 WHERE track_id = ?1"), params![track_id, status])?;
        }
        Ok(())
    }

    pub fn delete_tracks(&mut self, track_ids: &[i64]) -> Result<()> {
        let tx = self.0.transaction()?;
        for id in track_ids {
            // A Spotify song that was matched to it has to be found again.
            tx.execute("UPDATE spotify_songs SET state = 'search', video_id = NULL WHERE track_id = ?1", [id])?;
            // Nor may the Inbox bring it back.
            tx.execute("INSERT OR REPLACE INTO rejected_videos SELECT video_id, ?2 FROM youtube_sources WHERE track_id = ?1", params![id, now()])?;
            tx.execute("DELETE FROM tracks WHERE id = ?1", [id])?;
        }
        Ok(tx.commit()?)
    }

    pub fn stale_videos(&self, before: i64, limit: usize) -> Result<Vec<String>> {
        let mut statement = self
            .0
            .prepare("SELECT video_id FROM youtube_sources WHERE fetched_at < ?1 ORDER BY fetched_at LIMIT ?2")?;
        let rows = statement.query_map(params![before, limit as i64], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Stores fresh API data. Asked-for videos missing from `found` were removed from YouTube.
    pub fn refresh_videos(&mut self, asked: &[String], found: &HashMap<String, Video>, at: i64) -> Result<()> {
        let tx = self.0.transaction()?;
        for id in asked {
            let status = found.get(id).map_or("removed", |v| v.status);
            let category = found.get(id).and_then(|v| v.category_id);
            tx.execute(
                "UPDATE youtube_sources SET status = ?2, category_id = ?3, fetched_at = ?4 WHERE video_id = ?1",
                params![id, status, category, at],
            )?;
            if let Some(v) = found.get(id) {
                name_after_video(&tx, id, v)?;
            }
        }
        Ok(tx.commit()?)
    }

    pub fn create_import(&self, playlist: &str) -> Result<i64> {
        self.0.execute("INSERT INTO imports (playlist_id, created_at) VALUES (?1, ?2)", params![playlist, now()])?;
        Ok(self.0.last_insert_rowid())
    }

    pub fn import_cursor(&self, id: i64) -> Result<ImportCursor> {
        let found = self
            .0
            .query_row("SELECT playlist_id, page_token, complete FROM imports WHERE id = ?1", [id], |r| {
                Ok(ImportCursor { playlist: r.get(0)?, token: r.get(1)?, complete: r.get(2)? })
            })
            .optional()?;
        found.ok_or(Error::NotFound)
    }

    /// The videos this import has not read yet, each once and in order.
    pub fn not_in_import(&self, id: i64, video_ids: Vec<String>) -> Result<Vec<String>> {
        let mut read = self.0.prepare("SELECT 1 FROM import_items WHERE import_id = ?1 AND video_id = ?2")?;
        let mut fresh: Vec<String> = vec![];
        for video_id in video_ids {
            if !fresh.contains(&video_id) && !read.exists(params![id, video_id])? {
                fresh.push(video_id);
            }
        }
        Ok(fresh)
    }

    /// Saves one page together with where to continue, so an interrupted import never repeats it.
    pub fn add_import_page(&mut self, id: i64, ids: &[String], found: &HashMap<String, Video>, next: Option<&str>) -> Result<()> {
        let tx = self.0.transaction()?;
        for video_id in ids {
            let known: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM youtube_sources WHERE video_id = ?1)
                     OR EXISTS (SELECT 1 FROM import_items WHERE import_id = ?2 AND video_id = ?1)",
                params![video_id, id],
                |r| r.get(0),
            )?;
            let video = found.get(video_id);
            let decision = match video {
                _ if known => "duplicate",
                Some(v) if v.status == "ok" => "add",
                _ => "unavailable",
            };
            tx.execute(
                "INSERT INTO import_items (import_id, video_id, title, artist, duration_ms, category_id, decision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    id,
                    video_id,
                    video.map_or("", |v| &v.title),
                    video.map_or("", |v| &v.channel),
                    video.and_then(|v| v.duration_ms),
                    video.and_then(|v| v.category_id),
                    decision
                ],
            )?;
        }
        tx.execute("UPDATE imports SET page_token = ?2, complete = ?3 WHERE id = ?1", params![id, next, next.is_none()])?;
        Ok(tx.commit()?)
    }

    pub fn import_summary(&self, id: i64) -> Result<ImportSummary> {
        let all = self.import_summaries()?;
        all.into_iter().find(|s| s.id == id).ok_or(Error::NotFound)
    }

    pub fn import_summaries(&self) -> Result<Vec<ImportSummary>> {
        let mut statement = self.0.prepare(
            "SELECT i.id, i.complete, count(*) FILTER (WHERE x.decision = 'add'),
                    count(*) FILTER (WHERE x.decision = 'duplicate'),
                    count(*) FILTER (WHERE x.decision = 'unavailable')
             FROM imports i LEFT JOIN import_items x ON x.import_id = i.id GROUP BY i.id ORDER BY i.id",
        )?;
        let rows = statement.query_map([], |r| {
            Ok(ImportSummary { id: r.get(0)?, complete: r.get(1)?, add: r.get(2)?, duplicate: r.get(3)?, unavailable: r.get(4)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn commit_import(&mut self, id: i64) -> Result<()> {
        let tx = self.0.transaction()?;
        let created: i64 = tx.query_row("SELECT created_at FROM imports WHERE id = ?1", [id], |r| r.get(0))?;
        {
            // Another import may have added the same video since this one was read.
            // Newest first in the library, so insert backwards to keep the playlist's order.
            let mut items = tx.prepare(
                "SELECT video_id, title, artist, duration_ms, category_id FROM import_items
                 WHERE import_id = ?1 AND decision = 'add'
                   AND video_id NOT IN (SELECT video_id FROM youtube_sources) ORDER BY id DESC",
            )?;
            let mut rows = items.query([id])?;
            while let Some(r) = rows.next()? {
                let (id, title, artist): (String, String, String) = (r.get(0)?, r.get(1)?, r.get(2)?);
                insert_video(&tx, &NewVideo { id: &id, title: &title, artist: &artist, duration_ms: r.get(3)?, category_id: r.get(4)?, fetched_at: created })?;
            }
        }
        tx.execute("DELETE FROM imports WHERE id = ?1", [id])?;
        Ok(tx.commit()?)
    }

    pub fn delete_import(&self, id: i64) -> Result<()> {
        self.0.execute("DELETE FROM imports WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn delete_imports_before(&self, before: i64) -> Result<()> {
        self.0.execute("DELETE FROM imports WHERE created_at < ?1", [before])?;
        Ok(())
    }

    pub fn load_player(&self) -> Result<Player> {
        let mut statement = self.0.prepare("SELECT id, track_id, natural_order FROM queue_entries ORDER BY position")?;
        let entries = statement
            .query_map([], |r| Ok(Entry { id: r.get(0)?, track_id: r.get(1)?, natural: r.get(2)? }))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(self.0.query_row("SELECT current_id, position_ms, volume, shuffle, repeat_mode FROM player_state", [], |r| {
            let repeat = match r.get::<_, String>(4)?.as_str() {
                "all" => Repeat::All,
                "one" => Repeat::One,
                _ => Repeat::Off,
            };
            Ok(Player {
                queue: Queue { entries, current: r.get(0)?, shuffle: r.get(3)?, repeat },
                position_ms: r.get(1)?,
                volume: r.get(2)?,
                ..Player::default()
            })
        })?)
    }

    pub fn save_player(&self, player: &Player) -> Result<()> {
        let repeat = match player.queue.repeat {
            Repeat::Off => "off",
            Repeat::All => "all",
            Repeat::One => "one",
        };
        self.0.execute(
            "UPDATE player_state SET current_id = ?1, position_ms = ?2, volume = ?3, shuffle = ?4, repeat_mode = ?5",
            params![player.queue.current, player.position_ms, player.volume, player.queue.shuffle, repeat],
        )?;
        Ok(())
    }

    pub fn save_queue(&mut self, player: &Player) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM queue_entries", [])?;
        {
            let mut insert = tx.prepare("INSERT INTO queue_entries (id, track_id, position, natural_order) VALUES (?1, ?2, ?3, ?4)")?;
            for (i, e) in player.queue.entries.iter().enumerate() {
                insert.execute(params![e.id, e.track_id, i as i64, e.natural])?;
            }
        }
        tx.commit()?;
        self.save_player(player)
    }

    pub fn playlists(&self) -> Result<Vec<Playlist>> {
        let mut entries = self.0.prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")?;
        let mut statement = self.0.prepare("SELECT id, name FROM playlists ORDER BY position")?;
        let rows = statement.query_map([], |r| {
            let id: i64 = r.get(0)?;
            let track_ids = entries.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            Ok(Playlist { id, name: r.get(1)?, track_ids })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn create_playlist(&self, name: &str) -> Result<i64> {
        self.0.execute("INSERT INTO playlists (name, position) SELECT ?1, coalesce(max(position), 0) + 1 FROM playlists", [name])?;
        Ok(self.0.last_insert_rowid())
    }

    pub fn rename_playlist(&self, id: i64, name: &str) -> Result<()> {
        self.0.execute("UPDATE playlists SET name = ?2 WHERE id = ?1", params![id, name])?;
        Ok(())
    }

    pub fn delete_playlist(&self, id: i64) -> Result<()> {
        self.0.execute("DELETE FROM playlists WHERE id = ?1", [id])?;
        Ok(())
    }

    /// A song is in a playlist once; adding it again changes nothing.
    pub fn add_to_playlist(&self, id: i64, track_id: i64) -> Result<()> {
        self.0.execute(
            "INSERT OR IGNORE INTO playlist_entries (playlist_id, track_id, position)
             SELECT ?1, ?2, coalesce(max(position), 0) + 1 FROM playlist_entries WHERE playlist_id = ?1",
            [id, track_id],
        )?;
        Ok(())
    }

    pub fn remove_from_playlist(&self, id: i64, track_id: i64) -> Result<()> {
        self.0.execute("DELETE FROM playlist_entries WHERE playlist_id = ?1 AND track_id = ?2", [id, track_id])?;
        Ok(())
    }

    pub fn move_playlist(&mut self, id: i64, to: usize) -> Result<()> {
        let tx = self.0.transaction()?;
        let order = moved(ids(&tx, "SELECT id FROM playlists ORDER BY position", [])?, id, to);
        for (position, id) in order.iter().enumerate() {
            tx.execute("UPDATE playlists SET position = ?2 WHERE id = ?1", params![id, position as i64])?;
        }
        Ok(tx.commit()?)
    }

    pub fn move_in_playlist(&mut self, id: i64, track_id: i64, to: usize) -> Result<()> {
        let tx = self.0.transaction()?;
        let order = moved(ids(&tx, "SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position", [id])?, track_id, to);
        for (position, track_id) in order.iter().enumerate() {
            tx.execute(
                "UPDATE playlist_entries SET position = ?3 WHERE playlist_id = ?1 AND track_id = ?2",
                params![id, track_id, position as i64],
            )?;
        }
        Ok(tx.commit()?)
    }

    pub fn themes(&self) -> Result<Vec<Theme>> {
        let mut statement = self.0.prepare("SELECT id, name, design FROM themes ORDER BY id")?;
        let rows = statement.query_map([], |r| {
            let design: String = r.get(2)?;
            Ok(Theme { id: r.get(0)?, name: r.get(1)?, design: serde_json::from_str(&design).unwrap_or_default() })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Adds a theme, or replaces the one with this id. Returns its id.
    pub fn save_theme(&self, id: Option<i64>, name: &str, design: &serde_json::Value) -> Result<i64> {
        self.0.execute(
            "INSERT INTO themes (id, name, design) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, design = excluded.design",
            params![id, name, design.to_string()],
        )?;
        Ok(id.unwrap_or_else(|| self.0.last_insert_rowid()))
    }

    pub fn delete_theme(&self, id: i64) -> Result<()> {
        self.0.execute("DELETE FROM themes WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self.0.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO settings VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }
}

const SELECT_TRACK: &str = "SELECT t.id, t.title, t.artist, t.duration_ms, y.video_id, coalesce(y.status, f.status, 'no_clip')
     FROM tracks t LEFT JOIN youtube_sources y ON y.track_id = t.id LEFT JOIN local_files f ON f.track_id = t.id";

fn read_track(r: &rusqlite::Row) -> rusqlite::Result<Track> {
    Ok(Track { id: r.get(0)?, title: r.get(1)?, artist: r.get(2)?, duration_ms: r.get(3)?, video_id: r.get(4)?, status: r.get(5)? })
}

struct NewVideo<'a> {
    id: &'a str,
    title: &'a str,
    artist: &'a str,
    duration_ms: Option<i64>,
    category_id: Option<i64>,
    fetched_at: i64,
}

fn give_video(tx: &Transaction, track_id: i64, video_id: &str, video: &Video) -> Result<()> {
    let owner: Option<i64> = tx.query_row("SELECT track_id FROM youtube_sources WHERE video_id = ?1", [video_id], |r| r.get(0)).optional()?;
    if owner.is_some_and(|other| other != track_id) {
        return Err(Error::InLibrary);
    }
    tx.execute("INSERT OR REPLACE INTO rejected_videos SELECT video_id, ?2 FROM youtube_sources WHERE track_id = ?1", params![track_id, now()])?;
    let changed = tx.execute(
        "UPDATE youtube_sources SET video_id = ?2, status = 'ok', category_id = ?3, fetched_at = ?4 WHERE track_id = ?1",
        params![track_id, video_id, video.category_id, now()],
    )?;
    if changed == 0 {
        // A song without a clip came from Spotify, so it keeps its name.
        let added = tx.execute(
            "INSERT INTO youtube_sources (track_id, video_id, category_id, fetched_at, keeps_name)
             SELECT id, ?2, ?3, ?4, 1 FROM tracks WHERE id = ?1 AND id NOT IN (SELECT track_id FROM local_files)",
            params![track_id, video_id, video.category_id, now()],
        )?;
        if added == 0 {
            return Err(Error::NotFound);
        }
    }
    for table in ["rejected_videos", "inbox_items"] {
        tx.execute(&format!("DELETE FROM {table} WHERE video_id = ?1"), [video_id])?;
    }
    // It no longer has to be looked for.
    tx.execute("DELETE FROM spotify_songs WHERE for_track = ?1", [track_id])?;
    name_after_video(tx, video_id, video)
}

/// Songs from Spotify keep their own name.
fn name_after_video(tx: &Transaction, video_id: &str, v: &Video) -> Result<()> {
    tx.execute(
        "UPDATE tracks SET title = iif(y.keeps_name, title, ?2), artist = iif(y.keeps_name, artist, ?3), duration_ms = ?4
         FROM youtube_sources y WHERE y.video_id = ?1 AND tracks.id = y.track_id",
        params![video_id, v.title, v.channel, v.duration_ms],
    )?;
    Ok(())
}

fn insert_video(tx: &Transaction, v: &NewVideo) -> Result<()> {
    tx.execute("INSERT INTO tracks (title, artist, duration_ms, added_at) VALUES (?1, ?2, ?3, ?4)", params![v.title, v.artist, v.duration_ms, now()])?;
    tx.execute(
        "INSERT INTO youtube_sources (track_id, video_id, category_id, fetched_at) VALUES (?1, ?2, ?3, ?4)",
        params![tx.last_insert_rowid(), v.id, v.category_id, v.fetched_at],
    )?;
    Ok(())
}

fn ids(db: &Connection, sql: &str, params: impl rusqlite::Params) -> Result<Vec<i64>> {
    let mut statement = db.prepare(sql)?;
    let rows = statement.query_map(params, |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Puts `id` at index `to`, counted after it has been taken out.
fn moved(mut order: Vec<i64>, id: i64, to: usize) -> Vec<i64> {
    if let Some(from) = order.iter().position(|&other| other == id) {
        order.remove(from);
        order.insert(to.min(order.len()), id);
    }
    order
}

#[cfg(test)]
impl Db {
    pub fn add_test_video(&mut self, name: &str) {
        let ids = [format!("{name:_<11}")];
        let video = Video { title: name.into(), channel: "ch".into(), duration_ms: Some(1000), category_id: Some(10), status: "ok" };
        let id = self.create_import("PL").unwrap();
        self.add_import_page(id, &ids, &HashMap::from([(ids[0].clone(), video)]), None).unwrap();
        self.commit_import(id).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(name: &str) -> LocalSong {
        LocalSong { path: PathBuf::from(name), title: name.into(), artist: String::new(), duration_ms: Some(1000) }
    }

    #[test]
    fn local_files_play_without_a_window_and_videos_do_not() {
        let mut db = Db::in_memory();
        db.add_test_video("a");
        db.add_local_songs(&[local("one.mp3"), local("two.mp3")]).unwrap();
        let tracks = db.tracks().unwrap();
        assert_eq!(tracks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["one.mp3", "two.mp3", "a"]);
        assert_eq!(db.playable(true).unwrap().len(), 3);
        db.set_status(tracks[0].id, "missing").unwrap();
        assert_eq!(db.playable(false).unwrap(), HashSet::from([tracks[1].id]));
        assert!(db.has_local_path(Path::new("one.mp3")).unwrap());
        assert!(db.add_local_songs(&[local("one.mp3")]).is_err());
    }

    #[test]
    fn playlists_keep_their_order_and_hold_a_song_once() {
        let mut db = Db::in_memory();
        db.add_local_songs(&[local("a"), local("b"), local("c")]).unwrap();
        let songs: Vec<i64> = db.tracks().unwrap().iter().map(|t| t.id).collect();
        let list = db.create_playlist("เช้า").unwrap();
        for &song in songs.iter().chain(&songs[..1]) {
            db.add_to_playlist(list, song).unwrap();
        }
        assert_eq!(db.playlists().unwrap()[0].track_ids, songs);
        db.move_in_playlist(list, songs[0], 2).unwrap();
        assert_eq!(db.playlists().unwrap()[0].track_ids, [songs[1], songs[2], songs[0]]);
        db.delete_tracks(&[songs[2]]).unwrap();
        assert_eq!(db.playlists().unwrap()[0].track_ids, [songs[1], songs[0]]);
        db.remove_from_playlist(list, songs[1]).unwrap();

        let second = db.create_playlist("เย็น").unwrap();
        db.move_playlist(second, 0).unwrap();
        db.rename_playlist(second, "ค่ำ").unwrap();
        let names: Vec<_> = db.playlists().unwrap().into_iter().map(|p| p.name).collect();
        assert_eq!(names, ["ค่ำ", "เช้า"]);
        db.delete_playlist(list).unwrap();
        assert_eq!(db.playlists().unwrap().len(), 1);
        assert_eq!(db.tracks().unwrap().len(), 2);
    }

    #[test]
    fn themes_are_added_replaced_and_deleted() {
        let db = Db::in_memory();
        let id = db.save_theme(None, "ฟ้า", &serde_json::json!({ "bg": "#ffffff" })).unwrap();
        db.save_theme(Some(id), "ฟ้าอ่อน", &serde_json::json!({ "bg": "#eeeeee" })).unwrap();
        let themes = db.themes().unwrap();
        assert_eq!((themes.len(), themes[0].name.as_str()), (1, "ฟ้าอ่อน"));
        assert_eq!(themes[0].design["bg"], "#eeeeee");
        db.delete_theme(id).unwrap();
        assert!(db.themes().unwrap().is_empty());
    }

    #[test]
    fn a_library_from_the_first_version_keeps_its_songs_and_mode() {
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(MIGRATIONS[0]).unwrap();
        old.execute_batch(
            "PRAGMA user_version = 1; INSERT INTO settings VALUES ('theme', 'light');
             INSERT INTO tracks VALUES (1, 'a', '', NULL, 0);
             INSERT INTO youtube_sources (track_id, video_id, fetched_at) VALUES (1, 'aaaaaaaaaaa', 0);",
        )
        .unwrap();
        let db = Db::prepare(old).unwrap();
        assert_eq!(db.tracks().unwrap().len(), 1);
        assert_eq!(db.setting("theme").unwrap().unwrap(), r#"{"base":"morning"}"#);
    }

    fn ids(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| format!("{n:_<11}")).collect()
    }
    fn found(ids: &[String], status: &'static str) -> HashMap<String, Video> {
        ids.iter()
            .map(|id| {
                (id.clone(), Video { title: format!("song {id}"), channel: "ch".into(), duration_ms: Some(1000), category_id: Some(10), status })
            })
            .collect()
    }
    fn import(db: &mut Db, names: &[&str]) -> ImportSummary {
        let all = ids(names);
        let id = db.create_import("PL").unwrap();
        db.add_import_page(id, &all, &found(&all, "ok"), None).unwrap();
        let summary = db.import_summary(id).unwrap();
        db.commit_import(id).unwrap();
        summary
    }

    #[test]
    fn the_same_video_is_never_added_twice() {
        let mut db = Db::in_memory();
        let first = import(&mut db, &["a", "b", "a"]);
        assert_eq!((first.add, first.duplicate), (2, 1));
        let second = import(&mut db, &["b", "c"]);
        assert_eq!((second.add, second.duplicate), (1, 1));
        let titles: Vec<_> = db.tracks().unwrap().into_iter().filter_map(|t| t.video_id).collect();
        assert_eq!(titles, ids(&["c", "a", "b"]));
    }

    #[test]
    fn two_open_imports_of_the_same_video_save_it_once() {
        let mut db = Db::in_memory();
        let all = ids(&["a"]);
        let open: Vec<_> = (0..2)
            .map(|_| {
                let id = db.create_import("PL").unwrap();
                db.add_import_page(id, &all, &found(&all, "ok"), None).unwrap();
                id
            })
            .collect();
        for id in open {
            db.commit_import(id).unwrap();
        }
        assert_eq!(db.tracks().unwrap().len(), 1);
        assert!(db.import_summaries().unwrap().is_empty());
    }

    #[test]
    fn unavailable_videos_are_counted_and_left_out() {
        let mut db = Db::in_memory();
        let all = ids(&["a", "gone"]);
        let id = db.create_import("PL").unwrap();
        db.add_import_page(id, &all, &found(&all[..1], "embed_blocked"), None).unwrap();
        assert_eq!(db.import_summary(id).unwrap().unavailable, 2);
        db.commit_import(id).unwrap();
        assert!(db.tracks().unwrap().is_empty());
    }

    #[test]
    fn refresh_updates_titles_and_marks_removed_videos() {
        let mut db = Db::in_memory();
        import(&mut db, &["a", "b"]);
        let stale = db.stale_videos(now() + 1, 50).unwrap();
        assert_eq!(stale.len(), 2);
        let mut fresh = found(&ids(&["a"]), "ok");
        fresh.values_mut().for_each(|v| v.title = "renamed".into());
        db.refresh_videos(&stale, &fresh, now() + 5).unwrap();
        assert!(db.stale_videos(now() + 1, 50).unwrap().is_empty());
        let tracks = db.tracks().unwrap();
        assert_eq!((tracks[0].title.as_str(), tracks[0].status.as_str()), ("renamed", "ok"));
        assert_eq!(tracks[1].status, "removed");
    }

    #[test]
    fn the_queue_survives_a_restart() {
        let mut db = Db::in_memory();
        import(&mut db, &["a", "b", "c"]);
        let tracks: Vec<i64> = db.tracks().unwrap().iter().map(|t| t.id).collect();
        let mut player = Player { position_ms: 42_000, volume: 30, ..Player::default() };
        player.queue.shuffle = true;
        player.queue.repeat = Repeat::All;
        player.queue.replace(&tracks, 1, &mut |_| 0);
        db.save_queue(&player).unwrap();
        let loaded = db.load_player().unwrap();
        assert_eq!(loaded.queue.entries, player.queue.entries);
        assert_eq!(loaded.queue.current_track(), Some(tracks[1]));
        assert_eq!((loaded.position_ms, loaded.volume, loaded.queue.repeat), (42_000, 30, Repeat::All));
    }
}
