"""Referral follow-ups: scheduling hand-offs (pilot_visit_requests).

The physician asks staff to book an accepted referral's visit; staff record one outcome (confirmed with
the final time, or sent back with a note). Additive. The app role may read, insert and record the outcome,
never delete. See docs/PILOT_FOUNDATION.md.

Revision ID: 0010_visit_requests
Revises: 0009_home_deferrals
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0010_visit_requests"
down_revision = "0009_home_deferrals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0010_visit_requests.sql")).read_text(encoding="utf-8"))
    op.execute("GRANT SELECT, INSERT, UPDATE ON pilot_visit_requests TO lamina_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lamina_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS pilot_visit_requests")
