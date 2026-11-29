"""Connection reuse in the Postgres layer (backend/database.py), on Postgres.

Reusing connections must never change what a `with` block means: each block still has its own
connection and its own transaction; nothing uncommitted, no isolation level and no failed state
carries over to the next user of the connection; nothing but the connection is cached.
"""

from __future__ import annotations

import sqlite3

import pytest

from backend import database
from tests.pg_support import fresh_database, test_db_mode

pytestmark = pytest.mark.skipif(test_db_mode() != "postgres", reason="connection reuse is a Postgres property")


@pytest.fixture
def url():
    database.release_pool()
    with fresh_database() as found:
        with database.connect(found) as db:
            db.execute("CREATE TABLE pool_probe (id INTEGER PRIMARY KEY, note TEXT)")
        yield found
    database.release_pool()


def _backend_pid(db: database.PgConnection) -> int:
    return db.execute("SELECT pg_backend_pid()").fetchone()[0]


def test_sequential_blocks_reuse_one_connection_and_each_commits_on_its_own(url: str) -> None:
    with database.connect(url) as db:
        first = _backend_pid(db)
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (1, "kept"))
    with database.connect(url) as db:
        assert _backend_pid(db) == first, "the same physical connection, not a new one"
        assert db.execute("SELECT note FROM pool_probe WHERE id = 1").fetchone()[0] == "kept"


def test_concurrent_blocks_never_share_a_connection(url: str) -> None:
    with database.connect(url) as outer, database.connect(url) as inner:
        assert _backend_pid(outer) != _backend_pid(inner)


def test_an_error_rolls_back_and_the_next_user_starts_clean(url: str) -> None:
    with pytest.raises(RuntimeError), database.connect(url) as db:
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (2, "rolled back"))
        raise RuntimeError("boom")
    with database.connect(url) as db:
        assert db.execute("SELECT COUNT(*) FROM pool_probe WHERE id = 2").fetchone()[0] == 0
        assert db.execute("SHOW transaction_isolation").fetchone()[0] == "read committed"


def test_serializable_never_carries_over_to_the_next_block(url: str) -> None:
    with database.connect(url) as db:
        db.execute("BEGIN IMMEDIATE")  # SQLite's write lock = SERIALIZABLE on Postgres
        assert db.execute("SHOW transaction_isolation").fetchone()[0] == "serializable"
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (3, "serial"))
    with database.connect(url) as db:
        assert db.execute("SHOW transaction_isolation").fetchone()[0] == "read committed"


def test_uncommitted_work_is_discarded_when_a_connection_is_closed_without_committing(url: str) -> None:
    db = database.connect(url)
    db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (4, "never committed"))
    db.close()
    db.close()  # idempotent: handed back to the pool once, not twice
    with database.connect(url) as one, database.connect(url) as two:
        assert _backend_pid(one) != _backend_pid(two), "a double close never puts one connection in the pool twice"
        assert one.execute("SELECT COUNT(*) FROM pool_probe WHERE id = 4").fetchone()[0] == 0


def test_a_failed_read_before_any_write_leaves_the_transaction_usable(url: str) -> None:
    with database.connect(url) as db:
        with pytest.raises(Exception, match="no_such_table|does not exist"):
            db.execute("SELECT * FROM no_such_table")
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (5, "after a failed read"))
    with database.connect(url) as db:
        assert db.execute("SELECT note FROM pool_probe WHERE id = 5").fetchone()[0] == "after a failed read"


def test_a_failed_statement_after_a_write_keeps_the_earlier_write(url: str) -> None:
    with database.connect(url) as db:
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (6, "first"))
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (6, "duplicate key"))
        db.execute("INSERT INTO pool_probe (id, note) VALUES (?, ?)", (7, "second"))
    with database.connect(url) as db:
        assert [row[0] for row in db.execute("SELECT id FROM pool_probe WHERE id IN (6, 7) ORDER BY id").fetchall()] == [6, 7]


def test_reuse_can_be_turned_off_and_idle_connections_released(url: str, monkeypatch: pytest.MonkeyPatch) -> None:
    with database.connect(url) as db:
        pooled = _backend_pid(db)
    database.release_pool(url)
    with database.connect(url) as db:
        assert _backend_pid(db) != pooled, "released: the idle connection was closed"
    monkeypatch.setenv("LAMINA_PG_POOL", "0")
    with database.connect(url) as db:
        off = _backend_pid(db)
    with database.connect(url) as db:
        assert _backend_pid(db) != off, "LAMINA_PG_POOL=0: a new connection each time"
