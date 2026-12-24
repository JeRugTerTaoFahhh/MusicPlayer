use serde::Serialize;

/// Reasons the UI turns into Thai advice. `Internal` carries detail for a bug report.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "snake_case")]
pub enum Error {
    BadUrl,
    NoKey,
    BadKey,
    ApiDisabled,
    Quota,
    NotFound,
    Private,
    Network,
    /// A theme file that is not a small text file.
    BadFile,
    /// Not a CSV in UTF-8 with songs in it.
    BadCsv,
    /// `matching.json` was edited into something that makes no sense.
    BadConfig,
    /// The link is not to one YouTube video.
    BadVideoUrl,
    /// The link is not to a playlist, or is to a Mix.
    BadPlaylistUrl,
    /// The video is gone, private or may not be embedded.
    Unplayable,
    /// Another song in the library already uses the video.
    InLibrary,
    /// Not a copy of a library, or from a newer version of the app.
    BadBackup,
    /// The library's own file can no longer be read.
    Damaged,
    /// Not an application ID of Discord: 17 to 20 digits.
    BadDiscordId,
    Internal(String),
}

pub type Result<T> = std::result::Result<T, Error>;

macro_rules! internal {
    ($($source:ty),*) => {$(
        impl From<$source> for Error {
            fn from(e: $source) -> Self {
                Error::Internal(e.to_string())
            }
        }
    )*};
}
internal!(tauri::Error, windows::core::Error, std::io::Error);

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode::{DatabaseCorrupt, NotADatabase};
        match e.sqlite_error_code() {
            Some(DatabaseCorrupt | NotADatabase) => Error::Damaged,
            _ => Error::Internal(e.to_string()),
        }
    }
}
