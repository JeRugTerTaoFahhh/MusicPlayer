//! Reads the CSV files that playlist exporters make from Spotify.

use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

const MAX_BYTES: u64 = 32 * 1024 * 1024;

/// Which column holds what. Only the title is required.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Columns {
    pub title: Option<usize>,
    pub artist: Option<usize>,
    pub duration: Option<usize>,
    pub id: Option<usize>,
}

pub struct Sheet {
    pub name: String,
    headers: Vec<String>,
    rows: Vec<Vec<String>>,
}

/// What the user needs to see to choose the columns.
#[derive(Debug, Serialize)]
pub struct Preview {
    name: String,
    count: usize,
    columns: Vec<Column>,
    guess: Columns,
}
#[derive(Debug, Serialize)]
struct Column {
    name: String,
    example: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
    pub spotify_id: Option<String>,
}

impl Sheet {
    pub fn open(path: &Path) -> Result<Self> {
        if fs::metadata(path)?.len() > MAX_BYTES {
            return Err(Error::BadCsv);
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy().into();
        Self::parse(name, &fs::read(path)?)
    }

    pub fn parse(name: String, bytes: &[u8]) -> Result<Self> {
        let text = std::str::from_utf8(bytes).map_err(|_| Error::BadCsv)?;
        let text = text.trim_start_matches('\u{FEFF}');
        let first_line = text.lines().next().unwrap_or_default();
        let delimiter = [b',', b';', b'\t'].into_iter().max_by_key(|d| (first_line.bytes().filter(|b| b == d).count(), *d == b',')).unwrap();
        let mut reader = csv::ReaderBuilder::new().delimiter(delimiter).flexible(true).trim(csv::Trim::All).from_reader(text.as_bytes());
        let headers: Vec<String> = reader.headers().map_err(|_| Error::BadCsv)?.iter().map(str::to_owned).collect();
        let rows = reader
            .records()
            .map(|r| r.map(|r| r.iter().map(str::to_owned).collect::<Vec<_>>()))
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| Error::BadCsv)?;
        if rows.is_empty() {
            return Err(Error::BadCsv);
        }
        Ok(Self { name, headers, rows })
    }

    pub fn preview(&self) -> Preview {
        let example = |i: usize| self.rows.iter().take(50).filter_map(|r| r.get(i)).find(|v| !v.is_empty()).cloned().unwrap_or_default();
        let columns = self.headers.iter().enumerate().map(|(i, name)| Column { name: name.clone(), example: example(i) }).collect();
        Preview { name: self.name.clone(), count: self.rows.len(), columns, guess: self.guess() }
    }

    /// Recognises the headers of Exportify, TuneMyMusic, Soundiiz and similar tools.
    fn guess(&self) -> Columns {
        let headers: Vec<String> =
            self.headers.iter().map(|h| h.to_lowercase().chars().filter(|c| c.is_alphanumeric() || !c.is_ascii()).collect()).collect();
        let find = |names: &[&str]| names.iter().find_map(|n| headers.iter().position(|h| h == n));
        Columns {
            title: find(&["trackname", "tracktitle", "songname", "songtitle", "title", "track", "song", "name", "ชื่อเพลง", "เพลง"]),
            artist: find(&["artistnames", "artistname", "trackartists", "trackartist", "artists", "artist", "ศิลปิน"]),
            duration: find(&["trackdurationms", "durationms", "trackduration", "duration", "length", "time", "ความยาว"]),
            id: find(&["trackuri", "spotifyuri", "spotifytrackid", "spotifyid", "trackid", "trackurl", "spotifyurl", "uri", "url", "id"]),
        }
    }

    /// The songs in the file. Rows without a title are left out.
    pub fn songs(&self, columns: &Columns) -> Vec<Row> {
        let cell = |row: &Vec<String>, column: Option<usize>| column.and_then(|c| row.get(c)).cloned().unwrap_or_default();
        self.rows
            .iter()
            .map(|row| Row {
                title: cell(row, columns.title),
                artist: cell(row, columns.artist),
                duration_ms: duration_ms(&cell(row, columns.duration)),
                spotify_id: spotify_id(&cell(row, columns.id)),
            })
            .filter(|song| !song.title.is_empty())
            .collect()
    }
}

/// Reads `3:45`, `1:02:03`, milliseconds or seconds.
fn duration_ms(text: &str) -> Option<i64> {
    let seconds = if text.contains(':') {
        text.split(':').try_fold(0.0, |total, part| Some(total * 60.0 + part.trim().parse::<f64>().ok()?))?
    } else {
        let number = text.parse::<f64>().ok()?;
        // No song is this many seconds or this few milliseconds long.
        if number >= 10_000.0 { number / 1000.0 } else { number }
    };
    (seconds.is_finite() && seconds > 0.0).then_some((seconds * 1000.0).round() as i64)
}

/// Reads `spotify:track:ID`, a link to the track, or the bare ID.
fn spotify_id(text: &str) -> Option<String> {
    let id = text.rsplit([':', '/']).next()?.split('?').next()?;
    (id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric())).then(|| id.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(text: &str) -> Sheet {
        Sheet::parse("a.csv".into(), text.as_bytes()).unwrap()
    }

    #[test]
    fn reads_exportify() {
        let sheet = sheet("\u{FEFF}\"Track URI\",\"Track Name\",\"Album Name\",\"Artist Name(s)\",\"Duration (ms)\"\n\
            \"spotify:track:3AJwUDP919kvQ9QcozQPxg\",\"Yellow, \"\"live\"\"\",\"Parachutes\",\"Coldplay;Someone\",\"266773\"\n\
            \"spotify:local:::x:1\",\"\",\"\",\"\",\"\"\n");
        let guess = sheet.guess();
        assert_eq!(guess, Columns { title: Some(1), artist: Some(3), duration: Some(4), id: Some(0) });
        assert_eq!(sheet.songs(&guess), [Row { title: "Yellow, \"live\"".into(), artist: "Coldplay;Someone".into(), duration_ms: Some(266_773), spotify_id: Some("3AJwUDP919kvQ9QcozQPxg".into()) }]);
        assert_eq!(sheet.preview().count, 2);
    }

    #[test]
    fn reads_other_separators_and_missing_columns() {
        let sheet = sheet("เพลง;ศิลปิน;หมายเหตุ\nฝนตกไหม;Three Man Down\nลม;วงทดสอบ;x;y\n");
        let guess = sheet.guess();
        assert_eq!((guess.title, guess.artist, guess.duration), (Some(0), Some(1), None));
        assert_eq!(sheet.songs(&guess).len(), 2);
    }

    #[test]
    fn rejects_files_that_are_not_tables_of_text() {
        assert!(Sheet::parse(String::new(), b"").is_err());
        assert!(Sheet::parse(String::new(), b"Track Name\n").is_err());
        assert!(Sheet::parse(String::new(), &[b'a', b'\n', 0xE0, 0xFF]).is_err());
    }

    #[test]
    fn reads_lengths_and_ids() {
        assert_eq!(duration_ms("3:45"), Some(225_000));
        assert_eq!(duration_ms("1:02:03"), Some(3_723_000));
        assert_eq!(duration_ms("225"), Some(225_000));
        assert_eq!(duration_ms("225000"), Some(225_000));
        assert_eq!(duration_ms("abc"), None);
        assert_eq!(spotify_id("https://open.spotify.com/track/3AJwUDP919kvQ9QcozQPxg?si=1").as_deref(), Some("3AJwUDP919kvQ9QcozQPxg"));
        assert_eq!(spotify_id("USRC17607839"), None);
    }
}
