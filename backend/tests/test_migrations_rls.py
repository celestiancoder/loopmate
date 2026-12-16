"""Migration and Row Level Security checks (task 14.6, Requirements 20.5, 20.10).

Each test migrates a fresh, empty scratch database in the Compose Postgres through Alembic only.
The scratch database is dropped afterwards. The Supabase database and backend/.env are never used.
"""
import os
from collections.abc import Iterator
from urllib.parse import urlparse
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.engine.url import make_url

from tests.conftest import BACKEND_DIR, LOCAL_HOSTS, test_database_url

APP_TABLES = {"projects", "decision_records", "ai_request_logs", "ai_response_cache","published_songs", "song_likes", "song_bookmarks",}
EXPECTED_INDEXES = {
    "projects": {"projects_owner_name_uq", "projects_owner_updated_idx"},
    "decision_records": {"decisions_project_idx"},
    "ai_request_logs": {"ai_logs_owner_time_idx"},
    "ai_response_cache": {"ai_cache_expiry_idx"},
    "published_songs": {"published_songs_owner_idx", "published_songs_feed_idx"},
    "song_bookmarks": {"song_bookmarks_user_idx"},
}
# Without a timeout, "localhost" can hang on the IPv6 address before falling back to IPv4.
CONNECT_ARGS = {"connect_timeout": 3}


def _alembic_config() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return cfg


def _run(action: str, revision: str, url: str) -> None:
    """Run an Alembic command against `url` (alembic/env.py reads DATABASE_URL from settings)."""
    from app.config import get_settings

    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    get_settings.cache_clear()
    try:
        getattr(command, action)(_alembic_config(), revision)
    finally:
        if previous is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous
        get_settings.cache_clear()


@pytest.fixture
def scratch_url(db_engine: Engine) -> Iterator[str]:
    """URL of a new empty database, created for this test and dropped afterwards."""
    base = make_url(test_database_url())
    assert urlparse(test_database_url()).hostname in LOCAL_HOSTS
    name = f"scratch_migration_{uuid4().hex[:12]}"
    admin = create_engine(base, isolation_level="AUTOCOMMIT", connect_args=CONNECT_ARGS)
    try:
        with admin.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{name}"'))
    except Exception as exc:
        admin.dispose()
        pytest.skip(f"Cannot create a scratch database ({type(exc).__name__}).")
    try:
        yield base.set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def _app_tables(engine: Engine) -> set[str]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        ).scalars()
        return set(rows) - {"alembic_version"}


def test_upgrade_enables_rls_without_policies_and_creates_indexes(scratch_url):
    engine = create_engine(scratch_url, connect_args=CONNECT_ARGS)
    try:
        assert _app_tables(engine) == set()  # starts empty
        _run("upgrade", "head", scratch_url)
        assert _app_tables(engine) == APP_TABLES

        with engine.connect() as conn:
            rls = dict(
                conn.execute(
                    text(
                        "SELECT c.relname, c.relrowsecurity FROM pg_class c "
                        "JOIN pg_namespace n ON n.oid = c.relnamespace "
                        "WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY(:t)"
                    ),
                    {"t": sorted(APP_TABLES)},
                ).all()
            )
            assert rls == {t: True for t in APP_TABLES}

            policies = conn.execute(
                text("SELECT tablename, policyname FROM pg_policies WHERE tablename = ANY(:t)"),
                {"t": sorted(APP_TABLES)},
            ).all()
            assert policies == []

            index_rows = conn.execute(
                text(
                    "SELECT tablename, indexname, indexdef FROM pg_indexes "
                    "WHERE schemaname = 'public'"
                )
            ).all()
        by_table: dict[str, set[str]] = {}
        defs: dict[str, str] = {}
        for table, index, definition in index_rows:
            by_table.setdefault(table, set()).add(index)
            defs[index] = definition
        for table, expected in EXPECTED_INDEXES.items():
            assert expected <= by_table.get(table, set()), table
        assert "UNIQUE" in defs["projects_owner_name_uq"]
        assert "lower(name)" in defs["projects_owner_name_uq"]
    finally:
        engine.dispose()


def test_downgrade_to_base_then_upgrade_to_head(scratch_url):
    engine = create_engine(scratch_url, connect_args=CONNECT_ARGS)
    try:
        _run("upgrade", "head", scratch_url)
        _run("downgrade", "base", scratch_url)
        assert _app_tables(engine) == set()

        _run("upgrade", "head", scratch_url)
        assert _app_tables(engine) == APP_TABLES
        with engine.connect() as conn:
            enabled = conn.execute(
                text(
                    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE n.nspname = 'public' AND c.relname = ANY(:t) AND c.relrowsecurity"
                ),
                {"t": sorted(APP_TABLES)},
            ).scalar()
        assert enabled == len(APP_TABLES)
    finally:
        engine.dispose()
