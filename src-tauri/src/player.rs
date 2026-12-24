use crate::queue::{Entry, Queue, Repeat};
use serde::Serialize;

const MAX_FAILURES: u32 = 5;

/// Playback state. It lives here because the webview is destroyed in the tray.
#[derive(Debug, Default)]
pub struct Player {
    pub queue: Queue,
    pub position_ms: i64,
    pub volume: u8,
    /// Whether the user wants music, so a reopened window continues by itself.
    pub wants_play: bool,
    pub failures: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View<'a> {
    entries: &'a [Entry],
    current_id: Option<i64>,
    position_ms: i64,
    volume: u8,
    shuffle: bool,
    repeat: Repeat,
    wants_play: bool,
}

impl Player {
    pub fn view(&self) -> View<'_> {
        View {
            entries: &self.queue.entries,
            current_id: self.queue.current,
            position_ms: self.position_ms,
            volume: self.volume,
            shuffle: self.queue.shuffle,
            repeat: self.queue.repeat,
            wants_play: self.wants_play,
        }
    }

    pub fn start(&mut self) {
        self.position_ms = 0;
        self.wants_play = true;
        self.failures = 0;
    }

    /// Returns false when there was nowhere to go and the current song carries on.
    pub fn advance(&mut self, ended: bool, playable: &dyn Fn(i64) -> bool) -> bool {
        let moved = self.queue.next(ended, playable);
        if moved || ended {
            self.position_ms = 0;
        }
        self.wants_play = if ended { moved } else { moved || self.wants_play };
        moved || ended
    }

    pub fn started(&mut self) {
        self.failures = 0;
    }

    /// Whether so many songs failed in a row that playback stopped.
    pub fn gave_up(&self) -> bool {
        self.failures >= MAX_FAILURES
    }

    /// Moves past a broken song. Returns false once playback should stop.
    pub fn failed(&mut self, playable: &dyn Fn(i64) -> bool) -> bool {
        self.failures += 1;
        self.position_ms = 0;
        self.wants_play = !self.gave_up() && self.queue.next(false, playable);
        self.wants_play
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn player(tracks: &[i64]) -> Player {
        let mut p = Player::default();
        p.queue.replace(tracks, 0, &mut |_| 0);
        p.start();
        p
    }

    #[test]
    fn stops_after_five_failures_in_a_row() {
        let mut p = player(&[1, 2, 3, 4, 5, 6, 7]);
        for _ in 0..4 {
            assert!(p.failed(&|_| true));
        }
        assert!(!p.failed(&|_| true));
        assert!(p.gave_up() && !p.wants_play);
    }

    #[test]
    fn a_song_that_plays_resets_the_count() {
        let mut p = player(&[1, 2, 3, 4, 5, 6, 7]);
        for _ in 0..4 {
            p.failed(&|_| true);
        }
        p.started();
        assert!(p.failed(&|_| true));
    }

    #[test]
    fn the_end_of_the_queue_stops_playback() {
        let mut p = player(&[1]);
        p.position_ms = 9_000;
        p.advance(true, &|_| true);
        assert_eq!((p.wants_play, p.position_ms), (false, 0));
    }
}
