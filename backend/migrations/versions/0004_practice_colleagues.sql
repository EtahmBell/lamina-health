-- Run 5: the practice's colleague directory (Network). Mirrors _SCHEMA_V10 in backend/pilot/store.py.
CREATE TABLE practice_colleagues (
  _rowid BIGINT GENERATED ALWAYS AS IDENTITY,
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  npi TEXT NOT NULL,
  display_name TEXT NOT NULL,
  specialty TEXT,
  location TEXT,
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_by TEXT,
  removed_at TEXT
);
CREATE INDEX practice_colleagues_practice ON practice_colleagues(practice_id, npi);
