import pytest

from app import storage
from sqlalchemy import create_engine


@pytest.fixture
def database(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    storage.Base.metadata.create_all(engine)
    monkeypatch.setattr(storage, "engine", engine)
    yield engine
    engine.dispose()
