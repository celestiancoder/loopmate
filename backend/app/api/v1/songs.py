"""Publishing routes (Requirement 26, tasks 56.2, 56.3 and 56.4).

Thin on purpose: HTTP status codes and the guest checks live here, all database work and the
ownership rules live in `app.db.repos.songs`. The user id comes only from the verified token.

    [56.2] owner side (only your own projects)
    GET    /projects/{id}/published   200 status, or 404 when not published
    PUT    /projects/{id}/published   201 first publish, 200 republish (same result if repeated)
    DELETE /projects/{id}/published   204, also when it was not published

    [56.3] public side (anyone signed in, guests included; no token is still 401)
    GET    /songs?sort=newest|popular&page&pageSize   200 one page of the feed
    GET    /songs/{songId}                            200 the song page, or 404

    [56.4] marks and copy
    PUT    /songs/{songId}/like        204 (403 for guests)
    DELETE /songs/{songId}/like        204
    PUT    /songs/{songId}/bookmark    204 (guests may bookmark)
    DELETE /songs/{songId}/bookmark    204
    GET    /me/bookmarks               200 my bookmarks, newest bookmark first
    POST   /songs/{songId}/copy        201 a new project of mine with the song's document
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.auth.verifier import AuthUser
from app.db.repos import songs as repo
from app.deps import get_current_user, get_db
from app.errors import AppError
from app.schemas.project import Page, StoredProject
from app.schemas.song import PublishedStatus, PublishRequest, SongDetail, SongSummary

router = APIRouter(tags=["publishing"])

_BY_ALIAS = {"response_model_by_alias": True}


def account_required(action: str) -> AppError:
    return AppError(
        403,
        "account_required",
        f"{action} needs a real account. Use Keep my work to turn your guest account into one.",
    )


# Shared query parameters for the two paginated lists (same limits as the project list).
def _page_params(
    page: int = Query(default=1, ge=1, le=1_000_000),
    page_size: int = Query(default=20, ge=1, le=100, alias="pageSize"),
) -> tuple[int, int]:
    return page, page_size


# ---- [56.2] owner side: status, publish/republish, unpublish ----

@router.get("/projects/{project_id}/published", response_model=PublishedStatus, **_BY_ALIAS)
def get_published(
    project_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PublishedStatus:
    return repo.get_status(db, user.id, project_id)


@router.put("/projects/{project_id}/published", response_model=PublishedStatus, **_BY_ALIAS)
def publish(
    project_id: UUID,
    body: PublishRequest,
    response: Response,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PublishedStatus:
    # Guests can browse and listen, but not publish (Req 26.7). Checked before touching the database.
    if user.is_anonymous:
        raise account_required("Publishing")
    status, created = repo.publish(db, user.id, project_id, body)
    response.status_code = 201 if created else 200
    return status


@router.delete("/projects/{project_id}/published", status_code=204)
def unpublish(
    project_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    # No guest check: unpublishing only ever removes data, so it is always allowed for the owner.
    repo.unpublish(db, user.id, project_id)
    return Response(status_code=204)


# ---- [56.3] public side: feed and song page ----

@router.get("/songs", response_model=Page[SongSummary], **_BY_ALIAS)
def list_songs(
    # An unknown sort value is rejected with 422 because of the Literal type.
    sort: repo.FeedSort = Query(default="newest"),
    paging: tuple[int, int] = Depends(_page_params),
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Page[SongSummary]:
    # user.id is the VIEWER here, used only for likedByMe, bookmarkedByMe and isMine.
    page, page_size = paging
    return repo.list_feed(db, user.id, sort=sort, page=page, page_size=page_size)


@router.get("/songs/{song_id}", response_model=SongDetail, **_BY_ALIAS)
def get_song(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SongDetail:
    return repo.get_song(db, user.id, song_id)


# ---- [56.4] likes: registered users only for PUT (Req 26.7, 26.12) ----

@router.put("/songs/{song_id}/like", status_code=204)
def like(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    # A guest account costs nothing to create, so guest likes would make fake likes easy (design decision).
    if user.is_anonymous:
        raise account_required("Liking")
    repo.set_mark(db, user.id, song_id, "like", on=True)
    return Response(status_code=204)


@router.delete("/songs/{song_id}/like", status_code=204)
def unlike(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    # No guest check: removing a mark never hurts anyone.
    repo.set_mark(db, user.id, song_id, "like", on=False)
    return Response(status_code=204)


# ---- [56.4] bookmarks: anyone signed in, private to the user (Req 26.14) ----

@router.put("/songs/{song_id}/bookmark", status_code=204)
def bookmark(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    repo.set_mark(db, user.id, song_id, "bookmark", on=True)
    return Response(status_code=204)


@router.delete("/songs/{song_id}/bookmark", status_code=204)
def remove_bookmark(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    repo.set_mark(db, user.id, song_id, "bookmark", on=False)
    return Response(status_code=204)


@router.get("/me/bookmarks", response_model=Page[SongSummary], **_BY_ALIAS)
def my_bookmarks(
    paging: tuple[int, int] = Depends(_page_params),
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Page[SongSummary]:
    # Always the caller's own list: there is no user id parameter to ask for someone else's.
    page, page_size = paging
    return repo.list_bookmarks(db, user.id, page=page, page_size=page_size)


# ---- [56.4] copy to my projects (Req 26.15) ----

@router.post("/songs/{song_id}/copy", response_model=StoredProject, status_code=201, **_BY_ALIAS)
def copy_song(
    song_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StoredProject:
    return repo.copy_song(db, user.id, song_id)
