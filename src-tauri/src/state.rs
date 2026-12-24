use crate::{
    audio::{Audio, Signal},
    db::{Db, LocalSong},
    error::{Error, Result},
    inbox::Job,
    player::Player,
    secrets,
    sheet::Sheet,
    youtube::api::Api,
};
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::Sender,
        Mutex, MutexGuard,
    },
};

pub struct Core {
    pub db: Db,
    pub player: Player,
    pub audio: Audio,
}

pub struct App {
    core: Mutex<Core>,
    vault: Vault,
    /// What the Chrome extension must send. Kept here so a request does not read the credential store.
    token: Mutex<Option<String>>,
    jobs: Sender<Job>,
    /// Whether the extension can reach the app.
    listening: AtomicBool,
    /// Why the last look at "เพลงใหม่" did not finish.
    inbox_problem: Mutex<Option<Error>>,
    /// Whether a window with the YouTube player is open and not minimised.
    on_screen: AtomicBool,
    mini_position: Mutex<Option<(i32, i32)>>,
    /// Songs the user picked and has not saved yet.
    picked: Mutex<Vec<LocalSong>>,
    /// The CSV whose columns the user is choosing.
    sheet: Mutex<Option<Sheet>>,
    /// Whether YouTube is being searched for Spotify songs. Clearing it stops the search.
    searching: AtomicBool,
    /// Held by the search, so stopping and starting again never runs two at once.
    pub search_turn: Mutex<()>,
    pub data_dir: PathBuf,
}

/// Names the app's entries in the credential store.
pub struct Vault {
    pub app: String,
    /// Keeps a test's secrets apart from the real ones.
    pub suffix: String,
}

impl Vault {
    fn api_key(&self) -> String {
        format!("{}/youtube-api-key{}", self.app, self.suffix)
    }
    fn token(&self) -> String {
        format!("{}/extension-token{}", self.app, self.suffix)
    }
}

impl App {
    pub fn open(data_dir: PathBuf, vault: Vault, signals: Sender<Signal>, jobs: Sender<Job>) -> Result<Self> {
        std::fs::create_dir_all(&data_dir)?;
        let db = Db::open(&data_dir.join("library.db"))?;
        let player = db.load_player()?;
        let token = Mutex::new(secrets::read(&vault.token())?);
        Ok(Self { core: Mutex::new(Core { db, player, audio: Audio::new(signals) }), vault, token, jobs, listening: AtomicBool::new(false), inbox_problem: Mutex::default(), on_screen: AtomicBool::new(false), mini_position: Mutex::default(), picked: Mutex::default(), sheet: Mutex::default(), searching: AtomicBool::new(false), search_turn: Mutex::default(), data_dir })
    }

    pub fn core(&self) -> MutexGuard<'_, Core> {
        self.core.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn picked(&self) -> MutexGuard<'_, Vec<LocalSong>> {
        self.picked.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn sheet(&self) -> MutexGuard<'_, Option<Sheet>> {
        self.sheet.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn searching(&self) -> bool {
        self.searching.load(Ordering::Relaxed)
    }

    /// Returns the previous value.
    pub fn set_searching(&self, searching: bool) -> bool {
        self.searching.swap(searching, Ordering::Relaxed)
    }

    pub fn on_screen(&self) -> bool {
        self.on_screen.load(Ordering::Relaxed)
    }

    pub fn set_on_screen(&self, on_screen: bool) {
        self.on_screen.store(on_screen, Ordering::Relaxed);
    }

    pub fn mini_position(&self) -> Option<(i32, i32)> {
        *self.mini_position.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn set_mini_position(&self, x: i32, y: i32) {
        *self.mini_position.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((x, y));
    }

    pub fn has_key(&self) -> Result<bool> {
        Ok(secrets::read(&self.vault.api_key())?.is_some())
    }

    pub fn api(&self) -> Result<Api> {
        secrets::read(&self.vault.api_key())?.map(Api::new).ok_or(Error::NoKey)
    }

    pub fn save_key(&self, key: &str) -> Result<()> {
        secrets::write(&self.vault.api_key(), key)
    }

    pub fn delete_key(&self) -> Result<()> {
        secrets::delete(&self.vault.api_key())
    }

    pub fn token(&self) -> MutexGuard<'_, Option<String>> {
        self.token.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Makes a new pairing code. An extension with the old one has to be paired again.
    pub fn new_token(&self) -> Result<String> {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|e| Error::Internal(e.to_string()))?;
        let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        secrets::write(&self.vault.token(), &token)?;
        *self.token() = Some(token.clone());
        Ok(token)
    }

    pub fn ask(&self, job: Job) {
        let _ = self.jobs.send(job);
    }

    pub fn listening(&self) -> bool {
        self.listening.load(Ordering::Relaxed)
    }

    pub fn set_listening(&self) {
        self.listening.store(true, Ordering::Relaxed);
    }

    pub fn inbox_problem(&self) -> MutexGuard<'_, Option<Error>> {
        self.inbox_problem.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
impl App {
    pub fn for_test(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("music-player-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let vault = Vault { app: "music-player-unused".into(), suffix: String::new() };
        Self::open(dir, vault, std::sync::mpsc::channel().0, std::sync::mpsc::channel().0).unwrap()
    }
}

/// Good enough for shuffling, and avoids a random-number dependency.
pub fn random(bound: usize) -> usize {
    (RandomState::new().build_hasher().finish() % bound as u64) as usize
}
