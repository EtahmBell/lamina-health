"""Demo v2 settings. Every setting is read from the environment at call time (tests may change it).

The demo session route and token exist only when LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot and
LAMINA_DEMO_SESSIONS=true. backend/profiles.py refuses to start when either demo-session setting is
present under any other profile, and lists `problems()` for the demo profile.
"""

from __future__ import annotations

import os
from collections.abc import Mapping

SESSIONS_FLAG = "LAMINA_DEMO_SESSIONS"
SECRET = "LAMINA_DEMO_SESSION_SECRET"
SETTINGS = (SESSIONS_FLAG, SECRET)
MIN_SECRET_LENGTH = 32


def _env(env: Mapping[str, str] | None) -> Mapping[str, str]:
    return os.environ if env is None else env


def _on(value: str | None) -> bool:
    return (value or "").strip().casefold() in {"1", "true", "yes", "on"}


def requested(env: Mapping[str, str] | None = None) -> bool:
    """Any demo-session setting is present (whatever the profile)."""
    env = _env(env)
    return any((env.get(name) or "").strip() and (env.get(name) or "").strip().casefold() not in {"0", "false", "no", "off"}
               for name in SETTINGS)


def enabled(env: Mapping[str, str] | None = None) -> bool:
    env = _env(env)
    return (_on(env.get(SESSIONS_FLAG)) and env.get("LAMINA_PROFILE", "").strip().casefold() == "demo"
            and env.get("LAMINA_PRODUCT_MODE", "").strip().casefold() == "pilot")


def secret(env: Mapping[str, str] | None = None) -> str:
    value = (_env(env).get(SECRET) or "").strip()
    if len(value) < MIN_SECRET_LENGTH:
        raise RuntimeError(f"{SECRET} must be set (at least {MIN_SECRET_LENGTH} characters)")
    return value


def _int(name: str, default: int, env: Mapping[str, str] | None = None) -> int:
    try:
        return max(0, int((_env(env).get(name) or str(default)).strip()))
    except ValueError:
        return default


def max_practices(env=None) -> int:
    return _int("LAMINA_DEMO_MAX_PRACTICES", 200, env)


def sessions_per_ip(env=None) -> int:
    return _int("LAMINA_DEMO_SESSIONS_PER_IP", 5, env)


def ttl_hours(env=None) -> int:
    return _int("LAMINA_DEMO_TTL_HOURS", 24, env) or 24


def pool_size(env=None) -> int:
    return _int("LAMINA_DEMO_POOL_SIZE", 3, env)


def pool_max_age_hours(env=None) -> int:
    return _int("LAMINA_DEMO_POOL_MAX_AGE_HOURS", 3, env) or 3


def sweep_seconds(env=None) -> int:
    return _int("LAMINA_DEMO_SWEEP_SECONDS", 60, env) or 60


def problems(env: Mapping[str, str] | None = None) -> list[str]:
    """What makes demo sessions unsafe in this (demo-profile) environment. Names settings, never values."""
    env = _env(env)
    if not requested(env):
        return []
    found: list[str] = []
    if not _on(env.get(SESSIONS_FLAG)):
        found.append(f"{SECRET} is set but {SESSIONS_FLAG} is not true")
    if env.get("LAMINA_PRODUCT_MODE", "").strip().casefold() != "pilot":
        found.append("demo sessions run the pilot UI: LAMINA_PRODUCT_MODE must be pilot")
    if len((env.get(SECRET) or "").strip()) < MIN_SECRET_LENGTH:
        found.append(f"{SECRET} must be set (at least {MIN_SECRET_LENGTH} characters)")
    database = (env.get("LAMINA_DATABASE_URL") or "").strip()
    if not database.startswith(("postgresql://", "postgres://", "postgresql+psycopg://")):
        found.append("demo sessions need a Postgres LAMINA_DATABASE_URL")
    # Nothing leaves Lamina: the dev outbox only, no inbound vendors, local text extraction, no model reading
    # documents, documents on the service's own disk.
    if (env.get("LAMINA_MAIL_ADAPTER") or "dev").strip().casefold() not in {"dev", "disabled"}:
        found.append("LAMINA_MAIL_ADAPTER must be dev or disabled (demo sessions never send email)")
    for channel in ("FAX", "EMAIL"):
        if (env.get(f"LAMINA_{channel}_PROVIDER") or "").strip():
            found.append(f"LAMINA_{channel}_PROVIDER must not be set with demo sessions (no inbound vendor)")
    if (env.get("LAMINA_EXTRACTION_PROVIDER") or "local").strip().casefold() != "local":
        found.append("LAMINA_EXTRACTION_PROVIDER must be local with demo sessions")
    if (env.get("LAMINA_DOCUMENT_STORAGE") or "local").strip().casefold() != "local":
        found.append("LAMINA_DOCUMENT_STORAGE must be local with demo sessions (synthetic packets only)")
    for name in ("LAMINA_PILOT_LLM_EXTRACTION_ENABLED", "LAMINA_PILOT_LLM_INTAKE_EXTRACTION_ENABLED"):
        if _on(env.get(name)):
            found.append(f"{name} must be off with demo sessions")
    return found
