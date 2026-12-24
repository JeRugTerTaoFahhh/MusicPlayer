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
