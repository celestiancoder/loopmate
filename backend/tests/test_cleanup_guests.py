"""Task 49.3: guest cleanup command (Req 21.21, P1).

The Compose Postgres has no Supabase `auth` schema, so a fixture creates a minimal `auth.users` table
(id, is_anonymous) for each test and drops it afterwards. The command's real SQL runs against it.
"""

from __future__ import annotations

import datetime as dt
import io
import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.cleanup_guests import NoAuthSchema, cleanup_guests, main

NOW = dt.datetime(2026, 12, 10, 12, 0, tzinfo=dt.UTC)
OLD = NOW - dt.timedelta(days=45)
RECENT = NOW - dt.timedelta(days=3)


@pytest.fixture
def auth_users(clean_db):
    """A minimal stand-in for Supabase's auth.users, created only for this test."""
    with clean_db.begin() as conn:
        existed = conn.execute(text("SELECT to_regclass('auth.users') IS NOT NULL")).scalar_one()
        assert not existed, "the test database unexpectedly has an auth.users table"
        conn.execute(text("CREATE SCHEMA auth"))
        conn.execute(text("CREATE TABLE auth.users (id uuid PRIMARY KEY, is_anonymous boolean NOT NULL)"))
    yield clean_db
    with clean_db.begin() as conn:
        conn.execute(text("DROP SCHEMA auth CASCADE"))


def add_user(engine, *, anonymous: bool) -> uuid.UUID:
    uid = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO auth.users (id, is_anonymous) VALUES (:i, :a)"), {"i": uid, "a": anonymous})
    return uid


def add_activity(engine, owner: uuid.UUID, at: dt.datetime, *, decisions: int = 1, logs: int = 1) -> uuid.UUID:
    pid = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO projects (id, owner_id, name, document, schema_version, created_at, updated_at) "
                "VALUES (:p, :o, :n, '{}'::jsonb, 1, :t, :t)"
            ),
            {"p": pid, "o": owner, "n": f"song {pid}", "t": at},
        )
        for _ in range(decisions):
            conn.execute(
                text(
                    "INSERT INTO decision_records (id, project_id, owner_id, suggestion_id, layer, outcome, provider, "
                    "features, created_at) VALUES (:i, :p, :o, 's', 'bass', 'accepted', 'rule_based', '{}'::jsonb, :t)"
                ),
                {"i": uuid.uuid4(), "p": pid, "o": owner, "t": at},
            )
        for _ in range(logs):
            conn.execute(
                text("INSERT INTO ai_request_logs (owner_id, project_id, kind, outcome, created_at) VALUES (:o, :p, 'recommend', 'ok', :t)"),
                {"o": owner, "p": pid, "t": at},
            )
    return pid


def rows(engine, owner: uuid.UUID) -> tuple[int, int, int]:
    with engine.connect() as conn:
        return tuple(
            conn.execute(text(f"SELECT count(*) FROM {t} WHERE owner_id = :o"), {"o": owner}).scalar_one()
            for t in ("projects", "decision_records", "ai_request_logs")
        )


def run(engine, *, dry_run: bool, age_days: int = 30):
    with Session(engine) as s:
        return cleanup_guests(s, age_days=age_days, dry_run=dry_run, now=lambda: NOW)


def test_deletes_only_inactive_guests(auth_users):
    e = auth_users
    stale = add_user(e, anonymous=True)
    add_activity(e, stale, OLD, decisions=2, logs=3)
    active_guest = add_user(e, anonymous=True)
    add_activity(e, active_guest, RECENT)
    old_real_user = add_user(e, anonymous=False)
    add_activity(e, old_real_user, OLD)

    report = run(e, dry_run=False)
    assert (report.guests, report.projects, report.decisions, report.ai_logs) == (1, 1, 2, 3)
    assert rows(e, stale) == (0, 0, 0)
    assert rows(e, active_guest) == (1, 1, 1)
    assert rows(e, old_real_user) == (1, 1, 1)  # a real (or linked) account is never deleted


def test_dry_run_is_the_default_and_changes_nothing(auth_users):
    e = auth_users
    stale = add_user(e, anonymous=True)
    add_activity(e, stale, OLD, decisions=2, logs=1)
    report = run(e, dry_run=True)
    assert report.dry_run and (report.guests, report.projects, report.decisions, report.ai_logs) == (1, 1, 2, 1)
    assert rows(e, stale) == (1, 2, 1)
    assert "nothing was deleted" in " ".join(report.lines())


def test_any_recent_activity_keeps_a_guest(auth_users):
    """An old project but a recent AI request or decision means the guest is still active."""
    e = auth_users
    by_log = add_user(e, anonymous=True)
    pid = add_activity(e, by_log, OLD, logs=0)
    with e.begin() as conn:
        conn.execute(
            text("INSERT INTO ai_request_logs (owner_id, project_id, kind, outcome, created_at) VALUES (:o, :p, 'recommend', 'ok', :t)"),
            {"o": by_log, "p": pid, "t": RECENT},
        )
    report = run(e, dry_run=False)
    assert report.guests == 0 and rows(e, by_log) == (1, 1, 1)


def test_a_guest_who_linked_an_account_is_kept(auth_users):
    """Linking keeps the user id and flips is_anonymous to false in Supabase, so the data stays (task 49.2)."""
    e = auth_users
    guest = add_user(e, anonymous=True)
    add_activity(e, guest, OLD)
    with e.begin() as conn:
        conn.execute(text("UPDATE auth.users SET is_anonymous = false WHERE id = :i"), {"i": guest})
    assert run(e, dry_run=False).guests == 0
    assert rows(e, guest) == (1, 1, 1)


def test_the_age_setting_is_respected(auth_users):
    e = auth_users
    guest = add_user(e, anonymous=True)
    add_activity(e, guest, OLD)  # 45 days ago
    assert run(e, dry_run=True, age_days=60).guests == 0
    assert run(e, dry_run=True, age_days=30).guests == 1
    with pytest.raises(ValueError):
        run(e, dry_run=True, age_days=0)


def test_nothing_to_do(auth_users):
    report = run(auth_users, dry_run=False)
    assert (report.guests, report.projects, report.decisions, report.ai_logs) == (0, 0, 0, 0)


def test_without_supabase_auth_it_refuses_instead_of_guessing(clean_db):
    with Session(clean_db) as s, pytest.raises(NoAuthSchema):
        cleanup_guests(s, age_days=30, dry_run=False)


def test_command_line_reports_counts_only(auth_users, monkeypatch):
    e = auth_users
    stale = add_user(e, anonymous=True)
    add_activity(e, stale, dt.datetime.now(dt.UTC) - dt.timedelta(days=90))
    out, err = io.StringIO(), io.StringIO()
    assert main([], engine=e, out=out, err=err) == 0  # dry run
    assert "Would delete: 1 project(s)" in out.getvalue() and str(stale) not in out.getvalue()
    assert rows(e, stale) == (1, 1, 1)
    out = io.StringIO()
    assert main(["--yes"], engine=e, out=out, err=err) == 0
    assert "Deleted: 1 project(s)" in out.getvalue()
    assert rows(e, stale) == (0, 0, 0)
    assert main(["--age-days", "0"], engine=e, out=out, err=err) == 2


def test_command_line_without_auth_schema_exits_2(clean_db):
    err = io.StringIO()
    assert main([], engine=clean_db, out=io.StringIO(), err=err) == 2
    assert "auth.users was not found" in err.getvalue()
