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
