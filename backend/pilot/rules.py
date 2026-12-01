"""Practice rules on the canonical operational rule store.

`physician_referral_preferences` is the ONE store pilot triage reads. Practice rows
use `scope='practice'`, a practice-namespaced `workspace_id`, and a free-string
`referral_type`, so demo code (which reads by demo workspace id) never sees them.

Content is immutable per row (DB trigger): a revision inserts version N+1 with
`supersedes_id` and marks the prior row superseded, so any recommendation's cited
`(rule_id, version)` can always be recovered exactly.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Any

from backend.models.referral import ReferralRequirement

from .models import PracticeRule, PracticeRuleContent, PracticeRuleInput
from .store import PilotStore, new_id, now_iso
from .vocabulary import referral_type_key, type_key_words

OPERATIONAL = ("confirmed", "inferred_active")


class RuleNotFoundError(LookupError):
    pass


class RuleConflictError(ValueError):
    pass


def practice_workspace_key(practice_id: str) -> str:
    """Namespaced so it can never equal an anonymous demo workspace id."""
    return f"practice:{practice_id}"


def normalize_referral_type(value: str) -> str:
    return " ".join(value.split()).casefold()


def _slug(text: str) -> str:
    cleaned = "".join(char if char.isalnum() else "_" for char in text.casefold())
    return "_".join(part for part in cleaned.split("_") if part)[:80] or "item"


def _normalize_requirements(items: list[ReferralRequirement], required: bool) -> list:
    normalized = []
    for item in items:
        key = _slug(item.key or item.label)
        normalized.append(
            ReferralRequirement(
                key=key, label=item.label.strip(), required=required,
                freshness_days=item.freshness_days,
            )
        )
    return normalized


def _keep_requirement_keys(content: PracticeRuleContent, lineage: list[PracticeRuleContent]) -> PracticeRuleContent:
    """A new version keeps each requirement's key when its label is unchanged. Editors rebuild
    keys from labels ("Recent TSH" -> "recent_tsh"), and a renamed key would orphan values already
    received or requested under the old one ("tsh"), so the item would look missing again. The
    OLDEST key for a label wins, so a version that already drifted is repaired by the next one."""
    known: dict[str, str] = {}
    for previous in lineage:
        for item in [*previous.required, *previous.helpful]:
            known.setdefault(item.label.casefold(), item.key)

    def keep(items: list) -> list:
        return [item.model_copy(update={"key": known[item.label.casefold()]})
                if item.label.casefold() in known and item.key != known[item.label.casefold()] else item
                for item in items]

    return content.model_copy(update={"required": keep(content.required), "helpful": keep(content.helpful)})


def statement_texts(content: PracticeRuleContent) -> set[tuple[str, str]]:
    """(field, text) for every statement a version holds -- what a "More specific" link may name."""
    pairs = {(field, text) for field in ("good_fit", "redirect", "urgent_signals", "preferences", "exceptions", "judgment")
             for text in getattr(content, field)}
    pairs |= {(field, item.label) for field in ("required", "helpful") for item in getattr(content, field)}
    return pairs


def present_refinements(content: PracticeRuleContent, refines: list[dict] | None) -> list[dict] | None:
    """Only links whose statement and broader statement both exist in this version (none -> None)."""
    if not refines:
        return None
    held = statement_texts(content)
    kept = [link for link in refines
            if (link["statement"]["field"], link["statement"]["text"]) in held
            and (link["refines"]["field"], link["refines"]["text"]) in held
            and link["statement"] != link["refines"]]
    return kept or None


def content_from_input(update: PracticeRuleInput) -> PracticeRuleContent:
    return PracticeRuleContent(
        good_fit=[value.strip() for value in update.good_fit if value.strip()],
        redirect=[value.strip() for value in update.outside_scope if value.strip()],
        required=_normalize_requirements(update.required, True),
        helpful=_normalize_requirements(update.helpful, False),
        urgent_signals=[value.strip() for value in update.urgent_signals if value.strip()],
        aliases=_clean_aliases(update.referral_type, update.aliases),
        modality=update.modality,
        modality_notes=update.note.strip() if update.note else None,
        scope_policy=update.scope_policy,
        preferences=_clean_list(update.preferences),
        exceptions=_clean_list(update.exceptions),
        judgment=_clean_list(update.judgment),
        make_optional=_clean_list(update.make_optional),
        answered_topics=sorted(set(_clean_list(update.answered_topics))),
    )


def _clean_list(values: list[str]) -> list[str]:
    seen: set[str] = set()
    cleaned = []
    for value in values:
        value = " ".join(value.split())
        if value and value.casefold() not in seen:
            seen.add(value.casefold())
            cleaned.append(value)
    return cleaned


def _clean_aliases(referral_type: str, aliases: list[str]) -> list[str]:
    """Trimmed, de-duplicated aliases; drops any that normalize to the type itself."""
    own = referral_type_key(referral_type)
    seen: set[str] = set()
    cleaned = []
    for alias in aliases:
        alias = " ".join(alias.split())
        key = referral_type_key(alias)
        if alias and key and key != own and key not in seen:
            seen.add(key)
            cleaned.append(alias)
    return cleaned


def _source_text(update: PracticeRuleInput) -> str:
    # Structured entry has no NL source; store a stable, readable rendering.
    return json.dumps(update.model_dump(mode="json"), sort_keys=True)


def _row_to_rule(row: dict[str, Any]) -> PracticeRule:
    return PracticeRule(
        id=row["id"],
        practice_id=row["practice_id"],
        referral_type=row["referral_type"],
        content=PracticeRuleContent.model_validate_json(row["structured_rules_json"]),
        source_text=row["source_text"],
        source=row["source"],
        scope=row["scope"],
        operational_status=row["operational_status"],
        physician_confirmed=bool(row["physician_confirmed"]),
        confidence=row["confidence"],
        provenance=json.loads(row["provenance_json"]) if row["provenance_json"] else None,
        publishable=bool(row["publishable"]),
        version=row["version"],
        supersedes_id=row["supersedes_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        confirmed_at=row["confirmed_at"],
        layer=row.get("layer") or "practice",
        owner_scope_id=row.get("owner_scope_id"),
        created_by=row.get("created_by"),
        confirmed_by=row.get("confirmed_by"),
        author_source=row.get("author_source"),
        refines=json.loads(row["refines_json"]) if row.get("refines_json") else None,
    )


def _layer_clause(owner_scope_id: str | None) -> tuple[str, tuple]:
    """Practice-layer rows, plus ONE physician's own rows when their owner scope is given.
    Another physician's layer is never included."""
    if owner_scope_id:
        return "AND (COALESCE(layer, 'practice') = 'practice' OR (layer = 'physician' AND owner_scope_id = ?))", (owner_scope_id,)
    return "AND COALESCE(layer, 'practice') = 'practice'", ()


class PracticeRules:
    def __init__(self, store: PilotStore) -> None:
        self.store = store

    def _connect(self) -> sqlite3.Connection:
        return self.store._connect()

    def _row(self, db: sqlite3.Connection, practice_id: str, rule_id: str) -> dict | None:
        row = db.execute(
            "SELECT * FROM physician_referral_preferences WHERE id = ? AND practice_id = ? "
            "AND scope = 'practice'",
            (rule_id, practice_id),
        ).fetchone()
        return dict(row) if row else None

    def get(self, practice_id: str, rule_id: str) -> PracticeRule:
        with self._connect() as db:
            row = self._row(db, practice_id, rule_id)
        if not row:
            raise RuleNotFoundError(rule_id)
        return _row_to_rule(row)

    def list(self, practice_id: str, *, include_history: bool = False, owner_scope_id: str | None = None) -> list[PracticeRule]:
        """Practice-layer rules (what publication and staff views read), plus the given
        physician's own layer when `owner_scope_id` is passed."""
        clause = "" if include_history else "AND operational_status IN ('confirmed', 'inferred_active')"
        layer, values = _layer_clause(owner_scope_id)
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM physician_referral_preferences WHERE practice_id = ? "
                f"AND scope = 'practice' {clause} {layer} ORDER BY referral_type, version",
                (practice_id, *values),
            ).fetchall()
        return [_row_to_rule(dict(row)) for row in rows]

    def _operational_rows(self, practice_id: str, owner_scope_id: str | None = None) -> list[PracticeRule]:
        layer, values = _layer_clause(owner_scope_id)
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM physician_referral_preferences WHERE practice_id = ? "
                "AND scope = 'practice' AND operational_status IN ('confirmed', 'inferred_active') "
                f"{layer} ORDER BY created_at, id",
                (practice_id, *values),
            ).fetchall()
        return [_row_to_rule(dict(row)) for row in rows]

    def resolve_type(
        self, practice_id: str, referral_type: str, owner_scope_id: str | None = None,
    ) -> tuple[list[PracticeRule], dict]:
        """Deterministically map a submitted referral type onto ONE practice referral type.

        Order: exact (whitespace/case) → normalized (plural/punctuation, see vocabulary.py)
        → a physician-controlled alias. Never semantic similarity. When nothing matches, or
        two different practice types match, NO rule is applied; the result lists the
        practice types that share words with the submission as suggestions for a human
        to confirm ("confirm_referral_type")."""
        rules = self._operational_rows(practice_id, owner_scope_id)
        submitted = " ".join(referral_type.split())
        by_type: dict[str, list[PracticeRule]] = {}
        for rule in rules:
            by_type.setdefault(rule.referral_type, []).append(rule)
        info = {"submitted": submitted, "kind": "none", "rule_type": None, "matched_alias": None, "suggestions": []}

        exact = [name for name in by_type if normalize_referral_type(name) == normalize_referral_type(submitted)]
        if len(exact) == 1:
            return by_type[exact[0]], {**info, "kind": "exact", "rule_type": exact[0]}
        key = referral_type_key(submitted)
        normalized = [name for name in by_type if key and referral_type_key(name) == key]
        if len(normalized) == 1:
            return by_type[normalized[0]], {**info, "kind": "normalized", "rule_type": normalized[0]}
        aliased = {
            name: alias for name, group in by_type.items() for rule in group for alias in rule.content.aliases
            if key and referral_type_key(alias) == key
        }
        if len(aliased) == 1:
            name, alias = next(iter(aliased.items()))
            return by_type[name], {**info, "kind": "alias", "rule_type": name, "matched_alias": alias}
        candidates = sorted(set(exact) | set(normalized) | set(aliased))
        if len(candidates) > 1:
            return [], {**info, "kind": "ambiguous", "suggestions": candidates}
        words = type_key_words(submitted)
        suggestions = sorted(
            name for name in by_type
            if words and (type_key_words(name) & words or any(type_key_words(a) & words for r in by_type[name] for a in r.content.aliases))
        )
        return [], {**info, "suggestions": suggestions}

    def operational(self, practice_id: str, referral_type: str, owner_scope_id: str | None = None) -> list[PracticeRule]:
        """Exactly the rules triage may act on (confirmed or inferred-active) for an
        unambiguous exact / normalized / alias match of the referral type, else none."""
        return self.resolve_type(practice_id, referral_type, owner_scope_id)[0]

    def referral_types(self, practice_id: str, owner_scope_id: str | None = None) -> list[str]:
        return sorted({rule.referral_type for rule in self.list(practice_id, owner_scope_id=owner_scope_id)})

    def create(
        self,
        practice_id: str,
        physician_id: str,
        update: PracticeRuleInput,
        *,
        actor: str,
        source: str = "physician_authored_structured",
        operational_status: str = "confirmed",
        confidence: float | None = None,
        provenance: dict | None = None,
        supersedes: PracticeRule | None = None,
        source_text: str | None = None,
        event_type: str | None = None,
        content: PracticeRuleContent | None = None,
        owner_scope_id: str | None = None,
        refines: list[dict] | None = None,
        event_metadata: dict | None = None,
    ) -> PracticeRule:
        content = content or content_from_input(update)
        if supersedes is not None:
            content = _keep_requirement_keys(
                content, [rule.content for rule in self.history(practice_id, supersedes.id) if rule.version <= supersedes.version])
        # A new version keeps the "More specific" links whose two statements it still holds.
        if refines is None and supersedes is not None:
            refines = supersedes.refines
        refines = present_refinements(content, refines)
        layer = supersedes.layer if supersedes is not None else update.layer
        layer_owner = (supersedes.owner_scope_id if supersedes is not None else owner_scope_id) if layer == "physician" else None
        if layer == "physician" and not layer_owner:
            raise RuleConflictError("A physician-level statement needs its physician")
        if operational_status in OPERATIONAL:
            self._check_type_collisions(practice_id, update.referral_type, content.aliases, supersedes)
        now = now_iso()
        rule_id = new_id("rule")
        confirmed = operational_status == "confirmed"
        version = (supersedes.version + 1) if supersedes else 1
        with self._connect() as db:
            if supersedes is not None:
                changed = db.execute(
                    "UPDATE physician_referral_preferences SET operational_status = 'superseded', "
                    "status = 'superseded', updated_at = ? WHERE id = ? AND practice_id = ? "
                    "AND scope = 'practice' AND operational_status IN "
                    "('confirmed', 'inferred_active', 'inferred')",
                    (now, supersedes.id, practice_id),
                ).rowcount
                if not changed:
                    raise RuleConflictError("This rule has already been revised or retired")
            db.execute(
                "INSERT INTO physician_referral_preferences (id, workspace_id, physician_id, "
                "case_family, source_text, structured_rules_json, status, source, supersedes_id, "
                "representation_snapshot_id_at_confirmation, created_at, updated_at, confirmed_at, "
                "referral_type, scope, practice_id, confidence, operational_status, "
                "physician_confirmed, provenance_json, publishable, version, layer, owner_scope_id, "
                "created_by, confirmed_by, author_source, refines_json) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'practice', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?)",
                (
                    rule_id, practice_workspace_key(practice_id), physician_id,
                    update.referral_type.strip(), source_text or _source_text(update),
                    content.model_dump_json(),
                    "confirmed" if confirmed else "draft", source,
                    supersedes.id if supersedes else None, now, now, now if confirmed else None,
                    update.referral_type.strip(), practice_id, confidence, operational_status,
                    1 if confirmed else 0,
                    json.dumps({**(provenance or {}), "actor": actor}, sort_keys=True),
                    # Physician-level statements are private to that physician: never publishable.
                    1 if (update.publishable and layer == "practice") else 0, version, layer, layer_owner,
                    actor, actor if confirmed else None,
                    json.dumps(refines, sort_keys=True) if refines else None,
                ),
            )
            self.store.append_event(
                event_type or ("learning_corrected" if supersedes else (
                    "learning_confirmed" if confirmed else "learning_proposed"
                )),
                actor=actor, practice_id=practice_id,
                metadata={
                    "rule_id": rule_id, "version": version, "referral_type": update.referral_type,
                    "supersedes_id": supersedes.id if supersedes else None,
                    "operational_status": operational_status, "layer": layer,
                    **(event_metadata or {}),
                },
                db=db,
            )
        return self.get(practice_id, rule_id)

    def _check_type_collisions(
        self, practice_id: str, referral_type: str, aliases: list[str], supersedes: PracticeRule | None,
    ) -> None:
        """A name (type or alias) may point at only one practice referral type."""
        own = referral_type_key(referral_type)
        for rule in self._operational_rows(practice_id):
            if supersedes is not None and rule.id == supersedes.id:
                continue
            if normalize_referral_type(rule.referral_type) == normalize_referral_type(referral_type):
                continue  # same type, another rule row (allowed today)
            names = {referral_type_key(rule.referral_type), *(referral_type_key(a) for a in rule.content.aliases)}
            if own in names:
                raise RuleConflictError(
                    f"“{referral_type}” is already a name for your “{rule.referral_type}” referrals")
            clash = next((a for a in aliases if referral_type_key(a) in names), None)
            if clash:
                raise RuleConflictError(f"“{clash}” already names your “{rule.referral_type}” referrals")

    def revise(
        self, practice_id: str, rule_id: str, physician_id: str, update: PracticeRuleInput,
        *, actor: str,
    ) -> PracticeRule:
        current = self.get(practice_id, rule_id)
        # Publication is a separate, explicit decision: a content edit keeps it.
        update = update.model_copy(update={"publishable": current.publishable})
        return self.create(
            practice_id, physician_id, update, actor=actor, supersedes=current,
            provenance={"revision_of": current.id, "revision_of_version": current.version},
        )

    def retire(self, practice_id: str, rule_id: str, *, actor: str) -> PracticeRule:
        now = now_iso()
        with self._connect() as db:
            changed = db.execute(
                "UPDATE physician_referral_preferences SET operational_status = 'rejected', "
                "status = 'rejected', updated_at = ? WHERE id = ? AND practice_id = ? "
                "AND scope = 'practice' AND operational_status IN "
                "('confirmed', 'inferred_active', 'inferred')",
                (now, rule_id, practice_id),
            ).rowcount
            if not changed:
                raise RuleConflictError("This rule is not active")
            self.store.append_event(
                "learning_retired", actor=actor, practice_id=practice_id,
                metadata={"rule_id": rule_id}, db=db,
            )
        return self.get(practice_id, rule_id)

    def set_status(
        self, practice_id: str, rule_id: str, operational_status: str, *, actor: str,
        event_type: str, metadata: dict | None = None, from_statuses: tuple[str, ...] = ("inferred", "inferred_active"),
    ) -> PracticeRule:
        """Status-only change (content stays immutable). Confirming in place sets
        physician_confirmed and confirmed_at."""
        now = now_iso()
        confirmed = operational_status == "confirmed"
        legacy = {"confirmed": "confirmed", "superseded": "superseded", "rejected": "rejected"}.get(operational_status, "draft")
        placeholders = ", ".join("?" for _ in from_statuses)
        with self._connect() as db:
            changed = db.execute(
                "UPDATE physician_referral_preferences SET operational_status = ?, status = ?, "
                "physician_confirmed = CASE WHEN ? THEN 1 ELSE physician_confirmed END, "
                "confirmed_at = CASE WHEN ? THEN ? ELSE confirmed_at END, "
                "confirmed_by = CASE WHEN ? THEN ? ELSE confirmed_by END, updated_at = ? "
                f"WHERE id = ? AND practice_id = ? AND scope = 'practice' AND operational_status IN ({placeholders})",
                (operational_status, legacy, confirmed, confirmed, now, confirmed, actor, now, rule_id, practice_id,
                 *from_statuses),
            ).rowcount
            if not changed:
                raise RuleConflictError("This proposal is no longer pending")
            self.store.append_event(
                event_type, actor=actor, practice_id=practice_id,
                metadata={"rule_id": rule_id, "operational_status": operational_status, **(metadata or {})}, db=db,
            )
        return self.get(practice_id, rule_id)

    def set_publishable(self, practice_id: str, rule_id: str, publishable: bool, *, actor: str) -> PracticeRule:
        with self._connect() as db:
            row = self._row(db, practice_id, rule_id)
            if not row:
                raise RuleNotFoundError(rule_id)  # another practice's rule is indistinguishable from none
            if (row.get("layer") or "practice") != "practice":
                raise RuleConflictError("Physician-level statements are private and can’t be published")
            changed = db.execute(
                "UPDATE physician_referral_preferences SET publishable = ?, updated_at = ? WHERE id = ? "
                "AND practice_id = ? AND scope = 'practice' AND operational_status IN ('confirmed', 'inferred_active')",
                (1 if publishable else 0, now_iso(), rule_id, practice_id),
            ).rowcount
            if not changed:
                raise RuleConflictError("Only an active rule can be published")
            self.store.append_event(
                "rule_publication_changed", actor=actor, practice_id=practice_id,
                metadata={"rule_id": rule_id, "publishable": publishable}, db=db,
            )
        return self.get(practice_id, rule_id)

    def proposals(self, practice_id: str, owner_scope_id: str | None = None) -> list[PracticeRule]:
        layer, values = _layer_clause(owner_scope_id)
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM physician_referral_preferences WHERE practice_id = ? AND scope = 'practice' "
                f"AND operational_status = 'inferred' {layer} ORDER BY created_at DESC",
                (practice_id, *values),
            ).fetchall()
        return [_row_to_rule(dict(row)) for row in rows]

    def _all_rows(self, practice_id: str) -> list[PracticeRule]:
        """Every row of this practice in both layers (history lookups only)."""
        with self._connect() as db:
            rows = db.execute(
                "SELECT * FROM physician_referral_preferences WHERE practice_id = ? AND scope = 'practice'",
                (practice_id,),
            ).fetchall()
        return [_row_to_rule(dict(row)) for row in rows]

    def history(self, practice_id: str, rule_id: str) -> list[PracticeRule]:
        """Full lineage: walk supersedes_id backwards and successors forwards."""
        all_rules = {rule.id: rule for rule in self._all_rows(practice_id)}
        if rule_id not in all_rules:
            raise RuleNotFoundError(rule_id)
        lineage = [all_rules[rule_id]]
        while lineage[0].supersedes_id and lineage[0].supersedes_id in all_rules:
            lineage.insert(0, all_rules[lineage[0].supersedes_id])
        successors = {rule.supersedes_id: rule for rule in all_rules.values() if rule.supersedes_id}
        while lineage[-1].id in successors:
            lineage.append(successors[lineage[-1].id])
        return lineage


def rules_snapshot(rules: list[PracticeRule]) -> tuple[str, dict]:
    """A content-addressed snapshot of exactly the rule versions triage used."""
    entries = [
        {
            "rule_id": rule.id,
            "version": rule.version,
            "referral_type": rule.referral_type,
            "operational_status": rule.operational_status,
            "physician_confirmed": rule.physician_confirmed,
            "content": rule.content.model_dump(mode="json"),
            "layer": rule.layer,
        }
        for rule in sorted(rules, key=lambda item: (item.id, item.version))
    ]
    digest = hashlib.sha256(json.dumps(entries, sort_keys=True).encode()).hexdigest()[:16]
    return f"rs_{digest}", {"rules": entries}
