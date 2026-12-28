CREATE TABLE spot_tracks (
    id TEXT PRIMARY KEY NOT NULL,
    spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    filename TEXT NOT NULL,
    sha256 BLOB NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL,
    elevation_loss_m REAL,
    min_ele_m REAL,
    max_ele_m REAL,
    start_lat REAL NOT NULL,
    start_lng REAL NOT NULL,
    end_lat REAL NOT NULL,
    end_lng REAL NOT NULL,
    min_lat REAL NOT NULL,
    max_lat REAL NOT NULL,
    min_lng REAL NOT NULL,
    max_lng REAL NOT NULL,
    is_loop INTEGER NOT NULL,
    point_count INTEGER NOT NULL,
    preview_coords_json TEXT NOT NULL,
    detail_points_json TEXT NOT NULL,
    waypoints_json TEXT NOT NULL,
    gpx_gzip BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(spot_id, sha256)
);

CREATE INDEX idx_spot_tracks_spot_id ON spot_tracks(spot_id, created_at, id);

ALTER TABLE visits RENAME TO visits_old;
DROP INDEX IF EXISTS idx_visits_spot_id_visited_on;

CREATE TABLE visits (
    id TEXT PRIMARY KEY,
    spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
    track_id TEXT REFERENCES spot_tracks(id) ON DELETE SET NULL,
    visited_on TEXT,
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO visits (id, spot_id, track_id, visited_on, rating, notes, created_at, updated_at)
SELECT id, spot_id, NULL, visited_on, rating, notes, created_at, updated_at
FROM visits_old;

INSERT INTO visits (id, spot_id, track_id, visited_on, rating, notes, created_at, updated_at)
SELECT
    lower(
        hex(randomblob(4)) || '-' ||
        hex(randomblob(2)) || '-4' ||
        substr(hex(randomblob(2)), 2) || '-' ||
        substr('89ab', abs(random()) % 4 + 1, 1) ||
        substr(hex(randomblob(2)), 2) || '-' ||
        hex(randomblob(6))
    ),
    s.id,
    NULL,
    NULL,
    NULL,
    '',
    s.updated_at,
    s.updated_at
FROM spots s
WHERE s.status = 'done'
  AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.spot_id = s.id);

DROP TABLE visits_old;

DROP INDEX IF EXISTS idx_spots_status;
ALTER TABLE spots DROP COLUMN status;

CREATE INDEX idx_visits_spot_id_visited_on ON visits(spot_id, visited_on DESC, created_at DESC);
CREATE INDEX idx_visits_track_id ON visits(track_id);
