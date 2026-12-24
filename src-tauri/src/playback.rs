//! Keeps the sound of local files in step with the queue, with or without a window.

use crate::{
    audio::{Failure, Signal},
    error::Result,
    media,
    state::{App, Core},
};
use serde::Serialize;
use std::sync::mpsc::Receiver;
use tauri::{AppHandle, Emitter, Manager};

/// A local song that could not be played, for the UI to explain.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    track_id: i64,
    status: &'static str,
    continues: bool,
    gave_up: bool,
}

impl Core {
    /// Plays the current song if it is a local file and the user wants music; otherwise is silent.
    /// Broken files are skipped. YouTube songs are left for the window to play.
    pub fn follow_queue(&mut self, on_screen: bool) -> Result<Vec<Problem>> {
        let mut problems = vec![];
        self.audio.stop();
        while self.player.wants_play {
            let Some(track_id) = self.player.queue.current_track() else { break };
            let Some(path) = self.db.local_path(track_id)? else { break };
            let status = match self.audio.play(&path, self.player.position_ms, self.player.volume) {
                Ok(()) => {
                    self.db.set_status(track_id, "ok")?;
                    self.player.started();
                    break;
                }
                Err(Failure::NoDevice) => {
                    self.player.wants_play = false;
                    problems.push(Problem { track_id, status: "no_device", continues: false, gave_up: false });
                    break;
                }
                Err(Failure::Missing) => "missing",
                Err(Failure::Unreadable) => "unreadable",
            };
            self.db.set_status(track_id, status)?;
            let playable = self.db.playable(on_screen)?;
            let continues = self.player.failed(&|t| playable.contains(&t));
            problems.push(Problem { track_id, status, continues, gave_up: self.player.gave_up() });
        }
        self.db.save_player(&self.player)?;
        Ok(problems)
    }

    /// Reads the clock of a playing local file into the player.
    pub fn sync_position(&mut self) {
        if let Some(position) = self.audio.position_ms() {
            self.player.position_ms = position;
        }
    }

    fn handle(&mut self, signal: Signal, on_screen: bool) -> Result<Option<Vec<Problem>>> {
        match signal {
            Signal::Ended(song) if self.audio.is_current(song) => {
                let playable = self.db.playable(on_screen)?;
                self.player.advance(true, &|t| playable.contains(&t));
            }
            Signal::DeviceLost(song) if self.audio.is_current(song) => self.sync_position(),
            _ => return Ok(None),
        }
        self.follow_queue(on_screen).map(Some)
    }
}

pub fn report(app: &AppHandle, problems: Vec<Problem>) {
    for problem in problems {
        let _ = app.emit("local-problem", problem);
    }
}

/// Moves the queue on when a local song ends or its sound device disappears.
pub fn listen(app: AppHandle, signals: Receiver<Signal>) {
    for signal in signals {
        let state = app.state::<App>();
        let on_screen = state.on_screen();
        let mut core = state.core();
        let handled = core.handle(signal, on_screen);
        let view = serde_json::json!(core.player.view());
        drop(core);
        media::show(&app);
        match handled {
            Ok(Some(problems)) => {
                let _ = app.emit("player-changed", view);
                report(&app, problems);
            }
            Ok(None) => {}
            Err(e) => eprintln!("could not continue the queue: {e:?}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{audio::Audio, db::{Db, LocalSong}, player::Player};
    use std::{path::PathBuf, sync::mpsc};

    /// Songs named "missing…" are files that do not exist; the rest are YouTube videos.
    fn core(songs: &[&str]) -> Core {
        let mut db = Db::in_memory();
        let ids: Vec<i64> = songs
            .iter()
            .map(|name| {
                if name.starts_with("missing") {
                    let song = LocalSong { path: PathBuf::from(format!("Z:/none/{name}.mp3")), title: name.to_string(), artist: String::new(), duration_ms: None };
                    db.add_local_songs(&[song]).unwrap();
                } else {
                    db.add_test_video(name);
                }
                db.tracks().unwrap()[0].id
            })
            .collect();
        let mut player = Player::default();
        player.queue.replace(&ids, 0, &mut |_| 0);
        player.start();
        Core { db, player, audio: Audio::new(mpsc::channel().0) }
    }

    #[test]
    fn a_missing_file_is_skipped_and_marked() {
        let mut core = core(&["missing", "video"]);
        let problems = core.follow_queue(true).unwrap();
        assert_eq!((problems[0].status, problems[0].continues), ("missing", true));
        assert!(core.player.wants_play);
        assert_eq!(core.player.queue.position(), Some(1));
        assert_eq!(core.db.tracks().unwrap()[1].status, "missing");
    }

    #[test]
    fn without_a_window_youtube_songs_are_passed_over() {
        let mut core = core(&["missing", "video"]);
        let problems = core.follow_queue(false).unwrap();
        assert!(!problems[0].continues);
        assert!(!core.player.wants_play);
        assert_eq!(core.player.queue.position(), Some(0));
    }

    #[test]
    fn a_signal_from_an_earlier_song_is_ignored() {
        let mut core = core(&["video", "video2"]);
        core.audio.stop();
        assert_eq!(core.handle(Signal::Ended(0), true).unwrap(), None);
        assert_eq!(core.player.queue.position(), Some(0));
        assert!(core.handle(Signal::Ended(1), true).unwrap().is_some());
        assert_eq!(core.player.queue.position(), Some(1));
    }
}
