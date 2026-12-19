"""Guest cleanup command (Req 21.21, P1; task 49.3).

    python -m app.cleanup_guests                 # dry run: only reports what would be deleted
    python -m app.cleanup_guests --yes           # delete
    python -m app.cleanup_guests --age-days 60 --yes

Deletes the Projects, Decision_Records and AI_Request_Log rows of every guest (anonymous Supabase user) whose
last activity is older than `ANON_CLEANUP_AGE_DAYS` (default 30). Run it by hand or on a schedule.
Since task 56.4 it also deletes the guest's song likes and bookmarks (Requirement 26). Guests cannot publish,
so they have no published songs of their own.

Who is a guest comes from Supabase's own `auth.users` table (`is_anonymous`), never from our tables. That
matters: a guest who linked an email (task 49.2) keeps the same user id but is no longer anonymous, so their
projects are kept. Our own tables have no "anonymous" column that could go stale.

Last activity is the newest of: a project change, a decision, an AI request, a like, a bookmark. A guest with no
rows in our tables has nothing to delete, so they are not counted.

The Supabase auth user rows themselves are NOT deleted. That needs the Supabase admin API and the service-role
key, which this app deliberately does not use. An empty guest account holds no data.

Safety: a dry run is the default, everything happens in one transaction, and the guest check is repeated inside
the delete statements, so a guest who links an account during the run is never deleted. Prints counts only,
never user ids or project names.
"""

from __future__ import annotations

import argparse
import datetime as dt
import sys
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.config import get_settings

# Owners whose newest activity is older than :cutoff, and who are anonymous in Supabase auth.
_STALE_GUESTS = """
WITH activity AS (
    SELECT owner_id, max(updated_at) AS at FROM projects GROUP BY owner_id
    UNION ALL
    SELECT owner_id, max(created_at) FROM decision_records GROUP BY owner_id
    UNION ALL
    SELECT owner_id, max(created_at) FROM ai_request_logs GROUP BY owner_id
    UNION ALL
    -- [56.4] likes and bookmarks are activity too, keyed by user_id instead of owner_id
    SELECT user_id, max(created_at) FROM song_likes GROUP BY user_id
    UNION ALL
    SELECT user_id, max(created_at) FROM song_bookmarks GROUP BY user_id
),
last_seen AS (
    SELECT owner_id, max(at) AS at FROM activity GROUP BY owner_id
)
SELECT l.owner_id
FROM last_seen l
JOIN auth.users u ON u.id = l.owner_id
WHERE u.is_anonymous IS TRUE AND l.at < :cutoff
"""

# The guest check is repeated in every delete, inside the same transaction.
_STILL_GUEST = "SELECT id FROM auth.users WHERE is_anonymous IS TRUE AND id = ANY(:ids)"
_DELETES = (
    ("decisions", f"DELETE FROM decision_records WHERE owner_id = ANY(:ids) AND owner_id IN ({_STILL_GUEST})"),
    ("ai_logs", f"DELETE FROM ai_request_logs WHERE owner_id = ANY(:ids) AND owner_id IN ({_STILL_GUEST})"),
    # [56.4] the guest's own likes and bookmarks on other people's songs
    ("likes", f"DELETE FROM song_likes WHERE user_id = ANY(:ids) AND user_id IN ({_STILL_GUEST})"),
    ("bookmarks", f"DELETE FROM song_bookmarks WHERE user_id = ANY(:ids) AND user_id IN ({_STILL_GUEST})"),
    ("projects", f"DELETE FROM projects WHERE owner_id = ANY(:ids) AND owner_id IN ({_STILL_GUEST})"),
)


class NoAuthSchema(RuntimeError):
    """The database has no Supabase `auth.users` table, so guests cannot be told apart from real users."""


@dataclass(frozen=True)
class CleanupReport:
    cutoff: dt.datetime
    dry_run: bool
    guests: int
    projects: int
    decisions: int
    ai_logs: int
    likes: int = 0  # [56.4]
    bookmarks: int = 0  # [56.4]

    def lines(self) -> list[str]:
        verb = "Would delete" if self.dry_run else "Deleted"
        return [
            f"Guests inactive since before {self.cutoff:%Y-%m-%d %H:%M} UTC: {self.guests}",
            f"{verb}: {self.projects} project(s), {self.decisions} decision(s), {self.ai_logs} AI request log row(s), "
            f"{self.likes} like(s), {self.bookmarks} bookmark(s).",
            *(["Dry run: nothing was deleted. Run again with --yes to delete."] if self.dry_run else []),
        ]


def _has_auth_users(session: Session) -> bool:
    return session.execute(text("SELECT to_regclass('auth.users') IS NOT NULL")).scalar_one()


def _count(session: Session, table: str, ids: list, column: str = "owner_id") -> int:
    # `table` and `column` are fixed names from this file, never user input.
    return session.execute(text(f"SELECT count(*) FROM {table} WHERE {column} = ANY(:ids)"), {"ids": ids}).scalar_one()


def cleanup_guests(
    session: Session,
    *,
    age_days: int,
    dry_run: bool = True,
    now: Callable[[], dt.datetime] = lambda: dt.datetime.now(dt.UTC),
) -> CleanupReport:
    """Find stale guests and, unless `dry_run`, delete their rows. Commits only when it deletes."""
    if age_days < 1:
        raise ValueError("age_days must be at least 1")
    if not _has_auth_users(session):
        session.rollback()
        raise NoAuthSchema(
            "auth.users was not found. Run this against the Supabase database, where Supabase Auth keeps its users."
        )
    cutoff = now() - dt.timedelta(days=age_days)
    ids = list(session.execute(text(_STALE_GUESTS), {"cutoff": cutoff}).scalars())
    if not ids:
        session.rollback()
        return CleanupReport(cutoff, dry_run, 0, 0, 0, 0)

    if dry_run:
        report = CleanupReport(
            cutoff, True, len(ids),
            projects=_count(session, "projects", ids),
            decisions=_count(session, "decision_records", ids),
            ai_logs=_count(session, "ai_request_logs", ids),
            likes=_count(session, "song_likes", ids, "user_id"),
            bookmarks=_count(session, "song_bookmarks", ids, "user_id"),
        )
        session.rollback()
        return report

    counts: dict[str, int] = {}
    try:
        for name, sql in _DELETES:
            counts[name] = session.execute(text(sql), {"ids": ids}).rowcount or 0
        session.commit()
    except Exception:
        session.rollback()
        raise
    return CleanupReport(
        cutoff, False, len(ids), counts["projects"], counts["decisions"], counts["ai_logs"],
        likes=counts["likes"], bookmarks=counts["bookmarks"],
    )


def main(argv: list[str] | None = None, *, engine: Engine | None = None, out=sys.stdout, err=sys.stderr) -> int:
    settings = get_settings()
    parser = argparse.ArgumentParser(prog="python -m app.cleanup_guests", description=__doc__.split("\n")[0])
    parser.add_argument(
        "--age-days", type=int, default=settings.anon_cleanup_age_days,
        help=f"delete guests inactive for longer than this (default ANON_CLEANUP_AGE_DAYS={settings.anon_cleanup_age_days})",
    )
    parser.add_argument("--yes", action="store_true", help="really delete (without it the command only reports)")
    args = parser.parse_args(argv)
    if args.age_days < 1:
        print("error: --age-days must be at least 1", file=err)
        return 2

    own_engine = engine is None
    if engine is None:
        from app.db.engine import create_app_engine

        engine = create_app_engine(settings)
    try:
        with Session(engine) as session:
            report = cleanup_guests(session, age_days=args.age_days, dry_run=not args.yes)
    except NoAuthSchema as exc:
        print(f"error: {exc}", file=err)
        return 2
    finally:
        if own_engine:
            engine.dispose()
    for line in report.lines():
        print(line, file=out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
