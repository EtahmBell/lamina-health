-- UX follow-up: the practice's time zone (dates and "today"/"yesterday" are shown in it), and an
-- index for the per-type event reads Home makes. Mirrors the SQLite store (backend/pilot/store.py).
ALTER TABLE practices ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'America/Los_Angeles';
CREATE INDEX pilot_events_practice_type ON pilot_events(practice_id, event_type, id);
