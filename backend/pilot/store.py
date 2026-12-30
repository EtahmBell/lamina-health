"""Persistence for the real practice pilot.

Shares the workflow SQLite file (one backup unit) but owns its own tables, and
never reads demo-workspace tables. Every pilot row is keyed by `practice_id`.
Recommendations, decisions, and events are append-only (enforced by triggers).
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from backend.workflow import WorkflowStore, workflow_store

_SCHEMA = """
CREATE TABLE IF NOT EXISTS practices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  specialty TEXT,
  website TEXT,
  address TEXT,
  phone TEXT,
  contact_email TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'archived')),
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS practice_members (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  user_id TEXT NOT NULL,
  physician_owner_scope_id TEXT REFERENCES physician_owner_scopes(id),
  role TEXT NOT NULL CHECK(role IN ('physician', 'staff')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'removed')),
  label TEXT,
  invited_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(role != 'physician' OR physician_owner_scope_id IS NOT NULL)
);
-- Pilot simplification: one active practice per account.
CREATE UNIQUE INDEX IF NOT EXISTS practice_members_one_active_per_user
  ON practice_members(user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS practice_members_practice
  ON practice_members(practice_id, status);
CREATE TABLE IF NOT EXISTS practice_invitations (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  role TEXT NOT NULL CHECK(role IN ('staff', 'physician')),
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  email TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at TEXT,
  member_id TEXT,
  revoked_at TEXT,
  revoked_by TEXT
);
CREATE TABLE IF NOT EXISTS intake_referrals (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  source TEXT NOT NULL CHECK(source IN ('manual', 'upload', 'public_form')),
  status TEXT NOT NULL CHECK(status IN (
    'received', 'triaged', 'needs_information', 'ready_for_review',
    'accepted', 'redirected', 'declined')),
  sender_json TEXT NOT NULL,
  patient_json TEXT NOT NULL,
  referral_type TEXT NOT NULL,
  reason TEXT NOT NULL,
  clinical_context TEXT,
  sender_priority TEXT,
  submitted_items_json TEXT NOT NULL DEFAULT '[]',
  received_at TEXT NOT NULL,
  entered_at TEXT NOT NULL,
  entered_by TEXT NOT NULL,
  sender_status_token_hash TEXT NOT NULL UNIQUE,
  current_recommendation_id TEXT,
  review_json TEXT,
  escalated_at TEXT,
  escalated_by TEXT,
  escalation_note TEXT,
  information_request_json TEXT,
  disposition_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS intake_referrals_practice
  ON intake_referrals(practice_id, status, received_at DESC);
CREATE TABLE IF NOT EXISTS referral_documents (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  extraction_status TEXT NOT NULL,
  extracted_pages_json TEXT,
  page_count INTEGER
);
CREATE INDEX IF NOT EXISTS referral_documents_referral
  ON referral_documents(practice_id, referral_id);
CREATE TABLE IF NOT EXISTS triage_recommendations (
  id TEXT PRIMARY KEY,
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  practice_id TEXT NOT NULL,
  recommendation_json TEXT NOT NULL,
  generator TEXT NOT NULL,
  model_id TEXT,
  rules_snapshot_id TEXT NOT NULL,
  rules_snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS triage_recommendations_referral
  ON triage_recommendations(practice_id, referral_id, created_at);
CREATE TABLE IF NOT EXISTS recommendation_decisions (
  id TEXT PRIMARY KEY,
  recommendation_id TEXT NOT NULL REFERENCES triage_recommendations(id),
  referral_id TEXT NOT NULL,
  practice_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('accepted', 'edited', 'rejected')),
  changed_fields_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS recommendation_decisions_one_per_recommendation
  ON recommendation_decisions(recommendation_id);
CREATE TABLE IF NOT EXISTS pilot_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  practice_id TEXT,
  owner_scope_id TEXT,
  referral_id TEXT,
  actor TEXT NOT NULL,
  autonomy TEXT NOT NULL CHECK(autonomy IN ('automatic', 'human')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pilot_events_practice ON pilot_events(practice_id, id);
CREATE INDEX IF NOT EXISTS pilot_events_type ON pilot_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS pilot_events_actor ON pilot_events(actor, event_type, id);

CREATE TRIGGER IF NOT EXISTS pilot_events_no_update BEFORE UPDATE ON pilot_events
BEGIN SELECT RAISE(ABORT, 'pilot_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS pilot_events_no_delete BEFORE DELETE ON pilot_events
BEGIN SELECT RAISE(ABORT, 'pilot_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS triage_recommendations_no_update
BEFORE UPDATE ON triage_recommendations
BEGIN SELECT RAISE(ABORT, 'triage recommendations are immutable'); END;
CREATE TRIGGER IF NOT EXISTS triage_recommendations_no_delete
BEFORE DELETE ON triage_recommendations
BEGIN SELECT RAISE(ABORT, 'triage recommendations are immutable'); END;
CREATE TRIGGER IF NOT EXISTS recommendation_decisions_no_update
BEFORE UPDATE ON recommendation_decisions
BEGIN SELECT RAISE(ABORT, 'recommendation decisions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS recommendation_decisions_no_delete
BEFORE DELETE ON recommendation_decisions
BEGIN SELECT RAISE(ABORT, 'recommendation decisions are immutable'); END;
"""

_SCHEMA_V2 = """
CREATE TABLE IF NOT EXISTS sender_links (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK(purpose IN ('submission', 'information_request')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS sender_links_referral ON sender_links(practice_id, referral_id);
CREATE TABLE IF NOT EXISTS missing_information_requests (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  items_json TEXT NOT NULL,
  recipient TEXT,
  channel TEXT NOT NULL CHECK(channel IN ('email', 'manual')),
  subject TEXT NOT NULL,
  draft_message TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN (
    'draft', 'approved', 'sent', 'partially_resolved', 'resolved', 'cancelled')),
  created_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  sent_at TEXT,
  sent_via TEXT,
  sender_link_id TEXT REFERENCES sender_links(id),
  resolved_at TEXT,
  cancelled_at TEXT,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mir_referral ON missing_information_requests(practice_id, referral_id);
CREATE TABLE IF NOT EXISTS sender_responses (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  sender_link_id TEXT NOT NULL REFERENCES sender_links(id),
  message TEXT,
  items_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outbound_messages (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT,
  adapter TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_questions (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  proposal_rule_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  question TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK(status IN ('pending', 'confirmed', 'edited', 'depends', 'ignored', 'rejected')),
  answer_note TEXT,
  last_shown_at TEXT,
  answered_by TEXT,
  answered_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(practice_id, signature)
);
CREATE TABLE IF NOT EXISTS public_profiles (
  practice_id TEXT PRIMARY KEY REFERENCES practices(id),
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('draft', 'published', 'unpublished')),
  settings_json TEXT NOT NULL DEFAULT '{}',
  current_snapshot_id TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS public_profile_snapshots (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  published_by TEXT NOT NULL,
  published_at TEXT NOT NULL,
  UNIQUE(practice_id, version)
);
CREATE TRIGGER IF NOT EXISTS public_snapshots_no_update BEFORE UPDATE ON public_profile_snapshots
BEGIN SELECT RAISE(ABORT, 'public snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS public_snapshots_no_delete BEFORE DELETE ON public_profile_snapshots
BEGIN SELECT RAISE(ABORT, 'public snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS outbound_messages_no_update BEFORE UPDATE ON outbound_messages
BEGIN SELECT RAISE(ABORT, 'outbound messages are immutable'); END;
"""

# Step 16 (additive). An unchanged recommendation after a re-triage inherits the human
# decision on the previous one; the carry-over is its own append-only record so
# `recommendation_decisions` keeps holding only real human decisions.
_SCHEMA_V3 = """
CREATE TABLE IF NOT EXISTS recommendation_carryovers (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  recommendation_id TEXT NOT NULL UNIQUE REFERENCES triage_recommendations(id),
  from_recommendation_id TEXT NOT NULL REFERENCES triage_recommendations(id),
  decision_id TEXT NOT NULL REFERENCES recommendation_decisions(id),
  nonmaterial_changes_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS recommendation_carryovers_no_update
BEFORE UPDATE ON recommendation_carryovers
BEGIN SELECT RAISE(ABORT, 'carryovers are append-only'); END;
CREATE TRIGGER IF NOT EXISTS recommendation_carryovers_no_delete
BEFORE DELETE ON recommendation_carryovers
BEGIN SELECT RAISE(ABORT, 'carryovers are append-only'); END;
"""

# Step 17 (additive): the physician agent's lifecycle and guided-setup state, and versioned
# snapshots of the confirmed representation. Snapshots are append-only.
_SCHEMA_V4 = """
CREATE TABLE IF NOT EXISTS agent_lifecycle (
  practice_id TEXT NOT NULL REFERENCES practices(id),
  owner_scope_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('initializing', 'shadow')),
  setup_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  shadow_at TEXT,
  PRIMARY KEY (practice_id, owner_scope_id)
);
CREATE TABLE IF NOT EXISTS representation_versions (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  owner_scope_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(practice_id, owner_scope_id, version)
);
CREATE TRIGGER IF NOT EXISTS representation_versions_no_update BEFORE UPDATE ON representation_versions
BEGIN SELECT RAISE(ABORT, 'representation versions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS representation_versions_no_delete BEFORE DELETE ON representation_versions
BEGIN SELECT RAISE(ABORT, 'representation versions are append-only'); END;
"""

# Triage sign-off model (additive). The physician's accept/redirect/decline IS the sign-off
# on the triage; there is no separate approval step. Before deciding, a physician may correct
# fit, priority or visit type: each correction is its own append-only row. Every decision
# stores what the agent recommended at that moment, the representation version it used, the
# physician's corrections and the final decision, separate from anything staff did.
# Older `recommendation_decisions` / `recommendation_carryovers` rows are kept unchanged.
_SCHEMA_V5 = """
CREATE TABLE IF NOT EXISTS triage_corrections (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  recommendation_id TEXT NOT NULL REFERENCES triage_recommendations(id),
  field TEXT NOT NULL CHECK(field IN ('fit', 'suggested_priority', 'suggested_modality')),
  from_value TEXT NOT NULL,
  to_value TEXT NOT NULL,
  agent_value TEXT NOT NULL,
  reason TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK(actor_role = 'physician'),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS triage_corrections_referral ON triage_corrections(practice_id, referral_id, created_at);
CREATE TRIGGER IF NOT EXISTS triage_corrections_no_update BEFORE UPDATE ON triage_corrections
BEGIN SELECT RAISE(ABORT, 'triage corrections are append-only'); END;
CREATE TRIGGER IF NOT EXISTS triage_corrections_no_delete BEFORE DELETE ON triage_corrections
BEGIN SELECT RAISE(ABORT, 'triage corrections are append-only'); END;
CREATE TABLE IF NOT EXISTS referral_signoffs (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL UNIQUE REFERENCES intake_referrals(id),
  recommendation_id TEXT REFERENCES triage_recommendations(id),
  recommendation_json TEXT,
  representation_version_id TEXT,
  rules_snapshot_id TEXT,
  corrections_json TEXT NOT NULL DEFAULT '[]',
  effective_triage_json TEXT,
  decision TEXT NOT NULL CHECK(decision IN ('accept', 'redirect', 'decline')),
  reason TEXT,
  redirect_to TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK(actor_role = 'physician'),
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS referral_signoffs_no_update BEFORE UPDATE ON referral_signoffs
BEGIN SELECT RAISE(ABORT, 'referral sign-offs are append-only'); END;
CREATE TRIGGER IF NOT EXISTS referral_signoffs_no_delete BEFORE DELETE ON referral_signoffs
BEGIN SELECT RAISE(ABORT, 'referral sign-offs are append-only'); END;
CREATE TABLE IF NOT EXISTS referral_views (
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  last_event_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (referral_id, user_id)
);
"""

# Step 17 cleanup (additive). Which option a physician chose when their earlier correction
# conflicts with a newer rule version on a referral. Append-only.
_SCHEMA_V6 = """
CREATE TABLE IF NOT EXISTS correction_conflict_resolutions (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  field TEXT NOT NULL CHECK(field IN ('fit', 'suggested_priority', 'suggested_modality')),
  corrected_value TEXT NOT NULL,
  rule_value TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  choice TEXT NOT NULL CHECK(choice IN ('keep_correction', 'apply_rule')),
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK(actor_role = 'physician'),
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS correction_conflict_resolutions_no_update BEFORE UPDATE ON correction_conflict_resolutions
BEGIN SELECT RAISE(ABORT, 'conflict resolutions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS correction_conflict_resolutions_no_delete BEFORE DELETE ON correction_conflict_resolutions
BEGIN SELECT RAISE(ABORT, 'conflict resolutions are append-only'); END;
"""

# Step 18 (additive): per-physician capability states, an append-only audit of every change,
# practice-wide maximums, what the agent prepared (shadow records are never shown to referring
# offices and never sent), and flags on agent-prepared items.
_SCHEMA_V7 = """
CREATE TABLE IF NOT EXISTS capability_states (
  practice_id TEXT NOT NULL REFERENCES practices(id),
  owner_scope_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('off', 'shadow', 'active')),
  config_json TEXT NOT NULL DEFAULT '{}',
  representation_version_id TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (practice_id, owner_scope_id, capability)
);
CREATE TABLE IF NOT EXISTS capability_events (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  owner_scope_id TEXT,
  capability TEXT,
  event_type TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT,
  reason TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  representation_version_id TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS capability_events_owner ON capability_events(practice_id, owner_scope_id, created_at);
CREATE TRIGGER IF NOT EXISTS capability_events_no_update BEFORE UPDATE ON capability_events
BEGIN SELECT RAISE(ABORT, 'capability events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS capability_events_no_delete BEFORE DELETE ON capability_events
BEGIN SELECT RAISE(ABORT, 'capability events are append-only'); END;
CREATE TABLE IF NOT EXISTS practice_capability_limits (
  practice_id TEXT NOT NULL REFERENCES practices(id),
  capability TEXT NOT NULL,
  max_state TEXT NOT NULL CHECK(max_state IN ('off', 'shadow', 'active')),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (practice_id, capability)
);
CREATE TABLE IF NOT EXISTS agent_prepared_items (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  owner_scope_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  referral_id TEXT,
  mode TEXT NOT NULL CHECK(mode IN ('shadow', 'active')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  object_id TEXT,
  -- Shadow records exist only for the physician's review: never shown to referring offices,
  -- never sent. Always 1 for mode = 'shadow'.
  never_sent INTEGER NOT NULL DEFAULT 1,
  representation_version_id TEXT,
  created_at TEXT NOT NULL,
  CHECK (mode = 'active' OR never_sent = 1)
);
CREATE INDEX IF NOT EXISTS agent_prepared_items_owner ON agent_prepared_items(practice_id, owner_scope_id, capability, created_at);
CREATE TRIGGER IF NOT EXISTS agent_prepared_items_no_update BEFORE UPDATE ON agent_prepared_items
BEGIN SELECT RAISE(ABORT, 'agent-prepared items are append-only'); END;
CREATE TRIGGER IF NOT EXISTS agent_prepared_items_no_delete BEFORE DELETE ON agent_prepared_items
BEGIN SELECT RAISE(ABORT, 'agent-prepared items are append-only'); END;
CREATE TABLE IF NOT EXISTS agent_item_flags (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  owner_scope_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES agent_prepared_items(id),
  serious INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_by TEXT,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_item_flags_owner ON agent_item_flags(practice_id, owner_scope_id, capability);
"""

# Accounts and access (go-live prep, run 1).
_SCHEMA_V8 = """
-- Per-account session safety: sessions issued before `sessions_revoked_at` are refused (sign out
-- everywhere, deactivation, MFA reset); a second factor verified before `mfa_reset_at` no longer
-- counts. `mfa_enrolled_at` is when Lamina first saw this account pass MFA (audit).
CREATE TABLE IF NOT EXISTS pilot_account_security (
  user_id TEXT PRIMARY KEY,
  sessions_revoked_at TEXT,
  mfa_reset_at TEXT,
  mfa_enrolled_at TEXT,
  updated_at TEXT NOT NULL
);
-- Operator (Lamina team) invitations to set up a NEW practice: bound to an email and an NPI.
CREATE TABLE IF NOT EXISTS pilot_access_invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  npi TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at TEXT,
  approved_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT
);
-- Lost-authenticator recovery: only the member can open a request (from their own signed-in
-- session); only a Lamina operator can complete it. Practice admins can do neither.
CREATE TABLE IF NOT EXISTS mfa_recovery_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  practice_id TEXT,
  reason TEXT,
  status TEXT NOT NULL CHECK(status IN ('open', 'completed', 'declined')),
  created_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS mfa_recovery_one_open
  ON mfa_recovery_requests(user_id) WHERE status = 'open';
"""

_INVITATIONS_TABLE = """CREATE TABLE IF NOT EXISTS practice_invitations (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  role TEXT NOT NULL CHECK(role IN ('staff', 'physician')),
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  email TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at TEXT,
  member_id TEXT,
  revoked_at TEXT,
  revoked_by TEXT
)"""
_INVITATION_COLUMNS = (
    "id", "practice_id", "role", "token_hash", "label", "email", "created_by", "created_at",
    "expires_at", "accepted_by_user_id", "accepted_at", "member_id", "revoked_at", "revoked_by",
)

# A raw sender access link path (`/r/<token>`). Tokens are urlsafe base64, >= 20 chars.
# Run 3: the intake pipeline (inbox items and their documents, inbound addresses and webhook
# receipts) and basic patient identity (a record per practice; merges are audited and reversible).
_SCHEMA_V9 = """
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  date_of_birth TEXT,
  phone_digits TEXT,
  mrn TEXT,
  merged_into_id TEXT REFERENCES patients(id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS patients_practice_dob ON patients(practice_id, date_of_birth);
CREATE INDEX IF NOT EXISTS patients_practice_name ON patients(practice_id, name_key);
CREATE TABLE IF NOT EXISTS patient_merges (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  action TEXT NOT NULL CHECK(action IN ('merge', 'unmerge')),
  survivor_id TEXT NOT NULL REFERENCES patients(id),
  merged_id TEXT NOT NULL REFERENCES patients(id),
  referral_ids_json TEXT NOT NULL,
  reverses_id TEXT REFERENCES patient_merges(id),
  reason TEXT,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS patient_merges_no_update BEFORE UPDATE ON patient_merges
BEGIN SELECT RAISE(ABORT, 'patient merges are append-only'); END;
CREATE TRIGGER IF NOT EXISTS patient_merges_no_delete BEFORE DELETE ON patient_merges
BEGIN SELECT RAISE(ABORT, 'patient merges are append-only'); END;
CREATE TABLE IF NOT EXISTS practice_inbound_addresses (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  channel TEXT NOT NULL CHECK(channel IN ('fax', 'email')),
  address TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intake_items (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  channel TEXT NOT NULL CHECK(channel IN ('upload', 'fax', 'email', 'public_form')),
  status TEXT NOT NULL CHECK(status IN ('received', 'extracted', 'needs_review', 'routed', 'split', 'dismissed')),
  provider TEXT,
  provider_message_id TEXT,
  from_address TEXT,
  to_address TEXT,
  subject TEXT,
  received_at TEXT NOT NULL,
  received_by TEXT NOT NULL,
  parent_item_id TEXT REFERENCES intake_items(id),
  page_from INTEGER,
  page_to INTEGER,
  extraction_json TEXT,
  suggestions_json TEXT,
  routed_kind TEXT CHECK(routed_kind IN ('new_referral', 'attached', 'request_reply')),
  routed_referral_id TEXT REFERENCES intake_referrals(id),
  routed_request_id TEXT REFERENCES missing_information_requests(id),
  patient_id TEXT REFERENCES patients(id),
  dismissed_reason TEXT,
  dismissed_note TEXT,
  handled_by TEXT,
  handled_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS intake_items_practice_status ON intake_items(practice_id, status, received_at);
CREATE TABLE IF NOT EXISTS intake_documents (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  item_id TEXT NOT NULL REFERENCES intake_items(id),
  role TEXT NOT NULL CHECK(role IN ('file', 'email_body')),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  extraction_status TEXT NOT NULL,
  extractor TEXT,
  pages_json TEXT,
  page_count INTEGER,
  page_offset INTEGER NOT NULL DEFAULT 0,
  referral_document_id TEXT REFERENCES referral_documents(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS intake_documents_item ON intake_documents(practice_id, item_id);
CREATE TABLE IF NOT EXISTS inbound_webhook_receipts (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK(channel IN ('fax', 'email')),
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  practice_id TEXT REFERENCES practices(id),
  outcome TEXT NOT NULL CHECK(outcome IN ('accepted', 'unroutable')),
  item_id TEXT REFERENCES intake_items(id),
  received_at TEXT NOT NULL,
  UNIQUE(provider, provider_event_id)
);
CREATE TRIGGER IF NOT EXISTS inbound_webhook_receipts_no_update BEFORE UPDATE ON inbound_webhook_receipts
BEGIN SELECT RAISE(ABORT, 'webhook receipts are append-only'); END;
CREATE TRIGGER IF NOT EXISTS inbound_webhook_receipts_no_delete BEFORE DELETE ON inbound_webhook_receipts
BEGIN SELECT RAISE(ABORT, 'webhook receipts are append-only'); END;
"""


# Run 5: the practice's colleague directory (Network). A colleague is added by NPI from the national
# registry (NPPES); the row records who added them and when. Removal is a soft delete (audited).
_SCHEMA_V10 = """
CREATE TABLE IF NOT EXISTS practice_colleagues (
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
CREATE INDEX IF NOT EXISTS practice_colleagues_practice ON practice_colleagues(practice_id, npi);
"""

# Two-step sign-in polish (migration 0007): "Trust this computer for 12 hours". The browser keeps a
# non-extractable private key; only its public key is stored. The key and window are fixed; the end is
# recorded once. Mirrors backend/migrations/versions/0007_trusted_browsers.sql.
_SCHEMA_V11 = """
CREATE TABLE IF NOT EXISTS pilot_trusted_browsers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  public_key_jwk TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  ended_reason TEXT CHECK (ended_reason IN ('signed_out', 'signed_out_everywhere', 'expired', 'sessions_revoked'))
);
CREATE INDEX IF NOT EXISTS pilot_trusted_browsers_user ON pilot_trusted_browsers(user_id, ended_at);
CREATE TRIGGER IF NOT EXISTS pilot_trusted_browsers_fixed
BEFORE UPDATE OF id, user_id, public_key_jwk, granted_at, expires_at ON pilot_trusted_browsers
BEGIN SELECT RAISE(ABORT, 'a trusted browser''s key and window are fixed'); END;
"""

# Home, boards 44-45 (migration 0009): "Later" -- an item set aside for the rest of the practice's day.
_SCHEMA_V12 = """
CREATE TABLE IF NOT EXISTS pilot_home_deferrals (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  actor TEXT NOT NULL,
  item_key TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  referral_id TEXT,
  deferred_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  restored_at TEXT
);
CREATE INDEX IF NOT EXISTS pilot_home_deferrals_reader ON pilot_home_deferrals(practice_id, actor, deferred_day);
CREATE TRIGGER IF NOT EXISTS pilot_home_deferrals_fixed
BEFORE UPDATE OF id, practice_id, actor, item_key, item_kind, referral_id, deferred_day, created_at ON pilot_home_deferrals
BEGIN SELECT RAISE(ABORT, 'a Home deferral is fixed; only its restore may be recorded'); END;
"""

# Referral follow-ups (migration 0010): scheduling hand-offs -- what was asked is fixed, the outcome recorded once.
_SCHEMA_V13 = """
CREATE TABLE IF NOT EXISTS pilot_visit_requests (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id),
  referral_id TEXT NOT NULL REFERENCES intake_referrals(id),
  requested_by TEXT NOT NULL,
  when_kind TEXT NOT NULL CHECK (when_kind IN ('specific', 'window')),
  requested_time TEXT,
  window_kind TEXT CHECK (window_kind IN ('within_2_weeks', 'within_month', 'range')),
  window_start TEXT,
  window_end TEXT,
  visit_type TEXT NOT NULL CHECK (visit_type IN ('in_person', 'telehealth')),
  note TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'returned')),
  outcome_by TEXT,
  outcome_at TEXT,
  confirmed_time TEXT,
  outcome_note TEXT
);
CREATE INDEX IF NOT EXISTS pilot_visit_requests_referral ON pilot_visit_requests(practice_id, referral_id);
CREATE TRIGGER IF NOT EXISTS pilot_visit_requests_fixed
BEFORE UPDATE OF id, practice_id, referral_id, requested_by, when_kind, requested_time, window_kind, window_start,
                 window_end, visit_type, note, created_at ON pilot_visit_requests
BEGIN SELECT RAISE(ABORT, 'a visit request is fixed; record its outcome instead'); END;
CREATE TRIGGER IF NOT EXISTS pilot_visit_requests_outcome_once
BEFORE UPDATE ON pilot_visit_requests WHEN OLD.status <> 'requested'
BEGIN SELECT RAISE(ABORT, 'a visit request''s outcome is recorded once'); END;
"""

SENDER_LINK_PATTERN = re.compile(r"/r/[A-Za-z0-9_-]{20,200}")
# The same link including any scheme/host prefix, for restoring templates.
_FULL_SENDER_LINK = re.compile(r"(?:https?://[^\s/]+)?/r/[A-Za-z0-9_-]{20,200}")
REDACTED_LINK = "/r/[secure link removed]"


def redact_sender_links(text: str | None) -> str | None:
    """Remove any raw sender access token from text that is about to be stored or shown."""
    return SENDER_LINK_PATTERN.sub(REDACTED_LINK, text) if text else text


# Invitations (practice members and new practices) expire after a week.
INVITATION_TTL_DAYS = 7


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_urlsafe(12)}"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _loads(value: str | None, default: Any = None) -> Any:
    return json.loads(value) if value else default


class PilotStore:
    def __init__(self, path: Path | None = None, workflow: WorkflowStore | None = None) -> None:
        # Constructing the workflow store first guarantees the shared tables
        # (owner scopes, claims, canonical rule store) and their migrations exist.
        self.workflow = workflow or (WorkflowStore(path) if path else workflow_store)
        self.path = self.workflow.path
        # Postgres (run 2): the schema and every guarantee live in Alembic migrations
        # (backend/migrations); the workflow store already checked the database is at head.
        self.url = getattr(self.workflow, "url", None)
        self.key = getattr(self.workflow, "key", str(self.path))
        if self.url:
            return
        with self._connect() as db:
            db.executescript(_SCHEMA)
            db.executescript(_SCHEMA_V2)
            db.executescript(_SCHEMA_V3)
            self._add_column(db, "intake_referrals", "submitted_referral_type", "TEXT")
            self._scrub_stored_sender_tokens(db)
            db.executescript(_SCHEMA_V4)
            # Rule layers: practice-wide statements, or one physician's own (Step 17).
            self._add_column(db, "physician_referral_preferences", "layer", "TEXT NOT NULL DEFAULT 'practice'")
            self._add_column(db, "physician_referral_preferences", "owner_scope_id", "TEXT")
            self._add_column(db, "practices", "allow_physician_loosening", "INTEGER NOT NULL DEFAULT 0")
            self._add_column(db, "triage_recommendations", "representation_version_id", "TEXT")
            # Practice admins (membership + settings). The creator is admin by default; several
            # physicians may be admins. Backfilled once for practices that have no admin yet.
            self._add_column(db, "practice_members", "is_admin", "INTEGER NOT NULL DEFAULT 0")
            db.execute(
                "UPDATE practice_members SET is_admin = 1 WHERE role = 'physician' AND status = 'active' "
                "AND user_id = (SELECT created_by_user_id FROM practices WHERE practices.id = practice_members.practice_id) "
                "AND NOT EXISTS (SELECT 1 FROM practice_members admin WHERE admin.practice_id = practice_members.practice_id "
                "AND admin.is_admin = 1 AND admin.status = 'active')"
            )
            db.executescript(_SCHEMA_V5)
            # Staff paperwork hand-off to the physician: {"kind": "ready" | "flag", note, by, role, at}.
            self._add_column(db, "intake_referrals", "handoff_json", "TEXT")
            db.executescript(_SCHEMA_V6)
            db.executescript(_SCHEMA_V7)
            # Who wrote and who confirmed each rule version. `author_source` says how we know:
            # 'recorded' (written with the version), 'backfilled' (from older records), 'unknown'.
            self._add_column(db, "physician_referral_preferences", "created_by", "TEXT")
            self._add_column(db, "physician_referral_preferences", "confirmed_by", "TEXT")
            self._add_column(db, "physician_referral_preferences", "author_source", "TEXT")
            self._backfill_rule_authors(db)
            # Step 18 follow-up: every resolved "this was wrong" flag carries the physician's note.
            self._add_column(db, "agent_item_flags", "resolution_note", "TEXT")
            self._rebuild_invitations(db)
            db.executescript(_SCHEMA_V8)
            # Run 2: whose learning question this is (NULL = practice-wide, for an admin).
            self._add_column(db, "learning_questions", "owner_scope_id", "TEXT")
            # Run 2: per-practice idle sign-out (minutes; 15-60, admins change it, audited).
            self._add_column(db, "practices", "idle_timeout_minutes", "INTEGER NOT NULL DEFAULT 30")
            # Run 3: the intake pipeline and patient identity.
            db.executescript(_SCHEMA_V9)
            self._add_column(db, "intake_referrals", "patient_id", "TEXT REFERENCES patients(id)")
            db.execute("CREATE INDEX IF NOT EXISTS intake_referrals_patient ON intake_referrals(practice_id, patient_id)")
            # Run 5: the colleague directory (Network).
            db.executescript(_SCHEMA_V10)
            # UX follow-up (migration 0005): the practice's time zone; Home's per-type event reads.
            self._add_column(db, "practices", "time_zone", "TEXT NOT NULL DEFAULT 'America/Los_Angeles'")
            db.execute("CREATE INDEX IF NOT EXISTS pilot_events_practice_type ON pilot_events(practice_id, event_type, id)")
            # ux-agent (migration 0006): a statement may name the broader statement it narrows; part of
            # the version's content, so immutable like it.
            self._add_column(db, "physician_referral_preferences", "refines_json", "TEXT")
            db.execute(
                "CREATE TRIGGER IF NOT EXISTS referral_preferences_refines_immutable "
                "BEFORE UPDATE OF refines_json ON physician_referral_preferences "
                "FOR EACH ROW WHEN OLD.scope = 'practice' "
                "BEGIN SELECT RAISE(ABORT, 'practice rule content is immutable; create a new version'); END")
            # Two-step sign-in polish (migration 0007): trusted browsers.
            db.executescript(_SCHEMA_V11)
            # Home, boards 44-45 (migration 0009): Later.
            db.executescript(_SCHEMA_V12)
            # Referral follow-ups (migration 0010): scheduling hand-offs.
            db.executescript(_SCHEMA_V13)

    @staticmethod
    def _rebuild_invitations(db: sqlite3.Connection) -> None:
        """One-time, idempotent: invitations gain a physician role, the invited email, the member
        they became and who revoked them. SQLite can't widen a CHECK, so the table is rebuilt
        (nothing references it). Older pending invitations have no email and can't be accepted."""
        row = db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'practice_invitations'").fetchone()
        if not row or "'physician'" in row[0]:
            return
        old = {r[1] for r in db.execute("PRAGMA table_info(practice_invitations)")}
        columns = [c for c in _INVITATION_COLUMNS if c in old]
        db.execute("ALTER TABLE practice_invitations RENAME TO practice_invitations_v1")
        db.execute(_INVITATIONS_TABLE.replace("IF NOT EXISTS ", ""))
        db.execute(f"INSERT INTO practice_invitations ({', '.join(columns)}) "
                   f"SELECT {', '.join(columns)} FROM practice_invitations_v1")
        db.execute("DROP TABLE practice_invitations_v1")

    @staticmethod
    def _add_column(db: sqlite3.Connection, table: str, column: str, declaration: str) -> None:
        columns = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
        if column not in columns:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declaration}")

    @staticmethod
    def _backfill_rule_authors(db: sqlite3.Connection) -> None:
        """One-time, idempotent: fill rule-version authors written before they were stored.
        The author is the actor saved with the version (provenance) or, failing that, the
        version's creation event. The confirmer is the actor of the event that confirmed it.
        When neither record exists the version is marked 'unknown': nothing is guessed."""
        rows = db.execute(
            "SELECT id, provenance_json, confirmed_at FROM physician_referral_preferences "
            "WHERE scope = 'practice' AND author_source IS NULL").fetchall()
        for row in rows:
            provenance = _loads(row["provenance_json"], {}) or {}
            author = provenance.get("actor")
            if not author:
                event = db.execute(
                    "SELECT actor FROM pilot_events WHERE json_extract(metadata_json, '$.rule_id') = ? "
                    "AND json_extract(metadata_json, '$.version') IS NOT NULL ORDER BY id LIMIT 1", (row["id"],)).fetchone()
                author = event["actor"] if event else None
            confirmer = None
            if row["confirmed_at"]:
                event = db.execute(
                    "SELECT actor FROM pilot_events WHERE json_extract(metadata_json, '$.rule_id') = ? "
                    "AND json_extract(metadata_json, '$.operational_status') = 'confirmed' ORDER BY id DESC LIMIT 1",
                    (row["id"],)).fetchone()
                confirmer = event["actor"] if event else None
            db.execute(
                "UPDATE physician_referral_preferences SET created_by = ?, confirmed_by = ?, author_source = ? WHERE id = ?",
                (author, confirmer, "backfilled" if author else "unknown", row["id"]))

    def _scrub_stored_sender_tokens(self, db: sqlite3.Connection) -> None:
        """One-time, idempotent repair of rows written before Step 16, when an approved
        request's body (including its raw `/r/<token>` link) was saved back into
        `missing_information_requests.draft_message` and the dev outbox.

        * The saved request text is restored to its template (`{status_link}` placeholder).
        * Every link that appeared in stored text is REVOKED: it was exposed, so it must not
          keep working. Staff can issue a fresh link from the request ("New secure link").
        * Dev-outbox bodies are redacted. That table is otherwise immutable; its no-update
          trigger is lifted only for this redaction and restored in the same transaction.
        Each repair is recorded as a `sender_tokens_redacted` event (counts and ids only).
        """
        requests = [dict(row) for row in db.execute(
            "SELECT id, practice_id, draft_message FROM missing_information_requests WHERE draft_message LIKE '%/r/%'"
        ).fetchall() if SENDER_LINK_PATTERN.search(row["draft_message"])]
        outbox = [dict(row) for row in db.execute(
            "SELECT id, practice_id, body FROM outbound_messages WHERE body LIKE '%/r/%'"
        ).fetchall() if SENDER_LINK_PATTERN.search(row["body"])]
        if not requests and not outbox:
            return
        now = now_iso()
        texts = [row["draft_message"] for row in requests] + [row["body"] for row in outbox]
        hashes = {hash_token(match.group(0)[3:]) for text in texts for match in SENDER_LINK_PATTERN.finditer(text)}
        revoked = 0
        for token_hash in sorted(hashes):
            revoked += db.execute(
                "UPDATE sender_links SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL", (now, token_hash),
            ).rowcount
        for row in requests:
            template = _FULL_SENDER_LINK.sub("{status_link}", row["draft_message"])
            db.execute("UPDATE missing_information_requests SET draft_message = ? WHERE id = ?", (template, row["id"]))
        if outbox:
            db.execute("DROP TRIGGER IF EXISTS outbound_messages_no_update")
            for row in outbox:
                db.execute("UPDATE outbound_messages SET body = ? WHERE id = ?", (redact_sender_links(row["body"]), row["id"]))
            db.execute(
                "CREATE TRIGGER outbound_messages_no_update BEFORE UPDATE ON outbound_messages "
                "BEGIN SELECT RAISE(ABORT, 'outbound messages are immutable'); END"
            )
        for practice_id in sorted({row["practice_id"] for row in [*requests, *outbox]}):
            self.append_event(
                "sender_tokens_redacted", actor="system:migration", autonomy="automatic", practice_id=practice_id,
                metadata={
                    "requests": [row["id"] for row in requests if row["practice_id"] == practice_id],
                    "outbox_messages": sum(1 for row in outbox if row["practice_id"] == practice_id),
                    "links_revoked": revoked,
                },
                db=db,
            )

    def _connect(self) -> sqlite3.Connection:
        if self.url:
            from backend.database import connect

            return connect(self.url)  # type: ignore[return-value]  # same interface, Postgres
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    # ------------------------------------------------------------- generic rows

    def fetch_all(self, sql: str, values: tuple | list = ()) -> list[dict]:
        with self._connect() as db:
            return [dict(row) for row in db.execute(sql, values).fetchall()]

    def fetch_one(self, sql: str, values: tuple | list = ()) -> dict | None:
        with self._connect() as db:
            row = db.execute(sql, values).fetchone()
        return dict(row) if row else None

    def execute(self, statements: list[tuple[str, tuple | list]], events: list[dict] | None = None) -> int:
        """Run several writes plus their pilot events in ONE transaction.
        Returns the rowcount of the first statement (used as an optimistic guard:
        if it is 0 the whole transaction is rolled back)."""
        with self._connect() as db:
            first = None
            for sql, values in statements:
                count = db.execute(sql, values).rowcount
                if first is None:
                    first = count
                    if count == 0:
                        db.rollback()
                        return 0
            for event in events or []:
                self.append_event(
                    event["event_type"], actor=event["actor"],
                    autonomy=event.get("autonomy", "human"), practice_id=event.get("practice_id"),
                    referral_id=event.get("referral_id"), metadata=event.get("metadata"), db=db,
                )
        return first or 0

    # ------------------------------------------------------------------ events

    def append_event(
        self,
        event_type: str,
        *,
        actor: str,
        autonomy: str = "human",
        practice_id: str | None = None,
        owner_scope_id: str | None = None,
        referral_id: str | None = None,
        metadata: dict | None = None,
        db: sqlite3.Connection | None = None,
    ) -> None:
        statement = (
            "INSERT INTO pilot_events (event_type, practice_id, owner_scope_id, referral_id, "
            "actor, autonomy, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        values = (
            event_type, practice_id, owner_scope_id, referral_id, actor, autonomy,
            json.dumps(metadata or {}, sort_keys=True), now_iso(),
        )
        if db is not None:
            db.execute(statement, values)
            return
        with self._connect() as own:
            own.execute(statement, values)

    def events(
        self,
        *,
        practice_id: str | None = None,
        event_type: str | None = None,
        referral_id: str | None = None,
        actor: str | None = None,
    ) -> list[dict]:
        clauses, values = [], []
        for column, value in (
            ("practice_id", practice_id), ("event_type", event_type),
            ("referral_id", referral_id), ("actor", actor),
        ):
            if value is not None:
                clauses.append(f"{column} = ?")
                values.append(value)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as db:
            rows = db.execute(f"SELECT * FROM pilot_events {where} ORDER BY id", values).fetchall()
        return [{**dict(row), "metadata": _loads(row["metadata_json"], {})} for row in rows]

    def last_event_at(self, actor: str, event_type: str) -> str | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT created_at FROM pilot_events WHERE actor = ? AND event_type = ? "
                "ORDER BY id DESC LIMIT 1",
                (actor, event_type),
            ).fetchone()
        return row["created_at"] if row else None

    # --------------------------------------------------------------- practices

    def create_practice(
        self, *, user_id: str, owner_scope_id: str, fields: dict[str, Any]
    ) -> tuple[dict, dict]:
        now = now_iso()
        practice_id, member_id = new_id("prc"), new_id("mem")
        with self._connect() as db:
            db.execute(
                "INSERT INTO practices (id, name, specialty, website, address, phone, "
                "contact_email, status, created_by_user_id, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
                (
                    practice_id, fields["name"], fields.get("specialty"), fields.get("website"),
                    fields.get("address"), fields.get("phone"), fields.get("contact_email"),
                    user_id, now, now,
                ),
            )
            db.execute(
                "INSERT INTO practice_members (id, practice_id, user_id, physician_owner_scope_id, "
                "role, status, label, invited_by, created_at, updated_at, is_admin) "
                "VALUES (?, ?, ?, ?, 'physician', 'active', NULL, NULL, ?, ?, 1)",
                (member_id, practice_id, user_id, owner_scope_id, now, now),
            )
            self.append_event(
                "practice_created", actor=f"user:{user_id}", practice_id=practice_id,
                owner_scope_id=owner_scope_id, metadata={"name": fields["name"]}, db=db,
            )
        return self.practice(practice_id), self.membership_for_user(user_id)

    def update_practice(self, practice_id: str, fields: dict[str, Any], actor: str) -> dict:
        allowed = ("name", "specialty", "website", "address", "phone", "contact_email")
        updates = {key: fields.get(key) for key in allowed}
        with self._connect() as db:
            db.execute(
                f"UPDATE practices SET {', '.join(f'{key} = ?' for key in updates)}, "
                "updated_at = ? WHERE id = ?",
                (*updates.values(), now_iso(), practice_id),
            )
            self.append_event(
                "practice_updated", actor=actor, practice_id=practice_id,
                metadata={"fields": sorted(key for key, value in updates.items() if value)}, db=db,
            )
        return self.practice(practice_id)

    def practice(self, practice_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute("SELECT * FROM practices WHERE id = ?", (practice_id,)).fetchone()
        return dict(row) if row else None

    def membership_for_user(self, user_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM practice_members WHERE user_id = ? AND status = 'active'",
                (user_id,),
            ).fetchone()
        return dict(row) if row else None

    def members(self, practice_id: str) -> list[dict]:
        from .reading import remembered

        # Read once per page projection (reference scope); a fresh copy for each caller.
        return [dict(row) for row in remembered(("members", self.key, practice_id), lambda: self._members(practice_id))]

    def _members(self, practice_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM practice_members WHERE practice_id = ? AND status = 'active' "
                "ORDER BY created_at",
                (practice_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def physician_scope_ids(self, practice_id: str) -> list[str]:
        return [
            member["physician_owner_scope_id"]
            for member in self.members(practice_id)
            if member["role"] == "physician" and member["physician_owner_scope_id"]
        ]

    def set_admin(self, practice_id: str, member_id: str, is_admin: bool, actor: str) -> str:
        """Grant or revoke practice admin in one transaction. Returns 'ok', 'not_found',
        'not_physician', or 'last_admin' (a practice always keeps at least one admin)."""
        with self._connect() as db:
            member = db.execute(
                "SELECT * FROM practice_members WHERE id = ? AND practice_id = ? AND status = 'active'",
                (member_id, practice_id),
            ).fetchone()
            if not member:
                return "not_found"
            if member["role"] != "physician":
                return "not_physician"
            if not is_admin:
                admins = db.execute(
                    "SELECT COUNT(*) FROM practice_members WHERE practice_id = ? AND status = 'active' AND is_admin = 1",
                    (practice_id,),
                ).fetchone()[0]
                if member["is_admin"] and admins <= 1:
                    return "last_admin"
            db.execute("UPDATE practice_members SET is_admin = ?, updated_at = ? WHERE id = ?",
                       (1 if is_admin else 0, now_iso(), member_id))
            self.append_event(
                "practice_admin_granted" if is_admin else "practice_admin_revoked", actor=actor,
                practice_id=practice_id, metadata={"member_id": member_id}, db=db,
            )
        return "ok"

    def deactivate_member(self, practice_id: str, member_id: str, actor: str) -> str:
        """Ends a member's access at once (their membership is no longer active, so every pilot
        request they make is refused). Their past actions keep their attribution: the membership
        row stays, marked 'removed'. Returns 'ok', 'not_found', 'self' or 'last_admin'."""
        with self._connect() as db:
            member = db.execute(
                "SELECT * FROM practice_members WHERE id = ? AND practice_id = ? AND status = 'active'",
                (member_id, practice_id),
            ).fetchone()
            if not member:
                return "not_found"
            if actor == f"user:{member['user_id']}":
                return "self"
            if member["is_admin"]:
                admins = db.execute(
                    "SELECT COUNT(*) FROM practice_members WHERE practice_id = ? AND status = 'active' AND is_admin = 1",
                    (practice_id,),
                ).fetchone()[0]
                if admins <= 1:
                    return "last_admin"
            now = now_iso()
            db.execute("UPDATE practice_members SET status = 'removed', is_admin = 0, updated_at = ? WHERE id = ?",
                       (now, member_id))
            self._security_upsert(db, member["user_id"], sessions_revoked_at=now)
            self.append_event(
                "member_deactivated", actor=actor, practice_id=practice_id,
                metadata={"member_id": member_id, "role": member["role"], "was_admin": bool(member["is_admin"])},
                db=db,
            )
        return "ok"

    def removed_membership(self, user_id: str) -> dict | None:
        """The account's most recent ended membership (for a truthful "access ended" page)."""
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM practice_members WHERE user_id = ? AND status = 'removed' "
                "ORDER BY updated_at DESC LIMIT 1", (user_id,),
            ).fetchone()
        return dict(row) if row else None

    def has_staff_history(self, user_id: str) -> bool:
        """Ever a staff member, or holds an accepted staff invitation. Such an account can never
        claim a physician identity."""
        with self._connect() as db:
            return bool(db.execute(
                "SELECT 1 FROM practice_members WHERE user_id = ? AND role = 'staff' "
                "UNION SELECT 1 FROM practice_invitations WHERE accepted_by_user_id = ? AND role = 'staff'",
                (user_id, user_id),
            ).fetchone())

    # --------------------------------------------------------- account security

    @staticmethod
    def _security_upsert(db: sqlite3.Connection, user_id: str, **fields: str | None) -> None:
        now = now_iso()
        db.execute("INSERT INTO pilot_account_security (user_id, updated_at) VALUES (?, ?) "
                   "ON CONFLICT(user_id) DO NOTHING", (user_id, now))
        for column, value in fields.items():
            assert column in {"sessions_revoked_at", "mfa_reset_at", "mfa_enrolled_at"}
            db.execute(f"UPDATE pilot_account_security SET {column} = ?, updated_at = ? WHERE user_id = ?",
                       (value, now, user_id))

    def account_security(self, user_id: str) -> dict:
        row = self.fetch_one("SELECT * FROM pilot_account_security WHERE user_id = ?", (user_id,))
        return row or {"user_id": user_id, "sessions_revoked_at": None, "mfa_reset_at": None, "mfa_enrolled_at": None}

    def set_account_security(self, user_id: str, *, event: dict | None = None, **fields: str | None) -> None:
        with self._connect() as db:
            self._security_upsert(db, user_id, **fields)
            if event:
                self.append_event(event["event_type"], actor=event["actor"], practice_id=event.get("practice_id"),
                                  autonomy=event.get("autonomy", "human"), metadata=event.get("metadata"), db=db)

    # ---------------------------------------------------------- trusted browsers

    def add_trusted_browser(self, row: dict, event: dict) -> None:
        with self._connect() as db:
            db.execute("INSERT INTO pilot_trusted_browsers (id, user_id, public_key_jwk, granted_at, expires_at) "
                       "VALUES (?, ?, ?, ?, ?)", (row["id"], row["user_id"], row["public_key_jwk"], row["granted_at"], row["expires_at"]))
            self.append_event(event["event_type"], actor=event["actor"], practice_id=event.get("practice_id"),
                              metadata=event.get("metadata"), db=db)

    def trusted_browser(self, browser_id: str) -> dict | None:
        return self.fetch_one("SELECT * FROM pilot_trusted_browsers WHERE id = ?", (browser_id,))

    def open_trusted_browsers(self, user_id: str) -> list[dict]:
        return self.fetch_all("SELECT * FROM pilot_trusted_browsers WHERE user_id = ? AND ended_at IS NULL", (user_id,))

    def end_trusted_browser(self, browser_id: str, reason: str, event: dict) -> bool:
        """Records the end once (a second end is a no-op, so it's audited once). True if this call ended it."""
        return self.execute(
            [("UPDATE pilot_trusted_browsers SET ended_at = ?, ended_reason = ? WHERE id = ? AND ended_at IS NULL",
              (now_iso(), reason, browser_id))], [event]) == 1

    # ------------------------------------------------------------- invitations

    def create_invitation(
        self, practice_id: str, *, role: str, label: str | None, actor: str, email: str | None = None,
        ttl_days: int = INVITATION_TTL_DAYS,
    ) -> tuple[dict, str]:
        """The raw token is returned once (to the admin who invites); only its hash is stored.
        Events carry ids only: never the token, the link or the email address."""
        token = secrets.token_urlsafe(32)
        now = datetime.now(UTC)
        invitation_id = new_id("inv")
        with self._connect() as db:
            db.execute(
                "INSERT INTO practice_invitations (id, practice_id, role, token_hash, label, email, "
                "created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    invitation_id, practice_id, role, hash_token(token), label, email, actor,
                    now.isoformat(timespec="seconds"),
                    (now + timedelta(days=ttl_days)).isoformat(timespec="seconds"),
                ),
            )
            self.append_event(
                f"{role}_invited", actor=actor, practice_id=practice_id,
                metadata={"invitation_id": invitation_id, "role": role, "ttl_days": ttl_days}, db=db,
            )
        return self.invitation(invitation_id), token

    def invitation(self, invitation_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM practice_invitations WHERE id = ?", (invitation_id,)
            ).fetchone()
        return dict(row) if row else None

    def invitation_by_token(self, token: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM practice_invitations WHERE token_hash = ?", (hash_token(token),)
            ).fetchone()
        return dict(row) if row else None

    def invitations(self, practice_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM practice_invitations WHERE practice_id = ? ORDER BY created_at DESC",
                (practice_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def revoke_invitation(self, practice_id: str, invitation_id: str, actor: str) -> bool:
        with self._connect() as db:
            changed = db.execute(
                "UPDATE practice_invitations SET revoked_at = ?, revoked_by = ? WHERE id = ? AND practice_id = ? "
                "AND accepted_at IS NULL AND revoked_at IS NULL",
                (now_iso(), actor, invitation_id, practice_id),
            ).rowcount
            if changed:
                role = db.execute("SELECT role FROM practice_invitations WHERE id = ?", (invitation_id,)).fetchone()[0]
                self.append_event(
                    f"{role}_invitation_revoked", actor=actor, practice_id=practice_id,
                    metadata={"invitation_id": invitation_id, "role": role}, db=db,
                )
        return bool(changed)

    def accept_invitation(self, invitation: dict, user_id: str) -> dict | None:
        """Single-use: the conditional UPDATE is the race guard. A staff invitation creates the
        staff membership now; a physician invitation is only marked accepted -- the membership is
        created once the physician has confirmed their own NPI identity (`complete_physician_join`)."""
        now = now_iso()
        member_id = new_id("mem")
        with self._connect() as db:
            claimed = db.execute(
                "UPDATE practice_invitations SET accepted_by_user_id = ?, accepted_at = ? "
                "WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
                (user_id, now, invitation["id"], now),
            ).rowcount
            if not claimed:
                raise ValueError("invitation_unavailable")
            if invitation["role"] == "physician":
                self.append_event(
                    "physician_invitation_accepted", actor=f"user:{user_id}", practice_id=invitation["practice_id"],
                    metadata={"invitation_id": invitation["id"]}, db=db,
                )
                return None
            db.execute(
                "INSERT INTO practice_members (id, practice_id, user_id, physician_owner_scope_id, "
                "role, status, label, invited_by, created_at, updated_at) "
                "VALUES (?, ?, ?, NULL, ?, 'active', ?, ?, ?, ?)",
                (
                    member_id, invitation["practice_id"], user_id, invitation["role"],
                    invitation.get("label"), invitation["created_by"], now, now,
                ),
            )
            db.execute("UPDATE practice_invitations SET member_id = ? WHERE id = ?", (member_id, invitation["id"]))
            self.append_event(
                "staff_joined", actor=f"user:{user_id}", practice_id=invitation["practice_id"],
                metadata={"invitation_id": invitation["id"], "member_id": member_id}, db=db,
            )
        return self.membership_for_user(user_id)

    def pending_physician_invitation(self, user_id: str) -> dict | None:
        """A physician invitation this account accepted that hasn't become a membership yet."""
        return self.fetch_one(
            "SELECT inv.* FROM practice_invitations inv JOIN practices p ON p.id = inv.practice_id "
            "WHERE inv.accepted_by_user_id = ? AND inv.role = 'physician' AND inv.member_id IS NULL "
            "AND inv.revoked_at IS NULL AND p.status = 'active' ORDER BY inv.accepted_at DESC LIMIT 1", (user_id,))

    def complete_physician_join(self, invitation: dict, user_id: str, owner_scope_id: str) -> dict | None:
        """The invited physician confirmed their own identity: they join as a physician, never an
        admin by default. Their agent, representation and lifecycle are their own (owner scope)."""
        now = now_iso()
        member_id = new_id("mem")
        with self._connect() as db:
            claimed = db.execute(
                "UPDATE practice_invitations SET member_id = ? WHERE id = ? AND accepted_by_user_id = ? "
                "AND member_id IS NULL AND revoked_at IS NULL", (member_id, invitation["id"], user_id),
            ).rowcount
            if not claimed:
                return None
            db.execute(
                "INSERT INTO practice_members (id, practice_id, user_id, physician_owner_scope_id, "
                "role, status, label, invited_by, created_at, updated_at, is_admin) "
                "VALUES (?, ?, ?, ?, 'physician', 'active', ?, ?, ?, ?, 0)",
                (member_id, invitation["practice_id"], user_id, owner_scope_id, invitation.get("label"),
                 invitation["created_by"], now, now),
            )
            self.append_event(
                "physician_joined", actor=f"user:{user_id}", practice_id=invitation["practice_id"],
                owner_scope_id=owner_scope_id, metadata={"invitation_id": invitation["id"], "member_id": member_id}, db=db,
            )
        return self.membership_for_user(user_id)

    # ------------------------------------------------- access (new-practice) invitations

    def create_access_invitation(self, *, email: str, npi: str, note: str | None, actor: str,
                                 ttl_days: int = INVITATION_TTL_DAYS) -> tuple[dict, str]:
        token = secrets.token_urlsafe(32)
        now = datetime.now(UTC)
        invitation_id = new_id("acc")
        with self._connect() as db:
            db.execute(
                "INSERT INTO pilot_access_invitations (id, email, npi, token_hash, note, created_by, created_at, "
                "expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (invitation_id, email, npi, hash_token(token), note, actor, now.isoformat(timespec="seconds"),
                 (now + timedelta(days=ttl_days)).isoformat(timespec="seconds")),
            )
            self.append_event("pilot_access_invited", actor=actor, metadata={"invitation_id": invitation_id}, db=db)
        return self.fetch_one("SELECT * FROM pilot_access_invitations WHERE id = ?", (invitation_id,)), token

    def access_invitation_by_token(self, token: str) -> dict | None:
        return self.fetch_one("SELECT * FROM pilot_access_invitations WHERE token_hash = ?", (hash_token(token),))

    def accept_access_invitation(self, invitation: dict, user_id: str) -> bool:
        now = now_iso()
        with self._connect() as db:
            claimed = db.execute(
                "UPDATE pilot_access_invitations SET accepted_by_user_id = ?, accepted_at = ? "
                "WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
                (user_id, now, invitation["id"], now),
            ).rowcount
            if claimed:
                self.append_event("pilot_access_invitation_accepted", actor=f"user:{user_id}",
                                  metadata={"invitation_id": invitation["id"]}, db=db)
        return bool(claimed)

    def revoke_access_invitation(self, invitation_id: str, actor: str) -> bool:
        with self._connect() as db:
            changed = db.execute(
                "UPDATE pilot_access_invitations SET revoked_at = ?, revoked_by = ? WHERE id = ? "
                "AND accepted_at IS NULL AND revoked_at IS NULL", (now_iso(), actor, invitation_id),
            ).rowcount
            if changed:
                self.append_event("pilot_access_invitation_revoked", actor=actor,
                                  metadata={"invitation_id": invitation_id}, db=db)
        return bool(changed)

    # ----------------------------------------------------- MFA recovery requests

    def open_recovery_request(self, user_id: str, practice_id: str | None, reason: str | None) -> dict:
        existing = self.fetch_one("SELECT * FROM mfa_recovery_requests WHERE user_id = ? AND status = 'open'", (user_id,))
        if existing:
            return existing
        request_id = new_id("mfr")
        with self._connect() as db:
            db.execute("INSERT INTO mfa_recovery_requests (id, user_id, practice_id, reason, status, created_at) "
                       "VALUES (?, ?, ?, ?, 'open', ?)", (request_id, user_id, practice_id, reason, now_iso()))
            self.append_event("mfa_recovery_requested", actor=f"user:{user_id}", practice_id=practice_id,
                              metadata={"request_id": request_id}, db=db)
        return self.fetch_one("SELECT * FROM mfa_recovery_requests WHERE id = ?", (request_id,))

    def decide_recovery_request(self, request_id: str, decision: str, actor: str, note: str) -> dict | None:
        """Operator only. 'completed' resets MFA: the old factor no longer counts and every session
        issued before now is refused, so the member signs in again and sets up a new authenticator."""
        now = now_iso()
        with self._connect() as db:
            row = db.execute("SELECT * FROM mfa_recovery_requests WHERE id = ? AND status = 'open'", (request_id,)).fetchone()
            if not row:
                return None
            db.execute("UPDATE mfa_recovery_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? "
                       "WHERE id = ?", (decision, actor, now, note, request_id))
            if decision == "completed":
                self._security_upsert(db, row["user_id"], mfa_reset_at=now, sessions_revoked_at=now, mfa_enrolled_at=None)
            self.append_event("mfa_reset" if decision == "completed" else "mfa_recovery_declined", actor=actor,
                              practice_id=row["practice_id"],
                              metadata={"request_id": request_id, "user": f"user:{row['user_id']}"}, db=db)
        return self.fetch_one("SELECT * FROM mfa_recovery_requests WHERE id = ?", (request_id,))

    # --------------------------------------------------------------- referrals

    def insert_referral(self, row: dict[str, Any], event_metadata: dict, actor: str) -> None:
        columns = list(row)
        with self._connect() as db:
            db.execute(
                f"INSERT INTO intake_referrals ({', '.join(columns)}) "
                f"VALUES ({', '.join('?' for _ in columns)})",
                [row[column] for column in columns],
            )
            self.append_event(
                "referral_received", actor=actor, practice_id=row["practice_id"],
                referral_id=row["id"], metadata=event_metadata, db=db,
            )

    def referral_row(self, practice_id: str, referral_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM intake_referrals WHERE id = ? AND practice_id = ?",
                (referral_id, practice_id),
            ).fetchone()
        return dict(row) if row else None

    def referral_rows(self, practice_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM intake_referrals WHERE practice_id = ? "
                "ORDER BY received_at DESC, created_at DESC",
                (practice_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def update_referral(
        self,
        practice_id: str,
        referral_id: str,
        *,
        expected_status: str,
        changes: dict[str, Any],
        events: list[dict],
        decision: dict | None = None,
        recommendation: dict | None = None,
        carryover: dict | None = None,
        inserts: list[tuple[str, tuple]] | None = None,
    ) -> bool:
        """Optimistic, single-transaction transition: the row must still be in
        `expected_status`, so two concurrent actions cannot both apply. `inserts` are extra
        append-only rows (corrections, sign-offs) written in the same transaction."""
        changes = {**changes, "updated_at": now_iso()}
        with self._connect() as db:
            if recommendation is not None:
                self._insert_recommendation(db, recommendation)
                changes["current_recommendation_id"] = recommendation["id"]
            changed = db.execute(
                f"UPDATE intake_referrals SET {', '.join(f'{key} = ?' for key in changes)} "
                "WHERE id = ? AND practice_id = ? AND status = ?",
                (*changes.values(), referral_id, practice_id, expected_status),
            ).rowcount
            if not changed:
                db.rollback()
                return False
            if decision is not None:
                db.execute(
                    "INSERT INTO recommendation_decisions (id, recommendation_id, referral_id, "
                    "practice_id, decision, changed_fields_json, reason, actor, actor_role, "
                    "created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        decision["id"], decision["recommendation_id"], referral_id, practice_id,
                        decision["decision"], json.dumps(decision["changed_fields"], sort_keys=True),
                        decision.get("reason"), decision["actor"], decision["actor_role"],
                        decision["created_at"],
                    ),
                )
            if carryover is not None:
                db.execute(
                    "INSERT INTO recommendation_carryovers (id, practice_id, referral_id, recommendation_id, "
                    "from_recommendation_id, decision_id, nonmaterial_changes_json, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (carryover["id"], practice_id, referral_id, carryover["recommendation_id"],
                     carryover["from_recommendation_id"], carryover["decision_id"],
                     json.dumps(carryover.get("nonmaterial_changes", {}), sort_keys=True), now_iso()),
                )
            for sql, values in inserts or []:
                db.execute(sql, values)
            for event in events:
                self.append_event(
                    event["event_type"], actor=event["actor"],
                    autonomy=event.get("autonomy", "human"), practice_id=practice_id,
                    referral_id=referral_id, metadata=event.get("metadata"), db=db,
                )
        return True

    # ---------------------------------------------------------------- documents

    def insert_document(self, row: dict[str, Any], actor: str) -> None:
        columns = list(row)
        with self._connect() as db:
            db.execute(
                f"INSERT INTO referral_documents ({', '.join(columns)}) "
                f"VALUES ({', '.join('?' for _ in columns)})",
                [row[column] for column in columns],
            )
            self.append_event(
                "document_uploaded", actor=actor, practice_id=row["practice_id"],
                referral_id=row["referral_id"],
                metadata={
                    "document_id": row["id"], "content_type": row["content_type"],
                    "size_bytes": row["size_bytes"], "extraction_status": row["extraction_status"],
                },
                db=db,
            )

    def document_rows(self, practice_id: str, referral_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM referral_documents WHERE practice_id = ? AND referral_id = ? "
                "ORDER BY uploaded_at",
                (practice_id, referral_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def documents_by_referral(self, practice_id: str) -> dict[str, list[dict]]:
        """Every referral's documents in one read (lists), in upload order."""
        grouped: dict[str, list[dict]] = {}
        for row in self.fetch_all("SELECT * FROM referral_documents WHERE practice_id = ? ORDER BY uploaded_at", (practice_id,)):
            grouped.setdefault(row["referral_id"], []).append(row)
        return grouped

    def recommendation_rows_by_id(self, practice_id: str, ids: list[str]) -> dict[str, dict]:
        """Several recommendations in one read, by id."""
        wanted = sorted({rid for rid in ids if rid})
        if not wanted:
            return {}
        marks = ", ".join("?" for _ in wanted)
        return {row["id"]: row for row in self.fetch_all(
            f"SELECT * FROM triage_recommendations WHERE practice_id = ? AND id IN ({marks})", (practice_id, *wanted))}

    def document_row(self, practice_id: str, document_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM referral_documents WHERE practice_id = ? AND id = ?",
                (practice_id, document_id),
            ).fetchone()
        return dict(row) if row else None

    # ----------------------------------------------------------------- triage

    @staticmethod
    def _insert_recommendation(db: sqlite3.Connection, recommendation: dict) -> None:
        db.execute(
            "INSERT INTO triage_recommendations (id, referral_id, practice_id, "
            "recommendation_json, generator, model_id, rules_snapshot_id, rules_snapshot_json, "
            "created_at, representation_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                recommendation["id"], recommendation["referral_id"],
                recommendation["practice_id"], json.dumps(recommendation["payload"]),
                recommendation["generator"], recommendation.get("model_id"),
                recommendation["rules_snapshot_id"],
                json.dumps(recommendation["rules_snapshot"], sort_keys=True),
                recommendation["created_at"], recommendation.get("representation_version_id"),
            ),
        )

    def recommendation_rows(self, practice_id: str, referral_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM triage_recommendations WHERE practice_id = ? AND referral_id = ? "
                "ORDER BY created_at, rowid",
                (practice_id, referral_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def recommendation_row(self, practice_id: str, recommendation_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM triage_recommendations WHERE practice_id = ? AND id = ?",
                (practice_id, recommendation_id),
            ).fetchone()
        return dict(row) if row else None

    def decision_rows(self, practice_id: str, referral_id: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM recommendation_decisions WHERE practice_id = ? AND referral_id = ? "
                "ORDER BY created_at, rowid",
                (practice_id, referral_id),
            ).fetchall()
        return [
            {**dict(row), "changed_fields": _loads(row["changed_fields_json"], {})} for row in rows
        ]

    def carryover_for(self, recommendation_id: str) -> dict | None:
        return self.fetch_one("SELECT * FROM recommendation_carryovers WHERE recommendation_id = ?", (recommendation_id,))

    def effective_decision(self, recommendation_id: str) -> dict | None:
        """The human decision that covers this recommendation: its own, or the one carried
        forward from an earlier, materially identical recommendation."""
        own = self.decision_for(recommendation_id)
        if own:
            return {**own, "carried_forward": False}
        carry = self.carryover_for(recommendation_id)
        if not carry:
            return None
        original = self.fetch_one("SELECT * FROM recommendation_decisions WHERE id = ?", (carry["decision_id"],))
        if not original:
            return None
        return {**original, "changed_fields": _loads(original["changed_fields_json"], {}), "carried_forward": True,
                "carried_from_recommendation_id": carry["from_recommendation_id"],
                "nonmaterial_changes": _loads(carry["nonmaterial_changes_json"], {})}

    def corrections(self, practice_id: str, referral_id: str) -> list[dict]:
        return [
            {**row, "from_value": json.loads(row["from_value"]), "to_value": json.loads(row["to_value"]),
             "agent_value": json.loads(row["agent_value"])}
            for row in self.fetch_all(
                "SELECT * FROM triage_corrections WHERE practice_id = ? AND referral_id = ? ORDER BY created_at, rowid",
                (practice_id, referral_id))
        ]

    def corrections_by_referral(self, practice_id: str) -> dict[str, list[dict]]:
        """Every referral's corrections in one read (same shape and order as `corrections`)."""
        grouped: dict[str, list[dict]] = {}
        for row in self.fetch_all("SELECT * FROM triage_corrections WHERE practice_id = ? ORDER BY created_at, rowid", (practice_id,)):
            grouped.setdefault(row["referral_id"], []).append(
                {**row, "from_value": json.loads(row["from_value"]), "to_value": json.loads(row["to_value"]),
                 "agent_value": json.loads(row["agent_value"])})
        return grouped

    def signoff(self, practice_id: str, referral_id: str) -> dict | None:
        row = self.fetch_one(
            "SELECT * FROM referral_signoffs WHERE practice_id = ? AND referral_id = ?", (practice_id, referral_id))
        if not row:
            return None
        recommendation = _loads(row.pop("recommendation_json"), None)
        corrections = _loads(row.pop("corrections_json"), [])
        effective = _loads(row.pop("effective_triage_json"), None)
        return {**row, "recommendation": recommendation, "corrections": corrections, "effective_triage": effective}

    def last_seen_event(self, referral_id: str, user_id: str) -> int | None:
        """The newest referral event this person had when they last looked (None: never looked)."""
        row = self.fetch_one("SELECT last_event_id FROM referral_views WHERE referral_id = ? AND user_id = ?",
                             (referral_id, user_id))
        return row["last_event_id"] if row else None

    def mark_seen(self, practice_id: str, referral_id: str, user_id: str) -> str:
        now = now_iso()
        with self._connect() as db:
            last = db.execute("SELECT COALESCE(MAX(id), 0) FROM pilot_events WHERE referral_id = ?",
                              (referral_id,)).fetchone()[0]
            db.execute(
                "INSERT INTO referral_views (practice_id, referral_id, user_id, seen_at, last_event_id) "
                "VALUES (?, ?, ?, ?, ?) ON CONFLICT(referral_id, user_id) DO UPDATE SET "
                "seen_at = excluded.seen_at, last_event_id = excluded.last_event_id",
                (practice_id, referral_id, user_id, now, last))
        return now

    def decision_for(self, recommendation_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT * FROM recommendation_decisions WHERE recommendation_id = ?",
                (recommendation_id,),
            ).fetchone()
        return {**dict(row), "changed_fields": _loads(row["changed_fields_json"], {})} if row else None


_stores: dict[str, PilotStore] = {}


def pilot_store_for(workflow: WorkflowStore) -> PilotStore:
    """One PilotStore per workflow database file."""
    key = getattr(workflow, "key", None) or str(Path(workflow.path).resolve())
    if key not in _stores:
        _stores[key] = PilotStore(workflow=workflow)
    return _stores[key]
