-- Referral follow-ups: scheduling hand-offs. After accepting a referral the physician asks the practice's
-- scheduler (staff) to book the visit: a specific time, or a window for Front desk to pick. Staff book it in
-- the practice's own EHR (Lamina never books) and record ONE outcome here: confirmed (with the final time,
-- which may differ) or sent back (with a note). What was asked is fixed; the outcome is recorded once.
-- A new request after a send-back is a new row. Each step is also a pilot_event (visit_requested,
-- visit_confirmed, visit_returned). Nothing here sends anything outside Lamina.
-- Mirrors _SCHEMA_V13 in backend/pilot/store.py.
CREATE TABLE pilot_visit_requests (
  _rowid BIGINT GENERATED ALWAYS AS IDENTITY,
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  requested_by TEXT NOT NULL,
  when_kind TEXT NOT NULL CHECK (when_kind IN ('specific', 'window')),
  requested_time TEXT,
  window_kind TEXT CHECK (window_kind IN ('within_2_weeks', 'within_month', 'range')),
  window_start TEXT CHECK (window_start ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  window_end TEXT CHECK (window_end ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  visit_type TEXT NOT NULL CHECK (visit_type IN ('in_person', 'telehealth')),
  note TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'returned')),
  outcome_by TEXT,
  outcome_at TEXT,
  confirmed_time TEXT,
  outcome_note TEXT,
  CHECK ((when_kind = 'specific' AND requested_time IS NOT NULL) OR (when_kind = 'window' AND window_kind IS NOT NULL)),
  CHECK (status <> 'confirmed' OR confirmed_time IS NOT NULL)
);
CREATE INDEX pilot_visit_requests_referral ON pilot_visit_requests(practice_id, referral_id, _rowid);
CREATE INDEX pilot_visit_requests_open ON pilot_visit_requests(practice_id, status);
-- What was asked, by whom and when is fixed.
CREATE TRIGGER pilot_visit_requests_fixed
  BEFORE UPDATE OF id, practice_id, referral_id, requested_by, when_kind, requested_time, window_kind, window_start,
                   window_end, visit_type, note, created_at ON pilot_visit_requests
  FOR EACH ROW EXECUTE FUNCTION lamina_forbid('a visit request is fixed; record its outcome instead');
-- The outcome is recorded once: a confirmed or sent-back request never changes again.
CREATE TRIGGER pilot_visit_requests_outcome_once
  BEFORE UPDATE ON pilot_visit_requests
  FOR EACH ROW WHEN (OLD.status <> 'requested')
  EXECUTE FUNCTION lamina_forbid('a visit request''s outcome is recorded once');
