"""Which practices are demo copies, their accounts and expiry -- and deleting them when they expire.

Purging: pilot tables are append-only (triggers) and the app role may not delete from them. A demo
practice is synthetic and disposable, so `purge` deletes everything that belongs to EXPIRED demo
practices (and nothing else) in one transaction with `session_replication_role = replica`, which
suspends ordinary triggers for that transaction only. That needs the database owner (Railway's
default `postgres` user); point LAMINA_DEMO_CLEANUP_DATABASE_URL at it if the app connects as a
narrower role. The ids to delete come only from `demo_practices`; a non-demo practice can never be
listed there by the application (only `add` writes it, from a freshly seeded demo practice).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from backend.pilot.store import PilotStore

# Account columns, per table, that hold a demo practice's user ids (rows without a practice_id).
_USER_COLUMNS = ("user_id", "auth_user_id", "accepted_by_user_id", "created_by_user_id")


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds")


@dataclass(frozen=True)
class DemoPractice:
    practice_id: str
    physician_user_id: str
    staff_user_id: str
    created_at: str
    claimed_at: str | None
    expires_at: str

    @property
    def expires(self) -> datetime:
        return datetime.fromisoformat(self.expires_at)


class DemoPracticeStore:
    def __init__(self, store: PilotStore) -> None:
        if not store.url:
            raise RuntimeError("Demo sessions need Postgres (LAMINA_DATABASE_URL)")
        self.store = store

    @staticmethod
    def _row(row: dict | None) -> DemoPractice | None:
        if not row:
            return None
        return DemoPractice(row["practice_id"], row["physician_user_id"], row["staff_user_id"], row["created_at"],
                            row.get("claimed_at"), row["expires_at"])

    # ------------------------------------------------------------------------------ pool and claims

    def add_to_pool(self, practice_id: str, physician_user_id: str, staff_user_id: str, *, max_age: timedelta) -> None:
        now = datetime.now(UTC)
        self.store.execute([(("INSERT INTO demo_practices (practice_id, physician_user_id, staff_user_id, created_at, "
                             "expires_at) VALUES (?, ?, ?, ?, ?)"),
                             (practice_id, physician_user_id, staff_user_id, _iso(now), _iso(now + max_age)))])

    def claim(self, *, ttl: timedelta, ip_hash: str | None) -> DemoPractice | None:
        """Hand the oldest ready pool practice to a visitor (atomic; concurrent claims never share one)."""
        now = datetime.now(UTC)
        with self.store._connect() as db:
            row = db.execute(
                "UPDATE demo_practices SET claimed_at = ?, expires_at = ?, ip_hash = ? WHERE practice_id = ("
                "SELECT practice_id FROM demo_practices WHERE claimed_at IS NULL AND expires_at > ? "
                "ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *",
                (_iso(now), _iso(now + ttl), ip_hash, _iso(now))).fetchone()
        return self._row(dict(row) if row else None)

    def claim_specific(self, practice_id: str, *, ttl: timedelta, ip_hash: str | None) -> DemoPractice | None:
        now = datetime.now(UTC)
        with self.store._connect() as db:
            row = db.execute("UPDATE demo_practices SET claimed_at = ?, expires_at = ?, ip_hash = ? "
                             "WHERE practice_id = ? AND claimed_at IS NULL RETURNING *",
                             (_iso(now), _iso(now + ttl), ip_hash, practice_id)).fetchone()
        return self._row(dict(row) if row else None)

    def get(self, practice_id: str) -> DemoPractice | None:
        return self._row(self.store.fetch_one("SELECT * FROM demo_practices WHERE practice_id = ?", (practice_id,)))

    def live(self, practice_id: str, user_id: str) -> bool:
        """A claimed, unexpired demo practice, and this account is one of its two accounts."""
        row = self.store.fetch_one(
            "SELECT 1 AS ok FROM demo_practices WHERE practice_id = ? AND claimed_at IS NOT NULL AND expires_at > ? "
            "AND (physician_user_id = ? OR staff_user_id = ?)", (practice_id, _iso(datetime.now(UTC)), user_id, user_id))
        return bool(row)

    def end(self, practice_id: str) -> None:
        """"Start over": the practice expires now (purged by the next sweep); its tokens stop working."""
        self.store.execute([("UPDATE demo_practices SET expires_at = ? WHERE practice_id = ? AND claimed_at IS NOT NULL",
                             (_iso(datetime.now(UTC)), practice_id))])

    def counts(self) -> dict[str, int]:
        now = _iso(datetime.now(UTC))
        row = self.store.fetch_one(
            "SELECT SUM(CASE WHEN claimed_at IS NOT NULL AND expires_at > ? THEN 1 ELSE 0 END) AS live, "
            "SUM(CASE WHEN claimed_at IS NULL AND expires_at > ? THEN 1 ELSE 0 END) AS pool, "
            "SUM(CASE WHEN expires_at <= ? THEN 1 ELSE 0 END) AS expired FROM demo_practices", (now, now, now)) or {}
        return {key: int(row.get(key) or 0) for key in ("live", "pool", "expired")}

    def started_since(self, ip_hash: str, since: datetime) -> int:
        row = self.store.fetch_one("SELECT COUNT(*) AS n FROM demo_practices WHERE ip_hash = ? AND claimed_at >= ?",
                                   (ip_hash, _iso(since)))
        return int((row or {}).get("n") or 0)

    def expired_ids(self, limit: int = 20) -> list[str]:
        return [row["practice_id"] for row in self.store.fetch_all(
            "SELECT practice_id FROM demo_practices WHERE expires_at <= ? ORDER BY expires_at LIMIT ?",
            (_iso(datetime.now(UTC)), limit))]

    # ------------------------------------------------------------------------------------ purge

    def purge(self, practice_ids: list[str], *, database_url: str | None = None) -> int:
        """Delete expired demo practices and everything in them. Returns how many were deleted."""
        import psycopg

        if not practice_ids:
            return 0
        url = (database_url or os.environ.get("LAMINA_DEMO_CLEANUP_DATABASE_URL") or self.store.url or "").strip()
        url = url.replace("postgresql+psycopg://", "postgresql://", 1)
        now = _iso(datetime.now(UTC))
        storage_keys: list[str] = []
        with psycopg.connect(url, autocommit=False) as db:
            rows = db.execute("SELECT practice_id, physician_user_id, staff_user_id FROM demo_practices "
                              "WHERE practice_id = ANY(%s) AND expires_at <= %s FOR UPDATE",
                              (practice_ids, now)).fetchall()
            ids = [row[0] for row in rows]
            users = [user for row in rows for user in row[1:]]
            if not ids:
                db.rollback()
                return 0
            for table in ("referral_documents", "intake_documents"):
                storage_keys += [row[0] for row in db.execute(
                    f"SELECT storage_key FROM {table} WHERE practice_id = ANY(%s) AND storage_key IS NOT NULL", (ids,))]
            db.execute("SET LOCAL session_replication_role = replica")
            columns = db.execute("SELECT table_name, column_name FROM information_schema.columns "
                                 "WHERE table_schema = 'public'").fetchall()
            tables: dict[str, set[str]] = {}
            for table, column in columns:
                tables.setdefault(table, set()).add(column)
            for table, names in sorted(tables.items()):
                if table in {"demo_practices", "practices", "alembic_version"}:
                    continue
                if "practice_id" in names:
                    db.execute(f'DELETE FROM "{table}" WHERE practice_id = ANY(%s)', (ids,))
                for column in _USER_COLUMNS:
                    if column in names:
                        db.execute(f'DELETE FROM "{table}" WHERE "{column}" = ANY(%s)', (users,))
            db.execute("DELETE FROM practices WHERE id = ANY(%s)", (ids,))
            db.execute("DELETE FROM demo_practices WHERE practice_id = ANY(%s)", (ids,))
            db.commit()
        _delete_files(storage_keys)
        return len(ids)


def _delete_files(storage_keys: list[str]) -> None:
    from backend.pilot.documents import LocalDocumentStorage

    storage = LocalDocumentStorage()
    for key in storage_keys:
        try:
            path = storage._path(key)
            path.unlink(missing_ok=True)
            if path.parent != storage.root and not any(path.parent.iterdir()):
                path.parent.rmdir()
        except (OSError, ValueError):
            continue
