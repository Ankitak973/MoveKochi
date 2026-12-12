"""Store saved routes and commute schedules under their account owner."""
from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("commutes",
                    sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id",ondelete="CASCADE"),primary_key=True),
                    sa.Column("id",sa.String(36),primary_key=True),
                    sa.Column("data",sa.JSON,nullable=False))
    if op.get_bind().dialect.name=="postgresql":
        op.execute("ALTER TABLE commutes ENABLE ROW LEVEL SECURITY")


def downgrade():
    op.drop_table("commutes")
