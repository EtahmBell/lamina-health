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

**Still open (not fixed in this pass)**

- Possible duplicate patients are flagged only on the patient record, not in the Patients list or
  Home (needs the duplicate suggestions in the referral summaries).
- The assistant's own answers use its own phrasing ("waiting on information", ISO dates in UTC) and
  can lean on conversational memory; they don't yet use the shared status vocabulary or the
  practice time zone.
- The referral page keeps its two-column structure (history above the triage on desktop); it is
  restyled, not rebuilt. Your agent and Network pages are restyled, not rebuilt to the mockups.
- The Home projection takes several seconds on a busy practice (the counts endpoint reuses it).
