"""Two-step sign-in polish: "Trust this computer for 12 hours" (pilot_trusted_browsers).

One row per trusted browser: the PUBLIC half of a non-extractable P-256 key the browser holds, the
12-hour window and, once, how the trust ended. The key and the window can't change (trigger); the app
role may not delete rows, so every grant stays in the record. See docs/PILOT_ACCOUNTS.md.

Revision ID: 0007_trusted_browsers
Revises: 0006_rule_refines
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0007_trusted_browsers"
down_revision = "0006_rule_refines"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0007_trusted_browsers.sql")).read_text(encoding="utf-8"))
    op.execute("GRANT SELECT, INSERT, UPDATE ON pilot_trusted_browsers TO lamina_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lamina_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS pilot_trusted_browsers")
