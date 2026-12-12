import os
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, create_engine, event, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from .config import ROOT
from .schemas import Configuration


class Base(DeclarativeBase):
    pass


class Profile(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(UTC))


class UserPreferences(Base):
    __tablename__ = "user_preferences"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class SavedLocation(Base):
    __tablename__ = "saved_locations"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    label: Mapped[str] = mapped_column(String(50), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class RecentJourney(Base):
    __tablename__ = "recent_journeys"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    journey_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, default=lambda: datetime.now(UTC))
    data: Mapped[dict] = mapped_column(JSON)


class Commute(Base):
    __tablename__ = "commutes"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class SearchEvent(Base):
    __tablename__ = "journey_searches"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, default=lambda: datetime.now(UTC))
    success: Mapped[bool] = mapped_column(Boolean)
    result_count: Mapped[int] = mapped_column(Integer)
    pickup: Mapped[str | None] = mapped_column(String(160))
    destination: Mapped[str | None] = mapped_column(String(160))
    warnings: Mapped[list] = mapped_column(JSON)


class Selection(Base):
    __tablename__ = "journey_selections"
    search_id: Mapped[str] = mapped_column(ForeignKey("journey_searches.id", ondelete="CASCADE"), primary_key=True)
    journey_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    modes: Mapped[list] = mapped_column(JSON)


class ConfigurationRecord(Base):
    __tablename__ = "configuration"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class Audit(Base):
    __tablename__ = "configuration_audit_logs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, default=lambda: datetime.now(UTC))
    actor: Mapped[str] = mapped_column(String(64))
    previous: Mapped[dict] = mapped_column(JSON)
    current: Mapped[dict] = mapped_column(JSON)


DEFAULT_URL = f"sqlite:///{ROOT / 'backend' / 'movekochi.db'}"
DATABASE_URL = os.getenv("DATABASE_URL") or DEFAULT_URL
if DATABASE_URL.startswith(("postgres://", "postgresql://")):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL.split("://", 1)[1]
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def sqlite_foreign_keys(dbapi_connection, _record):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")


def insert_row(model):
    constructor = pg_insert if engine.dialect.name == "postgresql" else sqlite_insert
    return constructor(model)


def initialize():
    if DATABASE_URL == DEFAULT_URL:
        Base.metadata.create_all(engine)


@contextmanager
def transaction():
    with Session(engine) as db, db.begin():
        yield db


def get_config(defaults):
    with transaction() as db:
        row = db.get(ConfigurationRecord, 1)
        return Configuration.model_validate(row.data) if row else defaults


def save_config(config, defaults, actor):
    # Upsert a singleton without racing the audit snapshot on a new database.
    with transaction() as db:
        db.execute(insert_row(ConfigurationRecord).values(id=1, data=defaults.model_dump())
                   .on_conflict_do_nothing(index_elements=["id"]))
        row = db.get(ConfigurationRecord, 1, with_for_update=True)
        current = config.model_dump()
        db.add(Audit(actor=actor, previous=row.data, current=current))
        row.data = current


def ensure_profile(db, user_id):
    db.execute(insert_row(Profile).values(id=user_id).on_conflict_do_nothing(index_elements=["id"]))


def metrics():
    since = datetime.now(UTC) - timedelta(days=30)
    with transaction() as db:
        recent = SearchEvent.created_at >= since
        total = db.scalar(select(func.count()).select_from(SearchEvent).where(recent))
        succeeded = db.scalar(select(func.count()).select_from(SearchEvent).where(recent, SearchEvent.success))
        def popular(field):
            count = func.count()
            return [{"name":name,"count":num} for name,num in db.execute(
                select(field,count).where(recent,field.is_not(None)).group_by(field).order_by(count.desc()).limit(8))]
        modes = {}
        for row in db.scalars(select(Selection).join(SearchEvent).where(recent)):
            for mode in row.modes:
                modes[mode] = modes.get(mode,0) + 1
        audits = [{"actor":a.actor,"at":a.created_at} for a in db.scalars(select(Audit).order_by(Audit.id.desc()).limit(10))]
        errors = [{"at":r.created_at,"warnings":r.warnings} for r in db.scalars(
            select(SearchEvent).where(recent).order_by(SearchEvent.created_at.desc()).limit(50)) if r.warnings][:10]
        return {"total_searches":total,"success_rate":round(100*succeeded/total,1) if total else None,
                "popular_pickups":popular(SearchEvent.pickup),"popular_destinations":popular(SearchEvent.destination),
                "selected_modes":modes,"audits":audits,"recent_issues":errors}
