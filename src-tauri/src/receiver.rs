//! Takes video IDs from the Chrome extension, on this computer only.

use crate::{
    db::inbox::Origin,
    inbox::{self, Job},
    state::App,
    youtube::{api::BATCH, link},
};
use serde::Deserialize;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    time::Duration,
};
use tauri::{AppHandle, Manager};

/// Also in extension/background.js.
const PORT: u16 = 47831;
/// Follows from `key` in extension/manifest.json.
const EXTENSION: &str = "chrome-extension://pibpfjajaddceoppidnnnbilamfoehhn";

const PATIENCE: Duration = Duration::from_secs(2);
const MAX_HEAD: u64 = 8 * 1024;
const MAX_BODY: usize = 4 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sent {
    video_ids: Vec<String>,
}

/// Runs until the app quits. Waits in the system for a connection, so it costs nothing while idle.
pub fn run(handle: AppHandle) {
    let app = handle.state::<App>();
    // Debug builds can use another port, so a test does not meet the real app.
    let port = if cfg!(debug_assertions) { std::env::var("MUSICPLAYER_PORT").ok().and_then(|p| p.parse().ok()) } else { None }.unwrap_or(PORT);
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
        Ok(listener) => listener,
        Err(e) => return eprintln!("could not listen for the extension: {e}"),
    };
    app.set_listening();
    for stream in listener.incoming().flatten() {
        // The other side hanging up is its own problem.
        let _ = answer(&app, stream, port);
    }
}

fn answer(app: &App, mut stream: TcpStream, port: u16) -> std::io::Result<()> {
    stream.set_read_timeout(Some(PATIENCE))?;
    stream.set_write_timeout(Some(PATIENCE))?;
    let (status, body) = match receive(app, &mut BufReader::new(&stream), port) {
        Ok(capturing) => ("200 OK", format!("{{\"capturing\":{capturing}}}")),
        Err(status) => (status, "{}".into()),
    };
    write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

/// Checks one request and stores its videos. Returns whether the app is collecting.
fn receive(app: &App, stream: &mut impl BufRead, port: u16) -> Result<bool, &'static str> {
    const BAD: &str = "400 Bad Request";
    let mut head = stream.by_ref().take(MAX_HEAD).lines().map_while(|l| l.ok());
    let request = head.next().ok_or(BAD)?;
    let headers: Vec<(String, String)> =
        head.by_ref().take_while(|l| !l.is_empty()).filter_map(|l| l.split_once(':').map(|(k, v)| (k.to_ascii_lowercase(), v.trim().to_owned()))).collect();
    let header = |name: &str| headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());

    // The Host check keeps out web pages that point their own domain at this computer.
    if header("host") != Some(&format!("127.0.0.1:{port}")) || header("origin") != Some(EXTENSION) {
        return Err("403 Forbidden");
    }
    if !request.starts_with("POST /videos HTTP/1.") {
        return Err("404 Not Found");
    }
    let token = header("authorization").and_then(|v| v.strip_prefix("Bearer "));
    if !token.zip(app.token().as_deref()).is_some_and(|(sent, ours)| same(sent, ours)) {
        return Err("401 Unauthorized");
    }
    let length = header("content-length").and_then(|v| v.parse::<usize>().ok()).ok_or(BAD)?;
    if length > MAX_BODY {
        return Err("413 Content Too Large");
    }
    let mut body = vec![0; length];
    stream.read_exact(&mut body).map_err(|_| BAD)?;
    let sent: Sent = serde_json::from_slice(&body).map_err(|_| BAD)?;
    if sent.video_ids.len() > BATCH || !sent.video_ids.iter().all(|id| link::is_video_id(id)) {
        return Err(BAD);
    }
    const FAILED: &str = "500 Internal Server Error";
    let capturing = inbox::captures(app).map_err(|_| FAILED)?;
    if capturing && app.core().db.receive_videos(&sent.video_ids, Origin::Chrome).map_err(|_| FAILED)? > 0 {
        app.ask(Job::Check);
    }
    Ok(capturing)
}

/// Compares without stopping at the first difference, so timing gives nothing away.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "0123456789abcdef";

    fn send(app: &App, changes: &[(&str, &str)], body: &str) -> Result<bool, &'static str> {
        let length = body.len().to_string();
        let bearer = format!("Bearer {TOKEN}");
        let mut request = "POST /videos HTTP/1.1".to_owned();
        let mut headers = vec![("Host", "127.0.0.1:47831"), ("Origin", EXTENSION), ("Authorization", &bearer), ("Content-Length", &length)];
        for &(name, value) in changes {
            if name == "request" {
                request = value.to_owned();
            }
            headers.iter_mut().filter(|(k, _)| *k == name).for_each(|h| h.1 = value);
        }
        let head: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
        receive(app, &mut format!("{request}\r\n{head}\r\n{body}").as_bytes(), PORT)
    }
    fn app(name: &str) -> App {
        let app = App::for_test(name);
        *app.token() = Some(TOKEN.into());
        app
    }
    const ONE: &str = r#"{"videoIds":["M7lc1UVf-VE"]}"#;

    #[test]
    fn stores_videos_from_the_paired_extension() {
        let app = app("receiver");
        assert_eq!(send(&app, &[], ONE), Ok(true));
        assert_eq!(app.core().db.inbox_waiting().unwrap(), 1);
        assert_eq!(send(&app, &[], r#"{"videoIds":[]}"#), Ok(true));
        app.core().db.set_setting("capture", "false").unwrap();
        assert_eq!(send(&app, &[], r#"{"videoIds":["aaaaaaaaaaa"]}"#), Ok(false));
        assert_eq!(app.core().db.inbox_waiting().unwrap(), 1);
    }

    #[test]
    fn refuses_everyone_else() {
        let app = app("receiver-refuses");
        for origin in ["https://www.youtube.com", "null", "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ""] {
            assert_eq!(send(&app, &[("Origin", origin)], ONE), Err("403 Forbidden"));
        }
        assert_eq!(send(&app, &[("Host", "evil.test:47831")], ONE), Err("403 Forbidden"));
        for token in ["", "Bearer ", "Bearer 0123456789abcdee", "0123456789abcdef"] {
            assert_eq!(send(&app, &[("Authorization", token)], ONE), Err("401 Unauthorized"));
        }
        assert_eq!(send(&app, &[("request", "GET /videos HTTP/1.1")], ONE), Err("404 Not Found"));
        *app.token() = None;
        assert_eq!(send(&app, &[], ONE), Err("401 Unauthorized"));
        assert_eq!(app.core().db.inbox_waiting().unwrap(), 0);
    }

    #[test]
    fn refuses_anything_that_is_not_a_short_list_of_video_ids() {
        let app = app("receiver-body");
        let many = format!(r#"{{"videoIds":[{}]}}"#, vec![r#""M7lc1UVf-VE""#; 51].join(","));
        for body in ["", "[]", r#"{"videoIds":["short"]}"#, r#"{"videoIds":["M7lc1UVf-V/"]}"#, r#"{"videoIds":["M7lc1UVf-VE","x"]}"#, r#"{"videoIds":[],"title":"x"}"#, &many] {
            assert_eq!(send(&app, &[], body), Err("400 Bad Request"), "{body}");
        }
        assert_eq!(send(&app, &[("Content-Length", "99999999")], ONE), Err("413 Content Too Large"));
        assert_eq!(send(&app, &[("Content-Length", "-1")], ONE), Err("400 Bad Request"));
        assert_eq!(app.core().db.inbox_waiting().unwrap(), 0);
    }
}
