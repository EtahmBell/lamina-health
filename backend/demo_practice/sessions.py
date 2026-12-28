"""Starting a demo: claim a ready practice (or seed one), issue its two tokens, keep the pool topped up,
and sweep expired practices away."""

from __future__ import annotations

import hashlib
import hmac
import logging
import threading
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from . import config, tokens
from .content import PRACTICE, STAFF_LABEL
from .seed import seed_practice
from .store import DemoPractice, DemoPracticeStore

logger = logging.getLogger("lamina.demo")


class DemoUnavailable(Exception):
    def __init__(self, code: str, message: str, status_code: int) -> None:
        super().__init__(message)
        self.code, self.message, self.status_code = code, message, status_code


@dataclass
class DemoSessions:
    services: object  # PilotServices
    store: DemoPracticeStore
    # DEV ONLY: lets "Enter demo" ask for Lucy's busy Home (content.HOME_DAYS). Only scripts/dev_demo_server.py
    # turns it on; the hosted demo never does, so there a requested day is ignored (always the normal day).
    dev_home_days: bool = False

    _seed_lock = threading.Lock()

    def ip_hash(self, ip: str | None) -> str | None:
        if not ip:
            return None
        return hmac.new(config.secret().encode(), f"demo-ip:{ip}".encode(), hashlib.sha256).hexdigest()[:32]

    # ------------------------------------------------------------------------------------- start

    def start(self, ip: str | None, previous_token: str | None = None, home_day: str | None = None) -> dict:
        ip_hash = self.ip_hash(ip)
        limit = config.sessions_per_ip()
        if ip_hash and limit and self.store.started_since(ip_hash, datetime.now(UTC) - timedelta(hours=1)) >= limit:
            raise DemoUnavailable("demo_rate_limited", "Too many demos started from this network. "
                                                       "Try again in a little while.", 429)
        if self.store.counts()["live"] >= config.max_practices():
            raise DemoUnavailable("demo_full", "The demo is busy right now. Please try again in a few minutes.", 503)
        if previous_token:
            self._end_previous(previous_token)
        ttl = timedelta(hours=config.ttl_hours())
        if self.dev_home_days and home_day and home_day != "normal":
            # DEV ONLY (see dev_home_days): a practice seeded on the spot for that day, never from the pool.
            practice = self.store.claim_specific(self._seed_into_pool(home_day), ttl=ttl, ip_hash=ip_hash)
            if practice is None:
                raise DemoUnavailable("demo_unavailable", "The demo couldn’t start. Please try again in a minute.", 503)
            return self.session_view(practice)
        practice = self.store.claim(ttl=ttl, ip_hash=ip_hash)
        if practice is None:  # the pool is empty: build one now (about half a minute)
            practice = self.store.claim_specific(self._seed_into_pool(), ttl=ttl, ip_hash=ip_hash)
            if practice is None:
                raise DemoUnavailable("demo_unavailable", "The demo couldn’t start. Please try again in a minute.", 503)
        return self.session_view(practice)

    def session_view(self, practice: DemoPractice) -> dict:
        secret, expires = config.secret(), practice.expires
        return {
            "expires_at": practice.expires_at,
            "practice_name": PRACTICE["name"],
            "physician": {"token": tokens.issue(secret, user_id=practice.physician_user_id, practice_id=practice.practice_id,
                                                role="physician", expires_at=expires)},
            "staff": {"label": STAFF_LABEL,
                      "token": tokens.issue(secret, user_id=practice.staff_user_id, practice_id=practice.practice_id,
                                            role="staff", expires_at=expires)},
        }

    def _end_previous(self, token: str) -> None:
        """"Start over": the caller's current demo practice ends now (only with its own valid token)."""
        try:
            claims = tokens.decode(config.secret(), token)
        except Exception:  # noqa: BLE001 -- an ended or foreign token just starts a new demo
            return
        practice = self.store.get(str(claims.get("practice") or ""))
        if practice and str(claims["sub"]) in {practice.physician_user_id, practice.staff_user_id}:
            self.store.end(practice.practice_id)

    # -------------------------------------------------------------------------------------- pool

    def _seed_into_pool(self, home_day: str = "normal") -> str:
        seeded = seed_practice(self.services, home_day=home_day)
        self.store.add_to_pool(seeded.practice_id, seeded.physician_user_id, seeded.staff_user_id,
                               max_age=timedelta(hours=config.pool_max_age_hours()))
        return seeded.practice_id

    def top_up(self) -> int:
        """Seed practices until the pool holds LAMINA_DEMO_POOL_SIZE (never past the live cap)."""
        added = 0
        if not self._seed_lock.acquire(blocking=False):
            return 0  # another sweep is already seeding
        try:
            while True:
                counts = self.store.counts()
                if counts["pool"] >= config.pool_size() or counts["live"] + counts["pool"] >= config.max_practices():
                    return added
                self._seed_into_pool()
                added += 1
        finally:
            self._seed_lock.release()

    def sweep(self) -> dict:
        """Delete expired practices, then top up the pool. Never raises (it runs in the background)."""
        result = {"purged": 0, "seeded": 0}
        try:
            while ids := self.store.expired_ids():
                purged = self.store.purge(ids)
                result["purged"] += purged
                if not purged:
                    break
            result["seeded"] = self.top_up()
        except Exception:
            logger.exception("demo sweep failed")
        return result


class Sweeper:
    """The API's background sweep (one thread). `scripts/demo_cleanup.py` does the same from a cron job."""

    def __init__(self, sessions: DemoSessions, every_seconds: int) -> None:
        self.sessions, self.every = sessions, every_seconds
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="lamina-demo-sweep", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            self.sessions.sweep()
            self._stop.wait(self.every)

    def stop(self) -> None:
        self._stop.set()
