"""Task 14.3: /me, get_current_user, get_db and 503 db_unavailable (Req 20.19, 21.9, 21.16)."""

from uuid import uuid4

import pytest
from fastapi import APIRouter, Depends
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.auth.mock import MockVerifier
from app.auth.supabase_hs256 import SupabaseHS256Verifier
from app.auth.supabase_jwks import SupabaseJwksVerifier
from app.config import Settings
from app.deps import get_db, get_token_verifier
from app.main import create_app


def make_client(settings: Settings | None = None, verifier: MockVerifier | None = None) -> TestClient:
    app = create_app(settings or Settings())
    if verifier is not None:
        app.dependency_overrides[get_token_verifier] = lambda: verifier
    return TestClient(app, raise_server_exceptions=False)


def test_me_returns_user_id_and_flag_from_token_sub():
    uid = uuid4()
    c = make_client(verifier=MockVerifier())
    res = c.get("/api/v1/me", headers={"Authorization": f"Bearer test:{uid}"})
    assert res.status_code == 200
    assert res.json() == {"userId": str(uid), "isAnonymous": False}


def test_me_reports_anonymous_user():
    uid = uuid4()
    c = make_client(verifier=MockVerifier())
    res = c.get("/api/v1/me", headers={"Authorization": f"Bearer test:{uid}:anon=true"})
    assert res.json() == {"userId": str(uid), "isAnonymous": True}


def test_me_ignores_user_id_in_query_and_headers():
    uid, other = uuid4(), uuid4()
    c = make_client(verifier=MockVerifier())
    res = c.get(
        f"/api/v1/me?userId={other}",
        headers={"Authorization": f"Bearer test:{uid}", "X-User-Id": str(other)},
    )
    assert res.json()["userId"] == str(uid)


def test_me_without_authorization_header_is_401_envelope():
    res = make_client(verifier=MockVerifier()).get("/api/v1/me")
    assert res.status_code == 401
    err = res.json()["error"]
    assert err["code"] == "unauthorized"
    assert err["requestId"] == res.headers["x-request-id"]


@pytest.mark.parametrize(
    "header",
    ["", "Bearer", "Bearer ", f"Basic test:{uuid4()}", f"test:{uuid4()}", f"Bearer  test:{uuid4()}", "Bearer a b"],
)
def test_me_with_malformed_header_is_401(header):
    res = make_client(verifier=MockVerifier()).get("/api/v1/me", headers={"Authorization": header})
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"


def test_me_with_rejected_token_is_401():
    res = make_client(verifier=MockVerifier()).get("/api/v1/me", headers={"Authorization": "Bearer garbage"})
    assert res.status_code == 401


def test_verifier_is_chosen_by_jwt_verify_mode():
    jwks = make_client(Settings(supabase_url="https://x.supabase.co", supabase_jwks_url="https://x.test/jwks"))
    jwks.get("/api/v1/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert isinstance(jwks.app.state.token_verifier, SupabaseJwksVerifier)

    hs = make_client(
        Settings(jwt_verify_mode="hs256", supabase_url="https://x.supabase.co", supabase_jwt_secret="s" * 32)
    )
    hs.get("/api/v1/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert isinstance(hs.app.state.token_verifier, SupabaseHS256Verifier)


def test_missing_verifier_config_is_503_auth_unavailable():
    c = make_client(Settings(jwt_verify_mode="hs256"))
    res = c.get("/api/v1/me", headers={"Authorization": "Bearer x"})
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "auth_unavailable"


def test_no_endpoint_issues_tokens_or_guest_sessions():
    paths = set(make_client().app.openapi()["paths"])
    assert paths == {
        "/api/v1/health",
        "/api/v1/me",
        "/api/v1/projects",
        "/api/v1/projects/{project_id}",
        "/api/v1/projects/{project_id}/duplicate",
        "/api/v1/projects/{project_id}/decisions",
        "/api/v1/projects/{project_id}/decisions/{decision_id}",  # PATCH: mark as modified (task 46.1)
        "/api/v1/projects/{project_id}/published",  # GET, PUT, DELETE: publishing (task 56.2)
        "/api/v1/songs",  # GET: public feed (task 56.3)
        "/api/v1/songs/{song_id}",  # GET: song page (task 56.3)
        "/api/v1/songs/{song_id}/like",  # PUT, DELETE (task 56.4)
        "/api/v1/songs/{song_id}/bookmark",  # PUT, DELETE (task 56.4)
        "/api/v1/songs/{song_id}/copy",  # POST: copy to my projects (task 56.4)
        "/api/v1/me/bookmarks",  # GET: my bookmarks (task 56.4)
        "/api/v1/projects/{project_id}/ai/recommend",
        "/api/v1/projects/{project_id}/ai/refine",
        "/api/v1/projects/{project_id}/ai/feedback",
    }
    assert not any("token" in p or "guest" in p or "session" in p for p in paths)


def _db_route(app) -> None:
    r = APIRouter()

    @r.get("/dbping")
    def dbping(db: Session = Depends(get_db)) -> dict:
        db.execute(text("SELECT 1"))
        return {"ok": True}

    app.include_router(r, prefix="/api/v1")


def test_get_db_without_database_url_is_503_db_unavailable():
    c = make_client(Settings(database_url=None))
    _db_route(c.app)
    res = c.get("/api/v1/dbping")
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "db_unavailable"


def test_operational_error_is_503_db_unavailable():
    c = make_client()
    r = APIRouter()

    @r.get("/down")
    def down() -> None:
        raise OperationalError("SELECT 1", {}, Exception("password=secret host unreachable"))

    c.app.include_router(r, prefix="/api/v1")
    res = c.get("/api/v1/down")
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "db_unavailable"
    assert "secret" not in res.text
