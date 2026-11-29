# UX rehaul — the "quiet agent" design (pilot first)

Branch `ux-rehaul`. Target: `design_references/new_mockups/` (nine mockups, README tokens) and the
two principle PDFs. Synthetic data only; nothing deployed. The previous UX is preserved on `main`.

Product rules this build is held to (from the PDFs):

- **The EHR stays the chart of record.** Lamina shows status, exceptions and source-linked context;
  it never presents itself as the patient's chart. Bookings, orders and notes live elsewhere.
- **Staff keep their responsibilities.** Paperwork (checks, requests, intake, verification) goes to
  staff; the physician sees only what needs clinical judgment. A physician never sees staff
  paperwork as "Needs you" (already enforced by `home.py: paperwork_is_mine`).
- **No added work.** Every item appears in exactly one place. Home "Needs you" holds decisions and
  judgments; Activity "Inbox" holds communications (drafts, replies, documents). No item is both.
- **Every agent action shows its true stage** (Proposed / Prepared / Approved / Sent / Received /
  Confirmed) and never more than what the system recorded.

## Page map (old → new)

| Old (run 5) | New |
|---|---|
| Left sidebar (Home, For you, Intake, Patients, Network, Your Agent) | Top bar: mark · **Home / Patients / Activity** (Activity count badge) · search · avatar menu. Mobile: bottom tab bar with the same three. |
| Home `/me/home` | Home (mockups 1, 6): greeting, narrative sentence, ask box, Needs you, While you were away, rail (Continue / Your patients / Your agent). |
| For you `/me/for-you` | **Removed.** Needs-you items → Home; drafts, replies, documents and the full log → Activity. The route redirects to `/me/activity`. |
| Patients `/me/patients` | Patients (mockups 2, 4, 8): heading + summary sentence, one find-or-ask box, filters All / Needs you / Waiting on others / Seen recently, patient-oriented rows, rail (Needs you / Recently viewed). |
| Referral `/me/referrals/:id`, patient `/me/patients/:id` | Same pages, restyled to the new tokens inside the new shell; ask box scoped to the patient; every function and truthfulness label kept. |
| Intake `/me/intake` | Reached from Activity (Inbox "documents waiting" + an Intake link for whoever does paperwork). Route kept; no longer top-level navigation. |
| Persistent right-hand agent panel (run 5) | **Ask Lamina**: a large ask box under each page heading, docking to a slim bottom-centre bar once scrolled past (mobile: one compact bar above the tab bar). Sending opens the conversation view `/me/ask` (mockups 5, 7). One thread. |
| Your Agent `/me/agent` (+ Train, Rules, Readiness), setup | Full pages kept, reached from the avatar menu and the Activity rail. Restyled. |
| Network `/me/network` | Avatar menu → Network. Restyled colleague directory, no feed. |
| Profile & practice, Team, security | Avatar menu → Profile & practice; Team (admins) → the team section; Settings → sign-in & security. |
| — (new) | Activity `/me/activity` (mockups 3, 9): Inbox, What I did (stage labels), rail "Your agent". Mobile tabs Inbox / Agent log / Your agent. |

## Shared components (`frontend/src/quiet/`)

- `QuietShell` — top bar, avatar menu, synthetic notice in the bar, mobile tab bar, idle sign-out.
- `AskBox` (large, with page chips) + `DockedAsk` (slim bar, docks when the large box scrolls out of
  view; mobile: always pinned). Both hand the text to the one conversation (in memory, never in the
  URL) and open `/me/ask`.
- `ConversationPage` — thread, per-message context ("Looking at: Patients", "Looking at: Jordan Lee
  · Thyroid nodule"), evidence panel for the current referral (web) / inline card (mobile), inline
  action buttons that call the SAME endpoints as today, proposal cards (Confirm / Not now →
  `confirmProposal` / `rejectProposal`).
- `StagePill`, `Rail`, `RowList`, `PageHeading` (Newsreader heading + narrative sentence).
- Tokens (README): ground `#F6F4EF`, surfaces `#FFFFFF`/`#FBFAF7`, ink `#1C2430`, secondary
  `#5A6270`, body `#3E4652`, slate `#34475B`, tint `#E8ECF0`, borders `#E4E0D8`/`#DAD5CB`, copper
  `#A5553A` (mark only). Newsreader for headings/names/narrative, Inter for UI. Scoped to the
  pilot shell (`.quiet`) so the synthetic demo's own pages don't change underneath it.

## Role differences

| | Physician | Staff |
|---|---|---|
| Home Needs you | Decisions and judgment: ready for decision, fit/routing questions, correction conflicts, learning questions, proposals, setup, capability notices | Paperwork: check and mark ready / flag, confirm document evidence, ask for missing information |
| Activity Inbox | Drafts to approve, replies (when no staff do the paperwork) | Intake documents, replies to verify, requests to send, offices to notify |
| Agent wording | "Your agent", "I" | "Dr. X's agent" — never first person as if staff were the physician |
| Your agent pages | Train, Test, Readiness (can change) | Suggest, Test, capabilities (read-only) |

## Backend changes (small read endpoints + the open run-5 issues)

1. `GET /api/me/practice/home` gains `narrative` (deterministic sentence from the same lists:
   count, the most important item and why, or a plain "nothing needs you") and a `place` on each
   needs item (`home` | `inbox`), so an item is listed once.
2. **One owner per referral** on Home/Inbox: a referral marked ready while an item is still missing
   appears once (owner: the physician's decision), with the open request folded into its detail
   — not again as "waiting on the referring office".
3. **One status vocabulary**: `standing.phase` = `{key, label, owner}` computed once
   (`standing.py`) and shown on Home, Patients and Activity.
4. `GET /api/me/practice/activity` — "What I did": recent events with actor name and a truthful stage.
5. `GET /api/me/practice/assistant/recent` — recent conversation subjects (Continue rail).
6. Referral summaries gain `patient_age` (from date of birth when recorded), `reason` and
   `viewed_at` (this user's last view, from `referral_views`) — for patient rows and Recently viewed.
7. Assistant messages record the page they were asked from (`page`, a fixed enum validated
   server-side; no free text). Patient names are never stored on the message — they are read from
   the referral at display time.

Every new field/endpoint gets tests (Postgres).

## Stage mapping (What I did)

| Event | Shown as |
|---|---|
| Lamina triaged / re-checked a referral | Prepared |
| Proposal / question from corrections | Proposed |
| Information request drafted | Prepared |
| Request approved / marked sent by a person | Approved / Sent — "by <name>" |
| Referring office replied / uploaded | Received |
| Staff verified a reported item | Confirmed in Lamina — "by <name>" (the referral record in Lamina, not the EHR) |
| Rule confirmed | Confirmed — "by <name>" |
| Accepted / redirected / declined | The decision word — "by <name>" (a human decision, not an agent stage) |
| Received document (fax/email/upload) | Received |

Never "Sent" for a draft; never "Confirmed" for something only received or reported.

## Mockup elements the backend can't truthfully support yet (left out)

- **Coming up** (confirmed bookings): Lamina has no scheduling integration; the section is omitted.
- **"Open in my EHR ↗"** and per-line EHR source links: no EHR integration. Evidence lines link to
  the referral's own documents (page cited) or say "as reported by the referring office".
- **Consulting other physicians' agents** ("Consulted 3 endocrinology agents"): no agent network in
  the pilot.
- **Email drafts to colleagues** (thank-you emails): the pilot only drafts information requests
  and office notifications; those are what the Inbox shows.
- **"Undo" on a confirmed rule**: there is no one-click undo; confirmed items link to Rules, where
  a rule can be revised (new version) or retired.
- **"Prepare my afternoon"** and similar chips: chips are drawn only from the page's real data and
  intents the assistant actually handles.
- **Search across everything** in the top bar: search opens Patients' find-or-ask box (the only
  searchable list); it doesn't search documents or messages.

## Not changed

Every backend rule, permission, append-only guarantee, audit event, role restriction and
truthfulness label. The chat gains no new powers: inline actions call the existing endpoints.

## Outcome (after three review rounds)

**Ownership model (one owner, one status per referral).** `standing.referral_phase` is the single
status vocabulary, used by Home, Patients, Activity, the referral page and the evidence panel. Order:
closed › correction to resolve (physician) › ready for decision (+ "N items still open") › flagged ›
fit question (physician; with a drafted request each reader sees their own move first) › reply to
verify › request to send › waiting on the referring office › missing information › to check
("Complete · mark ready" when everything is in hand). Home lists each referral once; a second need
for the same referral is folded into the first row's detail.

**What changed in review.** Round 1 found failed loads reading as "all clear", two owners for one
referral, a fit question filed under "waiting", the physician's primary action being staff
paperwork, and phone obstruction. Round 2 found duplicate rows across Inbox/Waiting, "ready" next
to "missing", and the referral page's nested cards. Round 3 found remaining status drift in the
conversation's own answers and a few craft issues. Each round's top issues were fixed.

**Review scores (mean of the 7 rubric scores, pilot)**

| Reviewer | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| Physician | 5.6 | 6.4 | 6.6 |
| Coordinator / front desk | 5.3 | 6.3 | 6.6 |
| Product designer | 5.7 | 6.3 | 6.4 |
| Accessibility | 6.3 | 6.7 | 6.9 |

**Still open**

- The referral page keeps its two-column structure (history above the triage on desktop); it is
  restyled, not rebuilt. Your agent and Network pages are restyled, not rebuilt to the mockups.
- The assistant's free-text answers can still lean on conversational memory for follow-ups; its
  status words, request stages and dates now come from the shared records (below).
- Dates on the referral page, Intake and Your agent pages still use the browser's time zone; Home,
  Patients, Activity and the conversation use the practice's.

## Follow-up: performance, one vocabulary, duplicates, stale answers

Four items from "still open" above, fixed without redesigning anything else.

### 1. Home performance

Measured on the seeded e2e practice (28 referrals; Postgres in Docker on the dev machine), the Home
projection in-process, median of three warm calls:

| | Before | After |
|---|---|---|
| Physician | 7.2 s · 234 statements · 234 connections | ~0.3 s · 66 statements |
| Staff | 6.5 s · 199 statements · 199 connections | ~0.13 s · 21 statements |

What was slow, and the fix:

- **A new Postgres connection per statement** (~30 ms each). `backend/database.py` now reuses
  connections (a small per-database pool): each `with` block still gets its own connection and its
  own transaction, exclusively; only idle, healthy connections are reused, with the isolation level
  reset. Nothing is cached but the connection; every read goes to the database. `LAMINA_PG_POOL=0`
  turns it off. A read that comes before any write in its transaction skips the per-statement
  savepoint (one round trip instead of three); if it fails, the transaction is rolled back, which
  loses nothing because nothing was written yet.
- **N+1 reads in the referral list**: documents, current recommendations, corrections and the
  recommendations corrections were made against are now read practice-wide in one query each
  (`store.documents_by_referral`, `recommendation_rows_by_id`, `corrections_by_referral`). Home's
  document-evidence rows use the list's own data instead of re-reading each referral; the readiness
  metrics read all relevant recommendations in one query.
- **Names re-read per row**: within one Home projection the member list and physician names are
  read once (`backend/pilot/reading.py`, a reference scope that ends with the request and never
  holds referral state).
- **Index** (migration `0005_practice_time_zone`): `pilot_events(practice_id, event_type, id)` for
  Home's per-type event reads, which grow with the practice's history.
- **One Home request per load** in the browser: React's development double-mount used to send two;
  identical reads in the same tick now share one request (item 4).

**Query budget** (`tests/test_home_performance.py`): a whole `GET /home` request, sign-in checks
included, for a practice with referrals in every state that reads extra data: **physician ≤ 75,
staff ≤ 35 statements** (measured 67 and 27). The test also triples the number of open referrals
and fails if any statement runs more often (an N+1); a read that starts once a threshold is
crossed (e.g. the readiness review after enough decisions) may appear once. The detector was
checked against an injected per-referral read (it ran 4 → 13 times and the test failed).

### 2. One status vocabulary, including the assistant; practice time zone

- The assistant's referral facts use `standing.referral_phase` (the label Home, Patients and
  Activity show that reader), `whose_move`, and information-request **stages in the "What I did"
  words** (`activity.REQUEST_STAGES`: a draft is "Prepared · not sent", never "Sent"; a reply is
  "Received" until verified). The model-phrased variant is told to repeat `status` and `stage`
  verbatim and never claim sent/confirmed unless the stage says so.
- `tests/test_status_vocabulary.py` asks "Where is <patient>'s referral?" at seven phases (to check,
  request drafted, waiting on the office, ready with an item open, flagged, accepted, declined), as
  the physician and as staff, and checks the answer states exactly the Patients label.
- **Practice time zone**: `practices.time_zone` (migration 0005; default `America/Los_Angeles`, which
  the seeded practices get). An admin changes it in Profile → Sign-in & security (`PUT
  /api/me/practice/time-zone`, a real IANA zone, audited as `practice_time_zone_changed`).
  `backend/pilot/clock.py` turns stored UTC times into the practice's day: "today", "yesterday",
  "Nov 26", "today at 9:00 PM". The assistant (referral dates, request dates, the timeline) and Home
  ("Asked for … yesterday") use it; the frontend formats Home, Patients, Activity and the
  conversation's dates in the same zone (`frontend/src/quiet/dates.ts`). Tests hold the clock around
  midnight UTC, e.g. a request sent 11:30 pm Nov 27 and seen 1 am Nov 28 (Los Angeles) is
  "yesterday" although only 1.5 hours passed; 3:30 pm Nov 28 seen at 10:30 pm is "today" although
  UTC's calendar has moved on. `tzdata` is now an explicit dependency so the zones resolve on any
  host.

### 3. Possible duplicate patients

The existing matching rules are unchanged; the per-pair decision is shared between the patient
record and a practice-wide read (`PatientService.possible_duplicates`, one query), so the list
flags exactly what each record page suggests.

- **Patients**: a quiet "Possible duplicate" tag on the row (neutral tokens, text not colour).
- **Home**: once per group of matching records, for whoever resolves it -- staff, or a physician
  with no staff. A physician with staff never gets it as a task; when it touches a referral that is
  their decision, that row says "possible duplicate patient record …, staff are checking". One row
  per referral still holds: if the referral already has a row, the flag is folded into its detail.
- Merging the records (the existing, reversible flow) clears the flag everywhere.

### 4. Newest answer wins, everywhere

`frontend/src/newestAnswer.ts` is the one guard for page data: the first answer shows at once, a
later one replaces it, an older answer (or error) never replaces a newer one, and an answer to a
question the page stopped asking (the Intake tab it left) is dropped. Identical reads started in
the same tick share one request (only a request on the wire, never a finished result). Home (and
its rail), Patients, Activity, the top-bar badge, Intake, readiness and Network all use it; write
results are applied with `show()` so a read that started earlier can't overwrite them.
`test/newestAnswer.test.mjs` simulates overlapping requests in every arrival order, and fails if a
page keeps its own copy of the old guard.

### Review (one round, `ui-review/uxf-1`) and what changed after it

Same four-reviewer panel and rubric as rounds 1–3; screens: Home, Patients (with a possible
duplicate), a patient record with a duplicate flag, Ask Lamina answering "Where is <patient>'s
referral?", and the time-zone setting; physician and staff; 1440 and 390 wide.

| Reviewer (mean of 7) | R3 | Follow-up |
|---|---|---|
| Physician | 6.6 | 6.4 (7/6/5/7/7/7/6) |
| Coordinator / front desk | 6.6 | 6.3 (7/6/6/6/7/6/6) |
| Product designer | 6.4 | 6.0 (6 across) |
| Accessibility | 6.9 | 6.4 (7/6/6/7/7/6/6) |

All four confirmed the target behaviour (the assistant's status words match Patients for each
reader; "received today"; a calm, text-labelled marker). Scores dipped on what the round
surfaced, fixed after it (`ui-review/uxf-2` shows the result; not re-scored -- one round only):

- **Marker noise**: it was shown on closed referrals and, for a physician with staff, on staff's
  rows. Now: open referrals only, and a physician with staff sees it only on their own decisions.
  Test-data markers ("E2E") are no longer read as name parts (like "SYNTHETIC" already wasn't).
- **Home**: the staff item names both records ("Check whether A and B are the same patient") and
  carries its own status ("Possible duplicate · to check"), not the referral's other owner; the
  physician's note is short ("possible duplicate record, staff checking").
- **Patient record**: each referral shows the Patients status words and "Next:" for the reader, a
  date in the practice's day ("today, 12:46 PM"), and birth dates as "Apr 12, 1980".
- **Assistant**: the next step is the Patients "Next:" line (no second "next step" from the
  triage), "Information requests: none prepared yet" when nothing is prepared, and staff read
  "Dr. X's agent triaged it" (not "I").
- Selects in the shell are 44 px fields; Home's timestamps stay on one line.

Still open after this round (reported, not fixed here): no "Different patients" action to clear a
suggestion (a new audited flow, beyond "keep the existing logic"); the physician still sees the
merge button on the record page (merging is an existing staff-and-physician permission); the
conversation has no evidence/source block for plain status answers (mockup 5); the patient record
page keeps its older single-column layout; one Save per setting on the security page.
