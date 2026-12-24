use crate::{
    db::{now, ImportSummary},
    error::{Error, Result},
    state::App,
    youtube::{
        api::{Api, BATCH},
        link,
    },
};
use serde::Serialize;

// YouTube playlists hold at most 5,000 videos; this stops a list that never ends.
const MAX_PAGES: usize = 200;
const DAY: i64 = 86_400;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    #[serde(flatten)]
    pub summary: ImportSummary,
    /// The link was a Mix the API cannot list, so only its own video was read.
    pub mix_video_only: bool,
}

pub fn start(app: &App, api: &Api, url: &str, progress: &dyn Fn(usize)) -> Result<Started> {
    let link = link::parse(url).ok_or(Error::BadUrl)?;
    if let Some(playlist) = &link.playlist {
        let id = app.core().db.create_import(playlist)?;
        match read_pages(app, api, id, progress) {
            Ok(summary) if summary.add + summary.duplicate + summary.unavailable > 0 => {
                return Ok(Started { summary, mix_video_only: false });
            }
            // Kept, so the user can continue from the same page.
            Err(e @ (Error::Quota | Error::Network)) => return Err(e),
            result => {
                app.core().db.delete_import(id)?;
                match result {
                    Ok(_) | Err(Error::NotFound | Error::Private) if link.is_mix() && link.video.is_some() => {}
                    Ok(_) => return Err(Error::NotFound),
                    Err(e) => return Err(e),
                }
            }
        }
    }
    let video = link.video.clone().ok_or(Error::NotFound)?;
    let ids = [video];
    let found = api.videos(&ids)?;
    let mut core = app.core();
    let id = core.db.create_import("")?;
    core.db.add_import_page(id, &ids, &found, None)?;
    Ok(Started { summary: core.db.import_summary(id)?, mix_video_only: link.playlist.is_some() })
}

/// Reads the remaining pages. Each one is saved before the next is requested.
pub fn read_pages(app: &App, api: &Api, id: i64, progress: &dyn Fn(usize)) -> Result<ImportSummary> {
    let mut read = 0;
    for _ in 0..MAX_PAGES {
        let cursor = app.core().db.import_cursor(id)?;
        if cursor.complete {
            break;
        }
        let mut page = api.playlist_page(&cursor.playlist, cursor.token.as_deref())?;
        if link::is_mix(&cursor.playlist) {
            page.video_ids = app.core().db.not_in_import(id, page.video_ids)?;
            if page.video_ids.is_empty() {
                page.next = None;
            }
        }
        let found = api.videos(&page.video_ids)?;
        app.core().db.add_import_page(id, &page.video_ids, &found, page.next.as_deref())?;
        read += page.video_ids.len();
        progress(read);
    }
    app.core().db.import_summary(id)
}

/// Keeps stored API data under YouTube's 30-day limit. Returns whether anything changed.
pub fn refresh_stale(app: &App, api: &Api) -> Result<bool> {
    let started = now();
    app.core().db.delete_imports_before(started - 30 * DAY)?;
    let mut changed = false;
    loop {
        let stale = app.core().db.stale_videos(started - 25 * DAY, BATCH)?;
        if stale.is_empty() {
            break;
        }
        let found = api.videos(&stale)?;
        app.core().db.refresh_videos(&stale, &found, started)?;
        changed = true;
    }
    loop {
        let stale = app.core().db.stale_clips(started - 25 * DAY, BATCH)?;
        if stale.is_empty() {
            return Ok(changed);
        }
        let found = api.videos(&stale)?;
        app.core().db.refresh_clips(&stale, &found, started)?;
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    /// Answers requests in order with the given status and body, then checks nothing else arrives.
    pub fn server(replies: Vec<(u16, String)>) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let handle = thread::spawn(move || {
            let mut seen = vec![];
            for (status, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines().map_while(|l| l.ok());
                seen.push(lines.next().unwrap());
                while lines.next().is_some_and(|l| !l.is_empty()) {}
                write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            seen
        });
        (base, handle)
    }

    fn page(ids: &[&str], next: Option<&str>) -> (u16, String) {
        let items: Vec<_> = ids.iter().map(|id| serde_json::json!({ "contentDetails": { "videoId": id } })).collect();
        (200, serde_json::json!({ "items": items, "nextPageToken": next }).to_string())
    }
    fn videos(ids: &[&str]) -> (u16, String) {
        let items: Vec<_> = ids
            .iter()
            .map(|id| serde_json::json!({ "id": id, "snippet": { "title": id, "channelTitle": "c", "categoryId": "10" },
                "contentDetails": { "duration": "PT3M" }, "status": { "embeddable": true, "privacyStatus": "public" } }))
            .collect();
        (200, serde_json::json!({ "items": items }).to_string())
    }
    pub fn error(status: u16, reason: &str) -> (u16, String) {
        (status, serde_json::json!({ "error": { "errors": [{ "reason": reason }] } }).to_string())
    }
    fn app(name: &str) -> App {
        App::for_test(name)
    }
    pub fn api(base: String) -> Api {
        Api::with_base("key".into(), base)
    }

    #[test]
    fn continues_from_the_same_page_after_the_quota_runs_out() {
        let app = app("resume");
        let (base, first) = server(vec![
            page(&["aaaaaaaaaaa"], Some("P2")),
            videos(&["aaaaaaaaaaa"]),
            error(403, "quotaExceeded"),
        ]);
        let url = "https://www.youtube.com/playlist?list=PL1";
        assert_eq!(start(&app, &api(base), url, &|_| {}).unwrap_err(), Error::Quota);
        first.join().unwrap();

        let open = app.core().db.import_summaries().unwrap();
        assert_eq!((open.len(), open[0].complete, open[0].add), (1, false, 1));
        let (base, second) = server(vec![page(&["bbbbbbbbbbb", "ccccccccccc"], None), videos(&["bbbbbbbbbbb"])]);
        let summary = read_pages(&app, &api(base), open[0].id, &|_| {}).unwrap();
        assert!(second.join().unwrap()[0].contains("pageToken=P2"));
        assert_eq!((summary.complete, summary.add, summary.unavailable), (true, 2, 1));
    }

    #[test]
    fn an_unlistable_mix_falls_back_to_its_video() {
        let app = app("mix");
        let (base, _server) = server(vec![error(404, "playlistNotFound"), videos(&["aaaaaaaaaaa"])]);
        let started = start(&app, &api(base), "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=RDaaaaaaaaaaa", &|_| {}).unwrap();
        assert!(started.mix_video_only);
        assert_eq!(started.summary.add, 1);
        assert_eq!(app.core().db.import_summaries().unwrap().len(), 1);
    }

    #[test]
    fn an_endless_mix_stops_when_a_page_has_nothing_new() {
        let app = app("endless");
        let (a, b, c) = ("aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc");
        let (base, server) = server(vec![
            page(&[a, b, a], Some("P2")),
            videos(&[a, b]),
            page(&[b, c], Some("P3")),
            videos(&[c]),
            page(&[c, a], Some("P4")),
        ]);
        let started = start(&app, &api(base), "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=RDaaaaaaaaaaa&start_radio=1", &|_| {}).unwrap();
        assert_eq!(server.join().unwrap().len(), 5);
        let summary = started.summary;
        assert_eq!((summary.complete, summary.add, summary.duplicate), (true, 3, 0));
        assert!(!started.mix_video_only);
    }

    #[test]
    fn a_missing_playlist_leaves_nothing_behind() {
        let app = app("missing");
        let (base, _server) = server(vec![error(404, "playlistNotFound")]);
        let result = start(&app, &api(base), "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=PLx", &|_| {});
        assert_eq!(result.unwrap_err(), Error::NotFound);
        assert!(app.core().db.import_summaries().unwrap().is_empty());
    }
}
