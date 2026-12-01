"""Rule statements can name the broader statement they narrow ("More specific").

A nullable `refines_json` on each rule version (physician_referral_preferences): a list of
{"statement": {"field", "text"}, "refines": {"field", "text"}} pairs within that version. NULL for
every existing row (the Rules page shows those statements flat). Immutable per version, like the
rule's content: changing it creates a new version.

Revision ID: 0006_rule_refines
Revises: 0005_practice_time_zone
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0006_rule_refines"
down_revision = "0005_practice_time_zone"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0006_rule_refines.sql")).read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS referral_preferences_refines_immutable ON physician_referral_preferences")
    op.execute("ALTER TABLE physician_referral_preferences DROP COLUMN IF EXISTS refines_json")
