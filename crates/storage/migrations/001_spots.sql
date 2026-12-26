CREATE TABLE spots (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    lat REAL NOT NULL CHECK (lat BETWEEN -90.0 AND 90.0),
    lng REAL NOT NULL CHECK (lng BETWEEN -180.0 AND 180.0),
    status TEXT NOT NULL CHECK (status IN ('want_to_go', 'done', 'archived')),
    summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_spots_lat_lng ON spots(lat, lng);
CREATE INDEX idx_spots_status ON spots(status);
