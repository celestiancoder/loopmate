"""Published songs repository (Requirement 26, tasks 56.2, 56.3 and 56.4).

Map of this file (each block below starts with a "# ---- [task] ..." comment):

    56.2  owner side      publish, republish, unpublish, status
    56.3  public side     feed and song page
    56.4  marks and copy  like, bookmark, my bookmarks, copy to my projects

Rules for the OWNER side (56.2), same as every other repository:

* Every function takes `owner_id` and filters by it. A project that is missing or owned by someone
  else is the same 404 `not_found`, so a caller cannot even learn that another user's project exists.
* Functions commit their own transaction on success and roll back on error.
* The published document is read from the STORED project, never taken from the request (Req 26.2).
  So only a saved, already validated document can become public, and edits the owner has not saved
  (or not republished) stay private (Req 26.4).

Rules for the PUBLIC side (56.3 and 56.4). This is the one place where a user reads rows they do not
own: every signed-in user may read the feed and any song (Req 26.8).

* Read functions take `viewer_id` instead of `owner_id`. It is used only to answer "did I like /
  bookmark / publish this?", never to filter, and the owner id itself is never returned (Req 26.9).
* Like and bookmark rows are keyed by the caller's verified id (`user_id`), so nobody can like or
  bookmark as someone else, and a user's bookmarks are only ever listed for that same user (Req 26.20).
"""

from __future__ import annotations

import uuid
from typing import Any, Literal

from sqlalchemy import Row, Select, delete, exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.db.models import Project, PublishedSong, SongBookmark, SongLike
from app.db.repos import projects as projects_repo
from app.db.repos.projects import not_found
from app.errors import AppError
from app.schemas.migrations import migrate_document
from app.schemas.project import Page, ProjectDocument, StoredProject
from app.schemas.song import DEFAULT_CREDIT, PublishedStatus, PublishRequest, SongDetail, SongSummary

FeedSort = Literal["newest", "popular"]

MAX_SONGS_PER_USER = 50  # Req 26.6


# ---- shared errors ----

def publish_limit() -> AppError:
    return AppError(
        409,
        "publish_limit",
        f"You can publish at most {MAX_SONGS_PER_USER} songs. Unpublish one to publish another.",
    )


def song_not_found() -> AppError:
    """Same code as a missing project (`not_found`), with a message that names the right thing."""
    return AppError(404, "not_found", "Song not found.")


# ---- [56.2] helpers: which layers a song uses, and the owner's status view ----

def layers_of(document: ProjectDocument) -> list[str]:
    """The layers a song actually uses, for the feed: drums with an active step, other types with a note.

    Sorted so the same song always gives the same list.
    """
    used: set[str] = set()
    for track in document.tracks:
        if track.type == "drums":
            if track.drum_pattern and any(any(lane) for lane in track.drum_pattern.steps.values()):
                used.add("drums")
        elif track.notes:
            used.add(track.type)
    return sorted(used)


def _to_status(row: Row[Any]) -> PublishedStatus:
    return PublishedStatus(
        song_id=row.id,
        title=row.title,
        description=row.description,
        credit_name=row.credit_name,
        published_at=row.published_at,
        updated_at=row.updated_at,
    )


_STATUS_COLUMNS = (
    PublishedSong.id,
    PublishedSong.title,
    PublishedSong.description,
    PublishedSong.credit_name,
    PublishedSong.published_at,
    PublishedSong.updated_at,
)


# ---- [56.2] GET /projects/{id}/published: is my project published? ----

def get_status(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> PublishedStatus:
    """The owner's published song for this project. 404 when not published or not the owner's project."""
    row = session.execute(
        select(*_STATUS_COLUMNS).where(
            PublishedSong.project_id == project_id,
            PublishedSong.owner_id == owner_id,
        )
    ).first()
    session.rollback()  # end the read-only transaction
    if row is None:
        raise not_found()
    return _to_status(row)


# ---- [56.2] PUT /projects/{id}/published: publish or republish ----

def publish(
    session: Session, owner_id: uuid.UUID, project_id: uuid.UUID, request: PublishRequest
) -> tuple[PublishedStatus, bool]:
    """Publish the stored project, or publish it again (replace the copy).

    Returns the status and True when the song was published for the first time (HTTP 201), False when an
    existing song was updated (HTTP 200). Likes, bookmarks and the song id survive a republish (Req 26.3).
    """
    # Step 1: read the stored project through the owner filter. Row lock (FOR UPDATE) so a save cannot
    # change the document between reading it and copying it.
    project = session.execute(
        select(Project.document).where(Project.id == project_id, Project.owner_id == owner_id).with_for_update()
    ).first()
    if project is None:
        session.rollback()
        raise not_found()
    try:
        # Validate the stored document exactly like loading a project does (500 document_invalid if broken).
        document = migrate_document(project.document)
    except AppError:
        session.rollback()
        raise

    # Step 2: the 50-song limit counts only OTHER projects, so republishing an existing song always works.
    # The owner's existing songs are locked, so two publish requests at the same moment cannot both
    # squeeze past the limit.
    already = session.execute(
        select(PublishedSong.project_id).where(PublishedSong.owner_id == owner_id).with_for_update()
    ).scalars().all()
    is_new = project_id not in already
    if is_new and len(already) >= MAX_SONGS_PER_USER:
        session.rollback()
        raise publish_limit()

    # Step 3: insert, or update the existing row for this project ("upsert" on the unique project_id).
    values = {
        "project_id": project_id,
        "owner_id": owner_id,
        "title": request.title,
        "description": request.description,
        "credit_name": request.credit_name,
        "document": document.model_dump(by_alias=True, mode="json"),
        "bpm": document.settings.bpm,
        "key": document.settings.key,
        "scale": document.settings.scale,
        "loop_bars": document.settings.loop.bars,
        "layers": layers_of(document),
    }
    stmt = insert(PublishedSong).values(**values)
    stmt = stmt.on_conflict_do_update(
        index_elements=[PublishedSong.project_id],
        # Everything except the id, project, owner and the first publish time is replaced.
        set_={key: stmt.excluded[key] for key in values if key not in ("project_id", "owner_id")}
        | {"updated_at": func.clock_timestamp()},
    ).returning(*_STATUS_COLUMNS)
    row = session.execute(stmt).one()
    status = _to_status(row)
    session.commit()
    return status, is_new


# ---- [56.2] DELETE /projects/{id}/published: unpublish ----

def unpublish(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> None:
    """Remove the published song. Its likes and bookmarks go with it (ON DELETE CASCADE, Req 26.5).

    Doing nothing is also success: unpublishing a project that is not published is not an error, so
    pressing the button twice is harmless. Another user's project is still 404.
    """
    owns = session.execute(
        select(Project.id).where(Project.id == project_id, Project.owner_id == owner_id)
    ).first()
    if owns is None:
        session.rollback()
        raise not_found()
    session.execute(
        delete(PublishedSong).where(PublishedSong.project_id == project_id, PublishedSong.owner_id == owner_id)
    )
    session.commit()


# ---- [56.3] the one query behind every song card (feed, song page, bookmarks) ----

def _summary_select(viewer_id: uuid.UUID, *extra: Any) -> Select[Any]:
    """One SELECT that returns everything a feed card needs, for the given viewer.

    * Like count: a grouped count of `song_likes` joined with LEFT JOIN, so songs with no likes get 0
      instead of disappearing. Counting the stored rows means the number is always exact (Req 26.13).
    * liked_by_me / bookmarked_by_me: EXISTS checks, true when the viewer has a row in that table.
    * is_mine: compared inside the database, so only true/false comes back, never the owner id.
    """
    like_counts = (
        select(SongLike.song_id, func.count().label("n")).group_by(SongLike.song_id).subquery()
    )
    like_count = func.coalesce(like_counts.c.n, 0).label("like_count")
    # Aliases ("my_like", "my_bookmark") give the EXISTS checks their own copy of the table. Without them,
    # the bookmarks list, which also JOINs song_bookmarks, would make SQLAlchemy tie the check to that
    # outer join ("auto-correlation") and the check would have no table of its own left.
    my_like = aliased(SongLike)
    my_bookmark = aliased(SongBookmark)
    liked_by_me = exists().where(my_like.song_id == PublishedSong.id, my_like.user_id == viewer_id)
    bookmarked_by_me = exists().where(
        my_bookmark.song_id == PublishedSong.id, my_bookmark.user_id == viewer_id
    )
    return select(
        PublishedSong.id,
        PublishedSong.title,
        PublishedSong.credit_name,
        PublishedSong.bpm,
        PublishedSong.key,
        PublishedSong.scale,
        PublishedSong.loop_bars,
        PublishedSong.layers,
        like_count,
        liked_by_me.label("liked_by_me"),
        bookmarked_by_me.label("bookmarked_by_me"),
        (PublishedSong.owner_id == viewer_id).label("is_mine"),
        PublishedSong.published_at,
        PublishedSong.updated_at,
        *extra,
    ).outerjoin(like_counts, like_counts.c.song_id == PublishedSong.id)


def _summary_fields(row: Row[Any]) -> dict[str, Any]:
    """Turn a row from `_summary_select` into SongSummary fields. No credit becomes the default name."""
    return {
        "id": row.id,
        "title": row.title,
        "credit_name": row.credit_name or DEFAULT_CREDIT,
        "bpm": row.bpm,
        "key": row.key,
        "scale": row.scale,
        "loop_bars": row.loop_bars,
        "layers": row.layers,
        "like_count": row.like_count,
        "liked_by_me": row.liked_by_me,
        "bookmarked_by_me": row.bookmarked_by_me,
        "is_mine": row.is_mine,
        "published_at": row.published_at,
        "updated_at": row.updated_at,
    }


def _page(session: Session, query: Select[Any], total: int, page: int, page_size: int) -> Page[SongSummary]:
    """Run one page of a card query and wrap it like the project list (items, total, page, pageSize)."""
    rows = session.execute(query.limit(page_size).offset((page - 1) * page_size)).all()
    session.rollback()  # end the read-only transaction
    return Page[SongSummary](
        items=[SongSummary(**_summary_fields(r)) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


# ---- [56.3] GET /songs: the public feed ----

def list_feed(
    session: Session,
    viewer_id: uuid.UUID,
    *,
    sort: FeedSort = "newest",
    page: int = 1,
    page_size: int = 20,
) -> Page[SongSummary]:
    """The public feed, one page at a time (Req 26.10).

    The order always ends with `id`, so two songs with the same time or the same like count still have
    a fixed order. Without that, Postgres may return ties in any order, and a song could show up on two
    pages or on none.
    """
    query = _summary_select(viewer_id)
    if sort == "popular":
        # Ordering by the labelled column works because it is part of the SELECT.
        query = query.order_by(
            query.selected_columns.like_count.desc(),
            PublishedSong.published_at.desc(),
            PublishedSong.id.desc(),
        )
    else:
        query = query.order_by(PublishedSong.published_at.desc(), PublishedSong.id.desc())

    total = session.execute(select(func.count()).select_from(PublishedSong)).scalar_one()
    return _page(session, query, total, page, page_size)


# ---- [56.3] GET /songs/{id}: the song page ----

def get_song(session: Session, viewer_id: uuid.UUID, song_id: uuid.UUID) -> SongDetail:
    """One published song with its description and document. 404 when it does not exist (or was unpublished)."""
    row = session.execute(
        _summary_select(viewer_id, PublishedSong.description, PublishedSong.document).where(
            PublishedSong.id == song_id
        )
    ).first()
    session.rollback()
    if row is None:
        raise song_not_found()
    return SongDetail(
        **_summary_fields(row),
        description=row.description,
        # Same reading path as opening a project, so an older stored document is upgraded first.
        document=migrate_document(row.document),
    )


# ---- [56.4] PUT and DELETE /songs/{id}/like and /songs/{id}/bookmark ----

Mark = Literal["like", "bookmark"]
_MARK_TABLE = {"like": SongLike, "bookmark": SongBookmark}


def set_mark(session: Session, user_id: uuid.UUID, song_id: uuid.UUID, mark: Mark, on: bool) -> None:
    """Add (on=True) or remove (on=False) the caller's like or bookmark. Both are idempotent (Req 26.12, 26.14).

    * Adding twice: `INSERT ... ON CONFLICT DO NOTHING` on the primary key (song_id, user_id). The second
      insert does nothing, so there is never more than one like per user and song, even when two requests
      arrive at the same moment. The database guarantees it, not a check in Python.
    * Removing something that is not there: the DELETE matches no row, which is still success.
    * A song that does not exist is 404, for both. If the song is unpublished between the check and the
      insert, the foreign key rejects the insert, and that is reported as 404 too.
    """
    table = _MARK_TABLE[mark]
    song = session.execute(select(PublishedSong.id).where(PublishedSong.id == song_id)).first()
    if song is None:
        session.rollback()
        raise song_not_found()
    try:
        if on:
            session.execute(
                insert(table).values(song_id=song_id, user_id=user_id).on_conflict_do_nothing(
                    index_elements=[table.song_id, table.user_id]
                )
            )
        else:
            session.execute(delete(table).where(table.song_id == song_id, table.user_id == user_id))
        session.commit()
    except IntegrityError:
        session.rollback()
        raise song_not_found() from None


# ---- [56.4] GET /me/bookmarks: the caller's own bookmarks, newest bookmark first ----

def list_bookmarks(
    session: Session, user_id: uuid.UUID, *, page: int = 1, page_size: int = 20
) -> Page[SongSummary]:
    """Only the caller's bookmarks: the JOIN keeps just the rows with `user_id = caller` (Req 26.14, 26.20)."""
    query = (
        _summary_select(user_id)
        .join(SongBookmark, (SongBookmark.song_id == PublishedSong.id) & (SongBookmark.user_id == user_id))
        .order_by(SongBookmark.created_at.desc(), PublishedSong.id.desc())
    )
    total = session.execute(
        select(func.count()).select_from(SongBookmark).where(SongBookmark.user_id == user_id)
    ).scalar_one()
    return _page(session, query, total, page, page_size)


# ---- [56.4] POST /songs/{id}/copy: copy a published song into my projects ----

def copy_song(session: Session, user_id: uuid.UUID, song_id: uuid.UUID) -> StoredProject:
    """Create a new project owned by the CALLER with the published document (Req 26.15).

    The name is the song title plus " (copy)", " (copy 2)", ... whichever is free in the caller's projects,
    the same rule as Duplicate. The original song and its owner's project are not touched.
    """
    row = session.execute(
        select(PublishedSong.title, PublishedSong.document).where(PublishedSong.id == song_id)
    ).first()
    session.rollback()
    if row is None:
        raise song_not_found()
    document = migrate_document(row.document)
    return projects_repo.create_copy(session, user_id, row.title, document)
