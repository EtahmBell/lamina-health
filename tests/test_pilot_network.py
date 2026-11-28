"""Run 5: the practice's Network -- a colleague directory built only from real records (colleagues
added by NPI from the registry, clinicians who referred patients), grouped by specialty, with a
Lamina status taken from public information only. Synthetic data only."""

from __future__ import annotations

import pytest

from tests.test_pilot_foundation import NPI_A, NPI_B, Pilot, pilot  # noqa: F401

BASE = "/api/me/practice"


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("LAMINA_OPENAI_ENABLED", "false")
    from backend.pilot.public_api import limiter

    limiter.reset()


def _groups(pilot: Pilot, user: str = "user-a") -> dict[str, list[dict]]:
    view = pilot.get(f"{BASE}/network", user).json()
    return {group["specialty"]: group["colleagues"] for group in view["groups"]}


def test_referring_clinicians_and_added_colleagues_by_specialty_with_provenance(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    assert pilot.get(f"{BASE}/network", "user-a").json() == {"groups": [], "count": 0}, "nothing invented"
    pilot.referral("user-c")
    pilot.referral("user-c")
    referrers = _groups(pilot)["Specialty not recorded"]
    assert [item["name"] for item in referrers] == ["Dr. Pat Rivera"]
    assert referrers[0]["provenance"][0].startswith("Sent 2 referrals to your practice")
    assert referrers[0]["lamina"] == {"status": "unknown", "slug": None} and referrers[0]["removable"] is False
    # Staff can add a colleague by NPI; the registry supplies name, specialty and location.
    added = pilot.post(f"{BASE}/network/colleagues", "user-c", {"npi": NPI_B})
    assert added.status_code == 201, added.text
    groups = _groups(pilot)
    colleague = next(item for items in groups.values() for item in items if item["npi"] == NPI_B)
    assert colleague["kind"] == "added" and colleague["specialty"] != "Specialty not recorded"
    assert colleague["provenance"][0].startswith("Added by Front desk on ") and colleague["provenance"][0].endswith("from the NPPES registry")
    assert colleague["lamina"] == {"status": "none", "slug": None}, "no published page: no claim about Lamina"
    assert pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": NPI_B}).status_code == 409
    assert pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": "123"}).status_code == 422
    assert pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": "1999999999"}).status_code in {404, 422}
    events = [event["event_type"] for event in pilot.store.events() if event["event_type"].startswith("network_")]
    assert events == ["network_colleague_added"]


def test_lamina_status_and_ask_their_agent_come_only_from_a_published_page(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": NPI_B})
    pilot.ready_physician("user-b", NPI_B)  # the colleague's own (separate) practice
    colleague = next(item for items in _groups(pilot).values() for item in items if item["npi"] == NPI_B)
    assert colleague["lamina"]["status"] == "none", "a practice on Lamina without a published page stays private"
    assert pilot.client.put(f"{BASE}/public-profile", headers=_headers("user-b"),
                            json={"slug": "colleague-practice-e2e", "intro": "Synthetic practice.", "how_to_refer": "Fax.",
                                  "accepts_public_referrals": True}).status_code == 200
    assert pilot.post(f"{BASE}/public-profile/publish", "user-b").status_code == 200
    colleague = next(item for items in _groups(pilot).values() for item in items if item["npi"] == NPI_B)
    assert colleague["lamina"] == {"status": "public_page", "slug": "colleague-practice-e2e"}


def test_removal_is_audited_and_scoped_to_the_practice(pilot: Pilot) -> None:
    pilot.ready_physician()
    view = pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": NPI_B}).json()
    colleague_id = view["groups"][0]["colleagues"][0]["id"]
    pilot.ready_physician("user-b", NPI_B)
    assert pilot.get(f"{BASE}/network", "user-b").json()["count"] == 0, "another practice sees nothing"
    assert pilot.client.delete(f"{BASE}/network/colleagues/{colleague_id}", headers=_headers("user-b")).status_code == 404
    removed = pilot.client.delete(f"{BASE}/network/colleagues/{colleague_id}", headers=_headers("user-a"))
    assert removed.status_code == 200 and removed.json()["count"] == 0
    assert [e["event_type"] for e in pilot.store.events() if e["event_type"].startswith("network_")] == \
        ["network_colleague_added", "network_colleague_removed"]
    assert pilot.post(f"{BASE}/network/colleagues", "user-a", {"npi": NPI_B}).status_code == 201, "can be added again"
    assert NPI_A != NPI_B


def _headers(user: str) -> dict:
    from tests.test_pilot_onboarding import _h

    return _h(user)
