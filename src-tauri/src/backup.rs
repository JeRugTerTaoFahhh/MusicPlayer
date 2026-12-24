//! Copies of the library: one a day by itself, and to or from a file the user picks.

use crate::{
    db::Db,
    error::{Error, Result},
    inbox::{self, Job},
    media,
    state::App,
    tray,
};
use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};

const LIBRARY: &str = "library.db";
const DAILY: &str = "library-";
const REPLACED: &str = "before-restore-";
/// The picked file, brought up to date, until the user is sure.
const PICKED: &str = "picked.db";
const KEEP_DAILY: usize = 7;
const KEEP_REPLACED: usize = 3;
/// The app can stay in the tray for days.
const LOOK_EVERY: Duration = Duration::from_secs(60 * 60);

#[derive(Debug, PartialEq, Serialize)]
pub struct Content {
    songs: usize,
    playlists: usize,
}

pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

/// Copies named `prefix…`, oldest first. Their names end in the time they were made.
fn copies(data_dir: &Path, prefix: &str) -> Vec<PathBuf> {
    let files = fs::read_dir(folder(data_dir)).into_iter().flatten().flatten().map(|e| e.path());
    let mut found: Vec<PathBuf> = files
        .filter(|p| p.extension().is_some_and(|e| e == "db") && p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(prefix)))
        .collect();
    found.sort();
    found
}

fn thin_out(data_dir: &Path, prefix: &str, keep: usize) {
    let found = copies(data_dir, prefix);
    for old in &found[..found.len().saturating_sub(keep)] {
        let _ = fs::remove_file(old);
    }
}

/// The day of the newest daily copy, as YYYY-MM-DD.
pub fn latest(data_dir: &Path) -> Option<String> {
    let name = copies(data_dir, DAILY).pop()?.file_stem()?.to_string_lossy().into_owned();
    Some(name.strip_prefix(DAILY)?.to_string())
}

/// Writes the whole library to `path`. A copy that fails halfway never replaces an older one.
pub fn save(db: &Db, path: &Path) -> Result<()> {
    let mut unfinished = path.as_os_str().to_owned();
    unfinished.push(".part");
    let unfinished = PathBuf::from(unfinished);
    if unfinished.exists() {
        fs::remove_file(&unfinished)?;
    }
    db.copy_to(&unfinished)?;
    Ok(fs::rename(unfinished, path)?)
}

fn daily(data_dir: &Path) -> Result<()> {
    // A connection of its own, so music and the window never wait for the copy.
    let db = Db::open(&data_dir.join(LIBRARY))?;
    let copy = folder(data_dir).join(format!("{DAILY}{}.db", db.local_time("%Y-%m-%d")?));
    // An emptied library must not push out the copies that still have songs.
    if copy.exists() || db.tracks()?.is_empty() {
        return Ok(());
    }
    fs::create_dir_all(folder(data_dir))?;
    save(&db, &copy)?;
    thin_out(data_dir, DAILY, KEEP_DAILY);
    Ok(())
}

pub fn run(data_dir: &Path) {
    loop {
        if let Err(e) = daily(data_dir) {
            eprintln!("could not back up the library: {e:?}");
        }
        thread::sleep(LOOK_EVERY);
    }
}

/// Checks a file and keeps a copy of it ready for `restore`. The file itself is never changed.
pub fn pick(data_dir: &Path, path: &Path) -> Result<Content> {
    Db::check(path)?;
    fs::create_dir_all(folder(data_dir))?;
    let picked = folder(data_dir).join(PICKED);
    fs::copy(path, &picked)?;
    let db = Db::open(&picked).map_err(|_| Error::BadBackup)?;
    db.load_player().map_err(|_| Error::BadBackup)?;
    Ok(Content { songs: db.tracks()?.len(), playlists: db.playlists()?.len() })
}

/// Replaces the library with the picked copy, after keeping a copy of what is replaced.
fn replace(app: &App) -> Result<()> {
    let picked = folder(&app.data_dir).join(PICKED);
    if !picked.exists() {
        return Err(Error::BadBackup);
    }
    app.set_searching(false);
    let _turn = app.search_turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut core = app.core();
    core.sync_position();
    core.db.save_player(&core.player)?;
    let kept = format!("{REPLACED}{}.db", core.db.local_time("%Y-%m-%d-%H%M%S")?);
    save(&core.db, &folder(&app.data_dir).join(kept))?;
    core.audio.stop();
    core.db.fill_from(&Db::open(&picked)?)?;
    core.player = core.db.load_player()?;
    drop(core);
    app.picked().clear();
    *app.sheet() = None;
    let _ = fs::remove_file(picked);
    thin_out(&app.data_dir, REPLACED, KEEP_REPLACED);
    Ok(())
}

pub fn restore(handle: &AppHandle) -> Result<()> {
    let app = handle.state::<App>();
    replace(&app)?;
    tray::show_capture(handle, inbox::captures(&app)?);
    media::show(handle);
    app.ask(Job::Check);
    Ok(())
}

/// Offers the newest copy when the library is too damaged to open. Runs before the app has a window.
pub fn rescue(data_dir: &Path) -> Result<()> {
    let opened = Db::open(&data_dir.join(LIBRARY)).and_then(|db| db.load_player().map(drop));
    if opened != Err(Error::Damaged) {
        return Ok(()); // Anything else is for the caller to report.
    }
    let dialog = MessageDialog::new().set_level(MessageLevel::Error).set_title("เปิดคลังไม่ได้");
    let Some(day) = latest(data_dir) else {
        dialog.set_description(format!("ไฟล์คลังเสียและยังไม่มีสำเนา ไฟล์อยู่ที่ {}", data_dir.join(LIBRARY).display())).show();
        return Err(Error::Damaged);
    };
    let answer = dialog
        .set_description(format!("ไฟล์คลังเสีย ใช้สำเนาของวันที่ {day} แทนไหม ไฟล์เดิมจะถูกเก็บไว้ในโฟลเดอร์เดียวกัน"))
        .set_buttons(MessageButtons::YesNo)
        .show();
    if answer != MessageDialogResult::Yes {
        return Err(Error::Damaged);
    }
    use_latest(data_dir)
}

fn use_latest(data_dir: &Path) -> Result<()> {
    let copy = copies(data_dir, DAILY).pop().ok_or(Error::Damaged)?;
    let time = crate::db::now();
    for end in ["", "-wal", "-shm"] {
        let file = data_dir.join(format!("{LIBRARY}{end}"));
        if file.exists() {
            fs::rename(&file, data_dir.join(format!("damaged-{time}.db{end}")))?;
        }
    }
    fs::copy(copy, data_dir.join(LIBRARY))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(app: &App) -> Vec<String> {
        app.core().db.tracks().unwrap().into_iter().map(|t| t.title).collect()
    }

    #[test]
    fn a_copy_brings_everything_back_and_keeps_what_it_replaces() {
        let app = App::for_test("backup-restore");
        app.core().db.add_test_video("first");
        app.core().db.set_setting("theme", "kept").unwrap();
        let before = names(&app);
        let file = app.data_dir.join("my copy.db");
        save(&app.core().db, &file).unwrap();
        save(&app.core().db, &file).unwrap(); // Saving over an older copy works.

        app.core().db.add_test_video("second");
        app.core().db.set_setting("theme", "changed").unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(pick(&app.data_dir, &file).unwrap(), Content { songs: 1, playlists: 0 });
        assert_eq!(names(&app).len(), 2, "nothing changes before the user is sure");
        replace(&app).unwrap();
        assert_eq!(names(&app), before);
        assert_eq!(app.core().db.setting("theme").unwrap().unwrap(), "kept");
        assert_eq!(fs::read(&file).unwrap(), bytes);
        app.core().db.add_test_video("third");
        assert_eq!(names(&app).len(), 2, "the library still takes songs");

        let kept = copies(&app.data_dir, REPLACED).pop().unwrap();
        assert_eq!(pick(&app.data_dir, &kept).unwrap().songs, 2);
        assert_eq!(Db::open(&app.data_dir.join(LIBRARY)).unwrap().tracks().unwrap().len(), 2, "it is on disk");
    }

    #[test]
    fn other_files_are_refused() {
        let app = App::for_test("backup-refuse");
        let file = app.data_dir.join("other.db");
        for content in [&b""[..], b"not a database, only some text that is long enough to look at"] {
            fs::write(&file, content).unwrap();
            assert_eq!(pick(&app.data_dir, &file), Err(Error::BadBackup));
        }
        assert_eq!(replace(&app), Err(Error::BadBackup));
    }

    #[test]
    fn one_copy_a_day_and_only_the_newest_stay() {
        let app = App::for_test("backup-daily");
        daily(&app.data_dir).unwrap();
        assert_eq!(latest(&app.data_dir), None, "an empty library is not copied");
        app.core().db.add_test_video("song");
        fs::create_dir_all(folder(&app.data_dir)).unwrap();
        for day in 1..=9 {
            fs::write(folder(&app.data_dir).join(format!("{DAILY}2020-01-0{day}.db")), "").unwrap();
        }
        daily(&app.data_dir).unwrap();
        daily(&app.data_dir).unwrap();
        let found = copies(&app.data_dir, DAILY);
        assert_eq!(found.len(), KEEP_DAILY);
        assert!(found[0].ends_with(format!("{DAILY}2020-01-04.db")));
        assert_eq!(Db::open(&found[6]).unwrap().tracks().unwrap().len(), 1);
    }

    #[test]
    fn a_damaged_library_is_set_aside_for_the_newest_copy() {
        let dir = std::env::temp_dir().join(format!("music-player-backup-damaged-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(folder(&dir)).unwrap();
        let mut db = Db::open(&dir.join("source.db")).unwrap();
        db.add_test_video("song");
        save(&db, &folder(&dir).join(format!("{DAILY}2020-01-01.db"))).unwrap();
        fs::write(dir.join(LIBRARY), "x".repeat(8192)).unwrap();
        assert_eq!(Db::open(&dir.join(LIBRARY)).err(), Some(Error::Damaged));
        use_latest(&dir).unwrap();
        assert_eq!(Db::open(&dir.join(LIBRARY)).unwrap().tracks().unwrap().len(), 1);
        assert!(fs::read_dir(&dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("damaged-")));
    }
}
