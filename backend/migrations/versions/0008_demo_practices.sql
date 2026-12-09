-- Demo v2 (hosted synthetic deployment only; docs/DEMO_V2.md): which practices are per-visitor demo
-- copies, their two demo accounts, and when each expires. Only `backend/demo_practice` reads or writes it,
-- and only under LAMINA_PROFILE=demo with LAMINA_DEMO_SESSIONS=true; in a pilot database it stays empty.
-- `claimed_at` NULL = a ready practice in the pool, not yet handed to a visitor. `ip_hash` is a salted hash
-- (never the address) for the per-IP creation limit.
CREATE TABLE demo_practices (
  practice_id TEXT PRIMARY KEY,
  physician_user_id TEXT NOT NULL UNIQUE,
  staff_user_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  expires_at TEXT NOT NULL,
  ip_hash TEXT
);
CREATE INDEX demo_practices_pool ON demo_practices(claimed_at, created_at);
CREATE INDEX demo_practices_expiry ON demo_practices(expires_at);
CREATE INDEX demo_practices_ip ON demo_practices(ip_hash, claimed_at);
