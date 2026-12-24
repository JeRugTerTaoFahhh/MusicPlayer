//! Plays one local file at a time. The sound device is open only while music plays.

use rodio::{
    cpal::ErrorKind, source::EmptyCallback, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player, Source,
};
use std::{fs::File, io, path::Path, sync::mpsc::Sender, time::Duration};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Failure {
    Missing,
    Unreadable,
    NoDevice,
}

/// Sent from the sound thread. The number says which `play` call it belongs to.
pub enum Signal {
    Ended(u64),
    DeviceLost(u64),
}

struct Output {
    // Dropped first, so the song stops before its device closes.
    song: Player,
    _device: MixerDeviceSink,
    from: Duration,
}

pub struct Audio {
    signals: Sender<Signal>,
    output: Option<Output>,
    generation: u64,
}

impl Audio {
    pub fn new(signals: Sender<Signal>) -> Self {
        Self { signals, output: None, generation: 0 }
    }

    pub fn play(&mut self, path: &Path, from_ms: i64, volume: u8) -> Result<(), Failure> {
        let mut song = open(path)?;
        let from = Duration::from_millis(from_ms.max(0) as u64);
        // A position the file does not have starts it from the beginning.
        let from = if from.is_zero() || song.try_seek(from).is_ok() { from } else { Duration::ZERO };
        self.stop();
        let generation = self.generation;
        let device = self.open_device(generation)?;
        let player = Player::connect_new(device.mixer());
        player.set_volume(gain(volume));
        player.append(song);
        let signals = self.signals.clone();
        player.append(EmptyCallback::new(Box::new(move || {
            let _ = signals.send(Signal::Ended(generation));
        })));
        self.output = Some(Output { song: player, _device: device, from });
        Ok(())
    }

    fn open_device(&self, generation: u64) -> Result<MixerDeviceSink, Failure> {
        let signals = self.signals.clone();
        let mut device = DeviceSinkBuilder::from_default_device()
            .map_err(|_| Failure::NoDevice)?
            .with_error_callback(move |e| {
                if matches!(e.kind(), ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated) {
                    let _ = signals.send(Signal::DeviceLost(generation));
                }
            })
            .open_sink_or_fallback()
            .map_err(|_| Failure::NoDevice)?;
        device.log_on_drop(false);
        Ok(device)
    }

    pub fn stop(&mut self) {
        self.generation += 1;
        self.output = None;
    }

    pub fn is_current(&self, generation: u64) -> bool {
        self.generation == generation
    }

    pub fn position_ms(&self) -> Option<i64> {
        self.output.as_ref().map(|o| (o.from + o.song.get_pos()).as_millis() as i64)
    }

    pub fn set_volume(&self, volume: u8) {
        if let Some(output) = &self.output {
            output.song.set_volume(gain(volume));
        }
    }
}

fn gain(volume: u8) -> f32 {
    f32::from(volume) / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "needs MUSICPLAYER_SONGS, a folder made by scripts/make-songs.ps1"]
    fn every_format_decodes_and_seeks() {
        let folder = std::path::PathBuf::from(std::env::var("MUSICPLAYER_SONGS").unwrap());
        for (name, seconds) in [("long tone.mp3", 180), ("short tone.flac", 8), ("middle tone.m4a", 20)] {
            let mut song = open(&folder.join(name)).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            let rate = song.sample_rate().get() as usize * song.channels().get() as usize;
            let loudest = song.by_ref().take(rate).fold(0.0_f32, |most, s| most.max(s.abs()));
            assert!(loudest > 0.01, "{name} is silent");
            song.try_seek(Duration::from_secs(seconds / 2)).unwrap();
            let left = song.count() as f64 / rate as f64;
            assert!((left - seconds as f64 / 2.0).abs() < 0.2, "{name}: {left} s left");
        }
    }
}

fn open(path: &Path) -> Result<Decoder<io::BufReader<File>>, Failure> {
    let file = File::open(path).map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => Failure::Missing,
        _ => Failure::Unreadable,
    })?;
    Decoder::try_from(file).map_err(|_| Failure::Unreadable)
}
