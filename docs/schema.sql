-- The library's tables: src-tauri/migrations joined in order. Times are Unix seconds, UTC.

-- 001_library.sql
CREATE TABLE tracks (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  artist       TEXT NOT NULL DEFAULT '',
  duration_ms  INTEGER,
  added_at     INTEGER NOT NULL
);

CREATE TABLE youtube_sources (
  track_id     INTEGER PRIMARY KEY REFERENCES tracks ON DELETE CASCADE,
  video_id     TEXT NOT NULL UNIQUE CHECK (length(video_id) = 11),
  category_id  INTEGER,
  status       TEXT NOT NULL DEFAULT 'ok'
               CHECK (status IN ('ok','removed','private','embed_blocked')),
  -- YouTube API data must be refreshed or deleted within 30 days of this time.
  fetched_at   INTEGER NOT NULL
);
CREATE INDEX youtube_refresh ON youtube_sources (fetched_at);

CREATE TABLE queue_entries (
  id             INTEGER PRIMARY KEY,
  track_id       INTEGER NOT NULL REFERENCES tracks ON DELETE CASCADE,
  position       INTEGER NOT NULL,
  natural_order  INTEGER NOT NULL
);

CREATE TABLE player_state (
  only_row     INTEGER PRIMARY KEY CHECK (only_row = 1),
  current_id   INTEGER,
  position_ms  INTEGER NOT NULL DEFAULT 0,
  volume       INTEGER NOT NULL DEFAULT 70 CHECK (volume BETWEEN 0 AND 100),
  shuffle      INTEGER NOT NULL DEFAULT 0,
  repeat_mode  TEXT NOT NULL DEFAULT 'off' CHECK (repeat_mode IN ('off','all','one'))
);
INSERT INTO player_state (only_row) VALUES (1);

-- Rows live only until the user saves or cancels the import.
CREATE TABLE imports (
  id           INTEGER PRIMARY KEY,
  playlist_id  TEXT NOT NULL,
  page_token   TEXT,
  complete     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
CREATE TABLE import_items (
  id           INTEGER PRIMARY KEY,
  import_id    INTEGER NOT NULL REFERENCES imports ON DELETE CASCADE,
  video_id     TEXT NOT NULL,
  title        TEXT NOT NULL,
  artist       TEXT NOT NULL,
  duration_ms  INTEGER,
  category_id  INTEGER,
  decision     TEXT NOT NULL CHECK (decision IN ('add','duplicate','unavailable'))
);
CREATE INDEX import_items_video ON import_items (import_id, video_id);

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- 002_playlists_files_themes.sql
CREATE TABLE local_files (
  track_id  INTEGER PRIMARY KEY REFERENCES tracks ON DELETE CASCADE,
  path      TEXT NOT NULL UNIQUE,
  status    TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','missing','unreadable'))
);

CREATE TABLE playlists (
  id        INTEGER PRIMARY KEY,
  name      TEXT NOT NULL,
  position  INTEGER NOT NULL
);
CREATE TABLE playlist_entries (
  playlist_id  INTEGER NOT NULL REFERENCES playlists ON DELETE CASCADE,
  track_id     INTEGER NOT NULL REFERENCES tracks ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
) WITHOUT ROWID;
CREATE INDEX playlist_entries_track ON playlist_entries (track_id);

CREATE TABLE themes (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  design  TEXT NOT NULL CHECK (json_valid(design))
);

-- The first version stored only a mode; themes now start from a preset.
UPDATE settings
SET value = json_object('base', CASE value WHEN 'light' THEN 'morning' WHEN 'system' THEN 'system' ELSE 'night' END)
WHERE key = 'theme';

-- 003_spotify.sql
-- Songs read from a Spotify CSV, until the user saves or cancels them.
CREATE TABLE spotify_songs (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  artist       TEXT NOT NULL,
  duration_ms  INTEGER,
  spotify_id   TEXT,
  state        TEXT NOT NULL CHECK (state IN ('duplicate','search','review','add','skip')),
  -- The library song this one is, or may be.
  track_id     INTEGER REFERENCES tracks ON DELETE SET NULL,
  -- The clip chosen for it.
  video_id     TEXT
);
CREATE INDEX spotify_songs_state ON spotify_songs (state);

-- Search results are kept, so a song is never searched for twice.
CREATE TABLE spotify_clips (
  song_id      INTEGER NOT NULL REFERENCES spotify_songs ON DELETE CASCADE,
  video_id     TEXT NOT NULL,
  title        TEXT NOT NULL,
  channel      TEXT NOT NULL,
  duration_ms  INTEGER,
  category_id  INTEGER,
  score        REAL NOT NULL,
  -- YouTube API data must be refreshed or deleted within 30 days of this time.
  fetched_at   INTEGER NOT NULL,
  PRIMARY KEY (song_id, video_id)
) WITHOUT ROWID;

-- Which library song a Spotify song became, by its Spotify ID and by its name.
CREATE TABLE spotify_links (
  key       TEXT PRIMARY KEY,
  track_id  INTEGER NOT NULL REFERENCES tracks ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX spotify_links_track ON spotify_links (track_id);

-- A song from Spotify keeps its own name instead of the clip's.
ALTER TABLE youtube_sources ADD COLUMN keeps_name INTEGER NOT NULL DEFAULT 0;

-- 004_inbox.sql
-- "เพลงใหม่": videos from the Chrome extension or the Inbox playlist, until the user keeps or deletes them.
CREATE TABLE inbox_items (
  id           INTEGER PRIMARY KEY,
  video_id     TEXT NOT NULL UNIQUE CHECK (length(video_id) = 11),
  origin       TEXT NOT NULL CHECK (origin IN ('chrome','playlist')),
  -- 'other' is not in YouTube's Music category, so only the user can add it.
  state        TEXT NOT NULL DEFAULT 'unchecked' CHECK (state IN ('unchecked','music','other')),
  title        TEXT NOT NULL DEFAULT '',
  artist       TEXT NOT NULL DEFAULT '',
  duration_ms  INTEGER,
  category_id  INTEGER,
  -- A library song that is probably the same recording.
  similar_to   INTEGER REFERENCES tracks ON DELETE SET NULL,
  received_at  INTEGER NOT NULL,
  -- YouTube API data must be refreshed or deleted within 30 days of this time.
  fetched_at   INTEGER
);

-- Videos the user deleted. They never come back by themselves.
CREATE TABLE rejected_videos (
  video_id     TEXT PRIMARY KEY,
  rejected_at  INTEGER NOT NULL
) WITHOUT ROWID;

-- However a video gets into the library, it is no longer new or rejected.
CREATE TRIGGER video_added AFTER INSERT ON youtube_sources BEGIN
  DELETE FROM inbox_items WHERE video_id = new.video_id;
  DELETE FROM rejected_videos WHERE video_id = new.video_id;
END;
