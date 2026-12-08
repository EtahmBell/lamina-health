"""Your agent → Rules: a referral type's confirmed rule versions read as plain statements, grouped
into five sections, and edited or retired ONE statement at a time.

Nothing here is a second rule store. A statement is a part of a rule version's content in
`physician_referral_preferences` (the one store triage reads); editing or retiring it creates the
next version through `PracticeRules.create(..., supersedes=...)` exactly like any other revision,
so it is audited, applies to new triage only, and every past recommendation keeps citing the
version it used.

Sections (the existing statement kinds, mapped):

* Sees ("What this practice takes"): the scope (accept / out of scope), good fit, not seen, other names.
* Needs before review ("Must be in the packet before a decision"): required items.
* Urgent if ("Moves it to the front"): urgency signals.
* Always comes to you ("Never decided without you"): the physician's own judgment calls, case by case.
* Preferences ("How you like it handled"): visit type, preferences, helpful items, exceptions, notes.

"More specific" links come only from a version's `refines` (set when the physician confirms it):
hierarchy is never guessed.
"""

from __future__ import annotations

import json
import re
from typing import Any

from backend.models.referral import ReferralRequirement

from .models import PracticeRule, PracticeRuleContent, PracticeRuleInput
from .practice import PilotError, PracticeContext
from .rules import PracticeRules, RuleNotFoundError, present_refinements, statement_texts
from .store import PilotStore

SECTIONS: list[dict[str, str]] = [
    {"key": "sees", "label": "Sees", "hint": "What this practice takes"},
    {"key": "needs", "label": "Needs before review", "hint": "Must be in the packet before a decision"},
    {"key": "urgent", "label": "Urgent if", "hint": "Moves it to the front"},
    {"key": "always", "label": "Always comes to you", "hint": "Never decided without you"},
    {"key": "preferences", "label": "Preferences", "hint": "How you like it handled"},
]
LIST_FIELDS = ("good_fit", "redirect", "urgent_signals", "preferences", "exceptions", "judgment")
REQUIREMENT_FIELDS = ("required", "helpful")
MODALITY_WORDS = {"in_person": "in-person", "econsult": "eConsult", "either": "in-person or eConsult"}
SCOPE_WORDS = {"accept": "accept", "out_of_scope": "out_of_scope", "case_by_case": "case_by_case"}


def _days(days: int | None) -> str:
    if not days:
        return ""
    if days % 365 == 0:
        years = days // 365
        return f" (from the last {'year' if years == 1 else f'{years} years'})"
    if days % 30 == 0 and days >= 60:
        return f" (from the last {days // 30} months)"
    return f" (within {days} days)"


def _type_words(referral_type: str) -> str:
    return referral_type[:1].lower() + referral_type[1:] if referral_type[1:2].islower() else referral_type


def statement_rows(rule: PracticeRule, doctor: str | None = None) -> list[dict[str, Any]]:
    """Every statement of one rule version, in section order, each with a stable reference
    ({field, index}) to the part of the content it is."""
    content = rule.content
    rows: list[dict[str, Any]] = []

    def add(section: str, field: str, index: int | None, text: str, **extra: Any) -> None:
        rows.append({"section": section, "field": field, "index": index, "text": text, "rule_id": rule.id,
                     "version": rule.version, "layer": rule.layer, **extra})

    scope = content.scope_policy
    if scope == "out_of_scope":
        add("sees", "scope_policy", None, f"Doesn’t take {_type_words(rule.referral_type)} referrals", value=scope)
    elif scope == "case_by_case":
        who = f"{doctor} decides" if doctor else "you decide"
        add("always", "scope_policy", None, f"Every {_type_words(rule.referral_type)} referral ({who} case by case)", value=scope)
    elif not content.good_fit:
        add("sees", "scope_policy", None, f"{rule.referral_type} referrals", value=scope or "accept")
    for index, text in enumerate(content.good_fit):
        add("sees", "good_fit", index, text)
    for index, text in enumerate(content.redirect):
        add("sees", "redirect", index, f"Not: {text}", raw=text)
    if content.aliases:
        add("sees", "aliases", None, "Also called " + ", ".join(content.aliases), raw=", ".join(content.aliases))
    for index, item in enumerate(content.required):
        add("needs", "required", index, item.label + _days(item.freshness_days), raw=item.label, freshness_days=item.freshness_days)
    for index, text in enumerate(content.urgent_signals):
        add("urgent", "urgent_signals", index, text)
    for index, text in enumerate(content.judgment):
        if not text.startswith("Decides "):
            add("always", "judgment", index, text)
    if content.modality != "unspecified":
        add("preferences", "modality", None, f"Visit type: {MODALITY_WORDS.get(content.modality, content.modality)}", value=content.modality)
    for index, text in enumerate(content.preferences):
        add("preferences", "preferences", index, text)
    for index, item in enumerate(content.helpful):
        add("preferences", "helpful", index, f"Helpful: {item.label}{_days(item.freshness_days)}", raw=item.label,
            freshness_days=item.freshness_days)
    for index, text in enumerate(content.exceptions):
        add("preferences", "exceptions", index, f"Exception: {text}", raw=text)
    for index, key in enumerate(content.make_optional):
        add("preferences", "make_optional", index, f"Optional: {key.replace('_', ' ')}", raw=key)
    if content.modality_notes:
        add("preferences", "modality_notes", None, f"Note: {content.modality_notes}", raw=content.modality_notes)
    # "More specific": a statement sits under the one it narrows, only when the version says so.
    links = {(link["statement"]["field"], link["statement"]["text"]): link["refines"] for link in (rule.refines or [])}
    for row in rows:
        target = links.get((row["field"], row.get("raw", row["text"])))
        if target:
            row["refines"] = target
    return rows


def _raw(row: dict) -> str:
    return row.get("raw", row["text"])


# "Always comes to you" statements, read as one clean sentence in a type's summary (display only: the
# stored statements are never rewritten). "I decide nodules in pregnancy myself" -> "Nodules in pregnancy".
_JUDGMENT_LEAD = re.compile(r"^(?:I(?:’|')?ll |I )?(?:always |personally |want to |like to )*(?:decide on|decide|review|see|handle|look at)\s+", re.IGNORECASE)
_JUDGMENT_TAIL = re.compile(r"\s+(?:myself|personally)(?=\s*(?:\(|$))", re.IGNORECASE)
# A statement that qualifies the others ("Even when everything else is complete") rather than naming referrals.
_QUALIFIER = re.compile(r"^(?:even|unless|regardless|including|whether)\b", re.IGNORECASE)
# A statement that isn't a noun phrase ("Call me if…", "E2E-NOTE: …"): listed after a colon instead.
_CLAUSE = re.compile(r"^(?:if|when|only|but|and|or|always|never|call|ask|send|do|don’t|don't|please|I|we|you|my|me)\b|:", re.IGNORECASE)
_HEAD_END = re.compile(r"\s(?:in|with|of|for|from|that|who|which|where|when|after|during|on|under|over|at|and|or|without)\s|,|\(")
_PAREN = re.compile(r"\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$")


def _plural_head(phrase: str) -> bool:
    head = _HEAD_END.split(phrase, maxsplit=1)[0].strip().split()
    word = head[-1].casefold().strip("’'.") if head else ""
    return word.endswith("s") and not word.endswith(("ss", "us", "is"))


def always_sentence(statements: list[str], doctor: str | None = None) -> str:
    """"Nodules in pregnancy always come to you, even when everything else is complete." Staff read
    "always go to Dr. Testwell". Statements that aren't a phrase about referrals keep the plain list form."""
    def lower(text: str) -> str:
        return text[:1].lower() + text[1:] if text[1:2].islower() else text

    def upper(text: str) -> str:
        return text[:1].upper() + text[1:]

    phrases: list[str] = []
    qualifiers: list[str] = []
    others: list[str] = []
    for statement in statements:
        text = " ".join(statement.split()).rstrip(".")
        if _QUALIFIER.match(text):
            qualifiers.append(lower(text))
            continue
        stripped = _JUDGMENT_TAIL.sub("", _JUDGMENT_LEAD.sub("", text, count=1)).strip()
        if not stripped or _CLAUSE.search(stripped):
            others.append(text)
            continue
        paren = _PAREN.search(stripped)
        if paren and _QUALIFIER.match(paren.group(1)):
            qualifiers.append(lower(paren.group(1)))
            stripped = stripped[:paren.start()].strip()
        phrases.append(stripped)

    def go(plural: bool) -> str:
        verb = ("go" if plural else "goes") if doctor else ("come" if plural else "comes")
        return f"always {verb} to {doctor}" if doctor else f"always {verb} to you"

    def join(items: list[str]) -> str:
        return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]

    sentences: list[str] = []
    if phrases:
        subject = join([upper(phrases[0]), *[lower(item) for item in phrases[1:]]])
        plural = len(phrases) > 1 or _plural_head(phrases[0])
        sentences.append(f"{subject} {go(plural)}{', ' + '; '.join(qualifiers) if qualifiers else ''}.")
    elif qualifiers:
        others = [*others, *qualifiers]
    if others:
        sentences.append(f"{upper(go(False))}: {join(others)}.")
    return " ".join(sentences)


def type_summary(referral_type: str, rows: list[dict], doctor: str | None = None) -> str:
    """One plain line from the confirmed statements: what it needs, what's urgent, what always
    comes to the physician; otherwise what it sees."""
    def join(items: list[str]) -> str:
        return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]

    def lower(text: str) -> str:
        return text[:1].lower() + text[1:] if text[1:2].islower() else text

    needs = [lower(row["text"]) for row in rows if row["section"] == "needs"]
    urgent = [lower(row["text"]) for row in rows if row["section"] == "urgent"]
    # A "More specific" statement qualifies the one it narrows; it is never listed as a second rule.
    judgments = [row for row in rows if row["section"] == "always" and row["field"] == "judgment"]
    narrowing: dict[str, list[str]] = {}
    for row in judgments:
        if row.get("refines"):
            narrowing.setdefault(row["refines"]["text"], []).append(lower(_raw(row)))
    always = [_raw(row) + (f" ({'; '.join(narrowing[_raw(row)])})" if _raw(row) in narrowing else "")
              for row in judgments if not row.get("refines")]
    case_by_case = any(row["field"] == "scope_policy" and row.get("value") == "case_by_case" for row in rows)
    out = any(row["field"] == "scope_policy" and row.get("value") == "out_of_scope" for row in rows)
    parts: list[str] = []
    if out:
        parts.append("Doesn’t take these referrals.")
    if needs:
        parts.append(f"Needs {join(needs)}.")
    if urgent:
        parts.append(f"Urgent if {join(urgent)}.")
    # Staff read about the physician in the third person (never "you").
    if case_by_case:
        parts.append(f"{doctor} decides each one case by case." if doctor else "You decide each one case by case.")
    if always:
        parts.append(always_sentence(always, doctor))
    if not parts or (not needs and not out):
        sees = [lower(_raw(row)) for row in rows if row["field"] == "good_fit"]
        lead = f"Sees {join(sees)}." if sees else f"Sees {_type_words(referral_type)} referrals."
        parts.insert(0, lead)
        if not needs and not out:
            parts.insert(1, "Nothing required yet.")
    return " ".join(parts)


class StatementService:
    def __init__(self, store: PilotStore, rules: PracticeRules) -> None:
        self.store = store
        self.rules = rules

    # ---------------------------------------------------------------- reading

    def view(self, context: PracticeContext, can_edit, doctor: str | None = None) -> dict:
        """The Rules page and Overview's "Referrals you take": one entry per referral type, its
        confirmed statements in sections, a one-line summary and a count. Physicians see the practice
        layer and their own; staff see the practice layer (read-only), about the physician (`doctor`)."""
        doctor = None if context.role == "physician" else (doctor or "the physician")
        owner = context.owner_scope_id if context.role == "physician" else None
        rules = [rule for rule in self.rules.list(context.practice_id, owner_scope_id=owner)
                 if rule.operational_status == "confirmed"]
        pending = [] if context.role != "physician" else self.rules.proposals(context.practice_id, owner)
        types: dict[str, dict] = {}
        for rule in rules:
            key = " ".join(rule.referral_type.split()).casefold()
            entry = types.setdefault(key, {"referral_type": rule.referral_type, "rules": [], "rows": []})
            editable = can_edit(rule)
            entry["rules"].append({"id": rule.id, "version": rule.version, "layer": rule.layer, "editable": editable,
                                   "confirmed_at": rule.confirmed_at, "publishable": rule.publishable})
            entry["rows"] += [{**row, "editable": editable} for row in statement_rows(rule, doctor)]
        out = []
        for entry in sorted(types.values(), key=lambda item: item["referral_type"].casefold()):
            rows = entry["rows"]
            sections = [{**section, "rows": [row for row in rows if row["section"] == section["key"]]} for section in SECTIONS]
            out.append({"referral_type": entry["referral_type"], "rules": entry["rules"], "count": len(rows),
                        "summary": type_summary(entry["referral_type"], rows, doctor),
                        "sections": [section for section in sections if section["rows"]]})
        return {"types": out, "sections": SECTIONS, "pending": len(pending),
                "total": sum(item["count"] for item in out)}

    def usage(self, context: PracticeContext, rule_id: str) -> dict:
        """How many referrals' triage cited this rule (any version of its lineage), since when, and
        the current version's confirmation."""
        lineage = self.rules.history(context.practice_id, rule_id)
        if any(rule.layer == "physician" and rule.owner_scope_id != context.owner_scope_id for rule in lineage):
            raise RuleNotFoundError(rule_id)
        ids = {rule.id for rule in lineage}
        referrals: dict[str, str] = {}
        for row in self.store.fetch_all(
                "SELECT referral_id, created_at, rules_snapshot_json FROM triage_recommendations WHERE practice_id = ? "
                "ORDER BY created_at", (context.practice_id,)):
            cited = {item.get("rule_id") for item in (json.loads(row["rules_snapshot_json"] or "{}") or {}).get("rules", [])}
            if cited & ids:
                referrals.setdefault(row["referral_id"], row["created_at"])
        current = next(rule for rule in lineage if rule.id == rule_id)
        from .attribution import ActorDirectory

        name = ActorDirectory(self.store, context.practice_id).describe(current.confirmed_by)["name"] if current.confirmed_by else None
        return {"rule_id": rule_id, "version": current.version, "referrals": len(referrals),
                "since": min(referrals.values()) if referrals else None,
                "confirmed_at": current.confirmed_at, "confirmed_by": current.confirmed_by,
                "confirmed_by_name": name, "confirmed_by_you": bool(current.confirmed_by) and current.confirmed_by == context.actor,
                "versions": [{"id": rule.id, "version": rule.version, "status": rule.operational_status} for rule in lineage]}

    # ---------------------------------------------------------------- changing

    @staticmethod
    def _locate(content: PracticeRuleContent, field: str, index: int | None) -> Any:
        if field in LIST_FIELDS + REQUIREMENT_FIELDS + ("make_optional",):
            values = getattr(content, field)
            if index is None or not 0 <= index < len(values):
                raise PilotError("statement_not_found", "That statement isn’t in the current version of this rule. Reload and try again", 409)
            return values[index]
        if field in {"scope_policy", "modality", "aliases", "modality_notes"}:
            return getattr(content, field)
        raise PilotError("statement_not_found", "That statement can’t be changed here", 422)

    def _next_version(self, context: PracticeContext, rule: PracticeRule, content: PracticeRuleContent, *,
                      refines: list[dict] | None, metadata: dict, physician_key: str) -> PracticeRule:
        update = PracticeRuleInput(referral_type=rule.referral_type, layer=rule.layer, publishable=rule.publishable,
                                   modality=content.modality)
        return self.rules.create(
            context.practice_id, physician_key, update, actor=context.actor, supersedes=rule, content=content,
            source="physician_authored_structured", event_type=metadata["event_type"],
            provenance={"revision_of": rule.id, "revision_of_version": rule.version, "statement": metadata["statement"]},
            refines=refines, event_metadata={"statement": metadata["statement"]},
            source_text=rule.source_text,
        )

    def edit(self, context: PracticeContext, rule: PracticeRule, *, field: str, index: int | None, text: str | None,
             value: str | None, freshness_days: int | None, refines: dict | None, physician_key: str) -> PracticeRule:
        """One statement changed: the next version of this rule, audited (`rule_statement_edited`)."""
        content = rule.content
        current = self._locate(content, field, index)
        text = " ".join((text or "").split())
        old_text: str | None = None
        if field in LIST_FIELDS:
            if not text:
                raise PilotError("statement_empty", "Write the rule, or retire it instead", 422)
            values = list(getattr(content, field))
            old_text = values[index]  # type: ignore[index]
            values[index] = text  # type: ignore[index]
            content = content.model_copy(update={field: values})
        elif field in REQUIREMENT_FIELDS:
            if not text:
                raise PilotError("statement_empty", "Write the item, or retire it instead", 422)
            if freshness_days is not None and not 1 <= freshness_days <= 3650:
                raise PilotError("invalid_freshness", "Use a number of days between 1 and 3650", 422)
            items = list(getattr(content, field))
            old_text = current.label
            # The key stays: values already received or requested under it still count.
            items[index] = ReferralRequirement(key=current.key, label=text, required=current.required,  # type: ignore[index]
                                               freshness_days=freshness_days)
            content = content.model_copy(update={field: items})
        elif field == "modality":
            if value not in {"in_person", "econsult", "either", "unspecified"}:
                raise PilotError("invalid_value", "Choose a visit type", 422)
            content = content.model_copy(update={"modality": value})
        elif field == "scope_policy":
            if value not in SCOPE_WORDS:
                raise PilotError("invalid_value", "Choose what you do with these referrals", 422)
            content = content.model_copy(update={"scope_policy": value})
        elif field == "aliases":
            names = [" ".join(name.split()) for name in (text or "").split(",") if name.strip()]
            content = content.model_copy(update={"aliases": names})
        elif field == "modality_notes":
            content = content.model_copy(update={"modality_notes": text or None})
        else:
            raise PilotError("statement_not_found", "That statement can’t be changed here", 422)
        if content == rule.content and refines is None:
            raise PilotError("no_change", "Nothing changed", 422)
        # Keep "More specific" links pointing at the edited text, then apply the physician's choice.
        links = [dict(link) for link in (rule.refines or [])]
        if old_text is not None and old_text != text:
            for link in links:
                for end in ("statement", "refines"):
                    if link[end] == {"field": field, "text": old_text}:
                        link[end] = {"field": field, "text": text}
        own = {"field": field, "text": text}
        if refines is not None and field in LIST_FIELDS + REQUIREMENT_FIELDS:
            links = [link for link in links if link["statement"] != own]
            if refines:  # an empty dict clears it
                target = {"field": str(refines.get("field")), "text": str(refines.get("text"))}
                if (target["field"], target["text"]) not in statement_texts(content) or target == own:
                    raise PilotError("invalid_refines", "Choose a statement of this referral type that it narrows", 422)
                links.append({"statement": own, "refines": target})
        return self._next_version(context, rule, content, refines=present_refinements(content, links) or [],
                                  metadata={"event_type": "rule_statement_edited",
                                            "statement": {"field": field, "index": index}},
                                  physician_key=physician_key)

    def retire(self, context: PracticeContext, rule: PracticeRule, *, field: str, index: int | None,
               physician_key: str) -> PracticeRule:
        """One statement removed: the next version without it (`rule_statement_retired`). The type's
        scope statement is the rule itself: retiring it retires the whole rule (the existing path)."""
        content = rule.content
        self._locate(content, field, index)
        if field == "scope_policy":
            return self.rules.retire(context.practice_id, rule.id, actor=context.actor)
        if field in LIST_FIELDS + REQUIREMENT_FIELDS + ("make_optional",):
            values = list(getattr(content, field))
            values.pop(index)  # type: ignore[arg-type]
            content = content.model_copy(update={field: values})
        elif field == "modality":
            content = content.model_copy(update={"modality": "unspecified"})
        elif field == "aliases":
            content = content.model_copy(update={"aliases": []})
        elif field == "modality_notes":
            content = content.model_copy(update={"modality_notes": None})
        return self._next_version(context, rule, content, refines=None,
                                  metadata={"event_type": "rule_statement_retired",
                                            "statement": {"field": field, "index": index}},
                                  physician_key=physician_key)
