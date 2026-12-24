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
