"""DEV ONLY: run the demo v2 API (LAMINA_PROFILE=demo, pilot UI, per-visitor demo practices) on a laptop,
for the demo e2e and local trials. Never deploy it: Railway runs `uvicorn backend.main:app` directly.

The demo profile normally refuses http origins and a repository .env file (a laptop has both). After its
own checks this launcher relaxes exactly those two (backend/profiles.py: LOCAL_DEMO_LAUNCH); every other
demo-profile and demo-session check still applies. Refuses to start unless:
  * LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot and LAMINA_DEMO_SESSIONS=true;
  * LAMINA_DATABASE_URL is a Postgres database on loopback whose name starts with `lamina_demo`;
  * no hosting/production marker is in the environment;
and it binds to 127.0.0.1 only.

    python -m scripts.dev_demo_server            # LAMINA_API_PORT (default 8013)
    python -m scripts.dev_demo_server --reset    # first drop, recreate and migrate the lamina_demo* database

Lucy's Home has two synthetic states: the normal day (3 items, the default) and a busy day (11 items, two
urgent). Here only, "Enter demo" may ask for the busy day: open the dev frontend at /?home_day=busy.
"""

from __future__ import annotations

import os
import sys
from urllib.parse import urlparse

from backend.dev_test_auth import PRODUCTION_MARKERS


def refusal_reasons(env=os.environ) -> list[str]:
    problems = []
    if env.get("LAMINA_PROFILE", "").casefold() != "demo":
        problems.append("LAMINA_PROFILE is not demo")
    if env.get("LAMINA_PRODUCT_MODE", "").casefold() != "pilot":
        problems.append("LAMINA_PRODUCT_MODE is not pilot")
    if env.get("LAMINA_DEMO_SESSIONS", "").casefold() != "true":
        problems.append("LAMINA_DEMO_SESSIONS is not true")
    url = urlparse(env.get("LAMINA_DATABASE_URL", ""))
    if url.scheme not in {"postgresql", "postgres"} or not url.path.strip("/").startswith("lamina_demo"):
        problems.append("LAMINA_DATABASE_URL is not a local lamina_demo* Postgres database")
    elif url.hostname not in {"127.0.0.1", "localhost", "::1"}:
        problems.append("the database is not on loopback")
    if any(env.get(name) for name in PRODUCTION_MARKERS):
        problems.append("a hosting/production environment is detected")
    return problems


def reset_database(url: str) -> None:
    """Drop and recreate the (loopback, lamina_demo*) database, then migrate it to the Alembic head."""
    import subprocess
    from pathlib import Path

    import psycopg

    name = urlparse(url).path.strip("/")
    base, _, query = url.partition("?")
    admin = base.rsplit("/", 1)[0] + "/postgres" + (f"?{query}" if query else "")
    with psycopg.connect(admin, autocommit=True) as db:
        db.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        db.execute(f'CREATE DATABASE "{name}"')
    root = Path(__file__).resolve().parents[1]
    migrated = subprocess.run([sys.executable, "-m", "alembic", "-c", str(root / "backend" / "migrations" / "alembic.ini"),
                               "upgrade", "head"], cwd=root, env=os.environ.copy(), capture_output=True, text=True, check=False)
    if migrated.returncode != 0:
        sys.exit("Migrating the demo database failed: " + migrated.stderr[-1500:])


def main(argv: list[str]) -> int:
    problems = refusal_reasons()
    if problems:
        print("Refusing to start the DEV demo server: " + "; ".join(problems))
        return 2
    if "--reset" in argv:
        reset_database(os.environ["LAMINA_DATABASE_URL"])
    import uvicorn

    from backend import profiles

    profiles.LOCAL_DEMO_LAUNCH = True
    from backend.main import create_app

    app = create_app("pilot")
    # DEV ONLY: "Enter demo" may ask for Lucy's busy Home ({"home_day": "busy"}; the dev frontend's
    # ?home_day=busy). The hosted demo never sets this, so it always opens the normal day.
    app.state.demo_sessions.dev_home_days = True
    port = int(os.environ.get("LAMINA_API_PORT", "8013"))
    print(f"DEV demo v2 API (synthetic) on http://127.0.0.1:{port} -- not for deployment.")
    uvicorn.run(app, host="127.0.0.1", port=port)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
