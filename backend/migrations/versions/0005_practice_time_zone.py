"""The practice's time zone, and an index for Home's per-type event reads.

Dates the product shows (Home, Patients, Activity, the assistant) are in the practice's time zone,
so "today" and "yesterday" mean the practice's day, not UTC's. Existing practices get
America/Los_Angeles (an admin can change it; audited). The index serves the per-type event reads
Home makes on every load (`practice_id, event_type, id`).

Revision ID: 0005_practice_time_zone
Revises: 0004_practice_colleagues
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0005_practice_time_zone"
down_revision = "0004_practice_colleagues"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0005_practice_time_zone.sql")).read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS pilot_events_practice_type")
    op.execute("ALTER TABLE practices DROP COLUMN IF EXISTS time_zone")
