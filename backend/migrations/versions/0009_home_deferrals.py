"""Home, boards 44-45: "Later" on Home, kept on the server (pilot_home_deferrals).

One row per item a reader set aside for the rest of the practice's day; Undo records `restored_at`
once. Additive. The app role may read, insert and record a restore, never delete. See docs/PILOT_FOUNDATION.md.

Revision ID: 0009_home_deferrals
Revises: 0008_demo_practices
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0009_home_deferrals"
down_revision = "0008_demo_practices"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0009_home_deferrals.sql")).read_text(encoding="utf-8"))
    op.execute("GRANT SELECT, INSERT, UPDATE ON pilot_home_deferrals TO lamina_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lamina_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS pilot_home_deferrals")
