-- Home, boards 44-45: "Later". A reader sets one of their own Home items aside for the rest of the
-- practice's day (`deferred_day`, YYYY-MM-DD in the practice's time zone); from the next practice day it
-- is back on Home. Undo marks the row restored (one-way); rows are never deleted by the app, so every
-- deferral stays in the record. Deferring and restoring are also pilot_events.
-- Mirrors _SCHEMA_V12 in backend/pilot/store.py.
CREATE TABLE pilot_home_deferrals (
  _rowid BIGINT GENERATED ALWAYS AS IDENTITY,
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  actor TEXT NOT NULL,
  item_key TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  referral_id TEXT,
  deferred_day TEXT NOT NULL CHECK (deferred_day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  created_at TEXT NOT NULL,
  restored_at TEXT
);
CREATE INDEX pilot_home_deferrals_reader ON pilot_home_deferrals(practice_id, actor, deferred_day);
-- What was deferred, by whom and for which day is fixed; only the restore may be recorded, once.
CREATE TRIGGER pilot_home_deferrals_fixed
  BEFORE UPDATE OF id, practice_id, actor, item_key, item_kind, referral_id, deferred_day, created_at ON pilot_home_deferrals
  FOR EACH ROW EXECUTE FUNCTION lamina_forbid('a Home deferral is fixed; only its restore may be recorded');
