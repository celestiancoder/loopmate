"""Project repository (Req 12.5 to 12.7, 20.12, 20.15, 20.16).

Every function takes `owner_id` and filters by it. A project that is missing or owned by someone
else is the same 404 `not_found`. Writes are optimistic: they only apply when the stored
`revision` equals the caller's expected revision.

Functions commit their own transaction on success and roll back on error.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

from sqlalchemy import Row, delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import Project
from app.errors import AppError
from app.schemas.migrations import migrate_document
from app.schemas.project import (
    Page,
    ProjectDocument,
    ProjectSummary,
    StoredProject,
)

NAME_INDEX = "projects_owner_name_uq"
MAX_NAME_LENGTH = 100
_DUPLICATE_RETRIES = 3
# `revision` is a Postgres integer. Binding a value outside this range makes Postgres raise
# "integer out of range" (a 500), so such a value is treated as a plain mismatch instead.
_INT4_MIN, _INT4_MAX = -(2**31), 2**31 - 1


def not_found() -> AppError:
    return AppError(404, "not_found", "Project not found.")


def revision_conflict() -> AppError:
    return AppError(
        409, "revision_conflict", "The project was changed elsewhere. Reload it or save a copy."
    )


def name_conflict() -> AppError:
    return AppError(409, "name_conflict", "You already have a project with this name.")


def _is_name_conflict(exc: IntegrityError) -> bool:
    diag = getattr(exc.orig, "diag", None)
    return getattr(diag, "constraint_name", None) == NAME_INDEX


def _doc_json(document: ProjectDocument) -> dict[str, Any]:
    return document.model_dump(by_alias=True, mode="json")


def _to_stored(row: Row[Any] | Project) -> StoredProject:
    return StoredProject(
        id=row.id,
        name=row.name,
        revision=row.revision,
        created_at=row.created_at,
        updated_at=row.updated_at,
        document=migrate_document(row.document),
    )


def _exists(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> bool:
    stmt = select(Project.id).where(Project.id == project_id, Project.owner_id == owner_id)
    return session.execute(stmt).first() is not None


def _fail_optimistic(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> AppError:
    """After a zero-row optimistic write: 404 if the project is not this owner's, else 409."""
    session.rollback()
    return revision_conflict() if _exists(session, owner_id, project_id) else not_found()


def _check_revision_fits(
    session: Session, owner_id: uuid.UUID, project_id: uuid.UUID, expected_revision: int
) -> None:
    """A revision the column cannot hold never matches: fail as 404 or 409 without writing."""
    if not _INT4_MIN <= expected_revision <= _INT4_MAX:
        raise _fail_optimistic(session, owner_id, project_id)


def list_projects(
    session: Session, owner_id: uuid.UUID, *, page: int = 1, page_size: int = 20
) -> Page[ProjectSummary]:
    total = session.execute(
        select(func.count()).select_from(Project).where(Project.owner_id == owner_id)
    ).scalar_one()
    rows = session.execute(
        select(Project.id, Project.name, Project.revision, Project.updated_at)
        .where(Project.owner_id == owner_id)
        .order_by(Project.updated_at.desc(), Project.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    ).all()
    session.rollback()  # end the read-only transaction
    return Page[ProjectSummary](
        items=[
            ProjectSummary(id=r.id, name=r.name, revision=r.revision, updated_at=r.updated_at)
            for r in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


def create_project(
    session: Session, owner_id: uuid.UUID, name: str, document: ProjectDocument
) -> StoredProject:
    stmt = (
        insert(Project)
        .values(
            owner_id=owner_id,
            name=name,
            document=_doc_json(document),
            schema_version=document.schema_version,
            revision=1,
        )
        .returning(Project)
    )
    try:
        row = session.execute(stmt).scalar_one()
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        if _is_name_conflict(exc):
            raise name_conflict() from None
        raise
    return _to_stored(row)


def get_project(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> StoredProject:
    # Plain columns, not the ORM object: rollback expires ORM objects, and reading an expired one
    # reloads it, which fails with a 500 if the project was deleted in between.
    row = session.execute(
        select(
            Project.id,
            Project.name,
            Project.revision,
            Project.created_at,
            Project.updated_at,
            Project.document,
        ).where(Project.id == project_id, Project.owner_id == owner_id)
    ).first()
    session.rollback()  # end the read-only transaction
    if row is None:
        raise not_found()
    return _to_stored(row)


def update_project(
    session: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    document: ProjectDocument,
    expected_revision: int,
) -> StoredProject:
    _check_revision_fits(session, owner_id, project_id, expected_revision)
    stmt = (
        update(Project)
        .where(
            Project.id == project_id,
            Project.owner_id == owner_id,
            Project.revision == expected_revision,
        )
        .values(
            document=_doc_json(document),
            schema_version=document.schema_version,
            revision=Project.revision + 1,
            updated_at=func.clock_timestamp(),
        )
        .returning(Project)
    )
    row = session.execute(stmt).scalar_one_or_none()
    if row is None:
        raise _fail_optimistic(session, owner_id, project_id)
    session.commit()
    return _to_stored(row)


def rename_project(
    session: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    name: str,
    expected_revision: int,
) -> StoredProject:
    _check_revision_fits(session, owner_id, project_id, expected_revision)
    stmt = (
        update(Project)
        .where(
            Project.id == project_id,
            Project.owner_id == owner_id,
            Project.revision == expected_revision,
        )
        .values(
            name=name,
            revision=Project.revision + 1,
            updated_at=func.clock_timestamp(),
        )
        .returning(Project)
    )
    try:
        row = session.execute(stmt).scalar_one_or_none()
        if row is None:
            raise _fail_optimistic(session, owner_id, project_id)
        # Before commit: a stored document that fails validation (500 document_invalid) must not
        # be renamed while the caller is told the request failed (Req 12.12).
        stored = _to_stored(row)
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        if _is_name_conflict(exc):
            # The row matched owner and revision, so this is a real name clash.
            raise name_conflict() from None
        raise
    except AppError:
        session.rollback()
        raise
    return stored


def delete_project(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> None:
    deleted = session.execute(
        delete(Project)
        .where(Project.id == project_id, Project.owner_id == owner_id)
        .returning(Project.id)
    ).first()
    if deleted is None:
        session.rollback()
        raise not_found()
    session.commit()


def copy_name(
    base: str, taken_lower: set[str], lower: Callable[[str], str] = str.lower
) -> str:
    """First free name among "base (copy)", "base (copy 2)", ... (case-insensitive, <= 100 chars).

    `lower` must fold case the same way `taken_lower` was folded.
    """
    n = 1
    while True:
        suffix = " (copy)" if n == 1 else f" (copy {n})"
        candidate = base[: MAX_NAME_LENGTH - len(suffix)] + suffix
        if lower(candidate) not in taken_lower:
            return candidate
        n += 1


def duplicate_project(
    session: Session, owner_id: uuid.UUID, project_id: uuid.UUID
) -> StoredProject:
    source = get_project(session, owner_id, project_id)
    return create_copy(session, owner_id, source.name, source.document)


def create_copy(
    session: Session, owner_id: uuid.UUID, base_name: str, document: ProjectDocument
) -> StoredProject:
    """Create a project for `owner_id` named "<base_name> (copy)", "(copy 2)", ... whichever is free.

    Used by duplicate and by "Copy to my projects" on a published song (task 56.4).
    """

    def db_lower(name: str) -> str:
        # Python's str.lower() differs from Postgres lower() for some letters (e.g. "İ"), and the
        # unique index uses Postgres lower(), so candidates are folded by the database too.
        return session.execute(select(func.lower(name))).scalar_one()

    for _ in range(_DUPLICATE_RETRIES):
        names = session.execute(
            select(func.lower(Project.name)).where(Project.owner_id == owner_id)
        ).scalars()
        name = copy_name(base_name, set(names), db_lower)
        session.rollback()
        try:
            return create_project(session, owner_id, name, document)
        except AppError as exc:
            if exc.code != "name_conflict":
                raise  # lost a race for the name: pick again
    raise name_conflict()
