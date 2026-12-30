# Pilot foundation (specialist practice)

The authenticated, practice-scoped foundation the 4-week specialist pilot builds on.
Demo mode is unchanged; see `AGENTS.md` for the mode rules.

## Revised pilot plan (foundation first)

```text
sign in (Supabase) → two-step sign-in (TOTP; required for every pilot user)
  → confirm professional profile (NPPES search by name or NPI → "This is me" → self-attested claim)
  → Lamina approval of the request (or an operator invitation for that NPI) — invite-only
  → practice setup (prefilled from NPPES, confirmed/edited by the physician)
  → practice membership (physician owner; staff and other physicians via email invitations)
  → specialist workspace (/me/*): referrals, triage review, rules, practice
(Accounts and access: docs/PILOT_ACCOUNTS.md.)
```

Built in this pass: Steps 0, 0.5, 0.75, 1, 1.5, 1.75, 2, 3, 4. Not built: public practice page/agent,
public referral form, external missing-information send loop, calendar/email/waitlist, scheduling
actions, PCP accounts, specialist-to-specialist UX, agent-to-agent coordination.

## Modules

| Area | Backend | Frontend |
|---|---|---|
| Mode switch | `backend/pilot/mode.py`, `backend/main.py: create_app` | `src/productMode.ts`, `App.tsx` early return |
| Onboarding (existing, extended) | `backend/physician_onboarding.py` (+ name search), `api/physician_onboarding.py` (+ `/npi/search`, claim event) | `Onboarding.tsx` (+ name search, new copy) |
| Practice + membership + access guard | `backend/pilot/practice.py` | `Pilot.tsx` gate, setup, join, practice page |
| Persistence | `backend/pilot/store.py` (pilot tables + append-only triggers) | — |
| Canonical rule store | `backend/workflow.py: _migrate_operational_rules`, `backend/pilot/rules.py` | `Pilot.tsx` rules page |
| Intake + status machine + actions | `backend/pilot/intake.py` | referral list / new / detail |
| Documents | `backend/pilot/documents.py` | upload + authenticated open |
| Triage | `backend/pilot/triage.py` | review card |
| HTTP | `backend/pilot/api.py` (`/api/me/practice/*`) | `src/pilotApi.ts`, `src/pilotState.ts` |

## Data model (new tables)

- `practices` — id, name, specialty, website, address, phone, contact_email, status, created_by_user_id.
- `practice_members` — practice_id, user_id, physician_owner_scope_id (required for physicians), role
  (`physician`/`staff`), status. One active practice per account (pilot simplification).
- `practice_invitations` — hashed single-use token, role `staff | physician`, invited email,
  7-day expiry, accepted/revoked (see docs/PILOT_ACCOUNTS.md).
- `intake_referrals` — practice_id, source (`manual`/`upload`/`public_form`), status, sender JSON
  (name, practice, contact, optional NPI, optional Lamina physician id), patient JSON (as submitted),
  referral_type (free string), reason, clinical context, sender priority, submitted items,
  `received_at` (when the practice got it) vs `entered_at`, hashed sender status token,
  current recommendation, review/escalation/information-request/disposition JSON.
- `referral_documents` — private storage key, sha256, content type, extraction status/pages.
- `triage_recommendations` — full recommendation JSON, generator, model id, rules snapshot id + JSON
  (append-only).
- `recommendation_decisions` — accepted/edited/rejected, changed fields (from→to), reason, actor,
  role; one per recommendation (append-only).
- `pilot_events` — event_type, practice_id, owner_scope_id, referral_id, actor, autonomy
  (`automatic`/`human`), metadata, timestamp (append-only).

`physician_referral_preferences` (existing) gains: `referral_type`, `scope`, `practice_id`,
`confidence`, `operational_status` (`inferred`/`inferred_active`/`confirmed`/`superseded`/`rejected`),
`physician_confirmed`, `provenance_json`, `publishable`, `version`. Legacy rows are backfilled from
`status`, and triggers keep the new columns in sync for non-practice rows, so demo code is untouched.
Practice-rule content is immutable per row (trigger).

## Intake status machine

```text
received → triaged → needs_information ⇄ ready_for_review → accepted | redirected | declined
            └──────────────→ ready_for_review / accepted / redirected / declined
```

- Triage (deterministic) moves `received → triaged`, and `needs_information → ready_for_review`
  only when every required item is satisfied by human-provided evidence.
- Approve/Edit/Reject create a `RecommendationDecision`; from `triaged`, the effective next step
  decides `needs_information` vs `ready_for_review` (Reject → `ready_for_review` + physician flag).
- Request information prepares a draft (never sent) → `needs_information`.
- Escalate flags for physician review (and moves `triaged → ready_for_review`).
- Accept/Redirect/Decline are physician-only; redirect/decline require a reason.
- Terminal states have no outgoing transitions. Every change is an optimistic, single-transaction
  update; concurrent conflicting actions get `409 stale_referral`.

## Triage order of operations

1. Operational practice rules for the referral type (confirmed / inferred-active) from the canonical store.
2. Deterministic requirement checks against structured items (presence + freshness).
3. Deterministic document search → `proposed_from_document` with page + quote (never satisfied).
4. Optional LLM evidence proposals (flagged off by default) — quote must be verbatim on the cited
   page or it is dropped; still only a proposal.
5. Pydantic validation; unknown → missing / requires physician.

Fit: outside-scope phrase match → `outside_scope`; fit phrase match → `strong`; rule but no match →
`possible`; no rule → `unknown`. Matching uses the referral reason + clinical context only; numbers
must match exactly ("type 1" ≠ "type 2"). Priority: rule urgency signal → urgent; else sender's
priority (an urgent sender flag is never downgraded); else routine.

## Pilot events emitted

`physician_signed_in` / `staff_signed_in` (≤1 per 30 min), `physician_claimed_profile`,
`practice_created`, `practice_updated`, `staff_invited`, `staff_joined`, `staff_invitation_revoked`,
`member_deactivated` (was `staff_removed`; the accounts events are listed in docs/PILOT_ACCOUNTS.md),
`referral_received`, `referral_triaged`, `recommendation_generated`,
`missing_information_detected`, `recommendation_accepted|edited|rejected`, `information_requested`,
`referral_escalated`, `referral_item_recorded`, `document_uploaded`, `document_viewed`,
`referral_ready`, `referral_status_changed`, `referral_accepted|redirected|declined`,
`learning_proposed|confirmed|corrected|retired`, `home_item_deferred|restored` (Home's Later and its
Undo; the deferral lasts until the practice's next day, `pilot_home_deferrals`), `readiness_review_viewed`
(the physician opened the readiness review once; Home stops offering it).
`visit_requested` / `visit_confirmed` / `visit_returned` (referral follow-ups, `pilot_visit_requests`, migration
0010): after accepting, the physician asks staff to book the visit (a specific time, or a window); staff book it in
the practice's own EHR and record ONE outcome here: confirmed with the booked time (which may differ) or sent back
with a note (the physician gets a Needs-you item). A hand-off inside the practice: Lamina books nothing and sends
nothing outside it. "Requested" is shown as sent to staff, not confirmed. What was asked is fixed and the outcome is
recorded once (Postgres triggers). On the hosted demo the synthetic Front desk confirms about a minute later
(`/api/demo/visit-confirm`, demo sessions only; the event carries `demo_simulated`).

Query: `GET /api/me/practice/events?event_type=…&referral_id=…` (physician only), or SQL on
`pilot_events`.

## Migrations

**Run 2: the pilot runs on Postgres.** The schema and every append-only/immutability guarantee
live in Alembic migrations (`backend/migrations`); the app never creates or alters tables on
Postgres and refuses a database that is not at the migration head. Schema changes go in a new
migration only. The paragraph below describes the SQLite store, which the demo still uses and
which a SQLite pilot database is upgraded with before the one-time move
(`scripts/migrate_sqlite_to_postgres.py`, see docs/PILOT_DEPLOYMENT_READINESS.md).

On SQLite, schema changes are additive and run automatically on startup (`WorkflowStore.__init__` and
`PilotStore.__init__`, `CREATE … IF NOT EXISTS` / guarded `ALTER TABLE ADD COLUMN`). Re-running is
idempotent. Existing rows are never rewritten except the one-time backfill of the new rule-store
columns from `status`. Back up `data/workflow.sqlite` before first start on an existing database.

## Run pilot mode locally

Prerequisites: a Supabase project (email/password auth) and the repo installed per README.

1. Repository `.env` (backend):
   ```text
   LAMINA_PRODUCT_MODE=pilot
   SUPABASE_JWT_ISSUER=https://<project>.supabase.co/auth/v1
   SUPABASE_JWKS_URL=https://<project>.supabase.co/auth/v1/.well-known/jwks.json
   SUPABASE_JWT_AUDIENCE=authenticated
   LAMINA_PILOT_ADMIN_USER_IDS=<your Supabase user id>
   LAMINA_OPENAI_ENABLED=false
   LAMINA_PILOT_LLM_EXTRACTION_ENABLED=false
   # Run 2: the pilot database is Postgres (docker compose -f docker-compose.dev.yml up -d, then
   # LAMINA_DATABASE_URL=<lamina_dev URL> python -m alembic -c backend/migrations/alembic.ini upgrade head)
   LAMINA_DATABASE_URL=postgresql://lamina:<local password>@127.0.0.1:5433/lamina_dev
   ```
2. `frontend/.env`:
   ```text
   VITE_LAMINA_PRODUCT_MODE=pilot
   VITE_API_BASE_URL=http://127.0.0.1:8000
   VITE_SUPABASE_URL=https://<project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key>
   ```
3. Start: `uvicorn backend.main:app --reload` (repo root) and `npm run dev` (frontend/). Check
   `http://127.0.0.1:8000/health` returns `"product_mode": "pilot"`.
4. Open `http://127.0.0.1:5173/me`, request access (create an account), set up two-step
   sign-in, and confirm your NPPES profile.
5. Approve the physician (as an allow-listed admin, or locally):
   `python -m scripts.pilot_physicians list` then
   `python -m scripts.pilot_physicians approve <owner-scope-id> --operator <your-name>`.
   Then set up the practice (practice setup opens only after approval).
6. Add a referral rule (Referral rules), then enter a referral (Referrals → New referral).
7. Invite staff or another physician by email from Profile & practice → send the one-time link
   (`/me/join?invite=…`) to that address.

Invite-only: a new practice needs an operator invitation (email + NPI, which approves that NPI on
confirmation) or an operator-approved request. See docs/PILOT_ACCOUNTS.md.

## Known follow-ups

- PDF/image text extraction and OCR (documents are stored; only plain text is read today).
- External information-request send loop (approval-gated) and sender status page (token reserved).
- Natural-language teaching → proposed rules (`inferred` / `inferred_active`) and repeated-correction
  questions, on the same canonical store.
- Public practice representation + public referral agent + public referral form.
- Pilot metrics endpoint/weekly summary over `pilot_events`.
