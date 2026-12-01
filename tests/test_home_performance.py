"""Home's query budget (Postgres).

GET /home must read a fixed number of statements, whatever the number of referrals: no
per-referral queries (N+1). The budget covers the whole request -- sign-in and practice checks
included -- for a practice with a physician, staff, a rule and referrals in every state that
reads extra data (a sent request, marked ready, a correction, a decision).

Budget (documented in docs/UX_REHAUL.md): physician 75, staff 35 statements per Home load
(measured 67 and 27 here), and adding referrals adds no per-referral statements. Before this work
the seeded e2e practice took 234 (physician) and 199 (staff), growing with every referral.
"""

from __future__ import annotations

import re
from collections import Counter

import pytest

from backend import database
from tests.pg_support import test_db_mode
from tests.test_pilot_agent import _request_and_send
from tests.test_pilot_foundation import RECENT, Pilot, pilot  # noqa: F401

PHYSICIAN_BUDGET = 75
STAFF_BUDGET = 35

pytestmark = pytest.mark.skipif(test_db_mode() != "postgres", reason="the query budget is a Postgres property")


def _count_home(pilot: Pilot, user: str, monkeypatch: pytest.MonkeyPatch) -> Counter:
    """Statements per SQL text for one Home load (so a failure names what grew)."""
    count: Counter = Counter()
    original = database.PgConnection.execute

    def counted(self, sql, params=()):
        # One statement with an IN (...) list counts as one statement, however long the list.
        text = re.sub(r"IN \(\?(, \?)*\)", "IN (...)", re.sub(r"\s+", " ", sql.strip()))
        count[text[:100]] += 1
        return original(self, sql, params)

    monkeypatch.setattr(database.PgConnection, "execute", counted)
    try:
        response = pilot.get("/api/me/practice/home?record_view=false", user)
    finally:
        monkeypatch.setattr(database.PgConnection, "execute", original)
    assert response.status_code == 200, response.text
    return count


def _referrals(pilot: Pilot, count: int, kinds: tuple[int, ...] = (0, 1, 2, 3)) -> None:
    """Referrals in every state Home reads extra data for: a request out, marked ready, a
    correction, a decision."""
    for index in range(count):
        kind = kinds[index % len(kinds)]
        rid = pilot.referral(patient={"name": f"Perf Patient {index} (E2E)", "date_of_birth": "1970-01-01"},
                             submitted_items=[{"key": "recent_a1c", "value": "8%", "observed_date": RECENT}])["referral"]["id"]
        if kind == 0:
            _request_and_send(pilot, rid, user="user-c")  # a request out to the referring office
        elif kind == 1:
            pilot.post(f"/api/me/practice/referrals/{rid}/mark-ready", "user-c", {"confirm_missing": ["Renal function"]})
        elif kind == 2:
            pilot.post(f"/api/me/practice/referrals/{rid}/correct", "user-a", {"suggested_modality": "econsult"})
        else:
            pilot.post(f"/api/me/practice/referrals/{rid}/disposition", "user-a", {"decision": "accept"})


def test_home_reads_a_fixed_number_of_statements(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    _referrals(pilot, 4)
    small = {user: _count_home(pilot, user, monkeypatch) for user in ("user-a", "user-c")}
    # More open referrals of every open kind (decisions stay the same: the readiness review reads
    # more once enough decisions exist -- a threshold, not a per-referral read).
    _referrals(pilot, 9, kinds=(0, 1, 2))
    large = {user: _count_home(pilot, user, monkeypatch) for user in ("user-a", "user-c")}
    for user in ("user-a", "user-c"):
        # No statement per referral: with three times the referrals, no statement runs more often.
        # (A read that starts once a threshold is crossed -- e.g. the readiness review after enough
        # decisions or corrections -- may appear once; a per-referral read would run many times.)
        grew = {sql: (small[user][sql], n) for sql, n in large[user].items() if n > max(small[user][sql], 1)}
        assert not grew, (user, grew)
    assert sum(large["user-a"].values()) <= PHYSICIAN_BUDGET, large["user-a"].most_common(8)
    assert sum(large["user-c"].values()) <= STAFF_BUDGET, large["user-c"].most_common(8)


def test_home_counts_reads_within_the_same_budget(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    _referrals(pilot, 4)
    count = {"statements": 0}
    original = database.PgConnection.execute

    def counted(self, sql, params=()):
        count["statements"] += 1
        return original(self, sql, params)

    monkeypatch.setattr(database.PgConnection, "execute", counted)
    response = pilot.get("/api/me/practice/home/counts", "user-a")
    monkeypatch.setattr(database.PgConnection, "execute", original)
    assert response.status_code == 200
    assert count["statements"] <= PHYSICIAN_BUDGET
