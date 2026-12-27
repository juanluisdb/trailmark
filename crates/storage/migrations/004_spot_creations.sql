-- Keep the request ID after deletion so a late retry cannot resurrect a spot.
CREATE TABLE spot_creations (
    request_id TEXT PRIMARY KEY NOT NULL,
    fingerprint BLOB NOT NULL,
    spot_id TEXT UNIQUE REFERENCES spots(id) ON DELETE SET NULL
);
