# Demo v2: "Explore the demo" opens the new app

Status: built on branch `demo-v2`. Deployment: [DEMO_V2_DEPLOY.md](DEMO_V2_DEPLOY.md).

On the hosted synthetic site, **Try the demo** (the landing page's header and hero; **Explore the demo**
under the sign-in form; or the direct link `/demo`, which starts at once) gives each visitor their own copy of a synthetic
specialist practice in the NEW pilot UI (calm design, referral page v3, Your agent, Activity),
signed in as **Dr. Lucy Saruhashi (Fictional)**, with the old demo's patients recast as incoming
referrals. Everything is synthetic; nothing reaches a real person, fax line or inbox.

Every entry point calls the one `enterDemo()` (`src/demoSession.ts`): a live demo in this browser is
resumed; otherwise one starts, and clicks made while it starts share that one request. The entry points
reach the landing page and sign-in only through `DemoDoorContext`, which only `DemoPilotApp` provides, so a
build without `VITE_LAMINA_DEMO_SESSIONS=1` shows none of them. Start errors are the API's own words
("Too many demos started from this network. Try again in a little while." for the per-network limit;
"The demo couldn’t start. Please try again in a minute." otherwise).

## Part 0 -- inventory of the old demo, and where each piece went

The old demo (`LAMINA_PRODUCT_MODE=demo`) is a primary-care view: Lucy is a **PCP** who sends
patients out through "Consult Network". Demo v2 is the pilot's specialist view: Lucy **receives**
referrals. So each old item is either recast from the receiving side, or left behind.

### Personas

| Old demo (`backend/demo_identity.py`, `backend/engagement.py`, `frontend/src/demoIdentity.ts`) | Demo v2 |
|---|---|
| Dr. Lucy Saruhashi -- PCP, "Specialty Care Network" home, agent "Dr. Lucy Saruhashi's Agent" | **Dr. Lucy Saruhashi (Fictional)**, endocrinologist, physician + practice admin of **Saruhashi Endocrinology (Synthetic)**. Her practice agent is in shadow mode. |
| Dr. Noah Chen -- endocrinologist (diabetes), the receiving physician for Tonjit, own persona/workspace | Network colleague (Endocrinology · Diabetes, Oakland). He no longer receives Tonjit -- Lucy does. |
| Dr. Iain Jung -- nephrologist, the controlled specialist persona | Network colleague (Nephrology) and a referring physician (osteoporosis in CKD). Named as the redirect target for Jordan if Lucy decides nephrology should lead. |
| Dr. Lianne Cha -- primary care (the old PCP agent's legacy id) | Referring PCP: **Cha Family Medicine (Synthetic)**, sends Tonjit, Jordan, Maria and others. |
| Dr. Daniel Kim, Dr. Marcus Torres -- internal medicine | Referring physicians (Bayside Internal Medicine (Synthetic), Torres Internal Medicine (Synthetic)). |
| "Dr. Patel" -- *no physician of that name exists in the old demo.* The id `physician-patel` is **Dr. Celeste Bell**, general cardiology | Dr. Celeste Bell: Network colleague (Cardiology) and referring physician (an adrenal nodule found on cardiac CT). The declined syncope case names cardiology. |
| "Dr. Okafor" -- *no physician of that name exists.* Helen Okafor is a PCP-side **patient**; the nearest physician is **Dr. Adaeze Okonkwo**, general endocrinology | Dr. Adaeze Okonkwo: Network colleague (Endocrinology, San Francisco). Helen Okafor: a patient (adrenal nodule, see below). |
| Dr. Tiffany Sanchez, Dr. Sofia Alvarez -- gastroenterology | Dr. Tiffany Sanchez: Network colleague (Gastroenterology), named as Maria's redirect target, and a referrer (osteoporosis after malabsorption). |
| Dr. Matthew Onadeko, Dr. Elena Rossi -- cardiology / electrophysiology | Dr. Elena Rossi: Network colleague (Cardiac electrophysiology), named in the syncope decline. |
| Other roster physicians (Wu, Brooks, Reed, Park, Ramanathan, …) | Left out: the pilot Network lists only colleagues the practice added or who referred to it; a long synthetic roster would read as "network discovery", which the product rules forbid. |
| Anonymous cookie workspaces, persona switcher (Lucy / Chen / Iain) | One isolated demo practice per visitor, signed in as Lucy; the avatar menu has **View as Front desk** (the practice's staff member). No persona switcher. |

Names come from the old fixtures and are marked "(Fictional)" or "(Synthetic)" where a person or
practice is named on screen. NPIs are synthetic: Lucy and every colleague get a Luhn-valid number in
the **98xxxxxxxx** range (real NPIs begin with 1 or 2, so these can never be a real clinician), served
by a synthetic directory instead of NPPES on the demo deployment.

### Patients (old clinical details kept, now arriving as referral packets with page-cited facts)

| Patient (old fixture) | Old demo role | Demo v2 referral and state |
|---|---|---|
| **Tonjit Askarov**, 52, Fremont -- T2DM, HbA1c 7.1 → 7.8 → 8.7 → 9.6 % over 18 months on metformin then + sitagliptin, weight 84 → 91 kg, eGFR 97, urine albumin 18 | Lucy's headline case, referred to Dr. Chen | Diabetes management from Dr. Lianne Cha. Complete packet, all requirements met, staff marked it ready: **waiting for Lucy's decision -- the Home headline.** |
| **Priya Shah**, 55, Oakland -- "uncontrolled diabetes with endocrine question" (old roster row, no clinical detail) | In review by Lucy's agent | Diabetes management. Last HbA1c is 8 months old (outside the rule's 180 days). Front desk sent a request; the office replied with the eGFR only, so the HbA1c is **still missing (partial reply)**. Clinical details written for v2 (the old row had none). |
| **Jordan Lee**, 62, Oakland -- resistant hypertension on 3 drugs, T2DM, creatinine 1.1 → 1.8, eGFR 68 → 41 | The agent-consulted CKD/hypertension case (nephrology lead) | "Resistant hypertension" from Dr. Cha asking: endocrine cause (aldosteronism screen) or nephrology? The practice's rule for that type is **case by case**, so it's a **fit question for Lucy**. |
| **Maria Santos**, 54, Oakland -- iron-deficiency anaemia, Hb 10.8 → 9.5, ferritin 7, MCV 74, failed oral iron, no endoscopy | The GI/haematology consult case | Referred for "fatigue -- endocrine cause?". The practice's explicit out-of-scope rule for anaemia means **Lamina suggests redirecting to gastroenterology** (Dr. Tiffany Sanchez). |
| **Marcus Chen**, 71, Alameda -- recurrent unexplained syncope | Intake complete, not sent | Lucy **declined** it (cardiology, Dr. Elena Rossi); **Front desk still has to tell the referring office.** |
| Dana Whitfield, 46 -- thyroid nodule | Workup | Thyroid nodule, 1.6 cm, new today: Front desk is checking it. A second record for her ("WHITFIELD, DANA M", same date of birth) arrived by fax: **the possible duplicate.** |
| Peter Wallace, 67 -- osteoporosis, fragility fracture, alendronate | Chen's panel | Osteoporosis, from the first week of the shadow period. Lucy corrected the visit type to in-person, Front desk asked his office for the prior DXA (no reply yet), then Lucy changed the osteoporosis rule to "either": **the correction-vs-rule conflict.** It is latent on purpose: it appears ("Correct it", first on Home) as soon as Peter's referral is re-triaged -- "Re-run triage" on his page, or a new record or document. Until then Tonjit leads Home (the user's choice). |
| Elena Martinez, 46 -- T1DM, recurrent nocturnal hypoglycaemia | Chen's panel | Diabetes management, urgent signal (recurrent hypoglycaemia): **soon**, ready for Lucy (second in Needs you). |
| Helen Okafor, 74 -- new AF (old roster) | Closed | Adrenal nodule 2.1 cm found on chest CT, from Dr. Celeste Bell; hormone workup missing, **request drafted for Front desk.** |
| Maya Thompson, 34 -- thyroid nodule, indeterminate FNA | Chen's panel | Thyroid nodule, **accepted** (in person) last week. |
| Robert Greene, 58 -- T2DM, obesity, basal insulin, HbA1c 9.1 | Chen's panel | Diabetes management, **accepted** earlier this week. |
| Daniel Cho, 61 -- T2DM after semaglutide | Chen's panel | Diabetes management, **accepted** (eConsult) last week. |
| Aisha Khan, 29 -- Graves disease on methimazole | Chen's panel | "Hyperthyroidism" -- not one of Lucy's types; Lucy **accepted** it anyway (the agent's learning question asks whether to add the type). |
| Grace Lindqvist, 77 -- osteoporosis after fragility fracture | Follow-up | Osteoporosis, **accepted** two weeks ago. |
| Walter Osei, 68 -- COPD exacerbations | Referred to pulmonology | Steroid-induced hyperglycaemia on repeated prednisone: diabetes management, **accepted as an eConsult**. |
| Esteban Ruiz, 33 -- chronic migraine | Workup | "Headaches -- pituitary?" with a normal MRI: **declined** (neurology); the office was told. |
| Noah Kessler, 41 -- GERD | Closed | Left out (nothing endocrine to say). |
| Elena Martinez/Daniel Cho/… "Chen panel" ownership | Chen's own patients | No ownership concept in the pilot: they are simply referrals Lucy received. |
| New for v2: Samuel Brooks, 70 (osteoporosis in CKD 3b, from Dr. Iain Jung), Lena Fischer, 52 (1.1 cm thyroid nodule, eConsult), Omar Haddad, 63 (osteoporosis after malabsorption, from Dr. Tiffany Sanchez), Ruth Adeyemi, 58 (diabetes), Victor Lindgren, 49 (adrenal nodule) | -- | History and in-flight work so Patients, Activity and Your agent look lived-in (see `backend/demo_practice/content.py`). |

### Rules (Lucy's confirmed practice rules; the ONE rule store triage reads)

| Type | Fit | Required | Urgent signals | Visit type |
|---|---|---|---|---|
| Diabetes management | T2DM not at goal on ≥2 agents; T1DM with hypoglycaemia | Recent HbA1c (180 days), renal function (365 days) | recurrent hypoglycaemia, DKA | in person |
| Thyroid nodule | nodule ≥1 cm | Thyroid ultrasound, recent TSH (90 days) | stridor, rapid growth | eConsult |
| Adrenal nodule | incidental adrenal nodule | Adrenal-protocol CT, hormone workup (metanephrines, 1 mg dexamethasone test) | -- | eConsult |
| Osteoporosis | fragility fracture, T-score ≤ -2.5 | DXA (2 years), vitamin D | -- | eConsult; changed to "either" (version 2) in the first week, after Lucy corrected Peter Wallace to in person (the latent conflict) |
| Resistant hypertension | case by case | -- | -- | -- |
| Anaemia | out of scope (redirect to gastroenterology first) | -- | -- | -- |

The old demo's rules were **specialist-side** fixtures for Dr. Chen ("Accept progressive T2DM despite
primary-care escalation", required "Current HbA1c, Home glucose log"); they became Lucy's diabetes rule.
Old "practice footprint" historical-case patterns have no pilot equivalent (the pilot learns from the
practice's own decisions), so they were dropped; Lucy's closed referrals play that part.

### Agent state

* Shadow mode since 12 days ago, with 13 decided referrals over that time (readiness history), several
  of them corrections (priority, visit type), so Your agent → Overview shows agreement and "where it differed".
  The Overview counts decisions on referrals triaged under the *current* rules, which is why the one rule
  change (osteoporosis) happens in the first week: every later decision counts (14 decisions, 9 matched).
* Learning: the questions the learning service raises from Lucy's repeated corrections are already
  answered ("depends"), and Lucy has opened the readiness review once, so neither waits on Home.

### Home: a normal day and a busy day (boards 44-45)

* **Normal day** (every visitor): Needs you lists three things -- Tonjit Askarov (ready for a
  decision), Jordan Lee and Maria Santos (fit questions). Elena Martinez is already accepted. Nothing is
  urgent, so the narrative never mentions urgency.
* **Busy day** (DEV ONLY: `scripts/dev_demo_server.py`, then open `/demo?home_day=busy`):
  eleven things. Two are urgent, from the only two allowed sources: Elena (Lucy's own confirmed rule,
  "recurrent hypoglycaemia") and Tonjit (marked urgent by the referring office). Then six more fictional
  decisions (Hana Kobayashi, Arjun Mehta, Sofia Brennan, Kwame Asante, Ingrid Solberg, Luis Ortega), the
  two fit questions and one rule to confirm (the calcium teaching proposal). A production build never
  sends `home_day` and the hosted API ignores it (`DemoSessions.dev_home_days` is set only by the DEV
  launcher).
* **One page frame.** Home, Patients and Activity share `PageFrame` (`frontend/src/quiet/PageFrame.tsx`,
  `frame.css`): the same 600px column, the same title, the same 12.5px line under it, and room to scroll
  past the floating ask bar, at board 45's size as the design canvas draws it (about 87%). Patients
  sorts and labels its list by Home's rule: "Most urgent first" only when something is urgent by the
  physician's rule or the referring office (the referral list carries `urgent` / `urgent_source`),
  otherwise "Longest waiting first".
* Public agent: published page with Diabetes management, Thyroid nodule and Osteoporosis published;
  Adrenal nodule deliberately unpublished.

### Conversations

The old demo's consult transcripts (Lucy's agent ↔ specialists' agents) are PCP-side network
conversations and have no counterpart in the specialist pilot; they're not carried over. The pilot
assistant ("Ask your agent") starts empty and answers from Lucy's referrals and rules.

### Left out of demo v2 (by decision)

"Find a specialist", "Consult Network", the PCP Dashboard, agent-to-agent consult transcripts, the
specialist sandbox and persona switcher, the eval harness, and the old physician claim flow. The old demo
stays reachable at **/classic** for two weeks (a redirect to the old deployment; see the deploy guide).

## How it works

* **Isolation.** `POST /api/demo/session` claims a ready-made demo practice (from a small pre-seeded pool,
  or seeds one on the spot) and returns two signed demo tokens -- Lucy and Front desk -- bound to that
  practice. A token's subject is a demo account that belongs to that one practice only, so the normal
  `require_practice` guard scopes every route to it; no route takes a practice id.
* **Sign-in.** Demo tokens are HS256, issuer `lamina-demo-session`, signed with `LAMINA_DEMO_SESSION_SECRET`,
  and carry `aal2` (no password, no two-step). They expire with the practice (24 hours).
* **Expiry.** Each demo practice expires 24 hours after it was claimed; `python -m scripts.demo_cleanup`
  (and the API's own background sweep) deletes it and everything in it. Unclaimed pool practices are
  replaced after a few hours so their "today" stays today.
* **Limits.** At most `LAMINA_DEMO_MAX_PRACTICES` (default 200) live demo practices; creation is
  rate-limited per client IP (`LAMINA_DEMO_SESSIONS_PER_IP`, default 5 per hour).
* **Safety.** See the tests listed in the deploy guide and `tests/test_demo_practice.py`.
* **The pilot code is untouched by the demo.** Everything demo-only lives in `backend/demo_practice/`
  (backend/pilot never imports it; a test checks), `frontend/src/DemoEntry.tsx`, `demoSession.ts` and
  `demoContext.ts`. A frontend build without `VITE_LAMINA_DEMO_SESSIONS=1` contains none of it (the
  bundle check refuses a build that does).
* **Seeding.** `seed.py` builds the story through the real pilot services, in order, with the clock
  shifted back for each step (`timeshift.py`: only `datetime.now()` inside `backend.pilot` and the
  workflow store moves, and only while seeding). So every row, event and version is exactly what the
  product would have written -- nothing is inserted by hand. One practice takes ~30 s; the pool keeps
  `LAMINA_DEMO_POOL_SIZE` (default 3) ready so entering the demo is instant.
* **Fictional clinicians.** A synthetic directory (`directory.py`) answers for Luhn-valid `98xxxxxxxx`
  NPIs only (real NPIs start with 1 or 2), so onboarding and Network never show or claim a real person.
  Each demo Lucy gets her own random NPI (one active claim per NPI).
* **No uploads.** File uploads into a demo practice are refused (403 `demo_uploads_off`): a public upload
  box invites real documents. Email requests go to the dev outbox only.
* **In the UI.** A strip above every page -- "Demo · synthetic data · resets after 24 hours · Start over"
  (Start over asks first, then ends this practice and opens a fresh one). The avatar menu has "View as
  Front desk" / "View as Dr. Saruhashi" and "Leave demo" (instead of Sign out); there is no idle sign-out
  in a demo.
