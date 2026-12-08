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

## Calm pass (branch `ux-calm`)

Target: `design_references/calm_mockups/` (seven artboards + README), replacing `new_mockups/` as the
comparator. Why: in the browser the rehaul was too big, too dense and too much at once — a large chat box on
every page, eight three-line items on Home, long lists, and the old typography lost. The goal is calm: the
same information, not all at once. **Nothing is removed; everything is at most one click away.**

### What changed, by part

**A. Typography and identity.** The old app's type is written down once, in `frontend/src/quiet/tokens.css`,
measured from `main` (same font files): Newsreader for headings (40 px / 400 / 1.15 / −.01em; 32 px on
phones), the narrative sentence (23 px / 1.5; 20 px on phones), patient names (.95rem, rendered 500), both
chat inputs and the agent's answers (16 px / 1.5); Inter for nav and body (14 px), details (12.5 px / 1.45),
labels (12 px / 600 / .1em uppercase) and buttons (13 px). The top bar has the old cropped logo mark and the
letter-spaced uppercase **LAMINA** wordmark (1.45rem, .085em). `quiet/calm.css` uses only these tokens (a
test fails if a raw font family appears there).

**B. The shell.** One small pill-shaped **ask bar** at the bottom of every page (Home, Patients, Activity,
referral and patient pages), in the layout's flow (the page column scrolls above it; it never covers
content), with a serif placeholder and a send button. The big AskBox, the scroll-docked bar and the page
chips are gone. Sending opens the **conversation panel**: the one Lamina thread, 440 px on the right; the page
column shrinks and shifts left (width transition, 380 ms ease-out); the bar hides while it's open (the panel
has its own serif input); Escape or × closes it and the bar returns. Answers stay short (one or two
paragraphs); the facts behind them fold behind "Based on N sources" (a list answer shows five lines, then
"Show N more"). The empty panel holds the suggestion chips and "Recent questions". On a referral or patient
page the bar asks about that patient by default ("About Vega ×", one click to ask in general). `/me/ask`
stays as a deep link (full answers, the evidence aside). Phones: the panel is a full-screen sheet that slides
up. No right-hand rail anywhere.

**C. Home.** Greeting, one narrative sentence ("Eight things are waiting for you. Start with Ruth Abernathy:
your correction differs from a newer rule."), then **Needs you**: at most three plain rows (hairline
dividers, no card), each a serif name and one short reason, an outlined **Later** and one filled action;
"See all N" on the right of the heading; one **Also waiting** line for the rest ("3 fit questions, 1 more
decision and a suggestion for your agent"), each phrase opening its pop-up. **Fit questions** (learning
questions and "I'm not sure about X's referral" triage questions) are always one entry, answered one at a
time in a pop-up with progress dashes, "Question n of N", the patient line, the question and why it's asked;
learning questions use their answer endpoint (Yes → confirmed rule, No, It depends + a note); a referral
question has no structured answer, so it falls back to a short note sent to the agent as an unconfirmed
suggestion (plus "Open the referral to decide"); "Skip for now" leaves it on Home; it ends with "All
answered". **See all** is a pop-up over Home grouped by kind with counts (physician: your decisions, fit
questions, messages and paperwork, your agent; staff: referrals to check, requests to send, replies to verify,
possible duplicates, tell the referring office, received documents), each item with the same Later and action
pills. **Moving without you** is one paragraph (with staff / the referring office / the physician, today's
replies, requests prepared for staff to send) + "See activity". The footer gives the agent's mode ("Your agent
is in shadow mode: it recommends, you decide.") + "How it represents you". Everything fades up on the first
load only (greeting, narrative, rows 100 ms apart, ~500 ms each), never on a refresh, and not at all under
`prefers-reduced-motion`. The pop-ups are real dialogs (`quiet/Dialog.tsx`): focus moves in and is trapped,
Escape closes, focus returns to the opener, `aria-modal` and a label, and the page behind is inert.

**D. Patients.** A plain search field (filters as you type; questions go through the bar), tabs with counts
— **Your move** (most urgent first), **Waiting on others** ("Nothing for you to do…"), **Closed** (the last two
weeks by last change, then "Show N older") — and roomy rows: initials, serif name and age, one line of detail,
the `standing.referral_phase` words on the right, the quiet "Possible duplicate" tag. Ten rows, then "Show
more". "+ New referral" is a quiet link. A decline or redirect nobody has told the referring office about yet
stays in Waiting on others. Summaries gain `updated_at` (additive) for Closed's two weeks.

**E. Activity.** One summary sentence counted from today's events in the practice time zone ("Today Lamina
did nine things, Front desk did three things and you did two things."), four quiet numbers (referrals
triaged, requests sent, replies received, handed to scheduling), filter pills (All, By Lamina, By people,
Sent, Received), then **Today** (six lines, "Show all N"), **Yesterday** folded, **Earlier this week** folded.
Each line: time, what happened · who, and the stage in words with a dot (hollow: prepared or proposed, not
sent/confirmed; filled: sent, approved, confirmed, a decision; copper: received). Backend: `GET
/api/me/practice/activity` also returns `summary` (`activity.day_summary`) and each entry's practice-local
`day`, and covers the whole past week (up to 400 lines). The numbers count completed event types only —
`missing_information_request_sent` (a draft is never "sent"), `sender_response_received`, `referral_accepted`,
and distinct triaged referrals (a re-check isn't a second triage). Staff are named by their display name, the
reader is "you", fax/email channels and the referring office aren't counted as the practice doing things.
Tests: `tests/test_calm_activity.py` (including the Los Angeles midnight boundary vs UTC, and a held clock).

**F. Staff and phones.** Staff get the same rules: their tasks (checks, duplicate checks, untold declines,
requests/packets to send, replies to verify, received documents) with the same three-row limit, See all and
grouping; the narrative is written for them; the agent is "Dr. X's agent". Phones follow mockup 7: the same
Home, the bar pinned above the tab bar, compact rows with their one action (Later is in See all), the panel
as a full-screen sheet and the pop-ups as bottom sheets.

**G. Queued fixes.** (24) Two-step setup: "Which will you use?" — step-by-step help for an iPhone's built-in
Passwords (Camera → "Add verification code" → save in Passwords as "Lamina" → read the code there) and for
Google/Microsoft Authenticator (store links; + → Scan QR code from inside the app); a Copy button for the
setup key; on phones an "Add to my authenticator app" `otpauth://` link instead of the QR; after setup, "You're
set up" says where the code lives next time (the sign-in code screen repeats it). (25) The NPI screen has "I'm
not a physician, I'm joining my practice's staff": it explains staff join by invitation, how to ask for one
(with a message to copy) and never asks for an NPI (pilot only; nothing kept in browser storage). (26) The
practice time zone moved to Profile & practice → Practice; the referral page, Intake, Your agent and the
readiness pages format dates in it. (27) `.gitignore`: `.tmp/` and `*.log`.

Small copy fix met on the way: the assistant's list answer said "1 referral are waiting on information";
it now agrees in number.

### Where moved items went (nothing removed)

| Before (rehaul) | Now |
|---|---|
| Big ask box under each heading, scroll-docked bar, page chips | One ask bar at the bottom of every page; chips in the panel's empty state |
| Sending opened `/me/ask` | The conversation panel; `/me/ask` remains a deep link |
| Home rail: Continue (recent questions) | Panel empty state: Recent questions |
| Home rail: Your patients | Patients → Your move |
| Home rail: Your agent | Home footer: the agent's mode + How it represents you |
| Home: While you were away | Activity → Today / Yesterday (Home: "See activity") |
| Home: every Needs-you row | Three rows + Also waiting + See all |
| Activity Inbox (drafts, replies, offices to tell, received documents) | Home (everything waiting on the reader, once); the badge moved from Activity to Home |
| Activity rail: today's question | Home → fit-questions pop-up |
| Activity rail: learned this week, agent pages, Test your agent, Intake | Activity footer links; Intake also in the avatar menu |
| Activity phone tabs Inbox / Agent log / Your agent | One Activity page |
| Patients rail: Your move count, Recently viewed | The Your move tab's count; Recently viewed under the search field when it's focused |
| Patients filters All / Needs you / Waiting / Seen recently | Tabs Your move / Waiting on others / Closed, search across all |
| Top-bar search icon | Patients' search field |
| Time zone under Sign-in & security | Profile & practice → Practice |

### Calm budgets (checked on every screen)

- Above the fold on Home: at most 3 Needs-you rows plus one summary line.
- At most two lines per list row; at most one filled button per row.
- One centred column on every page (720 px Home, 760 px Patients and Activity); no right rail.
- At most one input at the bottom of a page (the ask bar); Patients' search sits in the page.
- Nothing that was available before is gone (table above).

### Review (three rounds, `ui-review/calm-round-1..3`, brief `ui-review/calm-review-brief.md`)

Five reviewers (physician, coordinator/front desk, product designer, accessibility, and a tired physician at
6 pm glancing for 10 seconds), one independent reviewer agent scoring all five in character, fresh each
round. Rubric (1–10): purpose, calm & density, next step, truthfulness, fidelity, accessibility, responsive.
Captures: physician and staff, 1440 / 1280 / 390, Home, panel open, See all, fit questions mid-flow, each
Patients tab, Activity with Yesterday expanded, a referral page with the panel, an empty practice, and
first-load fade frames.

| Reviewer (mean of 7) | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| Physician | 6.7 | 7.4 | 7.6 |
| Coordinator / front desk | 6.9 | 7.4 | 7.6 |
| Product designer | 6.6 | 7.3 | 7.4 |
| Accessibility | 6.6 | 7.3 | 7.3 |
| Tired physician, 6 pm | 6.3 | 7.6 | 7.6 |

The stop condition (every reviewer ≥ 7.5, no budget broken) was **not** met: after the three allowed
rounds the designer (7.4) and accessibility (7.3) means are just under, and the two-lines-per-row budget
fails narrowly on phones. Round 1 fixed: patient decisions before agent notes; grouped See all; fit quick
answers; "You" in Activity; outlined disabled buttons; phone Patients rows. Round 2 fixed: Activity's
sentence accounts for every line ("… N more came in from outside"); plain-words agent notes; the duplicate
tag inline; two-line phone Activity rows; equal fit answers; one loading line. After round 3 (not
re-scored): a 12 px duplicate tag; status segments that don't split mid-phrase.

### Still open

- The referral page and patient record keep their structure (two cards, history order) — a later run has
  its own mockup; they fail the one-column budget until then.
- Phone rows can still run to three lines when a compound status ("Fit question for you · request drafted
  for staff") or a long Activity action wraps.
- "Later" on phone Home rows is reachable only through See all (mockup 7 rows have no buttons).
- Activity repeats several same-minute events for one patient (truthful, could be grouped).
- Previously committed `*.log` files stay tracked; the new `.gitignore` lines only stop new ones.

### Finishing fixes (after round 3, not re-scored)

- **Counts say what they count.** The assistant's list answer is "N referrals are waiting on the referring
  office" (referrals whose next move is the office's); Home's "Moving without you" says "N referrals are
  with staff" and, separately, "N information requests are out with the referring office" (one per request).
- **Logo:** the cropped mark blends against the page's own ground (no faint square on phones).
- **Load fade:** 360 ms per element, starting at 0 / 60 / 120 / 160 + 60 per row; the whole sequence ends
  near 700 ms; motion switches off after 900 ms.
- **Row reasons:** one line with an ellipsis; the row's text is a button, so tapping (or Enter/Space) shows the
  whole reason (`aria-expanded`) — never hover-only. Same in See all.

### Gates (final)

Backend on Postgres 939 passed · frontend tests 1178 passed · typecheck (app and e2e harness) clean · ruff 31
(unchanged from the branch's baseline) · build and bundle check clean · lockfiles in sync · e2e 29/29 passed
three runs in a row (1 worker: the specs share one seeded database and run in file order).

## Referral page (branch `ux-referral`)

Target: `design_references/referral_mockups/` (five boards + README); the calm rules and shell still apply.
Why: the old page had two cards, and its "Next step" crammed the correction conflict, the triage details
and the decision together and scrolled away. The page is rebuilt around ONE clear Next step and an organised
referral. Lamina is not an EHR: the page holds context for this referral only.

### Structure (`frontend/src/quiet/ReferralPage.tsx`, view logic in `quiet/referralView.ts`)

- **Header:** "← Patients", the name in serif, "74 · Female · Born Sep 9, 1952" (only what was recorded), and
  one quiet line: "Referred by …, … · received today by fax" (or "· entered by <name>").
- **Two columns.** Left: **Next step**, 320 px, sticky at the top of the page column. Right: an in-page link
  row, then **Reason for referral · Clinical summary · Checklist · Requests · Documents · Contacts · History**
  (the same order for physician and staff). Phones: Next step above the sections, and a pinned "Next step · …"
  button above the ask bar once it has scrolled away.
- **Chat open:** Next step slims to 228 px with the same 380 ms transition (`askState.setPanelOpen`, published
  by the shell): stage, question, buttons, a one-line settle notice and "Show details", which opens the whole
  Next step as a pop-up without closing the chat. Pop-ups centre over the page column while the chat is open.
- **Next step, in order:** stage + dot (the `standing.referral_phase` words; a physician reading a referral
  staff are still checking sees "Yours to decide · staff still checking"; a partial reply adds "· partial
  reply in"), one plain question for this reader, Lamina's suggestion in one sentence, "Why Lamina suggests
  this" (physician), stacked buttons with exactly one filled, a one-line footnote on what happens and what
  doesn't, "Then: …". Staff tasks by phase: partial reply → Mark complete / Ask again / Open the reply;
  missing item → Prepare a request; prepared request → Open the request; untold decline/redirect → Tell the
  referring office; strong duplicate → Check the records; handed over → "Waiting for Dr. X's decision".
  "Ask again" and "Prepare a request" create a draft (prepared, not sent) through the existing endpoint.
  Decision buttons are built only on the physician branch and only when the server allows them.
- **Pop-ups:** Settle it (the two choices side by side: "Your correction" / "Your newer rule", each with one
  button, "This only changes <name>'s referral", existing `correction-conflicts` endpoint; staff see it
  read-only), Why Lamina suggests this (one line; 2–4 plain sentences built from the structured rationale
  codes, not the matching strings; what it relied on: rule + version + who confirmed it, corrections,
  documents and pages; "Adjust triage" for physicians; folded "Technical details" with the snapshot and check
  type), Show details, and the action pop-ups (accept/redirect/decline, ready, flag, request, type, correct,
  tell the office).

### What moved where (nothing removed)

| Before | Now |
|---|---|
| Next step card: conflict block with keep/apply | One line + "Settle it" pop-up |
| Next step card: triage summary line, "Corrected: …" | Suggestion sentence; corrections in the Why pop-up and History |
| Triage overview: Recommendation / Readiness columns | Why pop-up headline + Checklist |
| Triage overview: Required information (record / verify / confirm forms) | Checklist rows (received / partly received / missing) → "Record… / Verify… / Confirm…" opens the same form |
| Why block, "Relied on these confirmed statements", rules snapshot | Why pop-up ("Why", "What it relied on", "Technical details") |
| Adjust triage (correct, re-run, change type) | Physician: in the Why pop-up. Staff: "Fix intake details" under Next step |
| Information request panels, replies from the office | Requests rows at their true stage; a row opens the same panel (edit, approve, mark sent, new link, cancel, flag the agent's draft) |
| Documents list + attach | Documents (page links; no thumbnail renderer is installed) + "+ Attach" |
| Referral context (sender, contact, NPI, insurance, phone, MRN) | Contacts ("As written on the referral") + Patient record link |
| Clinical context (typed) | Reason for referral ("Clinical context, as entered") |
| Referral history timeline, full activity log | History (plain sentences, 3 then "Show all") → "Full audit log" |
| Patient record button in the header | Contacts → Patient record |

### Packet facts (extraction output)

`backend/pilot/extraction.py: packet_facts(pages)` → `[{category, text, page}]`, category one of `history`,
`medications`, `results`, `allergies`, `question`. A heading line ("Medications:") starts a section; its inline
value and following non-blank lines are facts until a blank line, another heading or another labelled line;
a dated lab/imaging line outside a section is a result (not-done/pending results are skipped); "Reason for
referral: …" is the referrer's `question`. Text is the packet's own line (whitespace collapsed, a bullet
removed): never paraphrased, never normalised, never without a page. `propose_fields` returns it as
`packet_facts`; the referral detail returns `packet: {status, facts}` with each fact's `document_id` and
`filename` (`status`: `extracted` / `not_extracted` / `no_documents` → "Not extracted yet"). Computed on read
from the stored page text; no migration. Other additive detail fields: `has_staff`, `possible_duplicate`,
`history[].actor_is_you`.

### Assistant and Activity

- A chart value asked about one referral (`packet_question`): the packet's lines are quoted with their page,
  or the answer says the packet doesn't include it (or that no packet is attached), that the chart in the EHR
  will have it, and what it CAN answer; the facts searched fold behind "Based on N sources". The generic
  "I'm not sure how to help" is gone; a question Lamina can't answer about a referral on screen offers what
  the referral holds. Explanations lead with what applies now ("now stands as in-person … you changed …").
- Activity: "Today Lamina took 28 actions, Front desk took 35 and you took 12. 2 documents and messages came in
  from outside." Numerals, correct singular ("1 action", "1 document or message").

### Tests

Backend `tests/test_referral_page.py` (packet facts with sources, empty states, assistant answers, planner);
`tests/test_calm_activity.py` wording. Frontend `test/referralPage.test.mjs`; static tests repointed to the new
files. e2e: specs 02–07, 13 and 16 updated, `18-referral-page` added (sticky, slim + Show details, Why,
staff task buttons, history de-duplication); every change and its reason: `ui-review/ref-spec-changes.txt`.

### Review (four rounds, `ui-review/ref-round-1..4`, brief `ui-review/ref-review-brief.md`)

Same five reviewers, 7-category rubric and calm budgets as the calm pass; one independent reviewer agent per
round, fresh each time, scoring every screen of the app (Home and its pop-ups, Patients tabs, Activity, the
referral page for physician and staff with the chat closed and open and all three pop-ups, the patient record,
onboarding and two-step setup, Your agent, settings), physician and staff, 1440×900 and 390×844.

| Reviewer (mean of 7) | Round 1 | Round 2 | Round 3 | Round 4 |
|---|---|---|---|---|
| Physician | 6.43 | 7.14 | 7.14 | 7.14 |
| Coordinator / front desk | 6.00 | 6.57 | 6.43 | 6.71 |
| Product designer | 6.43 | 7.00 | 6.86 | 7.14 |
| Accessibility | 6.29 | 6.71 | 6.71 | 7.14 |
| Tired physician, 6 pm | 6.29 | 7.29 | 7.29 | 7.00 |
| Mean of the five | 6.29 | 6.94 | 6.89 | 7.03 |

Stopped after round 4: two rounds in a row improved by less than 0.2 (−0.06, +0.14). **The target (every
reviewer ≥ 8.5, no budget broken) was not met.** Round 4 budgets: all pass (phones keep rows to two lines by
truncating with an ellipsis). Round 2 was captured incompletely (the capture timed out at the history shot);
its reviewer scored what existed.

What changed after each round (top issues across all screens):

- **After round 1:** the assistant's explanation uses words, not codes ("in-person", not "in_person"); item
  labels lower-cased mid-sentence; a partial reply says so in the stage line; staff no longer get paperwork
  tasks once they handed a referral over; "Check the records" only for a strong match or when nothing else is
  to do (never a fourth button); requests fold to one line at their true stage; History drops status
  bookkeeping and says other people's actions without repeating the name ("Document attached · Front desk");
  "entered by <name>", never "your team"; pop-ups centre over the page while the chat is open; a calm layer for
  the older pages (`quiet/polish.css`: pill buttons, fact rows that don't collide, calm tabs that never clip, no
  cartoon avatar in setup); staff settings say "Dr. X's agent", not "my agent".
- **After round 2:** the capture no longer times out; explanations lead with what applies now and say "you"
  for the reader's own correction; "No referral packet is attached" said plainly; "Then:" back outside the
  card (mockup); the physician's "Adjust triage" moved into the Why pop-up; no double hairlines; Settle buttons
  aligned; 44 px hit areas on the referral page's small controls; "Dr. Testwell" in Patients' status words;
  calm buttons and a selected state on the sign-in, onboarding and two-step setup screens.
- **After round 3:** the chat's patient follows the page (Home asks in general); "From the referral…" when
  there's no packet; no "Open X's referral" on X's own page; the greeting uses the practice's hour; History
  always offers "Show all" when there is more (including the audit log); a more compact Next step that fits a
  900 px window; phone header without the practice name and a one-line section link row; legible meta text;
  setup stage names on phones; ellipses instead of mid-word clipping; every shell page captured unlocked.
- **After round 4 (not re-scored):** the conflict line is "One thing to settle first: the visit type."; the
  Why pop-up's "Adjust triage" and the audit log read as links; Checklist words carry a dot as well as weight.

### Still open

- Scores stopped around 7 (target 8.5). Recurring round-4 findings not fixed: the assistant can still answer a
  list question about the patient on screen and its partial-reply summary can disagree with the Checklist
  (the referral page itself is right); phone screens stack the pinned "Next step" pill, the ask bar and the tab
  bar; phones keep rows to two lines by truncating names and reasons; the full doctor name repeats in staff
  cards; staff Home's "Also waiting" line runs to 2–3 lines; Your agent, settings, setup and onboarding are
  restyled, not rebuilt to the calm mockups.
- Stage words: a physician reading a referral staff are still checking sees "Your decision · staff still
  checking" on the referral page but "With staff for checking" on the patient record and Patients (the shared
  phase words); reviewers read this as inconsistent. Changing the shared phase would change Home/Patients too.
- Documents show page links, not thumbnails: no PDF/image renderer is installed.
- "Mark complete" is the filled button for a partial reply (the mockup's choice) even while an item is missing.
- Activity's numeral sentence ("… you took 16. 10 documents …") reads awkwardly when two numbers meet.

### Gates (final)

Backend on Postgres 956 passed · frontend tests 1190 passed · typecheck (app and e2e harness) clean · ruff 31
(the branch baseline; this run's 17 new findings were fixed, one of them a real bug: the assistant's
list-question pattern held literal backspace characters, so "Which referrals have a blood pressure?" was
answered about the patient on screen) · build and bundle check clean · lockfiles in sync · e2e 33/33 passed
three runs in a row (1 worker).


## Your agent and menu (branch `ux-agent`)

Target: `design_references/agent_mockups/` (eleven boards + README), then `referral_mockups/` and `calm_mockups/`.
Why: in the browser the left Next step card was hard to read, Home's Review navigated away, the account menu
held nine items, and the Your agent pages were left over from the old app (dense, mixed type, nothing
editable, a Readiness page full of tables). This run fixes the structure; every function is kept and moved.

### The new map

| Where | What |
|---|---|
| Top nav | Home · Patients · Activity (unchanged) |
| Avatar menu | **Your agent · Network · Settings**, then "name · practice", then Sign out |
| Settings (one pop-up) | **You** (name, role, contact, NPI) · **Practice** (name, time zone, referral fax, location, phone, contact email, specialty, website) · **Team** (members, admin rights, deactivate, invitations, invite) · **Sign-in and security** (account, password note, two-step, idle sign-out, sign out everywhere) |
| Your agent | **Overview · Rules · Capabilities · Public agent** (one header: "Your agent", "Dr. X's agent", one mode line) |
| Referral page | Sections on the left; ONE compact Next step card on the right (300 px, sticky). Chat open: a "Next step" tray above the chat input. Phones: card above the sections, then a "Next step" chip by the ask bar that opens the card as a sheet |
| Home | Review / Verify / Resolve on a referral opens a pop-up over Home with the same card |

### What changed, by part

**A. Referral page.** `quiet/NextStep.tsx` is the one card (`NextStepCard`), its tray (`NextStepTray`) and its
controller (`useNextStep`: the same endpoints and pop-ups as before: Why, Settle, accept/redirect/decline, ready,
flag, request, ask again, type, correct, tell the office). The card holds, in order: the stage and dot, one serif
question, ONE Lamina line ("Lamina: accept · routine · in-person." for a decision, else the task's own sentence)
with **Why**, the conflict as one line ("Visit type differs from your newer rule. **Settle**"), the main button at
full width and the secondary buttons two to a row. The boxed "One thing to settle first", the long suggestion, the
footnote and "Then:" left the card: the footnote and "Then" are said in the pop-up where the choice is made (Accept,
Ready, Prepare a request / Ask again), the hand-off note, "changed since you last looked" and "Still open" are quiet
lines under the header, and staff's "Fix intake details" (and the physician's "Adjust triage") are in the Why
pop-up. Staff can read Why too (read-only). Chat open: the card leaves the page and the panel shows the tray directly
above its input (a slot the shell owns, `quiet/slots.ts`); collapsed it is one line ("Next step · See Ruth for
osteoporosis?" + "Show ▴"), expanded it is the same card; it keeps its state while the panel stays open. The slim
mode and "Show details" are gone. A partial reply (staff): **Open the reply** is the main button, Mark complete and
Ask again sit beside each other; Ask again only prepares. Phones: the card is first in reading order and above the
sections; once it scrolls away a "Next step" chip sits on the left of the ask bar row and opens the card as a bottom
sheet (the separate pinned button is gone, so one bottom bar plus the tab bar).

**B. Home.** Review / Verify / Resolve on a referral row (and in See all) opens `quiet/ReviewPopup.tsx` over Home:
the name and one line ("74 · Female · from Dr. … · received today"), the same card, Reason for referral, up to three
packet facts with their page chips, and "Open <first name>'s full referral →". Decisions use the same endpoints;
Home re-reads after every write (pilotSync). A pop-up the card opens replaces the review pop-up while it is open and
returns to it after (dialogs never nest). Items that aren't a referral (intake, duplicates, agent notes) still navigate.

**C. Menu and Settings.** Five entries (above). `quiet/Settings.tsx` replaces the Profile & practice, Team and
Settings pages; `/me/practice`, `#team` and `#security` open the pop-up at that section (the fragment is read before
the sign-in client can clear it, `initialHash.ts`). Received documents left the menu: staff reach them from their
Home tasks and from Activity's new **Documents** filter (with a link to Received documents); `/me/intake` stays.
Pilot metrics are operator data: `GET /api/me/practice/metrics` now answers only a Lamina operator (the allow-list;
everyone else a non-disclosing 404), `status.is_operator` tells the app, and `/me/metrics` sends practice users Home.

**D. Your agent** (`quiet/AgentPages.tsx`, `quiet/agent.css`: calm tokens only; a test fails on a raw font size).
- *Overview*: **Teach your agent** (serif box + Add) on the existing natural-language path: the text becomes a proposed
  rule that opens for the physician to confirm; nothing is used until then (staff: "Suggest a change to Dr. X", the
  existing suggest flow). **Waiting for you**: today's learning question and pending learnings as rows that open as
  pop-ups (the old Train tab), the queued-questions note and setup answers. One agreement sentence from the existing
  readiness numbers ("Since your current rules, it matched you completely on 9 of 12 decisions. See the 3 differences" →
  Capabilities → Details; the same counts as Details). **Referrals you take**: one row per type with a plain summary built on the server from
  its confirmed statements and a rule count, linking to that type in Rules.
- *Rules*: search; one collapsible card per referral type; sections **Sees** ("What this practice takes"), **Needs
  before review**, **Urgent if**, **Always comes to you** (staff: "Always goes to Dr. X"), **Preferences**; each
  statement a row with Edit (staff: Suggest). The existing statement kinds are mapped in `backend/pilot/statements.py`:
  scope / good fit / not seen / other names → Sees; required → Needs; urgency signals → Urgent if; judgment and
  case-by-case → Always comes to you; visit type, preferences, helpful items, exceptions, make-optional, notes →
  Preferences. "Edit names, scope and notes" opens the existing whole-rule editor; "+ Add a referral type" and
  "Review everything in setup" stay.
- *Edit rule pop-up*: the text (and "within N days" for an item), "Narrows another rule (optional)", where it
  applies (type, practice or just you), how often it was used (referrals whose triage cited any version of the rule,
  since when), **Save** (a new version through `PracticeRules.create(…, supersedes=…)`, audited as
  `rule_statement_edited`, new triage only; past recommendations keep citing the version they used), **Retire**
  (a new version without the statement, `rule_statement_retired`; the type's own scope row retires the whole rule
  through the existing retire path), Cancel. Requirement keys are kept on edit, so values already received still
  count. Physicians edit (practice-wide rules need an admin, as before); staff see rules read-only and suggest.
- *Capabilities* (replaces Readiness): one card per capability (triage, drafting requests, learning questions) with
  the name in serif, one plain sentence, an **Off / Shadow / On** switch, one line on how it's doing and **Details**.
  On stays disabled until the existing eligibility allows it and says what's left from the existing thresholds
  ("On unlocks after 3 days in shadow and 10 decided referrals, for each referral type with at least 3…"); triage
  has no On behaviour in the pilot, so its On reads "isn't available in the pilot yet". Turning On asks for the
  existing confirmation in a pop-up. Details is the old readiness content in plain words: what it would have done
  (per dimension, "since your current rules" / "all time"), where you disagreed (each linking to its referral), "a
  closer look" you declined, which types don't have enough cases, the shadow examples, will / never, flags with
  Resolve (a note), frequency for learning questions. Notices ("Got it"), Pause everything, Always yours and the
  admin's practice limits are on the page. No tables. Staff read the modes as text (no switch).
- *Public agent* (the public physician profile moved here): on the left the published status, a checkbox per
  referral type to share, the one-line introduction, the link, "More on the page" (address, locations, hours,
  insurance, how to refer), Publish / Unpublish; on the right **Talk to it as a referring office** with suggestion
  chips, answered by the public agent itself (`public_agent.answer_question`) over the snapshot Publish would make
  now (`POST /api/me/practice/public-profile/ask`; nothing stored, nothing logged); "See the page as offices see
  it" keeps the page preview. Hardening: only physician-**confirmed** rules are ever published (an inferred-active
  rule never is), and anything not published is answered with "This page doesn't say… Please call the office at
  <phone>". Urgency signals, "always comes to you" rules, unconfirmed statements and patient data were never in
  the snapshot; leakage tests now prove it on both the preview and the public route.

**E. Network** (`PilotNetwork.tsx`): one calm column on the tokens; rows are two lines (serif name; specialty ·
place · Lamina status) with the number of referrals the colleague sent the practice (`referrals`, additive on
`GET /network`) and a **Most referrals** sort (also By specialty, By name); where the relationship comes from and
Remove open under the row; add by NPI at the bottom; "How offices reach you" is the footer line.

**F. Cleanup.** One stage phrase, **"Staff checking · then your decision"** (`standing.STAFF_CHECKING`; Home,
Patients, the record, the referral page and the assistant all read the shared phase). The assistant's referral and
"what's missing" answers read the Checklist rows the page shows (`standing.checklist_rows`, returned as the
referral's `checklist` and used by the page), so they can never disagree. Activity: "… and you took 12. Ten
documents and messages came in from outside." (own sentence; spelled out up to ten). Staff screens name the
physician in full once, then "Dr. Testwell" (`shortDoctor`); staff Home's "Also waiting" shows two phrases and "N
more" (See all). Staff also read rule summaries and the agent's mode in the third person ("always goes to Dr. X",
"it recommends, Dr. X decides").

### `refines` (migration `0006_rule_refines`)

A nullable `refines_json` on each rule version (`physician_referral_preferences`): `[{statement: {field, text},
refines: {field, text}}]` within that version. NULL for every existing row; statements then sit flat in their
section. It is set only when the physician confirms it in the Edit pop-up ("Narrows another rule"); hierarchy is
never guessed. A new version keeps the links whose two statements it still holds (an edited text keeps its links);
the column is immutable per version (a Postgres trigger and the SQLite mirror, like the rest of the content).

### Where moved items went (nothing removed)

| Before | Now |
|---|---|
| Next step on the left, slim mode, "Show details", pinned phone button | Card on the right; chat tray; phone chip + sheet |
| Card: boxed conflict, suggestion sentence, footnote, "Then:" | One conflict line + Settle; one Lamina line; footnote/Then in the pop-ups |
| Card: hand-off, changed-since, still-open notes | Quiet lines under the header |
| Staff "Fix intake details" under the card | Why pop-up |
| Home Review → the referral page | Review pop-up (+ "Open full referral") |
| Menu: Profile & practice, Team, Settings | Settings pop-up (You, Practice, Team, Sign-in and security) |
| Menu: Received documents (Intake) | Staff Home tasks; Activity → Documents; `/me/intake` |
| Menu: Pilot metrics | Operator-only `/me/metrics` (direct URL) |
| Menu: Public physician profile; `/me/public` | Your agent → Public agent |
| Your agent → Train / Suggest | Overview: Teach your agent + Waiting for you |
| Your agent → Overview (representation, learned this week, entry points, Test, weekly metrics) | Overview's summary rows and agreement sentence; full statements in Rules; Test = the ask bar and the Public agent chat; metrics operator-only |
| Your agent → Rules (cards of facts, whole-rule editor) | Rules sections + Edit pop-up; whole-rule editor behind "Edit names, scope and notes" |
| Your agent → Readiness (tables) | Capabilities cards + Details pop-up |
| Network rail cards | Network footer line |
| Activity footer "Received documents (Intake)", "Train", "Readiness" links | Documents filter; "Teach your agent"; "What it's allowed to do" (Capabilities) |
| `?tab=teach`, `?tab=readiness` | Overview, Capabilities (old links resolve) |

### Review (four rounds, `ui-review/agent-round-1..4`, brief `ui-review/agent-review-brief.md`)

Same five reviewers, 7-category rubric and calm budgets; one independent reviewer agent per round, fresh each
time; comparators `agent_mockups/`, then `referral_mockups/` and `calm_mockups/`. Screens (`agent-*` plus
onboarding and two-step setup; list in `ui-review/agent-shots.txt`): Home with the Review pop-up, Patients,
Activity (Documents), the referral page for physician and staff (chat closed; chat open with the tray collapsed and
expanded; Why, Settle and Ask again pop-ups; the phone sheet), the patient record, the menu and Settings, all four
Your agent tabs with the Edit pop-up and Capabilities Details, Network, setup review; physician and staff;
1440×900, 1280×800 and 390×844. Masks cover secrets and private account details (`[data-private]`).

| Reviewer (mean of 7) | Round 1 | Round 2 | Round 3 | Round 4 |
|---|---|---|---|---|
| Physician | 6.14 | 6.86 | 6.86 | 7.14 |
| Coordinator / front desk | 5.86 | 6.57 | 7.00 | 7.29 |
| Product designer | 5.86 | 6.57 | 6.71 | 7.00 |
| Accessibility | 5.57 | 6.29 | 6.29 | 6.71 |
| Tired physician, 6 pm | 6.57 | 7.00 | 6.86 | 7.14 |
| Mean of the five | 6.00 | 6.66 | 6.74 | 7.06 |

Stopped after the four allowed rounds. **The target (every reviewer at 8 or above) was not met.** Round 4 budgets:
Home fold, one filled button, one column, one bottom input and nothing-gone pass; two-lines-per-row fails on phones
(See all, Overview's longest summary).

What changed after each round:
- **After round 1:** the phone ask-bar row (the chip and the bar share one row; no sideways scroll); staff read Your
  agent in the third person (the learning question, Capabilities, Rules hints) and the full name once; the agreement
  sentence uses the same data as Details ("matched you completely on 9 of 12 … See the 3 differences"); the card's
  Lamina line shows what Lamina suggested (a correction is named as yours); one input on Public agent and the
  practice's phone in its answers; "no referral types shared yet"; a visible Teach field; a locked On with a lock;
  one notice per event; labelled packet facts; "Your agent → Rules" in setup; a Network count on the phone meta line.
- **After round 2:** History newest first; the tray on phones and the question said once when it's open; the
  correction on its own quiet line; "Ask Lamina…" for staff (one assistant name); one mode sentence for both roles
  ("you decide, Front desk checks" / "Dr. Testwell decides, you check"); "It went back to shadow recently…"
  instead of "Ready to turn on" while a rollback notice is open; the public chat scrolls its own thread; staff modes
  as text with a dot; disclosures with a chevron; a steadier Settings height, short option text and a formatted fax;
  "No referral packet is attached yet." in the Review pop-up; the "More specific" rule read as a qualifier in
  summaries; setup review and onboarding on the calm sizes.
- **After round 3:** the card is one Lamina line plus one conflict line; copper only for "received"; the shell's
  window never scrolls; the "About …" scope chip yields to the Next step chip on phones; a sticky Settings Save; a
  scroll cue on the phone section links; one "Also waiting" phrase plus "N more" on phones; a dashed locked segment;
  the account email masked in captures (three unmasked local screenshots from rounds 1–3 were deleted).

### Still open

- Scores stopped at 7.06 (target 8). Recurring round-4 findings not fixed:
  - **Phones:** on Public agent the tab bar can float when the browser scrolls the document to the chat input.
    It's seen in the capture tool and may also happen with an on-screen keyboard.
- **Fixed in the truthfulness cleanup** (after the loop, not scored): a referral with no document and no submitted
  information says "No referral packet yet." with Ask for / Attach the packet and no suggestion (Why says there is
  nothing to suggest); the shared phrase is "Staff still checking", and the physician's card adds "You can decide now
  or wait for them."; Settle says "When you corrected …, Lamina had suggested either; you changed it to in-person.";
  Activity has a "Read by Lamina" stage (filled slate dot), copper "Received" only for arrivals; the physician's
  record says "Next: Your decision"; Edit rule says "confirmed by you" (or the name); staff's assistant answers and
  patient record use the full doctor name once, then "Dr. Testwell".
- Staff Home's "Moving without you" sentence repeats its number.
- **Multi-physician practices:** with two physicians in one practice, staff see "the physician's agent" and the
  Capabilities review is unavailable to them. This existed before this run.
- **Password:** changing it isn't possible inside Lamina. Settings says so; no new password flow was added.
- **Received documents:** they're reached from Activity's Documents filter and staff Home tasks. Activity's footer
  no longer links to them directly.
- **Setup review and onboarding:** they took the calm sizes and list pattern through CSS only. They were not rebuilt
  to a mockup (none exists for them).
- **Publishing:** "inferred-active" rules are no longer published (only physician-confirmed ones). A practice that
  relied on publishing an inferred rule must confirm it first.

### Gates (final)

Backend on Postgres 974 passed (18 new in `tests/test_your_agent.py`) · frontend tests 1213 passed (15 new in
`test/yourAgent.test.mjs`, 5 in `test/referralPage.test.mjs`) · typecheck (app and e2e harness) clean · ruff 31 (the branch baseline; the new test module joins
the existing F811 per-file ignore for the shared fixture) · build and bundle check clean · lockfiles in sync · e2e 39/39 passed
three runs in a row (1 worker). Every spec change and its reason: `ui-review/agent-spec-changes.txt`.

## Your agent polish (agent_mockups 05, 08, 12-14)

- **Overview** has no stacked cards. "How it's learning" is one unboxed serif sentence: "Your agent is matching you on
  most referrals." (80% or more matched), "Your agent is still learning.", or "Not enough decisions yet." (fewer than 5).
  Under it are a dot row (slate = matched, copper ring = differed, with an aria-label), one summary line ("8 of your
  agent's last 10 suggestions matched you · 2 differed on diabetes management priority") and "See where".
  "Waiting for you · N" is the only tinted area: one soft row per item with an Answer or Review pill. "Referrals you
  take" has "+ Teach it a rule", which focuses the ask bar. The Teach card is gone.
- **Teaching through the ask bar.** On Your agent the bar says "Ask your agent, or teach it a rule…". A plain statement
  about handling referrals is read as teaching there; questions, actions and sentences naming a patient are not. It
  uses the existing natural-language path, which only proposes. The chat shows "New rule · type · section", the rule,
  Confirm rule and Edit, and "Not used until you confirm.". A note that couldn't be structured offers Edit only,
  because a note is never confirmed as a rule.
- **Where it differed from you** (`GET /api/me/practice/agent/differences`, physician only). The window is the last 20
  physician decisions under the current rules, from the same comparison as Capabilities (`compute_metrics`). A decision
  differs when any dimension disagrees. "Possible fit" referrals declined or redirected (with nothing else differing)
  aren't counted. The pop-up lists only differences, grouped by what differed and the referral type. "Yes, teach it"
  puts an editable draft rule in the ask bar (never sent, never saved). "No, these were one-offs" is recorded as a
  `difference_pattern_dismissed` pilot event with the referrals it covered (`POST …/agent/differences/dismiss`). The
  pattern is asked about again only when a new difference joins it. The Since current rules / All time toggle and the
  "a closer look" list are gone.
- **Capability details** are lighter. Status and the main action come first in one tinted strip, then "Your agent
  will" and "Your agent won't" as one sentence each (`will_sentence` / `never_sentence`). Next come the 3 latest drafts
  with one "None were sent" and "Show N more", then a one-line footnote. Triage Details shows raw counts under the
  current rules and links to "See where it differed".
- **Sentence case at display time only** (`sentenceCase` in `quiet/agentView.ts`). It applies to Rules, Referrals you
  take, the Edit pop-up and the public agent's answers. Words like eConsult, HbA1c and TSH, and units, keep their
  spelling. The Edit pop-up sends the stored text back unchanged unless the person changed it.
- **One container** (960 px) for every tab; Overview, Rules and Capabilities keep a 760 px column. The header and tabs
  no longer shift on Public agent.

- **Overview fixes.** The dots, the summary and "See where" share one centred row (it wraps only under 640 px). The big
  gap before "Referrals you take" came from the teach button carrying the shell's `quiet` class (a 900 px min-height);
  it now uses `agent-link-plain`. One quiet hint line sits above "Waiting for you" and focuses the ask bar (staff get
  the "Suggest a change" line). Display-only wording: learning questions name the referral type
  (`question_display`), and "always comes to you" rules read as one phrase (`always_sentence`); stored text is
  unchanged. A possible-fit card reads "Lamina: possible fit · your call".

## Type system, referral page v3 and Activity (design_references/referral_v3_mockups)

**One type system.** The pilot uses exactly five text styles, defined only in `frontend/src/quiet/tokens.css`:

| Style | Font | Used for |
|---|---|---|
| Title | serif 38 px (32 on phones), 400 | page titles, the patient's name |
| Heading | serif 22 px, 400 | section headings, card questions, stat numbers, list names |
| Reading | serif 17 px, 400, line-height 1.55 | everything people read, including the ask bar and chat inputs |
| Interface | sans 15 px, 400 (500 when active or selected) | buttons, pills, filters, tabs, navigation, form fields |
| Small | sans 13 px, 400, secondary colour | field labels, times, metadata, footnotes, "?" help |

There is no uppercase, no letter-spacing and no italics; hierarchy within a style comes from colour (ink #1C2430, body #3E4652, secondary #5A6270). The fonts are main's (Newsreader, Inter). The LAMINA wordmark is the logo and keeps its spacing.

How it is enforced:
- In a pilot build the shared `styles.css` loads inside a low cascade layer (`quiet/legacy.css`), so no legacy size, weight, case, spacing or slant can outrank the pilot.
- `quiet/type.css` sets the five styles on plain elements for every pilot surface (shell, pop-ups, sign-in/onboarding/setup), at zero specificity.
- `test/typeSystem.test.mjs` fails on any other size, family, weight, uppercase, letter-spacing or italics in pilot CSS or inline styles; `e2e/specs/21-type-system-v3.spec.ts` audits the computed styles of every pilot screen.
- The demo build is unchanged: it imports `styles.css` directly and never loads the pilot sheets.

**Referral page v3 (mockup 1).** A sticky "On this page" list on the left (a dot on the section being read, updated as the page scrolls; a row above the sections below 1080 px), the sections in the middle (up to 640 px) and the Next step card on the right (300 px, sticky; the panel's tray while the chat is open). The header is the name and one line (age · born · referred by). Reason: the reason, "Referrer's note: …" as one plain line, then urgency / received / type in one soft panel. Clinical summary: label left, items right, no page pills, then "From the referral packet, N pages. View packet". Section subtitles are behind a "?" beside each heading. Documents are one row each.

**Packet pop-up (mockup 2).** "View packet", a document row or a clinical-summary fact opens the document inside Lamina (`GET /api/me/practice/documents/{id}/pages`, the extracted text, recorded as `document_viewed` with `via: "viewer"`), with page tabs. From a fact it opens at that fact's page with the source line highlighted (packet facts now carry `line`). A document whose text couldn't be read offers the original file instead. Nothing here is verified evidence.

**Wording and links.** "Settle" is "Correct it" everywhere ("Correct the visit type for Ruth"; the two choices are columns with their buttons at the bottom). On Home, a patient's name (Needs you, See all, the narrative sentence) opens their referral page; Review / Resolve still open the pop-up.

**Activity (mockup 4).** Summary, four numbers, filters, Today, then "Earlier this week" (yesterday and older) ten rows at a time with "Show 10 more" and "Show all N". The footnote is behind the "?" beside the title; the footer links are gone.
