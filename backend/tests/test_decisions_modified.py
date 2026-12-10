"""Task 46.1: PATCH /projects/{id}/decisions/{did} marks an accepted decision as modified (Req 11.2, P1).

Owner and project filtered like every decision route (Property 23). Compose Postgres through the fixtures.
"""

from uuid import uuid4

from tests.test_decisions_api import body, url
from tests.test_projects_api import create

SUMMARY = {"notesAdded": 2, "notesRemoved": 1, "avgPitchShift": -1.5}


def patch_url(pid: str, did: str) -> str:
    return f"{url(pid)}/{did}"


def post(user, pid: str, **over) -> dict:
    res = user.client.post(url(pid), json=body(**over))
    assert res.status_code == 201, res.text
    return res.json()


def test_accepted_becomes_modified_with_its_summary(user_a):
    p = create(user_a)
    d = post(user_a, p["id"])
    res = user_a.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": SUMMARY})
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["outcome"] == "modified"
    assert out["editSummary"] == SUMMARY
    # Everything else is unchanged.
    for key in ("id", "projectId", "suggestionId", "layer", "provider", "features", "citedDecisionIds", "createdAt"):
        assert out[key] == d[key]
    listed = user_a.client.get(url(p["id"])).json()
    assert listed[0]["outcome"] == "modified" and listed[0]["editSummary"] == SUMMARY


def test_patching_again_replaces_the_summary(user_a):
    p = create(user_a)
    d = post(user_a, p["id"])
    user_a.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": SUMMARY})
    newer = {"notesAdded": 5, "notesRemoved": 0, "avgPitchShift": 0.0}
    res = user_a.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": newer})
    assert res.status_code == 200 and res.json()["editSummary"] == newer


def test_only_accepted_decisions_can_become_modified(user_a):
    p = create(user_a)
    for outcome in ("rejected", "refined"):
        d = post(user_a, p["id"], outcome=outcome)
        res = user_a.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": SUMMARY})
        assert res.status_code == 409 and res.json()["error"]["code"] == "conflict"
        stored = {r["id"]: r for r in user_a.client.get(url(p["id"])).json()}
        assert stored[d["id"]]["outcome"] == outcome and stored[d["id"]]["editSummary"] is None


def test_unknown_decision_and_wrong_project_are_404(user_a):
    p1, p2 = create(user_a, "One"), create(user_a, "Two")
    d = post(user_a, p1["id"])
    for res in (
        user_a.client.patch(patch_url(p1["id"], str(uuid4())), json={"editSummary": SUMMARY}),
        user_a.client.patch(patch_url(p2["id"], d["id"]), json={"editSummary": SUMMARY}),  # right id, other project
        user_a.client.patch(patch_url(str(uuid4()), d["id"]), json={"editSummary": SUMMARY}),
    ):
        assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    assert user_a.client.get(url(p1["id"])).json()[0]["outcome"] == "accepted"


def test_another_users_decision_is_404_and_unchanged(user_a, user_b):
    """Property 23: user B cannot modify user A's decision, even with the right ids."""
    p = create(user_a)
    d = post(user_a, p["id"])
    res = user_b.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": SUMMARY})
    assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    own = user_a.client.get(url(p["id"])).json()[0]
    assert own["outcome"] == "accepted" and own["editSummary"] is None


def test_invalid_bodies_are_422(user_a):
    p = create(user_a)
    d = post(user_a, p["id"])
    bad = [
        {},
        {"editSummary": None},
        {"editSummary": {"notesAdded": -1, "notesRemoved": 0, "avgPitchShift": 0}},
        {"editSummary": {"notesAdded": 0, "notesRemoved": 0, "avgPitchShift": 500}},
        {"editSummary": {"notesAdded": 1.5, "notesRemoved": 0, "avgPitchShift": 0}},
        {"editSummary": {"notesAdded": 0, "notesRemoved": 0}},
        {"editSummary": SUMMARY, "outcome": "accepted"},  # unknown field
    ]
    for b in bad:
        res = user_a.client.patch(patch_url(p["id"], d["id"]), json=b)
        assert res.status_code == 422, b
    assert user_a.client.patch(patch_url(p["id"], "not-a-uuid"), json={"editSummary": SUMMARY}).status_code == 422


def test_unauthenticated_is_401(api_app):
    from fastapi.testclient import TestClient

    anon = TestClient(api_app)
    res = anon.patch(patch_url(str(uuid4()), str(uuid4())), json={"editSummary": SUMMARY})
    assert res.status_code == 401


def test_modified_counts_as_liked_and_never_blocks(user_a):
    """A modified decision is never a rejection, so it can never block a feature (Req 11.6)."""
    from app.ai.memory import summarize
    from app.db.repos import decisions as repo  # noqa: F401  (imported for clarity of what is exercised)
    from app.schemas.decision import DecisionRecordOut

    p = create(user_a)
    for _ in range(3):
        d = post(user_a, p["id"])
        user_a.client.patch(patch_url(p["id"], d["id"]), json={"editSummary": SUMMARY})
    records = [DecisionRecordOut.model_validate(r) for r in user_a.client.get(url(p["id"])).json()]
    s = summarize(records)
    assert s.counts_by_layer == {"bass": {"modified": 3}}
    assert s.blocked_features == {}
