"""Task 56.2: publish, republish, unpublish and status (Requirement 26).

Runs against the Compose Postgres through the `user_a` / `user_b` fixtures (MockVerifier, no network).
"""

from __future__ import annotations

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.db.repos.songs import MAX_SONGS_PER_USER, layers_of
from app.schemas.project import ProjectDocument
from tests.test_projects_api import code, create, doc


def url(project_id: str) -> str:
    return f"/api/v1/projects/{project_id}/published"


def publish(user, project_id: str, **body):
    return user.client.put(url(project_id), json={"title": "Night drive", **body})


def guest_client(api_app) -> TestClient:
    """A client whose token says is_anonymous=true."""
    return TestClient(api_app, headers={"Authorization": f"Bearer test:{uuid4()}:anon=true"})


def save(user, project: dict, document: dict) -> dict:
    res = user.client.put(
        f"/api/v1/projects/{project['id']}",
        json={"document": document, "expectedRevision": project["revision"]},
    )
    assert res.status_code == 200, res.text
    return res.json()


# ---- publish and status ----

def test_first_publish_is_201_and_status_shows_it(user_a):
    p = create(user_a)
    assert user_a.client.get(url(p["id"])).status_code == 404  # not published yet

    res = publish(user_a, p["id"], description="A short loop", creditName="Devad")
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["title"] == "Night drive"
    assert body["description"] == "A short loop"
    assert body["creditName"] == "Devad"
    assert body["publishedAt"] == body["updatedAt"]

    status = user_a.client.get(url(p["id"]))
    assert status.status_code == 200 and status.json() == body


def test_response_never_contains_private_fields(user_a):
    """Req 26.9: no owner id, project id, project name, revision or document in the owner's status either."""
    p = create(user_a, name="My secret project name")
    body = publish(user_a, p["id"]).json()
    assert set(body) == {"songId", "title", "description", "creditName", "publishedAt", "updatedAt"}
    flat = str(body)
    assert str(user_a.id) not in flat and p["id"] not in flat and "My secret project name" not in flat


def test_republish_is_200_keeps_the_id_and_replaces_text_and_document(user_a, db_engine):
    p = create(user_a, bpm=100)
    first = publish(user_a, p["id"], creditName="Old credit").json()

    saved = save(user_a, p, doc(bpm=140))
    res = publish(user_a, p["id"], title="New title", description="Updated")
    assert res.status_code == 200, res.text
    again = res.json()
    assert again["songId"] == first["songId"]  # same song, so likes and bookmarks would survive
    assert again["title"] == "New title" and again["creditName"] is None
    assert again["publishedAt"] == first["publishedAt"]
    assert again["updatedAt"] > first["updatedAt"]
    with db_engine.connect() as conn:
        row = conn.execute(
            text("SELECT bpm, document->'settings'->>'bpm' AS doc_bpm FROM published_songs WHERE id = :i"),
            {"i": first["songId"]},
        ).one()
    assert (row.bpm, row.doc_bpm) == (140, "140")
    assert saved["revision"] == p["revision"] + 1


def test_the_published_copy_is_the_stored_document_not_later_edits(user_a, db_engine):
    """Req 26.2 and 26.4: what is public is the stored project at publish time. Saving later changes nothing public."""
    p = create(user_a, bpm=100)
    song = publish(user_a, p["id"]).json()
    save(user_a, p, doc(bpm=180))  # saved, but not republished
    with db_engine.connect() as conn:
        bpm = conn.execute(text("SELECT bpm FROM published_songs WHERE id = :i"), {"i": song["songId"]}).scalar_one()
    assert bpm == 100


def test_the_request_cannot_supply_the_document_or_other_fields(user_a):
    p = create(user_a)
    for extra in ({"document": doc(bpm=200)}, {"bpm": 200}, {"ownerId": str(uuid4())}, {"projectId": str(uuid4())}):
        res = publish(user_a, p["id"], **extra)
        assert res.status_code == 422, extra
        assert code(res) == "validation_error"


def test_text_is_trimmed_and_a_blank_credit_means_no_credit(user_a):
    p = create(user_a)
    body = publish(user_a, p["id"], title="  Spaced  ", description="  hi  ", creditName="   ").json()
    assert (body["title"], body["description"], body["creditName"]) == ("Spaced", "hi", None)


def test_invalid_bodies_are_422(user_a):
    p = create(user_a)
    bad = [
        {"title": ""},
        {"title": "   "},  # only spaces: empty after trimming
        {"title": "x" * 101},
        {"title": "ok", "description": "x" * 281},
        {"title": "ok", "creditName": "x" * 41},
        {"title": 5},
        {},
    ]
    for body in bad:
        res = user_a.client.put(url(p["id"]), json=body)
        assert res.status_code == 422, body
    ok = {"title": "x" * 100, "description": "x" * 280, "creditName": "x" * 40}
    assert user_a.client.put(url(p["id"]), json=ok).status_code == 201


def test_layers_and_settings_are_copied_for_the_feed(user_a, db_engine):
    document = doc(bpm=97)
    document["settings"]["key"] = 9
    document["settings"]["scale"] = "natural_minor"
    document["settings"]["loop"]["bars"] = 2
    document["tracks"][0]["notes"] = [{"id": "n1", "pitch": 40, "startTick": 0, "durationTick": 120, "velocity": 90}]
    document["tracks"].append({
        "id": "d1", "name": "Drums", "type": "drums", "voicePreset": "default",
        "mixer": {"volume": 0.8, "mute": False, "solo": False}, "notes": [],
        "drumPattern": {"stepCount": 16, "steps": {
            "kick": [True] + [False] * 15, "snare": [False] * 16, "closed_hat": [False] * 16, "open_hat": [False] * 16,
        }},
    })
    p = create(user_a)
    p = save(user_a, p, document) | {"id": p["id"]}
    song = publish(user_a, p["id"]).json()
    with db_engine.connect() as conn:
        row = conn.execute(
            text("SELECT bpm, key, scale, loop_bars, layers FROM published_songs WHERE id = :i"), {"i": song["songId"]}
        ).one()
    assert (row.bpm, row.key, row.scale, row.loop_bars, row.layers) == (97, 9, "natural_minor", 2, ["bass", "drums"])


def test_layers_of_counts_only_used_tracks():
    document = ProjectDocument.model_validate(doc())  # one bass track with no notes
    assert layers_of(document) == []


# ---- guests (Req 26.7) ----

def test_a_guest_cannot_publish_but_can_read_status_and_unpublish(api_app):
    guest = guest_client(api_app)
    try:
        res = guest.post("/api/v1/projects", json={"name": "Guest song", "document": doc()})
        assert res.status_code == 201, res.text
        pid = res.json()["id"]
        res = guest.put(url(pid), json={"title": "Nope"})
        assert res.status_code == 403 and code(res) == "account_required"
        assert guest.get(url(pid)).status_code == 404  # nothing was published
        assert guest.delete(url(pid)).status_code == 204
    finally:
        guest.close()


# ---- unpublish (Req 26.5) ----

def test_unpublish_removes_it_and_is_harmless_twice(user_a, db_engine):
    p = create(user_a)
    song = publish(user_a, p["id"]).json()
    assert user_a.client.delete(url(p["id"])).status_code == 204
    assert user_a.client.get(url(p["id"])).status_code == 404
    assert user_a.client.delete(url(p["id"])).status_code == 204  # already gone: still fine
    with db_engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM published_songs WHERE id = :i"), {"i": song["songId"]}).scalar_one() == 0
    # Publishing again afterwards makes a new song.
    again = publish(user_a, p["id"])
    assert again.status_code == 201 and again.json()["songId"] != song["songId"]


def test_deleting_the_project_removes_its_song_likes_and_bookmarks(user_a, db_engine):
    p = create(user_a)
    song = publish(user_a, p["id"]).json()
    with db_engine.begin() as conn:
        conn.execute(text("INSERT INTO song_likes (song_id, user_id) VALUES (:s, :u)"), {"s": song["songId"], "u": uuid4()})
        conn.execute(text("INSERT INTO song_bookmarks (song_id, user_id) VALUES (:s, :u)"), {"s": song["songId"], "u": uuid4()})
    assert user_a.client.delete(f"/api/v1/projects/{p['id']}").status_code == 204
    with db_engine.connect() as conn:
        left = [conn.execute(text(f"SELECT count(*) FROM {t}")).scalar_one() for t in ("published_songs", "song_likes", "song_bookmarks")]
    assert left == [0, 0, 0]


def test_unpublish_also_removes_likes_and_bookmarks(user_a, db_engine):
    p = create(user_a)
    song = publish(user_a, p["id"]).json()
    with db_engine.begin() as conn:
        conn.execute(text("INSERT INTO song_likes (song_id, user_id) VALUES (:s, :u)"), {"s": song["songId"], "u": uuid4()})
    user_a.client.delete(url(p["id"]))
    with db_engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM song_likes")).scalar_one() == 0


# ---- the limit (Req 26.6) ----

def test_at_most_50_songs_but_republishing_one_still_works(user_a, db_engine):
    first = create(user_a, name="Song 0")
    assert publish(user_a, first["id"]).status_code == 201
    # Fill up to the limit directly in the database, which is much faster than 49 API calls.
    with db_engine.begin() as conn:
        for i in range(1, MAX_SONGS_PER_USER):
            pid = uuid4()
            conn.execute(
                text("INSERT INTO projects (id, owner_id, name, document, schema_version) VALUES (:p, :o, :n, '{}'::jsonb, 1)"),
                {"p": pid, "o": user_a.id, "n": f"Song {i}"},
            )
            conn.execute(
                text(
                    "INSERT INTO published_songs (project_id, owner_id, title, document, bpm, key, scale, loop_bars) "
                    "VALUES (:p, :o, 't', '{}'::jsonb, 120, 0, 'major', 4)"
                ),
                {"p": pid, "o": user_a.id},
            )
    one_more = create(user_a, name="One too many")
    res = publish(user_a, one_more["id"])
    assert res.status_code == 409 and code(res) == "publish_limit"
    assert publish(user_a, first["id"], title="Still allowed").status_code == 200  # republish is never blocked


# ---- ownership (Req 26.20, Property 40 by example) ----

def test_another_user_cannot_publish_unpublish_or_read_status(user_a, user_b):
    p = create(user_a)
    song = publish(user_a, p["id"]).json()
    for res in (
        publish(user_b, p["id"], title="Stolen"),
        user_b.client.get(url(p["id"])),
        user_b.client.delete(url(p["id"])),
    ):
        assert res.status_code == 404 and code(res) == "not_found"
    status = user_a.client.get(url(p["id"])).json()
    assert status == song  # unchanged


def test_unknown_project_and_bad_ids(user_a):
    missing = str(uuid4())
    assert code(publish(user_a, missing)) == "not_found"
    assert code(user_a.client.get(url(missing))) == "not_found"
    assert code(user_a.client.delete(url(missing))) == "not_found"
    assert user_a.client.get(url("not-a-uuid")).status_code == 422


def test_without_a_token_every_route_is_401(api_app):
    anon = TestClient(api_app)
    pid = str(uuid4())
    for res in (anon.get(url(pid)), anon.put(url(pid), json={"title": "x"}), anon.delete(url(pid))):
        assert res.status_code == 401 and code(res) == "unauthorized"
