"""Decision repository (Req 11.1, 11.3, 11.8, 11.9, 20.15).

Every function takes `owner_id` and filters by it. A project that is missing or owned by someone
else is the same 404 `not_found`. Only features are stored, never the raw pattern.

Duplicate ids: creating a decision whose `id` already exists returns 409 `conflict` (design.md
API table). This holds whoever owns the existing row, so the response never reveals more than
"this id is taken". Clients generate fresh UUIDs, so a retry of a lost response is the only
realistic duplicate and the client can treat 409 as "already saved".

Functions commit their own transaction on success and roll back on error.
"""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Any

from sqlalchemy import Row, delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import DecisionRecord, Project
from app.errors import AppError
from app.schemas.ai import Layer, PatternFeatures
from app.schemas.decision import DecisionRecordOut, EditSummary

MAX_LIST_LIMIT = 500


def not_found() -> AppError:
    return AppError(404, "not_found", "Project not found.")


def id_conflict() -> AppError:
    return AppError(409, "conflict", "A decision with this id already exists.")


def _to_out(row: Row[Any] | DecisionRecord) -> DecisionRecordOut:
    return DecisionRecordOut(
        id=row.id,
        project_id=row.project_id,
        suggestion_id=row.suggestion_id,
        layer=row.layer,
        outcome=row.outcome,
        provider=row.provider,
        features=PatternFeatures.model_validate(row.features),
        cited_decision_ids=[uuid.UUID(str(i)) for i in row.cited_decision_ids],
        edit_summary=EditSummary.model_validate(row.edit_summary) if row.edit_summary else None,
        created_at=row.created_at,
    )


def _require_project(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> None:
    found = session.execute(
        select(Project.id).where(Project.id == project_id, Project.owner_id == owner_id)
    ).first()
    if found is None:
        session.rollback()
        raise not_found()


def create_decision(
    session: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    *,
    decision_id: uuid.UUID,
    suggestion_id: str,
    layer: Layer,
    outcome: str,
    provider: str,
    features: PatternFeatures,
    cited_decision_ids: list[uuid.UUID],
    created_at: dt.datetime,
) -> DecisionRecordOut:
    _require_project(session, owner_id, project_id)
    row = DecisionRecord(
        id=decision_id,
        project_id=project_id,
        owner_id=owner_id,
        suggestion_id=suggestion_id,
        layer=layer,
        outcome=outcome,
        provider=provider,
        features=features.model_dump(by_alias=True, mode="json"),
        cited_decision_ids=[str(i) for i in cited_decision_ids],
        edit_summary=None,
        created_at=created_at,
    )
    session.add(row)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise id_conflict() from None
    return _to_out(row)


def not_found_decision() -> AppError:
    return AppError(404, "not_found", "Decision not found.")


def not_accepted() -> AppError:
    return AppError(409, "conflict", "Only an accepted decision can be marked as modified.")


def mark_modified(
    session: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    decision_id: uuid.UUID,
    summary: EditSummary,
) -> DecisionRecordOut:
    """Turn an accepted decision into 'modified' and store what changed (Req 11.2, P1).

    Owner and project filtered, so another user's decision is the same 404 as a missing one. A decision
    that is already 'modified' just gets its summary replaced (the user kept editing). Rejected and
    refined decisions cannot become modified: 409.
    """
    _require_project(session, owner_id, project_id)
    row = session.execute(
        select(DecisionRecord)
        .where(
            DecisionRecord.id == decision_id,
            DecisionRecord.owner_id == owner_id,
            DecisionRecord.project_id == project_id,
        )
        .with_for_update()
    ).scalar_one_or_none()
    if row is None:
        session.rollback()
        raise not_found_decision()
    if row.outcome not in ("accepted", "modified"):
        session.rollback()
        raise not_accepted()
    row.outcome = "modified"
    row.edit_summary = summary.model_dump(by_alias=True, mode="json")
    session.commit()
    return _to_out(row)


def list_decisions(
    session: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    limit: int = MAX_LIST_LIMIT,
) -> list[DecisionRecordOut]:
    """Newest first (then by id for a stable order)."""
    _require_project(session, owner_id, project_id)
    rows = session.execute(
        select(DecisionRecord)
        .where(DecisionRecord.owner_id == owner_id, DecisionRecord.project_id == project_id)
        .order_by(DecisionRecord.created_at.desc(), DecisionRecord.id)
        .limit(max(1, min(limit, MAX_LIST_LIMIT)))
    ).scalars().all()
    out = [_to_out(r) for r in rows]
    session.rollback()  # end the read-only transaction
    return out


def list_owner_decisions(
    session: Session,
    owner_id: uuid.UUID,
    *,
    exclude_project_id: uuid.UUID,
    since: dt.datetime,
    limit: int = MAX_LIST_LIMIT * 2,
) -> list[DecisionRecordOut]:
    """The owner's decisions in all their OTHER projects since `since`, newest first (Taste_Profile, Req 11.11).

    Filtered by `owner_id` only, so it can never reach another user's records. Capped at `limit` rows.
    """
    rows = session.execute(
        select(DecisionRecord)
        .where(
            DecisionRecord.owner_id == owner_id,
            DecisionRecord.project_id != exclude_project_id,
            DecisionRecord.created_at >= since,
        )
        .order_by(DecisionRecord.created_at.desc(), DecisionRecord.id)
        .limit(max(1, limit))
    ).scalars().all()
    out = [_to_out(r) for r in rows]
    session.rollback()  # end the read-only transaction
    return out


def clear_decisions(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> int:
    """Delete every decision of the project. Returns how many were deleted."""
    _require_project(session, owner_id, project_id)
    deleted = session.execute(
        delete(DecisionRecord)
        .where(DecisionRecord.owner_id == owner_id, DecisionRecord.project_id == project_id)
        .returning(DecisionRecord.id)
    ).all()
    session.commit()
    return len(deleted)
