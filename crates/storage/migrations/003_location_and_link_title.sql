ALTER TABLE spots ADD COLUMN location_label TEXT;
ALTER TABLE spot_links ADD COLUMN title TEXT;

DROP TABLE IF EXISTS spots_fts;

CREATE VIRTUAL TABLE spots_fts USING fts5(
    spot_id UNINDEXED,
    title,
    location_label,
    summary,
    tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO spots_fts (spot_id, title, location_label, summary)
SELECT id, title, COALESCE(location_label, ''), COALESCE(summary, '') FROM spots;
