use crate::error::{Error, Result};
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
use ureq::{
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent,
};

pub const BATCH: usize = 50;

pub struct Api {
    agent: Agent,
    base: String,
    key: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Video {
    pub title: String,
    pub channel: String,
    pub duration_ms: Option<i64>,
    pub category_id: Option<i64>,
    /// `ok`, `private` or `embed_blocked`, as stored in `youtube_sources.status`.
    pub status: &'static str,
}

pub struct Page {
    pub video_ids: Vec<String>,
    pub next: Option<String>,
}

impl Api {
    pub fn new(key: String) -> Self {
        // Debug builds can point at scripts/fake-youtube.mjs instead of the real service.
        let base = if cfg!(debug_assertions) { std::env::var("MUSICPLAYER_API_BASE").ok() } else { None };
        Self::with_base(key, base.unwrap_or_else(|| "https://www.googleapis.com/youtube/v3".into()))
    }

    pub fn with_base(key: String, base: String) -> Self {
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let agent = Agent::config_builder()
            .tls_config(tls)
            .timeout_global(Some(Duration::from_secs(20)))
            .http_status_as_error(false)
            .build()
            .into();
        Self { agent, base, key }
    }

    fn get(&self, resource: &str, query: &[(&str, &str)]) -> Result<Value> {
        let mut response = self
            .agent
            .get(format!("{}/{resource}", self.base))
            .query_pairs(query.iter().copied())
            // A header keeps the key out of URLs and anything that logs them.
            .header("X-Goog-Api-Key", &self.key)
            .call()
            .map_err(|_| Error::Network)?;
        let status = response.status().as_u16();
        let body: Value = response.body_mut().read_json().map_err(|_| Error::Network)?;
        if status == 200 { Ok(body) } else { Err(classify(status, &body)) }
    }

    pub fn playlist_page(&self, playlist: &str, token: Option<&str>) -> Result<Page> {
        let mut query = vec![
            ("part", "contentDetails"),
            ("maxResults", "50"),
            ("fields", "nextPageToken,items/contentDetails/videoId"),
            ("playlistId", playlist),
        ];
        query.extend(token.map(|t| ("pageToken", t)));
        let body = self.get("playlistItems", &query)?;
        Ok(Page {
            video_ids: items(&body)
                .filter_map(|i| i["contentDetails"]["videoId"].as_str())
                .filter(|id| super::link::is_video_id(id))
                .map(str::to_owned)
                .collect(),
            next: body["nextPageToken"].as_str().map(str::to_owned),
        })
    }

    /// Finds videos that may be played in other apps. Costs one of the 100 searches a day.
    pub fn search(&self, text: &str) -> Result<Vec<String>> {
        let body = self.get(
            "search",
            &[
                ("part", "snippet"),
                ("type", "video"),
                ("videoEmbeddable", "true"),
                ("maxResults", "25"),
                ("fields", "items/id/videoId"),
                ("q", text),
            ],
        )?;
        Ok(items(&body).filter_map(|i| i["id"]["videoId"].as_str()).filter(|id| super::link::is_video_id(id)).map(str::to_owned).collect())
    }

    /// Looks up at most [`BATCH`] videos. Removed videos are absent from the result.
    pub fn videos(&self, ids: &[String]) -> Result<HashMap<String, Video>> {
        if ids.is_empty() {
            return Ok(HashMap::new());
        }
        let body = self.get(
            "videos",
            &[
                ("part", "snippet,contentDetails,status"),
                ("fields", "items(id,snippet(title,channelTitle,categoryId),contentDetails/duration,status(embeddable,privacyStatus))"),
                ("id", &ids.join(",")),
            ],
        )?;
        Ok(items(&body)
            .filter_map(|item| Some((item["id"].as_str()?.to_owned(), read_video(item)?)))
            .collect())
    }
}

fn items(body: &Value) -> impl Iterator<Item = &Value> {
    body["items"].as_array().into_iter().flatten()
}

fn read_video(item: &Value) -> Option<Video> {
    let status = if item["status"]["privacyStatus"] == "private" {
        "private"
    } else if item["status"]["embeddable"] == false {
        "embed_blocked"
    } else {
        "ok"
    };
    Some(Video {
        title: item["snippet"]["title"].as_str()?.to_owned(),
        channel: item["snippet"]["channelTitle"].as_str().unwrap_or_default().to_owned(),
        duration_ms: item["contentDetails"]["duration"].as_str().and_then(duration_ms),
        category_id: item["snippet"]["categoryId"].as_str().and_then(|c| c.parse().ok()),
        status,
    })
}

/// Reads the ISO 8601 durations YouTube returns, such as `PT4M13S` or `P1DT2H`.
fn duration_ms(text: &str) -> Option<i64> {
    let mut seconds = 0;
    let mut number = String::new();
    for c in text.strip_prefix('P')?.chars() {
        let unit = match c {
            '0'..='9' => {
                number.push(c);
                continue;
            }
            'T' => continue,
            'D' => 86_400,
            'H' => 3_600,
            'M' => 60,
            'S' => 1,
            _ => return None,
        };
        seconds += std::mem::take(&mut number).parse::<i64>().ok()? * unit;
    }
    // Live streams report P0D.
    (seconds > 0).then_some(seconds * 1000)
}

fn classify(status: u16, body: &Value) -> Error {
    let error = &body["error"];
    let old_reason = error["errors"][0]["reason"].as_str().unwrap_or_default();
    let new_reason = error["details"]
        .as_array()
        .and_then(|all| all.iter().find_map(|d| d["reason"].as_str()))
        .unwrap_or_default();
    match (status, old_reason, new_reason) {
        (429, ..) | (_, "quotaExceeded" | "dailyLimitExceeded" | "rateLimitExceeded", _) => Error::Quota,
        (_, _, "API_KEY_INVALID") | (_, "keyInvalid", _) => Error::BadKey,
        (_, "accessNotConfigured", _) | (_, _, "SERVICE_DISABLED") => Error::ApiDisabled,
        (_, "playlistItemsNotAccessible", _) => Error::Private,
        (404, ..) => Error::NotFound,
        (500.., ..) => Error::Network,
        // Any other refusal is about the key: wrong restriction, blocked or expired.
        (401 | 403, ..) | (_, _, "API_KEY_SERVICE_BLOCKED") => Error::BadKey,
        _ => Error::Internal(format!("YouTube {status} {old_reason}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_durations() {
        assert_eq!(duration_ms("PT4M13S"), Some(253_000));
        assert_eq!(duration_ms("PT1H"), Some(3_600_000));
        assert_eq!(duration_ms("P1DT2H"), Some(93_600_000));
        assert_eq!(duration_ms("P0D"), None);
        assert_eq!(duration_ms("4:13"), None);
    }

    #[test]
    fn tells_errors_apart() {
        let old = |reason: &str| json!({ "error": { "errors": [{ "reason": reason }] } });
        assert_eq!(classify(403, &old("quotaExceeded")), Error::Quota);
        assert_eq!(classify(429, &json!({})), Error::Quota);
        assert_eq!(classify(404, &old("playlistNotFound")), Error::NotFound);
        assert_eq!(classify(403, &old("playlistItemsNotAccessible")), Error::Private);
        assert_eq!(classify(403, &old("accessNotConfigured")), Error::ApiDisabled);
        let invalid = json!({ "error": { "errors": [{ "reason": "badRequest" }], "details": [{ "reason": "API_KEY_INVALID" }] } });
        assert_eq!(classify(400, &invalid), Error::BadKey);
        assert_eq!(classify(503, &json!({})), Error::Network);
    }
}
