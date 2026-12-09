"""The practice's Network (run 5): a colleague directory built only from real records.

* Colleagues the practice ADDED by NPI from the national registry (NPPES): name, specialty and
  location as the registry lists them; provenance "Added by <member> on <date>".
* Clinicians who REFERRED patients to the practice, derived from its own received referrals (name
  and practice as the referring office entered them; no specialty is recorded for them).
* Lamina status, from public information only: "Has a Lamina page" when the colleague is the
  confirmed physician of a practice with a PUBLISHED public page -- then "Ask their agent" opens
  that page's public agent. Otherwise "No published Lamina page". Nothing else about other practices
  is revealed, and nothing is ever connected, suggested or posted on anyone's behalf.
"""

from __future__ import annotations

import re
from typing import Any

from .attribution import ActorDirectory
from .practice import PilotError, PracticeContext
from .store import PilotStore, new_id, now_iso

UNSPECIFIED = "Specialty not recorded"


def _name_key(name: str) -> str:
    # Dots go first, so "M.D." (as NPPES writes it) is dropped like "MD", and "Dr." like "Dr".
    text = re.sub(r"\b(dr|md|do|np|pa|synthetic|e2e)\b", " ", (name or "").casefold().replace(".", ""))
    return " ".join(sorted(token for token in re.split(r"[^a-z0-9]+", text) if token))


class NetworkService:
    def __init__(self, store: PilotStore, resolver: Any | None = None) -> None:
        self.store = store
        self._resolver = resolver

    @property
    def resolver(self) -> Any:
        if self._resolver is None:
            from backend.api import physician_onboarding

            self._resolver = physician_onboarding.onboarding_service.resolver
        return self._resolver

    def _lamina_page(self, npi: str) -> str | None:
        """The PUBLISHED public page of the practice whose confirmed physician holds this NPI."""
        row = self.store.fetch_one(
            "SELECT p.slug FROM provider_claims c JOIN practice_members m ON m.user_id = c.auth_user_id "
            "AND m.role = 'physician' AND m.status = 'active' JOIN public_profiles p ON p.practice_id = m.practice_id "
            "AND p.status = 'published' WHERE c.npi = ? AND c.status IN ('claimed', 'verification_pending', 'verified') "
            "ORDER BY p.slug LIMIT 1", (npi,))
        return row["slug"] if row else None

    def _referrers(self, practice_id: str) -> list[dict]:
        import json

        found: dict[str, dict] = {}
        for row in self.store.fetch_all(
                "SELECT sender_json, received_at FROM intake_referrals WHERE practice_id = ? ORDER BY received_at",
                (practice_id,)):
            sender = json.loads(row["sender_json"] or "{}")
            name = (sender.get("name") or "").strip()
            if not name:
                continue
            key = _name_key(name)
            entry = found.setdefault(key, {"name": name, "practice": sender.get("practice"), "count": 0, "last_at": None})
            entry["count"] += 1
            entry["last_at"] = row["received_at"]
            entry["practice"] = sender.get("practice") or entry["practice"]
        return list(found.values())

    def view(self, context: PracticeContext) -> dict:
        directory = ActorDirectory(self.store, context.practice_id)
        referrers = {(_name_key(item["name"])): item for item in self._referrers(context.practice_id)}
        colleagues = []
        for row in self.store.fetch_all(
                "SELECT * FROM practice_colleagues WHERE practice_id = ? AND removed_at IS NULL ORDER BY display_name",
                (context.practice_id,)):
            referred = referrers.pop(_name_key(row["display_name"]), None)
            slug = self._lamina_page(row["npi"])
            colleagues.append({
                "id": row["id"], "kind": "added", "name": row["display_name"], "npi": row["npi"],
                "specialty": row["specialty"] or UNSPECIFIED, "location": row["location"],
                "provenance": [f"Added by {directory.describe(row['added_by'])['name']} on {row['created_at'][:10]} from the NPPES registry"]
                              + ([(f"Sent {referred['count']} referral{'s' if referred['count'] != 1 else ''} to your practice"
                                  f" · most recent {referred['last_at'][:10]}")] if referred else []),
                "lamina": {"status": "public_page" if slug else "none", "slug": slug}, "removable": True,
                # ux-agent: how many referrals this colleague sent the practice (for "Most referrals").
                "referrals": referred["count"] if referred else 0, "last_referral_at": referred["last_at"] if referred else None,
            })
        for item in referrers.values():
            colleagues.append({
                "id": None, "kind": "referrer", "name": item["name"], "npi": None, "specialty": UNSPECIFIED,
                "location": item["practice"],
                "provenance": [(f"Sent {item['count']} referral{'s' if item['count'] != 1 else ''} to your practice"
                               f" · most recent {item['last_at'][:10]} (as the referring office entered it)")],
                "lamina": {"status": "unknown", "slug": None}, "removable": False,
                "referrals": item["count"], "last_referral_at": item["last_at"],
            })
        groups: dict[str, list[dict]] = {}
        for colleague in colleagues:
            groups.setdefault(colleague["specialty"], []).append(colleague)
        ordered = sorted(groups, key=lambda name: (name == UNSPECIFIED, name.casefold()))
        return {"groups": [{"specialty": name, "colleagues": sorted(groups[name], key=lambda c: c["name"].casefold())}
                           for name in ordered],
                "count": len(colleagues)}

    def add(self, context: PracticeContext, npi: str) -> dict:
        from backend.provider_network.identity import IdentityLookupError, normalize_npi

        try:
            npi = normalize_npi(npi)
        except Exception as error:
            raise PilotError("invalid_npi", "Enter a 10-digit NPI", 422) from error
        if self.store.fetch_one("SELECT id FROM practice_colleagues WHERE practice_id = ? AND npi = ? AND removed_at IS NULL",
                                (context.practice_id, npi)):
            raise PilotError("already_added", "That physician is already in your network", 409)
        try:
            identity = self.resolver.lookup(npi)
        except IdentityLookupError as error:
            raise PilotError("npi_not_found", "No active individual physician has that NPI in the registry", 404) from error
        flat = identity.provider_identity()
        location = ", ".join(filter(None, [flat.get("city"), flat.get("state")])) or None
        colleague_id = new_id("col")
        self.store.execute([(
            ("INSERT INTO practice_colleagues (id, practice_id, npi, display_name, specialty, location, added_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"),
            (colleague_id, context.practice_id, npi, identity.display_name, flat.get("specialty") or identity.primary_specialty,
             location, context.actor, now_iso()))],
            events=[{"event_type": "network_colleague_added", "actor": context.actor, "practice_id": context.practice_id,
                     "metadata": {"colleague_id": colleague_id, "role": context.role}}])
        return self.view(context)

    def remove(self, context: PracticeContext, colleague_id: str) -> dict:
        if not self.store.execute([(
                "UPDATE practice_colleagues SET removed_at = ?, removed_by = ? WHERE id = ? AND practice_id = ? AND removed_at IS NULL",
                (now_iso(), context.actor, colleague_id, context.practice_id))],
                events=[{"event_type": "network_colleague_removed", "actor": context.actor, "practice_id": context.practice_id,
                         "metadata": {"colleague_id": colleague_id, "role": context.role}}]):
            raise PilotError("colleague_not_found", "Colleague not found", 404)
        return self.view(context)
