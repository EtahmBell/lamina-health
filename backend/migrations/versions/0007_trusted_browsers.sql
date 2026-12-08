-- Two-step sign-in polish: "Trust this computer for 12 hours". One row per trusted browser. The browser
-- holds a NON-EXTRACTABLE P-256 private key (WebCrypto, never leaves that browser profile); Lamina stores
-- only its public key. A session that hasn't passed TOTP (Supabase aal1) counts as two-step verified ONLY
-- with a fresh proof signed by that key, for the same account, before `expires_at`, while `ended_at` is
-- NULL and no "sign out everywhere"/MFA reset happened after `granted_at`. Ending is a one-way update
-- (signed out, signed out everywhere, expired, MFA reset); grants and ends are pilot_events.
-- Mirrors _SCHEMA_V11 in backend/pilot/store.py.
CREATE TABLE pilot_trusted_browsers (
  _rowid BIGINT GENERATED ALWAYS AS IDENTITY,
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  public_key_jwk TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  ended_reason TEXT CHECK (ended_reason IN ('signed_out', 'signed_out_everywhere', 'expired', 'sessions_revoked'))
);
CREATE INDEX pilot_trusted_browsers_user ON pilot_trusted_browsers(user_id, ended_at);
-- The key and the window are fixed when trust is granted; only the end may be recorded, once.
CREATE TRIGGER pilot_trusted_browsers_fixed
  BEFORE UPDATE OF id, user_id, public_key_jwk, granted_at, expires_at ON pilot_trusted_browsers
  FOR EACH ROW EXECUTE FUNCTION lamina_forbid('a trusted browser''s key and window are fixed');
