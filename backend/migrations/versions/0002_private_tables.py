"""Keep backend tables private in Supabase deployments."""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

APP_TABLES = (
    "users", "user_preferences", "saved_locations", "recent_journeys",
    "journey_searches", "journey_selections", "configuration", "configuration_audit_logs",
)


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in APP_TABLES:
        op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')


def downgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in APP_TABLES:
        op.execute(f'ALTER TABLE "{table}" DISABLE ROW LEVEL SECURITY')
