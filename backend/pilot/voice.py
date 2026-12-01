"""Who a sentence is addressed to.

A physician reads about their own agent and rules in the second person ("your rule"); staff read
the same facts about the physician ("Dr. Avery Testwell's rule"). Text is chosen per role from
structured values -- never produced by rewriting a stored second-person sentence.
"""

from __future__ import annotations

from dataclasses import dataclass

from .practice import PracticeContext


@dataclass(frozen=True)
class Voice:
    physician: bool
    doctor: str  # the physician's display name, or "the physician" when unknown

    @classmethod
    def for_context(cls, context: PracticeContext, physician_name: str | None) -> Voice:
        return cls(physician=context.role == "physician", doctor=physician_name or "the physician")

    @property
    def whose(self) -> str:
        """"your" / "Dr. X’s"."""
        return "your" if self.physician else f"{self.doctor}’s"

    @property
    def whose_cap(self) -> str:
        """Sentence-initial form of `whose`: "Your" / "Dr. X’s"."""
        return "Your" if self.physician else f"{self.doctor}’s"

    @property
    def subject(self) -> str:
        """"You" / "Dr. X" (sentence subject)."""
        return "You" if self.physician else self.doctor

    def verb(self, second: str, third: str) -> str:
        """The verb agreeing with `subject`: verb("see", "sees")."""
        return second if self.physician else third

    @property
    def object(self) -> str:
        """"you" / "Dr. X" (sentence object)."""
        return "you" if self.physician else self.doctor


PHYSICIAN = Voice(physician=True, doctor="the physician")


def short_doctor(name: str | None) -> str | None:
    """ "Dr. Avery Testwell" -> "Dr. Testwell" (title + family name). Test markers ("(E2E)", "Synthetic")
    and credentials are never the family name; a name without "Dr." is left as it is."""
    import re

    if not name:
        return name
    words = re.sub(r"\([^)]*\)", " ", name).split()
    family = next((word for word in reversed(words) if re.fullmatch(r"[A-Za-z][A-Za-z'’-]+", word)
                   and not re.fullmatch(r"(?i)md|do|np|pa|phd|dr\.?|e2e|synthetic", word)), None)
    if not family or len(words) < 2 or not re.fullmatch(r"(?i)dr\.?", words[0]):
        return name
    return f"Dr. {family}"


def short_after_first(texts: list[str], full: str | None) -> list[str]:
    """The full name at its first mention across `texts`, the short one after (ux-agent, staff)."""
    short = short_doctor(full)
    if not full or not short or short == full:
        return texts
    seen = False
    out = []
    for text in texts:
        parts = text.split(full)
        rebuilt = parts[0]
        for part in parts[1:]:
            rebuilt += (short if seen else full) + part
            seen = True
        out.append(rebuilt)
    return out
