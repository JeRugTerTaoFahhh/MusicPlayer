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
