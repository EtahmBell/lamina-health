"""Demo v2 (docs/DEMO_V2.md): per-visitor synthetic demo practices in the pilot UI.

Safety tests (each one named for the guarantee it holds):
* the demo session route and token exist only under LAMINA_PROFILE=demo; every other profile refuses to start
  with the settings;
* a demo token reads and writes its own demo practice only -- never another demo practice, never a non-demo one;
* nothing can leave: the dev outbox only, no inbound vendors, no uploads, no model reading documents;
* the assistant goes through the demo model budget and falls back to deterministic answers at the cap;
* no real NPIs: a synthetic 98xxxxxxxx directory replaces NPPES.

Postgres, offline. Seeding a practice takes ~30 s, so the module seeds three once (two demo practices in the
ready pool and one ordinary, non-demo practice) into a template database; each test gets a fresh copy.
"""

from __future__ import annotations

import ast
import os
import shutil
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.pilot.store import PilotStore
from backend.workflow import WorkflowStore
from tests import pg_support

ROOT = Path(__file__).resolve().parents[1]
SECRET = "test-demo-session-secret-not-a-real-credential-0123456789"
DEMO_ENV = {
    "LAMINA_PROFILE": "demo", "LAMINA_PRODUCT_MODE": "pilot", "LAMINA_DEMO_SESSIONS": "true",
    "LAMINA_DEMO_SESSION_SECRET": SECRET, "LAMINA_MODEL_PROVIDER": "disabled",
    "LAMINA_CORS_ORIGINS": "https://demo.example", "LAMINA_DEMO_POOL_SIZE": "0", "LAMINA_DEMO_SWEEP_SECONDS": "3600",
    "LAMINA_OPENAI_ENABLED": "false",
}
CLEARED = ("LAMINA_E2E", "LAMINA_E2E_TEST_AUTH", "LAMINA_E2E_MFA_EXEMPT_USER_IDS", "LAMINA_DEV_FAKE_NPPES", "LAMINA_DEBUG",
           "DEBUG", "PYTHONDEVMODE", "LAMINA_DEMO_VERIFICATION_ENABLED", "LAMINA_MODEL_PATIENT_DATA_APPROVED",
           "LAMINA_MAIL_ADAPTER", "LAMINA_FAX_PROVIDER", "LAMINA_EMAIL_PROVIDER", "LAMINA_EXTRACTION_PROVIDER",
           "LAMINA_DOCUMENT_STORAGE", "LAMINA_WORKFLOW_DATABASE", "SUPABASE_JWT_ISSUER", "SUPABASE_JWKS_URL")


def _services(url: str):
    from backend.pilot import api as pilot_api

    pilot_api._default.clear()
    return pilot_api.PilotServices.build(PilotStore(workflow=WorkflowStore(url=url)))


@pytest.fixture(scope="module")
def demo_template(tmp_path_factory):
    """Seeded once: practices A and B in the demo pool, and C, an ordinary practice (never a demo one)."""
    if pg_support.test_db_mode() != "postgres":
        pytest.skip("demo sessions are Postgres-only")
    docs = tmp_path_factory.mktemp("demo-docs")
    saved = os.environ.get("LAMINA_PILOT_DOCUMENT_DIR")
    os.environ["LAMINA_PILOT_DOCUMENT_DIR"] = str(docs)
    from backend.database import release_pool
    from backend.demo_practice.seed import seed_practice
    from backend.demo_practice.store import DemoPracticeStore

    name = f"lamina_demo_tpl_{uuid.uuid4().hex[:10]}"
    try:
        with pg_support.fresh_database() as url:
            services = _services(url)
            store = DemoPracticeStore(services.store)
            info = {}
            for key in ("a", "b", "c"):
                seeded = seed_practice(services)
                info[key] = seeded
                if key != "c":
                    store.add_to_pool(seeded.practice_id, seeded.physician_user_id, seeded.staff_user_id,
                                      max_age=timedelta(hours=3))
            release_pool()
            pg_support._admin_execute(f'CREATE DATABASE "{name}" TEMPLATE "{url.rsplit("/", 1)[1].split("?")[0]}"')
        yield {"template": name, "docs": docs, **info}
    finally:
        release_pool()
        pg_support._admin_execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        if saved is None:
            os.environ.pop("LAMINA_PILOT_DOCUMENT_DIR", None)
        else:
            os.environ["LAMINA_PILOT_DOCUMENT_DIR"] = saved


class Demo:
    def __init__(self, client: TestClient, url: str, services, info: dict, docs: Path) -> None:
        self.client, self.url, self.services, self.info, self.docs = client, url, services, info, docs

    def start(self, token: str | None = None, ip: str = "203.0.113.7"):
        headers = {"X-Forwarded-For": ip, **({"Authorization": f"Bearer {token}"} if token else {})}
        return self.client.post("/api/demo/session", headers=headers)

    def get(self, path: str, token: str):
        return self.client.get(path, headers={"Authorization": f"Bearer {token}"})

    def post(self, path: str, token: str, body: dict | None = None, **kwargs):
        return self.client.post(path, headers={"Authorization": f"Bearer {token}", **kwargs.pop("headers", {})},
                                json=body, **kwargs)


@pytest.fixture
def demo(demo_template, monkeypatch, tmp_path):
    from backend import profiles
    from backend.api import physician_onboarding
    from backend.auth import get_token_verifier
    from backend.database import release_pool
    from backend.demo_model_budget import budget
    from backend.main import create_app
    from backend.physician_onboarding import PhysicianOnboardingService
    from backend.pilot import api as pilot_api

    name = f"lamina_t_{uuid.uuid4().hex[:12]}"
    pg_support._admin_execute(f'CREATE DATABASE "{name}" TEMPLATE "{demo_template["template"]}"')
    url = pg_support._with_database(pg_support.admin_url(), name)
    docs = tmp_path / "docs"
    shutil.copytree(demo_template["docs"], docs)
    for key in CLEARED:
        monkeypatch.delenv(key, raising=False)
    for key, value in {**DEMO_ENV, "LAMINA_DATABASE_URL": url, "LAMINA_PILOT_DOCUMENT_DIR": str(docs),
                       "LAMINA_TRUST_PROXY": "true", "LAMINA_DEMO_MODEL_USAGE_DB": str(tmp_path / "usage.sqlite")}.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(profiles, "LOCAL_DEMO_LAUNCH", True)  # this machine has a repository .env
    get_token_verifier.cache_clear()
    budget.reset()
    workflow = WorkflowStore(url=url)
    monkeypatch.setattr(physician_onboarding, "onboarding_service", PhysicianOnboardingService(workflow))
    pilot_api._default.clear()
    app = create_app("pilot")
    services = pilot_api.get_pilot_services()
    try:
        yield Demo(TestClient(app), url, services, demo_template, docs)
    finally:
        pilot_api._default.clear()
        get_token_verifier.cache_clear()
        release_pool()
        pg_support._admin_execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


def _referrals(demo: Demo, token: str) -> list[dict]:
    response = demo.get("/api/me/practice/referrals", token)
    assert response.status_code == 200, response.text
    return response.json()


# ------------------------------------------------------------------------- profiles and configuration


def test_demo_sessions_are_refused_under_every_other_profile(tmp_path) -> None:
    from backend.profiles import assert_profile_ready, production_problems

    for profile in ("dev", "e2e", "production"):
        for setting in ({"LAMINA_DEMO_SESSIONS": "true"}, {"LAMINA_DEMO_SESSION_SECRET": SECRET}):
            env = {"LAMINA_PROFILE": profile, "LAMINA_E2E": "1" if profile == "e2e" else "", **setting}
            with pytest.raises(RuntimeError, match="(?i)demo sessions|Refusing to start in production"):
                assert_profile_ready(env, env_file=tmp_path / "no.env")
    assert any("demo sessions" in problem for problem in production_problems(
        {"LAMINA_DEMO_SESSIONS": "true"}, env_file=tmp_path / "no.env"))
    # And without the settings, the dev profile starts (the guard is about the settings, not the profile).
    assert_profile_ready({"LAMINA_PROFILE": "dev"}, env_file=tmp_path / "no.env")


def test_the_demo_profile_lists_every_unsafe_demo_session_setting(tmp_path) -> None:
    from backend.profiles import demo_problems

    base = {**DEMO_ENV, "LAMINA_DATABASE_URL": "postgresql://demo@db.example/demo"}
    assert demo_problems(base, env_file=tmp_path / "no.env") == []
    cases = {
        "LAMINA_PRODUCT_MODE must be pilot": {"LAMINA_PRODUCT_MODE": "demo"},
        "LAMINA_DEMO_SESSION_SECRET must be set": {"LAMINA_DEMO_SESSION_SECRET": "short"},
        "Postgres": {"LAMINA_DATABASE_URL": "sqlite:///x"},
        "never send email": {"LAMINA_MAIL_ADAPTER": "ses"},
        "LAMINA_FAX_PROVIDER": {"LAMINA_FAX_PROVIDER": "mock"},
        "LAMINA_EMAIL_PROVIDER": {"LAMINA_EMAIL_PROVIDER": "mock"},
        "LAMINA_EXTRACTION_PROVIDER": {"LAMINA_EXTRACTION_PROVIDER": "textract"},
        "LAMINA_DOCUMENT_STORAGE": {"LAMINA_DOCUMENT_STORAGE": "s3"},
        "LAMINA_PILOT_LLM_EXTRACTION_ENABLED": {"LAMINA_PILOT_LLM_EXTRACTION_ENABLED": "true"},
        "is not true": {"LAMINA_DEMO_SESSIONS": "false"},
    }
    for expected, change in cases.items():
        problems = demo_problems({**base, **change}, env_file=tmp_path / "no.env")
        assert any(expected in problem for problem in problems), (expected, problems)
        assert not any(SECRET in problem for problem in problems)  # never a value


def test_without_demo_sessions_the_route_and_token_do_not_exist(monkeypatch, tmp_path) -> None:
    from backend.auth import get_token_verifier
    from backend.demo_practice import tokens
    from backend.main import create_app

    for key in ("LAMINA_DEMO_SESSIONS", "LAMINA_DEMO_SESSION_SECRET"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("LAMINA_PROFILE", "dev")
    get_token_verifier.cache_clear()
    client = TestClient(create_app("pilot"))
    assert client.post("/api/demo/session").status_code in {404, 405}
    forged = tokens.issue(SECRET, user_id="demo-x-lucy", practice_id="prac_x", role="physician",
                          expires_at=datetime.now(UTC) + timedelta(hours=1))
    assert client.get("/api/me/practice/status", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    # The demo product (classic demo) never mounts it either.
    assert TestClient(create_app("demo")).post("/api/demo/session").status_code in {404, 405}


def test_only_the_dev_launcher_relaxes_the_demo_profile_checks() -> None:
    """LOCAL_DEMO_LAUNCH is set by scripts/dev_demo_server.py only; nothing in backend/ sets it."""
    offenders = []
    for path in (ROOT / "backend").rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Attribute) and t.attr == "LOCAL_DEMO_LAUNCH"
                                                    for t in node.targets):
                offenders.append(str(path))
    assert offenders == []
    assert "profiles.LOCAL_DEMO_LAUNCH = True" in (ROOT / "scripts" / "dev_demo_server.py").read_text(encoding="utf-8")


def test_the_pilot_never_imports_the_demo_practice_package() -> None:
    for path in (ROOT / "backend" / "pilot").glob("*.py"):
        assert "demo_practice" not in path.read_text(encoding="utf-8"), path.name


# --------------------------------------------------------------------------------- the demo practice


def test_entering_the_demo_opens_lucys_practice_with_tonjit_first(demo: Demo) -> None:
    started = demo.start()
    assert started.status_code == 201, started.text
    body = started.json()
    assert body["practice_name"] == "Saruhashi Endocrinology (Synthetic)" and body["staff"]["label"] == "Front desk"
    lucy = body["physician"]["token"]
    status = demo.get("/api/me/practice/status", lucy).json()
    assert status["next_step"] == "workspace" and status["role"] == "physician"
    assert status["account"]["mfa_verified"] is True  # no password, no two-step
    home = demo.get("/api/me/practice/home", lucy).json()
    assert home["needs_you"][0]["patient_name"] == "Tonjit Askarov"
    assert home["needs_you"][0]["kind"] == "ready_for_review"
    names = {row["patient_name"]: row for row in _referrals(demo, lucy)}
    for patient in ("Tonjit Askarov", "Priya Shah", "Jordan Lee", "Maria Santos", "Marcus Chen"):
        assert patient in names
    assert names["Maria Santos"]["fit"] == "outside_scope"
    assert names["Marcus Chen"]["status"] == "declined" and not names["Marcus Chen"]["office_notified"]
    assert names["Priya Shah"]["status"] == "needs_information"
    assert 15 <= len(names) <= 30
    staff = body["staff"]["token"]
    assert demo.get("/api/me/practice/status", staff).json()["role"] == "staff"


def test_the_story_holds_a_conflict_waiting_to_surface_and_a_possible_duplicate(demo: Demo) -> None:
    lucy = demo.start().json()["physician"]["token"]
    peter = next(row for row in _referrals(demo, lucy) if row["patient_name"] == "Peter Wallace")
    assert not peter["has_conflict"]  # Tonjit leads Home; the conflict appears once Peter is re-triaged
    triaged = demo.post(f"/api/me/practice/referrals/{peter['id']}/triage", lucy)
    assert triaged.status_code == 200, triaged.text
    assert next(row for row in _referrals(demo, lucy) if row["id"] == peter["id"])["has_conflict"]
    from backend.pilot.patients import PatientService

    practice = demo.get("/api/me/practice/status", lucy).json()["practice"]["id"]
    duplicates = PatientService(demo.services.store).possible_duplicates(practice)
    assert duplicates, "Dana Whitfield's second record should be a possible duplicate"


def test_history_is_spread_over_past_days_and_the_agent_is_in_shadow(demo: Demo) -> None:
    lucy = demo.start().json()["physician"]["token"]
    practice = demo.get("/api/me/practice/status", lucy).json()["practice"]["id"]
    rows = demo.services.store.fetch_all("SELECT created_at FROM pilot_events WHERE practice_id = ?", (practice,))
    days = {row["created_at"][:10] for row in rows}
    assert len(days) >= 8, days
    oldest = min(datetime.fromisoformat(row["created_at"]) for row in rows)
    assert timedelta(days=11) < datetime.now(UTC) - oldest < timedelta(days=13)
    lifecycle = demo.services.store.fetch_one("SELECT state FROM agent_lifecycle WHERE practice_id = ?", (practice,))
    assert lifecycle["state"] == "shadow"
    # Your agent → Overview compares decisions made under the current rules: the story has enough of them.
    from backend.pilot.activation import MIN_TO_JUDGE

    differed = demo.get("/api/me/practice/agent/differences", lucy).json()
    assert differed["decided"] >= max(MIN_TO_JUDGE, 10), differed["decided"]
    assert 0 < differed["differed"] < differed["decided"]


# ----------------------------------------------------------------------------------------- isolation


def test_a_demo_token_reaches_its_own_practice_only(demo: Demo) -> None:
    first, second = demo.start().json(), demo.start(ip="203.0.113.8").json()
    a, b = first["physician"]["token"], second["physician"]["token"]
    a_rows, b_rows = _referrals(demo, a), _referrals(demo, b)
    assert not {row["id"] for row in a_rows} & {row["id"] for row in b_rows}
    c = demo.info["c"]  # an ordinary practice that is not a demo practice
    targets = {"another demo practice": b_rows[0]["id"], "a non-demo practice": next(iter(c.referrals.values()))}
    for token in (a, first["staff"]["token"]):
        for label, referral_id in targets.items():
            assert demo.get(f"/api/me/practice/referrals/{referral_id}", token).status_code == 404, label
            # Staff are refused a decision before the lookup (403); either way nothing is read or changed.
            assert demo.post(f"/api/me/practice/referrals/{referral_id}/disposition", token,
                             {"decision": "accept"}).status_code in {403, 404}, label
            assert demo.post(f"/api/me/practice/referrals/{referral_id}/triage", token).status_code == 404, label
            assert demo.post(f"/api/me/practice/referrals/{referral_id}/seen", token).status_code in {403, 404}, label
    untouched = demo.services.store.fetch_one("SELECT status FROM intake_referrals WHERE id = ?", (targets["another demo practice"],))
    assert untouched["status"] == next(row["status"] for row in b_rows if row["id"] == targets["another demo practice"])
    other_patient = demo.services.store.fetch_one("SELECT id FROM patients WHERE practice_id = ?", (c.practice_id,))["id"]
    assert demo.get(f"/api/me/practice/patients/{other_patient}", a).status_code == 404
    other_document = demo.services.store.fetch_one("SELECT id FROM referral_documents WHERE practice_id = ?",
                                                   (c.practice_id,))["id"]
    assert demo.get(f"/api/me/practice/documents/{other_document}/pages", a).status_code == 404
    # Its own documents open.
    own_document = demo.services.store.fetch_one(
        "SELECT d.id FROM referral_documents d JOIN demo_practices p ON p.practice_id = d.practice_id "
        "WHERE p.physician_user_id = ?", (demo.get("/api/me/practice/status", a).json()["account"].get("id")
                                          or _account_of(demo, a),))
    assert own_document and demo.get(f"/api/me/practice/documents/{own_document['id']}/pages", a).status_code == 200


def _account_of(demo: Demo, token: str) -> str:
    from backend.demo_practice import tokens

    return tokens.decode(SECRET, token)["sub"]


def test_forged_crossed_and_ended_demo_tokens_are_refused(demo: Demo) -> None:
    from backend.demo_practice import tokens

    first, second = demo.start().json(), demo.start(ip="203.0.113.9").json()
    claims_a = tokens.decode(SECRET, first["physician"]["token"])
    claims_b = tokens.decode(SECRET, second["physician"]["token"])
    expires = datetime.now(UTC) + timedelta(hours=1)
    crossed = tokens.issue(SECRET, user_id=claims_a["sub"], practice_id=claims_b["practice"], role="physician", expires_at=expires)
    forged = tokens.issue("another-secret-that-is-long-enough-0123456789", user_id=claims_a["sub"],
                          practice_id=claims_a["practice"], role="physician", expires_at=expires)
    pool = tokens.issue(SECRET, user_id=demo.info["c"].physician_user_id, practice_id=demo.info["c"].practice_id,
                        role="physician", expires_at=expires)  # a validly signed token for a non-demo practice
    for token in (crossed, forged, pool, "not-a-token"):
        assert demo.get("/api/me/practice/status", token).status_code == 401
    # "Start over" ends the visitor's current practice: its tokens stop working at once.
    again = demo.start(first["physician"]["token"])
    assert again.status_code == 201
    assert demo.get("/api/me/practice/status", first["physician"]["token"]).status_code == 401
    assert demo.get("/api/me/practice/status", first["staff"]["token"]).status_code == 401
    assert demo.get("/api/me/practice/status", again.json()["physician"]["token"]).status_code == 200


def test_creation_is_capped_and_rate_limited_per_ip(demo: Demo, monkeypatch) -> None:
    monkeypatch.setenv("LAMINA_DEMO_SESSIONS_PER_IP", "1")
    assert demo.start(ip="198.51.100.1").status_code == 201
    limited = demo.start(ip="198.51.100.1")
    assert limited.status_code == 429 and limited.json()["detail"]["code"] == "demo_rate_limited"
    monkeypatch.setenv("LAMINA_DEMO_MAX_PRACTICES", "1")
    full = demo.start(ip="198.51.100.2")
    assert full.status_code == 503 and full.json()["detail"]["code"] == "demo_full"


def test_an_empty_pool_seeds_a_new_practice_on_the_spot(demo: Demo) -> None:
    for ip in ("192.0.2.1", "192.0.2.2"):
        assert demo.start(ip=ip).status_code == 201  # the two pooled practices
    third = demo.start(ip="192.0.2.3")
    assert third.status_code == 201, third.text
    pooled = {demo.info["a"].practice_id, demo.info["b"].practice_id}
    assert tokens_practice(third.json()["physician"]["token"]) not in pooled


def tokens_practice(token: str) -> str:
    from backend.demo_practice import tokens

    return tokens.decode(SECRET, token)["practice"]


# --------------------------------------------------------------------------------------------- expiry


def _rows_mentioning(url: str, needles: list[str]) -> dict[str, int]:
    import psycopg

    found: dict[str, int] = {}
    with psycopg.connect(url) as db:
        columns = db.execute("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' "
                             "AND data_type IN ('text', 'character varying')").fetchall()
        for table, column in columns:
            count = db.execute(f'SELECT COUNT(*) FROM "{table}" WHERE "{column}" = ANY(%s)', (needles,)).fetchone()[0]
            if count:
                found[f"{table}.{column}"] = count
    return found


def _table_counts(url: str) -> dict[str, int]:
    import psycopg

    with psycopg.connect(url) as db:
        tables = [row[0] for row in db.execute("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' "
                                               "AND table_type = 'BASE TABLE'")]
        return {table: db.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0] for table in tables}


def test_expired_demo_practices_are_deleted_completely_and_nothing_else_is(demo: Demo) -> None:
    from backend.demo_practice.store import DemoPracticeStore

    started = demo.start().json()
    gone = tokens_practice(started["physician"]["token"])
    users = [_account_of(demo, started["physician"]["token"]), _account_of(demo, started["staff"]["token"])]
    keys = [row["storage_key"] for row in demo.services.store.fetch_all(
        "SELECT storage_key FROM referral_documents WHERE practice_id = ?", (gone,))]
    assert keys and all((demo.docs / key).exists() for key in keys)
    store = DemoPracticeStore(demo.services.store)
    assert store.purge([gone]) == 0  # not expired yet: nothing happens
    before = _table_counts(demo.url)
    kept_c = demo.info["c"].practice_id
    store.end(gone)
    assert store.purge(store.expired_ids()) == 1
    assert _rows_mentioning(demo.url, [gone, *users]) == {}
    assert not any((demo.docs / key).exists() for key in keys)
    # The other demo practice (still in the pool) and the non-demo practice are untouched.
    for practice in (demo.info["b"].practice_id if demo.info["a"].practice_id == gone else demo.info["a"].practice_id, kept_c):
        assert demo.services.store.fetch_one("SELECT id FROM practices WHERE id = ?", (practice,))
        assert demo.services.store.fetch_one("SELECT COUNT(*) AS n FROM intake_referrals WHERE practice_id = ?", (practice,))["n"] >= 15
    after = _table_counts(demo.url)
    assert after["intake_referrals"] < before["intake_referrals"] and after["practices"] == before["practices"] - 1
    assert demo.get("/api/me/practice/status", started["physician"]["token"]).status_code == 401


def test_the_sweep_purges_and_tops_the_pool_up(demo: Demo, monkeypatch) -> None:
    from backend.demo_practice.store import DemoPracticeStore

    store = DemoPracticeStore(demo.services.store)
    started = demo.start().json()
    store.end(tokens_practice(started["physician"]["token"]))
    monkeypatch.setenv("LAMINA_DEMO_POOL_SIZE", "2")
    result = demo.client.app.state.demo_sessions.sweep()
    assert result == {"purged": 1, "seeded": 1}
    assert store.counts() == {"live": 0, "pool": 2, "expired": 0}


# ------------------------------------------------------------------------- nothing leaves the demo


def test_requests_go_to_the_dev_outbox_and_uploads_are_refused(demo: Demo) -> None:
    from backend.pilot.messaging import DevOutboxMailer

    started = demo.start().json()
    staff = started["staff"]["token"]
    assert isinstance(demo.services.missing.mailer, DevOutboxMailer)
    helen = next(row for row in _referrals(demo, staff) if row["patient_name"] == "Helen Okafor")
    detail = demo.get(f"/api/me/practice/referrals/{helen['id']}", staff).json()
    request = next(item for item in detail["information_requests"] if item["status"] == "draft")
    sent = demo.post(f"/api/me/practice/information-requests/{request['id']}/send", staff, {"mode": "send"})
    assert sent.status_code == 200, sent.text
    practice = tokens_practice(staff)
    outbox = demo.services.store.fetch_all("SELECT * FROM outbound_messages WHERE practice_id = ?", (practice,))
    assert outbox and {row["adapter"] for row in outbox} == {"dev_outbox"}  # recorded locally, never sent
    upload = demo.client.post(f"/api/me/practice/referrals/{helen['id']}/documents", content=b"hello",
                              headers={"Authorization": f"Bearer {staff}", "Content-Type": "text/plain"})
    assert upload.status_code == 403 and upload.json()["detail"]["code"] == "demo_uploads_off"
    intake = demo.client.post("/api/me/practice/intake/items", content=b"hello",
                              headers={"Authorization": f"Bearer {staff}", "Content-Type": "text/plain"})
    assert intake.status_code == 403


def test_the_assistant_falls_back_to_deterministic_answers_at_the_daily_cap(demo: Demo, monkeypatch) -> None:
    monkeypatch.setenv("LAMINA_MODEL_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-never-used-the-cap-refuses-first")
    monkeypatch.setenv("LAMINA_DEMO_MODEL_DAILY_CAP", "0")
    demo.services.assistant._client = None
    lucy = demo.start().json()["physician"]["token"]
    response = demo.post("/api/me/practice/assistant/messages", lucy, {"text": "What needs me today?"})
    assert response.status_code == 201, response.text
    assert response.headers.get("X-Lamina-AI-Limited") == "daily_cap"
    assert response.json()  # the deterministic answer


# ---------------------------------------------------------------------------------------- no real NPIs


def test_every_npi_is_synthetic_and_no_lookup_reaches_nppes(demo: Demo) -> None:
    from backend.api import physician_onboarding
    from backend.demo_practice import content, directory
    from backend.provider_network.identity import npi_checksum_valid

    lucy = demo.start().json()["physician"]["token"]
    scope = demo.services.store.workflow.selected_physician_owner_scope(_account_of(demo, lucy))
    npis = [scope["npi"], *(clinician.npi for clinician in content.CLINICIANS.values())]
    assert all(npi.startswith("98") and npi_checksum_valid(npi) for npi in npis)
    transport = physician_onboarding.onboarding_service.resolver.transport
    assert isinstance(transport, directory.SyntheticDirectory)
    assert transport.fetch_record("1234567893") is None  # a real-format NPI is never looked up
    colleagues = demo.get("/api/me/practice/network", lucy).json()
    listed = [row["npi"] for group in colleagues["groups"] for row in group["colleagues"] if row.get("npi")]
    assert listed and all(npi.startswith("98") for npi in listed)


def test_the_seed_clock_never_moves_live_time() -> None:
    from backend.demo_practice import timeshift

    timeshift.install()
    from backend.pilot import store as pilot_store

    real = datetime.now(UTC)
    assert abs((pilot_store.datetime.now(UTC) - real).total_seconds()) < 5
    with timeshift.seed_clock(real - timedelta(days=5)):
        assert 4.9 < (real - pilot_store.datetime.now(UTC)).total_seconds() / 86400 < 5.1
    assert abs((pilot_store.datetime.now(UTC) - real).total_seconds()) < 5
    assert isinstance(datetime.now(UTC), pilot_store.datetime)  # plain datetimes still pass isinstance


# ------------------------------------------------------------------- Home: a normal day and a busy day


def _home_rows(home: dict) -> list[dict]:
    return [item for item in home["needs_you"] + home["prepared"] if item.get("place", "home") == "home"]


def test_lucys_normal_day_lists_three_things_and_none_is_urgent(demo: Demo) -> None:
    """Boards 44-45: what every visitor gets. A "busy day" asked for on the hosted demo is ignored."""
    lucy = demo.start().json()["physician"]["token"]
    rows = _home_rows(demo.get("/api/me/practice/home", lucy).json())
    assert [(row["kind"], row.get("patient_name")) for row in rows] == [
        ("ready_for_review", "Tonjit Askarov"), ("triage_uncertain", "Jordan Lee"), ("triage_uncertain", "Maria Santos")]
    assert not any(row["urgent"] for row in rows)
    asked = demo.client.post("/api/demo/session", headers={"X-Forwarded-For": "203.0.113.30"}, json={"home_day": "busy"})
    assert asked.status_code == 201, asked.text
    assert len(_home_rows(demo.get("/api/me/practice/home", asked.json()["physician"]["token"]).json())) == 3


def test_only_the_dev_launcher_lets_enter_demo_ask_for_the_busy_day() -> None:
    offenders = []
    for path in (ROOT / "backend").rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Attribute) and t.attr == "dev_home_days" for t in node.targets):
                offenders.append(str(path))
    assert offenders == []
    assert "app.state.demo_sessions.dev_home_days = True" in (ROOT / "scripts" / "dev_demo_server.py").read_text(encoding="utf-8")


def test_lucys_busy_day_lists_eleven_with_two_urgent_from_the_two_allowed_sources(tmp_path, monkeypatch) -> None:
    """The DEV-only busy day: 2 urgent (Lucy's own rule, the referring office), 6 more decisions, 2 fit
    questions and 1 rule to confirm -- every name fictional."""
    if pg_support.test_db_mode() != "postgres":
        pytest.skip("demo sessions are Postgres-only")
    from backend.database import release_pool
    from backend.demo_practice.seed import seed_practice

    monkeypatch.setenv("LAMINA_PILOT_DOCUMENT_DIR", str(tmp_path / "docs"))
    with pg_support.fresh_database() as url:
        services = _services(url)
        seeded = seed_practice(services, home_day="busy")
        home = services.home.projection(services.practice.context(seeded.physician_user_id), record_view=False)
        rows = _home_rows(home)
        assert len(rows) == 11
        urgent = {row["patient_name"]: row["urgent_source"] for row in rows if row["urgent"]}
        assert urgent == {
            "Elena Martinez": {"kind": "physician_rule", "text": "Your rule: recurrent hypoglycaemia"},
            "Tonjit Askarov": {"kind": "referring_office", "text": "Marked urgent by Cha Family Medicine (Synthetic)"},
        }
        kinds = [row["kind"] for row in rows]
        assert kinds.count("ready_for_review") == 8 and kinds.count("triage_uncertain") == 2 and kinds.count("proposed_learning") == 1
        assert all(row.get("arrived_at") for row in rows)
        # "Keeping watch · n new referrals checked today": distinct referrals triaged in the practice's day.
        # (Some seeded referrals arrived days ago, and just after the practice's midnight none was checked
        # "today" yet, so only the bounds are fixed; the window since the last visit always has some.)
        assert 0 <= home["watch"]["checked_today"] <= home["watch"]["triaged_away"] <= 11 and home["watch"]["triaged_away"] > 0, home["watch"]
        release_pool()


def test_the_demo_front_desk_confirms_a_visit_request_in_its_own_practice_only(demo: Demo) -> None:
    """Demo only: the synthetic Front desk "books" an open visit request as the demo practice's staff account."""
    first, second = demo.start().json(), demo.start(ip="203.0.113.8").json()
    token = first["physician"]["token"]
    rid = next(row["id"] for row in _referrals(demo, token) if row["status"] == "ready_for_review")
    assert demo.post(f"/api/demo/visit-confirm/{rid}", token).status_code == 409  # nothing requested yet
    assert demo.post(f"/api/me/practice/referrals/{rid}/disposition", token, {"decision": "accept"}).status_code == 200
    requested = demo.post(f"/api/me/practice/referrals/{rid}/visit", token,
                          {"when": "specific", "date": "2031-01-06", "time": "10:00", "visit_type": "in_person"})
    assert requested.status_code == 200, requested.text
    # Another visitor's token, a forged token or none: refused, nothing changes.
    assert demo.post(f"/api/demo/visit-confirm/{rid}", second["physician"]["token"]).status_code == 409
    assert demo.post(f"/api/demo/visit-confirm/{rid}", "not-a-token").status_code == 401
    assert demo.services.store.fetch_one("SELECT status FROM pilot_visit_requests WHERE referral_id = ?", (rid,))["status"] == "requested"
    confirmed = demo.post(f"/api/demo/visit-confirm/{rid}", token)
    assert confirmed.status_code == 200, confirmed.text
    visit = demo.get(f"/api/me/practice/referrals/{rid}", token).json()["visit"]
    assert visit["status"] == "confirmed" and visit["confirmed_time"].startswith("2031-01-06T10:00")
    assert visit["outcome_by_name"] == "Front desk"
    [event] = demo.services.store.events(event_type="visit_confirmed", referral_id=rid)
    assert event["metadata"]["demo_simulated"] is True and event["metadata"]["role"] == "staff"
