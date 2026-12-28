# Deploying demo v2 (Railway API + Postgres, pilot-mode frontend)

What changes: "Try the demo" on the public site's landing page (also "Explore the demo" on sign-in, and the
direct link `/demo`) opens the **pilot UI** as Dr. Lucy Saruhashi (Fictional) in a
synthetic demo practice of the visitor's own (docs/DEMO_V2.md). The API runs `LAMINA_PROFILE=demo` (the
synthetic profile: never PHI) with `LAMINA_PRODUCT_MODE=pilot` and per-visitor demo sessions, on a Railway
Postgres database. The frontend is a pilot-mode build with the demo's ways in (the landing page from `src/marketing`, with
"Try the demo" in its header and hero).

The plan keeps today's deployment untouched as the **classic** demo: a new Railway *environment* and a new
frontend deployment are built and tested first ("preview"); switching over moves the public domain; rolling
back moves it back. Nothing here needs real data, and nothing needs the repository's `.env`.

Placeholders are in `<ANGLE_BRACKETS>`. Never paste a secret into a ticket, chat or commit.

---

## 0. Before you start

* The branch with demo v2 is merged (or deployed from its branch -- Railway: Settings → Source → Branch).
* You can open the Railway project and the frontend host (the repository carries `frontend/vercel.json`,
  the SPA rewrite; the steps say "frontend host" and give the Vercel clicks).
* Generate the demo session secret on your own machine (64 hex characters; keep it only in Railway):

  ```
  python -c "import secrets; print(secrets.token_hex(32))"
  ```

## 1. Railway: a separate "preview" environment

1. Railway → your project → the environment switcher at the top (it shows **production**) →
   **New Environment** → **Duplicate Environment** from production → name it `demo-v2-preview`.
   (A duplicate copies services and variables; you'll replace the variables below. Production -- the
   classic demo -- is not touched.)
2. In `demo-v2-preview`, on the API service → **Settings → Source**: the branch with demo v2.
3. **Add Postgres:** in `demo-v2-preview`, **+ Create → Database → PostgreSQL**. Railway names it
   `Postgres`. Its default user (`postgres`) owns the database, which the cleanup needs (it suspends the
   append-only triggers for the rows of expired demo practices only).
4. **Volume for documents:** API service → **Settings → Volumes → + New Volume**, mount path `/data`.
   (The duplicated environment may already have one: keep it.) The synthetic referral packets live there.

## 2. API variables (`demo-v2-preview` → API service → Variables → Raw Editor)

Set exactly these; delete anything else that the duplicate copied unless it's listed as optional.

| Variable | Value | Why |
|---|---|---|
| `LAMINA_PROFILE` | `demo` | the synthetic profile: refuses PHI-shaped settings, never reads `.env` |
| `LAMINA_PRODUCT_MODE` | `pilot` | the new app |
| `LAMINA_DEMO_SESSIONS` | `true` | the demo session route and token (refused under any other profile) |
| `LAMINA_DEMO_SESSION_SECRET` | `<64-hex secret from step 0>` | signs demo tokens; at least 32 characters |
| `LAMINA_DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Railway's reference to the new database |
| `LAMINA_PILOT_DOCUMENT_DIR` | `/data/documents` | on the volume |
| `LAMINA_DEMO_MODEL_USAGE_DB` | `/data/model-usage.sqlite` | the daily model cap survives restarts |
| `LAMINA_CORS_ORIGINS` | `https://<PREVIEW_FRONTEND_ORIGIN>` | the preview frontend (https only; comma-separate several) |
| `LAMINA_PUBLIC_APP_URL` | `https://<PREVIEW_FRONTEND_ORIGIN>` | links the app writes (e.g. a referring office's status link) |
| `LAMINA_TRUST_PROXY` | `true` | per-IP limits see the visitor's address behind Railway's proxy |
| `LAMINA_MODEL_PROVIDER` | `anthropic`, `openai` or `disabled` | required; the assistant falls back to deterministic answers at any limit |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | `<KEY>` | only for that provider |
| `LAMINA_DEMO_MODEL_DAILY_CAP` | `300` (or your number; `0` = no model calls) | spend cap for the whole site |
| `LAMINA_DEMO_MAX_PRACTICES` | `200` | optional (default 200): live demo practices at once |
| `LAMINA_DEMO_SESSIONS_PER_IP` | `5` | optional (default 5 per hour) |
| `LAMINA_DEMO_POOL_SIZE` | `3` | optional (default 3): ready practices so entering the demo is instant |

Never set on this service (the API refuses to start, naming the setting): `LAMINA_MODEL_PATIENT_DATA_APPROVED`,
`LAMINA_E2E*`, `LAMINA_DEV_FAKE_NPPES`, `LAMINA_DEBUG`, `DEBUG`, `PYTHONDEVMODE`,
`LAMINA_DEMO_VERIFICATION_ENABLED`, a mail adapter other than `dev`, `LAMINA_FAX_PROVIDER`,
`LAMINA_EMAIL_PROVIDER`, `LAMINA_EXTRACTION_PROVIDER` other than `local`, `LAMINA_DOCUMENT_STORAGE` other
than `local`, `LAMINA_PILOT_LLM_EXTRACTION_ENABLED`, `LAMINA_PILOT_LLM_INTAKE_EXTRACTION_ENABLED`.
Remove the classic demo's `LAMINA_WORKFLOW_DATABASE`, `LAMINA_DEMO_COOKIE_*` and `LAMINA_OPENAI_ENABLED`.
Leave the `SUPABASE_*` variables unset: physician sign-in stays invite-only on the demo site.

## 3. The migration step

API service → **Settings → Deploy → Pre-deploy Command**:

```
python -m alembic -c backend/migrations/alembic.ini upgrade head
```

It runs before each deploy of this environment and migrates the new database to the head
(`0009_home_deferrals`). The API refuses to start against an un-migrated database. (Set it in the dashboard,
not in `railway.json`: that file also deploys the classic environment, which has no Postgres.)

## 4. The cleanup job

Built into the API: every `LAMINA_DEMO_SWEEP_SECONDS` (default 60) a background thread deletes demo
practices whose 24 hours are up -- every row, and their documents on the volume -- then tops the ready pool
back up. There is nothing to schedule. Don't add a separate Railway cron *service* for it: a volume belongs
to one service, so a cron service could delete rows but not the documents.

To run it by hand (counts only, never data): Railway → API service → the **⋯** menu on the active deployment
→ **SSH** (or `railway ssh` from the Railway CLI), then

```
python -m scripts.demo_cleanup            # purge expired, top up the pool
python -m scripts.demo_cleanup --purge-only
```

## 5. Deploy and check the API

1. API service → **Deploy** (or push the branch). Watch **Deployments → View logs**:
   * the pre-deploy step ends with Alembic's `Running upgrade 0008_demo_practices -> 0009_home_deferrals`
     (on a fresh database the earlier steps come first);
   * no `Refusing to start` line (if there is one, it names each problem -- fix the variable, redeploy).
2. `https://<PREVIEW_API_DOMAIN>/health` shows `"deployment": "synthetic"`.
3. The first minutes after a fresh start: the sweep seeds the pool (about 30 s per practice). A visitor who
   arrives before then gets a practice built on the spot (the landing page says it can take up to a minute).

## 6. The frontend (pilot build that also serves the landing page)

Create a **new** frontend deployment; keep the classic one as it is.

Vercel: **Add New → Project** → import this repository → **Root Directory** `frontend` → Framework
**Vite** → Build Command `npm run build` → Output `dist` → **Environment Variables**:

| Variable | Value |
|---|---|
| `VITE_LAMINA_PRODUCT_MODE` | `pilot` |
| `VITE_LAMINA_DEMO_SESSIONS` | `1` |
| `VITE_API_BASE_URL` | `https://<PREVIEW_API_DOMAIN>` |
| `VITE_LAMINA_CLASSIC_URL` | `https://<CLASSIC_FRONTEND_URL>` (the old demo's own URL, e.g. its `*.vercel.app` domain) |

Don't set `VITE_SUPABASE_*` (Sign in then shows "Physician sign-in is invite-only during the pilot") and
never set `VITE_LAMINA_DEV_TEST_AUTH`. `npm run build` ends with the bundle check; in this build it prints
`(demo sessions build)`. Any other build refuses to contain the demo sign-in.

Deploy, then put the new frontend's origin into the API's `LAMINA_CORS_ORIGINS` and `LAMINA_PUBLIC_APP_URL`
(step 2) and redeploy the API. `LAMINA_CORS_ORIGINS` must list **every origin that serves this build** --
the custom domain, its `www.` form if it serves the app too, and the `*.vercel.app` URL if people use it.
Vercel's per-commit preview URLs change every deploy and CORS takes exact origins (no wildcards), so a
preview URL can start a demo only once it's listed; test previews against the preview API instead.

## 7. Try the preview (desktop and phone)

1. Open `https://<PREVIEW_FRONTEND_ORIGIN>/`: the landing page, with **Try the demo** in the header (on a
   phone, beside Menu) and beside "Request early access". **Sign in** → signing in shows the invite-only
   note; under the form, **Explore the demo**.
2. **Try the demo** → "Setting up your demo practice…" → Home: "Good evening, Lucy", Tonjit Askarov first. The strip says
   "Demo · synthetic data · resets after 24 hours · Start over".
3. Open Tonjit → **Accept** → **Confirm accept** → Activity shows it.
4. In a private window, open `https://<PREVIEW_FRONTEND_ORIGIN>/demo`: a separate practice where Tonjit is still waiting.
5. Avatar → **View as Front desk** (Dana Whitfield's two records lead) → **View as Dr. Saruhashi** →
   **Start over** (asks first; opens a fresh copy) → **Leave demo** (back to the landing page).
6. `/classic` sends you to the old demo.

## 8. Switch over

1. Frontend host → the **new** project → **Settings → Domains** → add the public domain
   (`<PUBLIC_DOMAIN>`). Vercel moves it from the classic project (confirm the prompt). The classic project
   keeps its `*.vercel.app` URL -- that's `VITE_LAMINA_CLASSIC_URL`.
2. API (`demo-v2-preview`) → Variables: `LAMINA_CORS_ORIGINS` and `LAMINA_PUBLIC_APP_URL` →
   `https://<PUBLIC_DOMAIN>` (keep the preview origin in the CORS list while you check) → redeploy.
3. Re-run step 7 on `https://<PUBLIC_DOMAIN>`.
4. Optional: rename the Railway environment `demo-v2-preview` → `demo-v2`. The classic environment
   (`production`) keeps serving `/classic` for two weeks.

## 9. Roll back

Nothing is migrated in place, so rollback is a domain move:

1. Frontend host → the **classic** project → **Settings → Domains** → add `<PUBLIC_DOMAIN>` back (confirm).
2. That's it: the classic API and its database were never changed. Leave `demo-v2` running for diagnosis,
   or remove it (its Postgres holds only synthetic demo practices).

## 10. After two weeks

Remove `/classic`: delete `VITE_LAMINA_CLASSIC_URL` from the new frontend (the route then says the classic
demo has been retired), and delete the classic frontend project and Railway's classic environment.

## Safety, and the test for each (`tests/test_demo_practice.py` unless noted)

| Guarantee | Test |
|---|---|
| Demo sessions exist only under `LAMINA_PROFILE=demo`; every other profile refuses to start with either setting | `test_demo_sessions_are_refused_under_every_other_profile`, `test_without_demo_sessions_the_route_and_token_do_not_exist` |
| The demo profile refuses every unsafe combination (Postgres, pilot mode, secret, mail, inbound vendors, extraction, storage, LLM extraction) and names settings, never values | `test_the_demo_profile_lists_every_unsafe_demo_session_setting` |
| A demo token reads and writes its own practice only -- not another demo practice, not a non-demo practice | `test_a_demo_token_reaches_its_own_practice_only` |
| Forged, crossed, non-demo and ended tokens are refused; "Start over" ends the old tokens at once | `test_forged_crossed_and_ended_demo_tokens_are_refused` |
| Creation is capped and rate-limited per IP | `test_creation_is_capped_and_rate_limited_per_ip` |
| Expiry deletes everything of the expired practice (rows and files) and nothing else | `test_expired_demo_practices_are_deleted_completely_and_nothing_else_is`, `test_the_sweep_purges_and_tops_the_pool_up` |
| Nothing leaves: dev outbox only, uploads refused | `test_requests_go_to_the_dev_outbox_and_uploads_are_refused` |
| The assistant uses the demo model budget and falls back at the cap | `test_the_assistant_falls_back_to_deterministic_answers_at_the_daily_cap` |
| No real NPIs; no lookup reaches NPPES | `test_every_npi_is_synthetic_and_no_lookup_reaches_nppes` |
| Pilot code never imports the demo; only the DEV launcher relaxes local checks | `test_the_pilot_never_imports_the_demo_practice_package`, `test_only_the_dev_launcher_relaxes_the_demo_profile_checks`, `frontend/test/demoSession.test.mjs` |
| A non-demo frontend build contains no demo sign-in | `frontend/scripts/check-bundle.mjs` (run by `npm run build`) |
| End to end | `npx playwright test -c playwright.demo-v2.config.ts --workers=1` (local, loopback, `lamina_demo_e2e`) |
