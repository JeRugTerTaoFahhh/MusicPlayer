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
