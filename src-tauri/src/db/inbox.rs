use super::{insert_video, now, Db, NewVideo};
use crate::{error::Result, youtube::api::Video};
use rusqlite::params;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Origin {
    Chrome,
    Playlist,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
    /// Whether YouTube files it under Music.
    pub music: bool,
    pub similar_to: Option<i64>,
}

/// What YouTube's answer means for a video that was waiting.
pub enum Checked {
    /// Removed, private or not allowed outside YouTube.
    Unplayable,
    Found { video: Video, music: bool, similar_to: Option<i64>, add: bool },
}

pub struct ToCheck {
    pub video_id: String,
    /// False for one that is only being refreshed.
    pub first_time: bool,
}

impl Db {
    /// Puts videos in the inbox, except those that are in it, in the library or were deleted. Returns how many are new.
    pub fn receive_videos(&mut self, video_ids: &[String], origin: Origin) -> Result<usize> {
        let origin = match origin {
            Origin::Chrome => "chrome",
            Origin::Playlist => "playlist",
        };
        let tx = self.0.transaction()?;
        let mut added = 0;
        for id in video_ids {
            added += tx.execute(
                "INSERT OR IGNORE INTO inbox_items (video_id, origin, received_at)
                 SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM youtube_sources WHERE video_id = ?1)
                                     AND NOT EXISTS (SELECT 1 FROM rejected_videos WHERE video_id = ?1)",
                params![id, origin, now()],
            )?;
        }
        tx.commit()?;
        Ok(added)
    }

    /// Checked items, newest first.
    pub fn inbox(&self) -> Result<Vec<InboxItem>> {
        let mut statement = self.0.prepare(
            "SELECT video_id, title, artist, duration_ms, state = 'music', similar_to FROM inbox_items WHERE state <> 'unchecked' ORDER BY id DESC",
        )?;
        let rows = statement.query_map([], |r| {
            Ok(InboxItem { video_id: r.get(0)?, title: r.get(1)?, artist: r.get(2)?, duration_ms: r.get(3)?, music: r.get(4)?, similar_to: r.get(5)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn inbox_waiting(&self) -> Result<i64> {
        Ok(self.0.query_row("SELECT count(*) FROM inbox_items WHERE state = 'unchecked'", [], |r| r.get(0))?)
    }

    /// Items never looked up, and those looked up before `stale`.
    pub fn inbox_to_check(&self, stale: i64, limit: usize) -> Result<Vec<ToCheck>> {
        let mut statement =
            self.0.prepare("SELECT video_id, state = 'unchecked' FROM inbox_items WHERE state = 'unchecked' OR fetched_at < ?1 ORDER BY id LIMIT ?2")?;
        let rows = statement.query_map(params![stale, limit as i64], |r| Ok(ToCheck { video_id: r.get(0)?, first_time: r.get(1)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn save_checked(&mut self, checked: &[(String, Checked)]) -> Result<()> {
        let tx = self.0.transaction()?;
        for (id, result) in checked {
            match result {
                Checked::Unplayable => {
                    tx.execute("DELETE FROM inbox_items WHERE video_id = ?1", [id])?;
                }
                Checked::Found { video: v, music, similar_to, add } => {
                    let waiting = tx.execute(
                        "UPDATE inbox_items SET title = ?2, artist = ?3, duration_ms = ?4, category_id = ?5, similar_to = ?6, state = ?7, fetched_at = ?8
                         WHERE video_id = ?1",
                        params![id, v.title, v.channel, v.duration_ms, v.category_id, similar_to, if *music { "music" } else { "other" }, now()],
                    )?;
                    if *add && waiting > 0 {
                        insert_video(&tx, &NewVideo { id, title: &v.title, artist: &v.channel, duration_ms: v.duration_ms, category_id: v.category_id, fetched_at: now() })?;
                    }
                }
            }
        }
        Ok(tx.commit()?)
    }

    /// Moves items into the library.
    pub fn keep_videos(&mut self, video_ids: &[String]) -> Result<()> {
        let tx = self.0.transaction()?;
        // The inbox shows the newest first, as the library does.
        for id in video_ids.iter().rev() {
            let item = tx.query_row(
                "SELECT title, artist, duration_ms, category_id, fetched_at FROM inbox_items WHERE video_id = ?1 AND state <> 'unchecked'",
                [id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            );
            match item {
                Ok((title, artist, duration_ms, category_id, fetched_at)) => {
                    insert_video(&tx, &NewVideo { id, title: &title, artist: &artist, duration_ms, category_id, fetched_at })?;
                }
                Err(rusqlite::Error::QueryReturnedNoRows) => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(tx.commit()?)
    }

    pub fn reject_videos(&mut self, video_ids: &[String]) -> Result<()> {
        let tx = self.0.transaction()?;
        for id in video_ids {
            tx.execute("DELETE FROM inbox_items WHERE video_id = ?1", [id])?;
            tx.execute("INSERT OR REPLACE INTO rejected_videos VALUES (?1, ?2)", params![id, now()])?;
        }
        Ok(tx.commit()?)
    }
}
