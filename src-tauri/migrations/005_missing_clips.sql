-- Set for a song that is in the library already and only needs a clip.
ALTER TABLE spotify_songs ADD COLUMN for_track INTEGER REFERENCES tracks ON DELETE CASCADE;
CREATE UNIQUE INDEX spotify_songs_for_track ON spotify_songs (for_track) WHERE for_track IS NOT NULL;
