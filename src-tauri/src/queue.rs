use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: i64,
    pub track_id: i64,
    /// Position before shuffling, used to restore the order when shuffle is turned off.
    #[serde(skip)]
    pub natural: i64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Repeat {
    #[default]
    Off,
    All,
    One,
}

#[derive(Debug, Default)]
pub struct Queue {
    pub entries: Vec<Entry>,
    pub current: Option<i64>,
    pub shuffle: bool,
    pub repeat: Repeat,
}

/// Returns a number in `0..bound`.
pub type Random<'a> = &'a mut dyn FnMut(usize) -> usize;

fn shuffle(entries: &mut [Entry], random: Random) {
    for i in (1..entries.len()).rev() {
        entries.swap(i, random(i + 1));
    }
}

impl Queue {
    pub fn position(&self) -> Option<usize> {
        self.entries.iter().position(|e| Some(e.id) == self.current)
    }

    pub fn current_track(&self) -> Option<i64> {
        self.position().map(|i| self.entries[i].track_id)
    }

    fn next_id(&self) -> i64 {
        self.entries.iter().map(|e| e.id).max().unwrap_or(0) + 1
    }

    /// Replaces the queue and selects `start`. With shuffle on, `start` plays first.
    pub fn replace(&mut self, tracks: &[i64], start: usize, random: Random) {
        let first = self.next_id();
        self.entries = tracks
            .iter()
            .enumerate()
            .map(|(i, &track_id)| Entry { id: first + i as i64, track_id, natural: i as i64 })
            .collect();
        self.current = self.entries.get(start).map(|e| e.id);
        if self.shuffle && self.current.is_some() {
            self.entries.swap(0, start);
            shuffle(&mut self.entries[1..], random);
        }
    }

    pub fn push(&mut self, track_id: i64) {
        let natural = self.entries.iter().map(|e| e.natural).max().unwrap_or(-1) + 1;
        self.entries.push(Entry { id: self.next_id(), track_id, natural });
    }

    pub fn insert_next(&mut self, track_id: i64) {
        let at = self.position().map_or(0, |i| i + 1);
        let natural = match at.checked_sub(1) {
            Some(i) => self.entries[i].natural + 1,
            None => 0,
        };
        for e in self.entries.iter_mut().filter(|e| e.natural >= natural) {
            e.natural += 1;
        }
        self.entries.insert(at, Entry { id: self.next_id(), track_id, natural });
    }

    pub fn set_shuffle(&mut self, on: bool, random: Random) {
        self.shuffle = on;
        if on {
            let upcoming = self.position().map_or(0, |i| i + 1);
            shuffle(&mut self.entries[upcoming..], random);
        } else {
            self.entries.sort_by_key(|e| e.natural);
        }
    }

    /// Moves to the next playable entry. `ended` is true when the song finished by itself.
    /// Returns false, leaving the current entry alone, when nothing further can play.
    pub fn next(&mut self, ended: bool, playable: &dyn Fn(i64) -> bool) -> bool {
        if ended && self.repeat == Repeat::One && self.current_track().is_some_and(playable) {
            return true;
        }
        let len = self.entries.len();
        let from = self.position().map_or(0, |i| i + 1);
        let reach = if self.repeat == Repeat::All { len } else { len - from };
        let found = (0..reach)
            .map(|step| (from + step) % len)
            .find(|&i| playable(self.entries[i].track_id));
        if let Some(i) = found {
            self.current = Some(self.entries[i].id);
        }
        found.is_some()
    }

    pub fn previous(&mut self, playable: &dyn Fn(i64) -> bool) -> bool {
        let before = self.position().unwrap_or(0);
        let found = self.entries[..before].iter().rev().find(|e| playable(e.track_id));
        if let Some(e) = found {
            self.current = Some(e.id);
        }
        found.is_some()
    }

    pub fn jump(&mut self, id: i64) -> bool {
        let known = self.entries.iter().any(|e| e.id == id);
        if known {
            self.current = Some(id);
        }
        known
    }

    /// Removes matching entries. A removed current entry hands over to the one that followed it.
    pub fn remove(&mut self, matches: impl Fn(&Entry) -> bool) {
        if let Some(i) = self.position().filter(|&i| matches(&self.entries[i])) {
            self.current = self.entries[i..].iter().find(|e| !matches(e)).map(|e| e.id);
        }
        self.entries.retain(|e| !matches(e));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ANY: &dyn Fn(i64) -> bool = &|_| true;

    fn queue(tracks: &[i64], start: usize) -> Queue {
        let mut q = Queue::default();
        q.replace(tracks, start, &mut |_| 0);
        q
    }
    fn tracks(q: &Queue) -> Vec<i64> {
        q.entries.iter().map(|e| e.track_id).collect()
    }

    #[test]
    fn stops_at_the_end_and_keeps_the_last_song() {
        let mut q = queue(&[10, 20], 0);
        assert!(q.next(true, ANY));
        assert!(!q.next(true, ANY));
        assert_eq!(q.current_track(), Some(20));
    }

    #[test]
    fn repeat_all_wraps_and_repeat_one_only_holds_when_the_song_ends() {
        let mut q = queue(&[10, 20], 1);
        q.repeat = Repeat::All;
        assert!(q.next(true, ANY));
        assert_eq!(q.current_track(), Some(10));
        q.repeat = Repeat::One;
        assert!(q.next(true, ANY));
        assert_eq!(q.current_track(), Some(10));
        assert!(q.next(false, ANY));
        assert_eq!(q.current_track(), Some(20));
    }

    #[test]
    fn repeat_all_replays_a_single_song() {
        let mut q = queue(&[10], 0);
        q.repeat = Repeat::All;
        assert!(q.next(true, ANY));
        assert_eq!(q.current_track(), Some(10));
    }

    #[test]
    fn skips_unplayable_songs_in_both_directions() {
        let mut q = queue(&[10, 20, 30], 0);
        let playable = |t: i64| t != 20;
        assert!(q.next(false, &playable));
        assert_eq!(q.current_track(), Some(30));
        assert!(q.previous(&playable));
        assert_eq!(q.current_track(), Some(10));
        assert!(!q.previous(&playable));
        q.repeat = Repeat::All;
        assert!(!q.next(true, &|_| false));
    }

    #[test]
    fn shuffle_keeps_the_current_song_and_can_be_undone() {
        let mut q = queue(&[1, 2, 3, 4, 5], 1);
        q.set_shuffle(true, &mut |_| 0);
        assert_eq!(tracks(&q)[..2], [1, 2]);
        assert_ne!(tracks(&q), [1, 2, 3, 4, 5]);
        q.set_shuffle(false, &mut |_| 0);
        assert_eq!(tracks(&q), [1, 2, 3, 4, 5]);
        assert_eq!(q.current_track(), Some(2));
    }

    #[test]
    fn replacing_while_shuffled_starts_with_the_chosen_song() {
        let mut q = Queue { shuffle: true, ..Queue::default() };
        q.replace(&[1, 2, 3, 4], 2, &mut |_| 0);
        assert_eq!(q.entries[0].track_id, 3);
        assert_eq!(q.position(), Some(0));
        let mut all = tracks(&q);
        all.sort();
        assert_eq!(all, [1, 2, 3, 4]);
    }

    #[test]
    fn play_next_goes_after_the_current_song_and_survives_unshuffle() {
        let mut q = queue(&[1, 2, 3], 0);
        q.insert_next(9);
        q.push(3);
        assert_eq!(tracks(&q), [1, 9, 2, 3, 3]);
        q.set_shuffle(true, &mut |_| 0);
        q.set_shuffle(false, &mut |_| 0);
        assert_eq!(tracks(&q), [1, 9, 2, 3, 3]);
    }

    #[test]
    fn removing_the_current_song_selects_the_following_one() {
        let mut q = queue(&[1, 2, 2, 3], 1);
        q.remove(|e| e.track_id == 2);
        assert_eq!(q.current_track(), Some(3));
        q.remove(|e| e.track_id == 3);
        assert_eq!(q.current, None);
        assert_eq!(tracks(&q), [1]);
    }

    #[test]
    fn an_empty_queue_is_harmless() {
        let mut q = Queue::default();
        assert!(!q.next(true, ANY));
        assert!(!q.previous(ANY));
        q.insert_next(7);
        assert!(q.next(false, ANY));
        assert_eq!(q.current_track(), Some(7));
    }
}
