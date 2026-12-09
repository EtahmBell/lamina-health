"""Demo v2: the per-visitor demo practices of the hosted synthetic deployment (demo_practices).

Additive; read and written only by backend/demo_practice under LAMINA_PROFILE=demo. See docs/DEMO_V2.md.

Revision ID: 0008_demo_practices
Revises: 0007_trusted_browsers
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0008_demo_practices"
down_revision = "0007_trusted_browsers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute((Path(__file__).with_name("0008_demo_practices.sql")).read_text(encoding="utf-8"))
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON demo_practices TO lamina_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS demo_practices")
