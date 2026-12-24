//! Shows the song that plays as the user's status in Discord, over the pipe Discord opens on this computer.

use crate::{
    error::{Error, Result},
    state::App,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    process,
    sync::{
        mpsc::{Receiver, Sender},
        Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

const ID: &str = "discord_id";
const ON: &str = "discord";
/// Discord ignores more than five changes in 20 seconds.
const GAP: Duration = Duration::from_secs(4);
/// How often a song that goes on is sent again, for a Discord that was closed or restarted.
const AGAIN: Duration = Duration::from_secs(30);
/// How far the song may drift from what Discord shows, as after a seek.
const DRIFT_MS: i64 = 3000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Link {
    Off,
    Connecting,
    Ready,
    /// Discord is not running.
    Closed,
    BadId,
    Refused,
}

pub struct Discord {
    wake: Sender<()>,
    link: Mutex<Link>,
}

#[derive(Debug, Clone, PartialEq)]
struct Song {
    title: String,
    artist: String,
    video_id: Option<String>,
    duration_ms: Option<i64>,
}

#[derive(Debug, Clone)]
struct Now {
    song: Song,
    /// When the song would have begun if it had played without a pause, in Unix milliseconds.
    began: i64,
}

pub fn start(app: &AppHandle, wake: Sender<()>, woken: Receiver<()>) {
    app.manage(Discord { wake, link: Mutex::new(Link::Off) });
    let app = app.clone();
    thread::spawn(move || run(&app, &woken));
}

/// Called whenever what plays may have changed.
pub fn look(app: &AppHandle) {
    if let Some(discord) = app.try_state::<Discord>() {
        let _ = discord.wake.send(());
    }
}

fn settings(app: &AppHandle) -> Result<(String, bool)> {
    let state = app.state::<App>();
    let core = state.core();
    Ok((core.db.setting(ID)?.unwrap_or_default(), core.db.setting(ON)?.as_deref() == Some("1")))
}

pub fn view(app: &AppHandle) -> Result<Value> {
    let (id, on) = settings(app)?;
    let link = app.try_state::<Discord>().map(|d| *d.link.lock().unwrap_or_else(|poisoned| poisoned.into_inner()));
    Ok(json!({ "id": id, "on": on, "link": link.unwrap_or(Link::Off) }))
}

pub fn set(app: &AppHandle, id: &str, on: bool) -> Result<()> {
    let id = id.trim();
    if !(17..=20).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Error::BadDiscordId);
    }
    {
        let state = app.state::<App>();
        let core = state.core();
        core.db.set_setting(ID, id)?;
        core.db.set_setting(ON, if on { "1" } else { "0" })?;
    }
    report(app, if on { Link::Connecting } else { Link::Off });
    look(app);
    Ok(())
}

fn report(app: &AppHandle, link: Link) {
    let state = app.state::<Discord>();
    let before = std::mem::replace(&mut *state.link.lock().unwrap_or_else(|poisoned| poisoned.into_inner()), link);
    if before != link {
        if let Ok(view) = view(app) {
            let _ = app.emit("discord-changed", view);
        }
    }
}

fn run(app: &AppHandle, woken: &Receiver<()>) {
    let mut pipe: Option<Pipe> = None;
    let mut shown: Option<Now> = None;
    let mut used = (String::new(), false);
    let mut told: Option<Instant> = None;
    loop {
        if shown.is_some() {
            let _ = woken.recv_timeout(AGAIN);
        } else if woken.recv().is_err() {
            return;
        }
        if let Some(rest) = told.and_then(|t| GAP.checked_sub(t.elapsed())) {
            thread::sleep(rest);
        }
        woken.try_iter().for_each(drop);
        let Ok(setting) = settings(app) else { continue };
        let (id, on) = &setting;
        if !on {
            // Discord clears the status when the pipe closes.
            (pipe, shown, used) = (None, None, setting);
            continue;
        }
        let now = playing(app);
        let same = match (&shown, &now) {
            (None, None) => true,
            (Some(a), Some(b)) => a.song == b.song && (a.began - b.began).abs() < DRIFT_MS && told.is_some_and(|t| t.elapsed() < AGAIN),
            _ => false,
        };
        if same && used == setting {
            continue;
        }
        if used.0 != *id {
            pipe = None;
        }
        let kept = pipe.take();
        let had_one = kept.is_some();
        let mut result = tell(kept, id, now.as_ref());
        if had_one && matches!(result, Err(Link::Closed)) {
            // Discord may have restarted since.
            result = tell(None, id, now.as_ref());
        }
        let link = match result {
            Ok(open) => {
                pipe = Some(open);
                Link::Ready
            }
            Err(link) => link,
        };
        told = Some(Instant::now());
        (shown, used) = (now, setting);
        // The user may have switched it off meanwhile.
        if settings(app).is_ok_and(|s| s == used) {
            report(app, link);
        }
    }
}

fn playing(app: &AppHandle) -> Option<Now> {
    let state = app.state::<App>();
    let on_screen = state.on_screen();
    let mut core = state.core();
    core.sync_position();
    let track = core.db.track(core.player.queue.current_track()?).ok()??;
    if !core.player.wants_play || !track.can_play(on_screen) {
        return None;
    }
    let clock = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as i64;
    let song = Song { title: track.title, artist: track.artist, video_id: track.video_id, duration_ms: track.duration_ms };
    Some(Now { song, began: clock - core.player.position_ms })
}

fn activity(now: &Now) -> Value {
    let Song { title, artist, video_id, duration_ms } = &now.song;
    let mut activity = json!({
        "type": 2, // Listening
        "status_display_type": 2, // The member list shows `details`, not the application's name.
        "details": fit(title),
        "timestamps": { "start": now.began },
    });
    if !artist.trim().is_empty() {
        activity["state"] = fit(artist).into();
    }
    if let Some(length) = duration_ms {
        activity["timestamps"]["end"] = (now.began + length).into();
    }
    if let Some(id) = video_id {
        activity["details_url"] = format!("https://www.youtube.com/watch?v={id}").into();
        activity["assets"] = json!({ "large_image": format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg") });
    }
    activity
}

/// Discord takes 2 to 128 characters.
fn fit(text: &str) -> String {
    let text: String = text.trim().chars().take(128).collect();
    format!("{text:<2}")
}

/// Sends the song, or clears the status, and returns the pipe for next time.
fn tell(pipe: Option<Pipe>, id: &str, now: Option<&Now>) -> std::result::Result<Pipe, Link> {
    let mut pipe = match pipe {
        Some(pipe) => pipe,
        None => Pipe::open(id)?,
    };
    let message = json!({ "cmd": "SET_ACTIVITY", "args": { "pid": process::id(), "activity": now.map(activity) }, "nonce": "song" });
    pipe.write(FRAME, &message).map_err(|_| Link::Closed)?;
    let answer = pipe.answer()?;
    if answer["evt"] == "ERROR" {
        eprintln!("Discord refused the song: {}", answer["data"]);
        return Err(Link::Refused);
    }
    Ok(pipe)
}

const HANDSHAKE: u32 = 0;
const FRAME: u32 = 1;
const CLOSE: u32 = 2;
const PING: u32 = 3;
const PONG: u32 = 4;
const INVALID_CLIENT_ID: i64 = 4000;

struct Pipe(File);

impl Pipe {
    fn open(id: &str) -> std::result::Result<Self, Link> {
        let file = (0..10).find_map(|n| OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{n}")).ok());
        let mut pipe = Self(file.ok_or(Link::Closed)?);
        pipe.write(HANDSHAKE, &json!({ "v": 1, "client_id": id })).map_err(|_| Link::Closed)?;
        pipe.answer()?;
        Ok(pipe)
    }

    fn write(&mut self, code: u32, message: &Value) -> io::Result<()> {
        let body = message.to_string();
        let mut bytes = [code.to_le_bytes(), (body.len() as u32).to_le_bytes()].concat();
        bytes.extend(body.bytes());
        self.0.write_all(&bytes)
    }

    fn read(&mut self) -> io::Result<(u32, Value)> {
        let mut head = [0u8; 8];
        self.0.read_exact(&mut head)?;
        let [code, length] = [0, 4].map(|at| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]));
        if length > 1 << 20 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut body = vec![0; length as usize];
        self.0.read_exact(&mut body)?;
        Ok((code, serde_json::from_slice(&body)?))
    }

    fn answer(&mut self) -> std::result::Result<Value, Link> {
        loop {
            match self.read().map_err(|_| Link::Closed)? {
                (FRAME, message) => return Ok(message),
                (PING, message) => self.write(PONG, &message).map_err(|_| Link::Closed)?,
                (CLOSE, message) => return Err(if message["code"] == INVALID_CLIENT_ID { Link::BadId } else { Link::Refused }),
                _ => {}
            }
        }
    }
}
