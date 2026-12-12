"""Create the initial journey analytics, preferences and configuration tables."""
from alembic import op
import sqlalchemy as sa

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("users",sa.Column("id",sa.String(64),primary_key=True),
                    sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
    op.create_table("user_preferences",sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id",ondelete="CASCADE"),primary_key=True),
                    sa.Column("data",sa.JSON,nullable=False))
    op.create_table("saved_locations",sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id",ondelete="CASCADE"),primary_key=True),
                    sa.Column("label",sa.String(50),primary_key=True),sa.Column("data",sa.JSON,nullable=False))
    op.create_table("recent_journeys",sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id",ondelete="CASCADE"),primary_key=True),
                    sa.Column("journey_id",sa.String(36),primary_key=True),sa.Column("data",sa.JSON,nullable=False),
                    sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
    op.create_index("ix_recent_journeys_created_at","recent_journeys",["created_at"])
    op.create_table("journey_searches",sa.Column("id",sa.String(36),primary_key=True),
                    sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),
                    sa.Column("success",sa.Boolean,nullable=False),sa.Column("result_count",sa.Integer,nullable=False),
                    sa.Column("pickup",sa.String(160)),sa.Column("destination",sa.String(160)),sa.Column("warnings",sa.JSON,nullable=False))
    op.create_index("ix_journey_searches_created_at","journey_searches",["created_at"])
    op.create_table("journey_selections",sa.Column("search_id",sa.String(36),
                    sa.ForeignKey("journey_searches.id",ondelete="CASCADE"),primary_key=True),
                    sa.Column("journey_id",sa.String(36),primary_key=True),sa.Column("modes",sa.JSON,nullable=False))
    op.create_table("configuration",sa.Column("id",sa.Integer,primary_key=True),sa.Column("data",sa.JSON,nullable=False))
    op.create_table("configuration_audit_logs",sa.Column("id",sa.Integer,primary_key=True),
                    sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),sa.Column("actor",sa.String(64),nullable=False),
                    sa.Column("previous",sa.JSON,nullable=False),sa.Column("current",sa.JSON,nullable=False))
    op.create_index("ix_configuration_audit_logs_created_at","configuration_audit_logs",["created_at"])


def downgrade():
    for name in ("configuration_audit_logs","configuration","journey_selections","journey_searches",
                 "recent_journeys","saved_locations","user_preferences","users"):
        op.drop_table(name)
