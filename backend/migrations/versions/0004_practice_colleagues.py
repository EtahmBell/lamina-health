"""The practice's colleague directory (run 5, Network).

A colleague is a physician the practice added by NPI from the national registry (NPPES) -- a
recorded relationship with who added them and when, never a Lamina connection on their behalf.
Removal is a soft delete (`removed_at`, `removed_by`) with a pilot event.

Revision ID: 0004_practice_colleagues
Revises: 0003_intake_pipeline
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0004_practice_colleagues"
down_revision = "0003_intake_pipeline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0004_practice_colleagues.sql")).read_text(encoding="utf-8"))
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON practice_colleagues TO lamina_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lamina_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS practice_colleagues")
