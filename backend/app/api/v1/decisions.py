"""Decision routes (Req 11.1, 11.2, 11.3, 11.8, 11.9, 20.2, 20.15).

The owner id comes only from the verified token. The server computes `features` from the
pattern using the project's loop length, and stores the features only.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.ai.features import extract_features
from app.auth.verifier import AuthUser
from app.db.repos import decisions as repo
from app.db.repos import projects as projects_repo
from app.deps import get_current_user, get_db
from app.schemas.decision import DecisionCreate, DecisionModify, DecisionRecordOut

router = APIRouter(tags=["decisions"])

_BY_ALIAS = {"response_model_by_alias": True}


@router.post(
    "/projects/{project_id}/decisions",
    response_model=DecisionRecordOut,
    status_code=201,
    **_BY_ALIAS,
)
def create_decision(
    project_id: UUID,
    body: DecisionCreate,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DecisionRecordOut:
    project = projects_repo.get_project(db, user.id, project_id)  # 404 for another user's project
    features = extract_features(body.pattern, project.document.settings.loop.bars, body.layer)
    return repo.create_decision(
        db,
        user.id,
        project_id,
        decision_id=body.id,
        suggestion_id=body.suggestion_id,
        layer=body.layer,
        outcome=body.outcome,
        provider=body.provider,
        features=features,
        cited_decision_ids=body.cited_decision_ids,
        created_at=body.created_at,
    )


@router.patch(
    "/projects/{project_id}/decisions/{decision_id}",
    response_model=DecisionRecordOut,
    **_BY_ALIAS,
)
def modify_decision(
    project_id: UUID,
    decision_id: UUID,
    body: DecisionModify,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DecisionRecordOut:
    """Marks an accepted decision as modified after the user edited its notes (Req 11.2, P1)."""
    return repo.mark_modified(db, user.id, project_id, decision_id, body.edit_summary)


@router.get(
    "/projects/{project_id}/decisions",
    response_model=list[DecisionRecordOut],
    **_BY_ALIAS,
)
def list_decisions(
    project_id: UUID,
    limit: int = Query(default=repo.MAX_LIST_LIMIT, ge=1, le=repo.MAX_LIST_LIMIT),
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DecisionRecordOut]:
    return repo.list_decisions(db, user.id, project_id, limit)


@router.delete("/projects/{project_id}/decisions", status_code=204)
def clear_decisions(
    project_id: UUID,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    repo.clear_decisions(db, user.id, project_id)
    return Response(status_code=204)
