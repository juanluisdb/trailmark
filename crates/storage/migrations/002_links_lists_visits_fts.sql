CREATE TABLE spot_links (
    id TEXT PRIMARY KEY,
    spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    labels TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(labels) AND json_type(labels) = 'array'),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(spot_id, url)
);
CREATE INDEX idx_spot_links_spot_id ON spot_links(spot_id);

CREATE TABLE lists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE spot_lists (
    spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    PRIMARY KEY (spot_id, list_id)
);
CREATE INDEX idx_spot_lists_list_id ON spot_lists(list_id);

CREATE TABLE visits (
    id TEXT PRIMARY KEY,
    spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
    visited_on TEXT NOT NULL,
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_visits_spot_id_visited_on ON visits(spot_id, visited_on DESC, created_at DESC);

CREATE VIRTUAL TABLE spots_fts USING fts5(
    spot_id UNINDEXED,
    title,
    summary,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE visits_fts USING fts5(
    visit_id UNINDEXED,
    spot_id UNINDEXED,
    notes,
    tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO spots_fts (spot_id, title, summary)
SELECT id, title, COALESCE(summary, '') FROM spots;
