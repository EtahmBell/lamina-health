"""When a Home item is urgent, and who said so (Home, boards 44-45).

URGENCY RULE: an item is urgent ONLY when one of these explicitly marked it urgent:
  1. one of the physician's own CONFIRMED "Urgent if" rules matched the referral
     (source: "your rule: {rule text}"), or
  2. the referring office marked the referral urgent
     (source: "marked urgent by {referring practice or clinician}").
Never from Lamina's own judgment, a model score, inferred clinical severity, or a suggested
priority (which a correction can change). With neither source the item is not urgent and the UI
shows no tag. Pure: tested without a database (tests/test_home_urgency.py); `attach_urgency` is the
one place a referral list gets it (IntakeService.list), so Home and Patients sort and label alike.
"""

from __future__ import annotations

from typing import Any, Literal, TypedDict


class UrgentSource(TypedDict):
    kind: Literal["physician_rule", "referring_office"]
    text: str


def rule_matches(recommendation: Any) -> list[dict]:
    """The "Urgent if" phrases a stored recommendation matched, each with the rule (and version) it
    came from. Read from the recommendation's own rationale (code `urgency_match`, written by
    triage only when a rule's urgent signal matched the referral's text), never from its priority."""
    if recommendation is None:
        return []
    rationale = recommendation.get("rationale") if isinstance(recommendation, dict) else getattr(recommendation, "rationale", [])
    found = []
    for item in rationale or []:
        item = item if isinstance(item, dict) else item.model_dump(mode="json")
        source = item.get("source") or {}
        phrase = (item.get("params") or {}).get("phrase")
        if item.get("code") == "urgency_match" and source.get("kind") == "practice_rule" and source.get("rule_id") and phrase:
            found.append({"rule_id": source["rule_id"], "rule_version": source.get("rule_version"), "phrase": str(phrase)})
    return found


def derive_urgency(*, matches: list[dict], confirmed_rule_ids: set[str], sender_priority: str | None,
                   sender_label: str | None, physician_view: bool = True, doctor: str | None = None) -> dict:
    """{"urgent": bool, "urgent_source": UrgentSource | None} from the two allowed sources only.

    `matches` come from `rule_matches` (a rule counts only if it is in `confirmed_rule_ids`: confirmed
    by a physician, never an inferred rule); `sender_priority` is what the referring office submitted.
    A physician's own rule comes first: it is the more specific reason."""
    for match in matches:
        if match.get("rule_id") in confirmed_rule_ids and (match.get("phrase") or "").strip():
            whose = "Your rule" if physician_view else f"{doctor or 'The physician'}’s rule"
            return {"urgent": True, "urgent_source": {"kind": "physician_rule", "text": f"{whose}: {match['phrase'].strip()}"}}
    if (sender_priority or "").strip().casefold() == "urgent":
        who = (sender_label or "").strip() or "the referring office"
        return {"urgent": True, "urgent_source": {"kind": "referring_office", "text": f"Marked urgent by {who}"}}
    return {"urgent": False, "urgent_source": None}


def attach_urgency(store: Any, practice_id: str, items: list[dict], *, physician_view: bool, doctor: str | None) -> None:
    """Sets `urgent` and `urgent_source` on every referral summary (IntakeService.list), from the two
    allowed sources only. Rules count only if a physician confirmed them (never an inferred rule); the
    confirmed rules are read once, and only when some recommendation matched a rule."""
    confirmed: set[str] = set()
    if any(item.get("urgency_matches") for item in items):
        confirmed = {row["id"] for row in store.fetch_all(
            "SELECT id FROM physician_referral_preferences WHERE practice_id = ? AND physician_confirmed = 1", (practice_id,))}
    for item in items:
        item.update(derive_urgency(
            matches=item.get("urgency_matches") or [], confirmed_rule_ids=confirmed, sender_priority=item.get("sender_priority"),
            sender_label=item.get("sender_practice") or (f"{item['sender_name']}’s office" if item.get("sender_name") else None),
            physician_view=physician_view, doctor=doctor))
