//! Finds MP3, FLAC and M4A files the user picks and reads their tags.

use crate::db::LocalSong;
use lofty::prelude::*;
use rfd::FileDialog;
use std::{
    env, fs,
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;

pub const EXTENSIONS: [&str; 3] = ["mp3", "flac", "m4a"];

/// Lets the end-to-end test answer the system's dialogs: a file with one path per line.
fn test_answer() -> Option<Vec<PathBuf>> {
    let answers = env::var("MUSICPLAYER_PICK").ok().filter(|_| cfg!(debug_assertions))?;
    Some(fs::read_to_string(answers).ok()?.lines().map(PathBuf::from).collect())
}

pub fn ask_for_music(window: &WebviewWindow, folder: bool) -> Option<Vec<PathBuf>> {
    test_answer().or_else(|| {
        let dialog = FileDialog::new().set_parent(window);
        if folder {
            dialog.set_title("เลือกโฟลเดอร์เพลง").pick_folder().map(|f| vec![f])
        } else {
            dialog.set_title("เลือกไฟล์เพลง").add_filter("MP3, FLAC, M4A", &EXTENSIONS).pick_files()
        }
    })
}

fn theme_dialog(window: &WebviewWindow) -> FileDialog {
    FileDialog::new().set_parent(window).add_filter("JSON", &["json"])
}

pub fn ask_for_theme(window: &WebviewWindow) -> Option<PathBuf> {
    test_answer().and_then(|a| a.into_iter().next()).or_else(|| theme_dialog(window).set_title("เลือกไฟล์ธีม").pick_file())
}

pub fn ask_for_csv(window: &WebviewWindow) -> Option<PathBuf> {
    test_answer()
        .and_then(|a| a.into_iter().next())
        .or_else(|| FileDialog::new().set_parent(window).set_title("เลือกไฟล์ CSV จาก Spotify").add_filter("CSV", &["csv", "tsv", "txt"]).pick_file())
}

pub fn ask_where_to_save(window: &WebviewWindow, name: &str) -> Option<PathBuf> {
    let safe: String = name.chars().filter(|c| !r#"\/:*?"<>|"#.contains(*c) && !c.is_control()).collect();
    test_answer()
        .and_then(|a| a.into_iter().next())
        .or_else(|| theme_dialog(window).set_title("บันทึกไฟล์ธีม").set_file_name(format!("{}.json", safe.trim())).save_file())
}

fn backup_dialog(window: &WebviewWindow) -> FileDialog {
    FileDialog::new().set_parent(window).add_filter("ไฟล์สำรองคลัง", &["db"])
}

/// Starts in `folder`, where the daily copies are.
pub fn ask_for_backup(window: &WebviewWindow, folder: &Path) -> Option<PathBuf> {
    test_answer().and_then(|a| a.into_iter().next()).or_else(|| backup_dialog(window).set_directory(folder).set_title("เลือกไฟล์สำรองคลัง").pick_file())
}

pub fn ask_where_to_back_up(window: &WebviewWindow, name: &str) -> Option<PathBuf> {
    test_answer()
        .and_then(|a| a.into_iter().next())
        .or_else(|| backup_dialog(window).set_title("บันทึกไฟล์สำรองคลัง").set_file_name(name).save_file())
}

fn is_song(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Lists the songs in `picked`, looking inside folders. Links are not followed, so it always ends.
pub fn find(picked: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut songs = vec![];
    let mut waiting = picked;
    while let Some(path) = waiting.pop() {
        let Ok(kind) = fs::symlink_metadata(&path) else { continue };
        if kind.is_dir() {
            waiting.extend(fs::read_dir(&path).into_iter().flatten().flatten().map(|e| e.path()));
        } else if kind.is_file() && is_song(&path) {
            songs.push(path);
        }
    }
    songs.sort();
    songs
}

/// Returns `None` when the file is not music this app can read.
pub fn read(path: PathBuf) -> Option<LocalSong> {
    let file = lofty::read_from_path(&path).ok()?;
    let tag = file.primary_tag().or_else(|| file.first_tag());
    let text = |value: Option<std::borrow::Cow<str>>| value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let title = text(tag.and_then(|t| t.title())).unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().into());
    let artist = text(tag.and_then(|t| t.artist())).unwrap_or_default();
    let duration_ms = Some(file.properties().duration().as_millis() as i64).filter(|&d| d > 0);
    Some(LocalSong { path, title, artist, duration_ms })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_songs_in_folders_and_ignores_the_rest() {
        let root = std::env::temp_dir().join(format!("music-player-files-{}", std::process::id()));
        fs::create_dir_all(root.join("อัลบั้ม")).unwrap();
        for name in ["b.MP3", "cover.jpg", "อัลบั้ม/a.flac", "อัลบั้ม/c.m4a.part"] {
            fs::write(root.join(name), "not music").unwrap();
        }
        let found = find(vec![root.clone()]);
        assert_eq!(found, [root.join("b.MP3"), root.join("อัลบั้ม/a.flac")]);
        assert_eq!(read(found[0].clone()).map(|s| s.title), None);
        fs::remove_dir_all(root).unwrap();
    }
}
