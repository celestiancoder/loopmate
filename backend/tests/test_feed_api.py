"""Task 56.3: the public feed and the song page (Requirement 26.8 to 26.11).

Likes and bookmarks are inserted straight into the database here, because their endpoints come in
task 56.4. Runs against the Compose Postgres with MockVerifier (no network).
"""

from __future__ import annotations

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.schemas.song import DEFAULT_CREDIT
from tests.test_projects_api import code, create
from tests.test_publish_api import guest_client, publish

FEED = "/api/v1/songs"


def song_url(song_id: str) -> str:
    return f"{FEED}/{song_id}"


def publish_new(user, title: str, **body) -> str:
    """Create a project, publish it and return the song id."""
    p = create(user, name=f"Project {title} {uuid4()}")
    res = publish(user, p["id"], title=title, **body)
    assert res.status_code == 201, res.text
    return res.json()["songId"]


def set_published_at(db_engine, song_id: str, iso: str) -> None:
    with db_engine.begin() as conn:
        conn.execute(text("UPDATE published_songs SET published_at = :t WHERE id = :i"), {"t": iso, "i": song_id})


def add_likes(db_engine, song_id: str, n: int, user_id=None) -> None:
    with db_engine.begin() as conn:
        for _ in range(n):
            conn.execute(
                text("INSERT INTO song_likes (song_id, user_id) VALUES (:s, :u)"),
                {"s": song_id, "u": user_id or uuid4()},
            )


def add_bookmark(db_engine, song_id: str, user_id) -> None:
    with db_engine.begin() as conn:
        conn.execute(text("INSERT INTO song_bookmarks (song_id, user_id) VALUES (:s, :u)"), {"s": song_id, "u": user_id})


def titles(res) -> list[str]:
    assert res.status_code == 200, res.text
    return [s["title"] for s in res.json()["items"]]


SUMMARY_KEYS = {
    "id", "title", "creditName", "bpm", "key", "scale", "loopBars", "layers", "likeCount",
    "likedByMe", "bookmarkedByMe", "isMine", "publishedAt", "updatedAt",
}


# ---- what a card contains (Req 26.9, 26.11) ----

def test_feed_card_has_exactly_the_public_fields(user_a, user_b):
    project = create(user_a, name="My secret project name", bpm=97)
    song_id = publish(user_a, project["id"], title="Night drive", creditName="Devad").json()["songId"]

    body = user_b.client.get(FEED).json()
    assert body["total"] == 1 and body["page"] == 1 and body["pageSize"] == 20
    card = body["items"][0]
    assert set(card) == SUMMARY_KEYS
    assert card["id"] == song_id and card["title"] == "Night drive" and card["creditName"] == "Devad"
    assert (card["bpm"], card["key"], card["scale"], card["loopBars"]) == (97, 0, "major", 4)
    assert card["likeCount"] == 0 and card["isMine"] is False
    flat = str(body)
    assert str(user_a.id) not in flat and project["id"] not in flat and "My secret project name" not in flat


def test_no_credit_shows_the_default_name(user_a):
    publish_new(user_a, "Anonymous one")
    assert user_a.client.get(FEED).json()["items"][0]["creditName"] == DEFAULT_CREDIT


def test_is_mine_liked_and_bookmarked_are_per_viewer(user_a, user_b, db_engine):
    song_id = publish_new(user_a, "Shared")
    add_likes(db_engine, song_id, 1, user_id=user_b.id)
    add_bookmark(db_engine, song_id, user_b.id)

    mine = user_a.client.get(FEED).json()["items"][0]
    theirs = user_b.client.get(FEED).json()["items"][0]
    assert (mine["isMine"], mine["likedByMe"], mine["bookmarkedByMe"]) == (True, False, False)
    assert (theirs["isMine"], theirs["likedByMe"], theirs["bookmarkedByMe"]) == (False, True, True)
    assert mine["likeCount"] == theirs["likeCount"] == 1


def test_like_count_equals_the_stored_likes(user_a, db_engine):
    a = publish_new(user_a, "A")
    b = publish_new(user_a, "B")
    add_likes(db_engine, a, 3)
    add_likes(db_engine, b, 1)
    counts = {s["title"]: s["likeCount"] for s in user_a.client.get(FEED).json()["items"]}
    assert counts == {"A": 3, "B": 1}


# ---- order and pages (Req 26.10) ----

def test_newest_orders_by_first_publish_time(user_a, db_engine):
    old = publish_new(user_a, "Old")
    new = publish_new(user_a, "New")
    set_published_at(db_engine, old, "2026-01-01T00:00:00Z")
    set_published_at(db_engine, new, "2026-06-01T00:00:00Z")
    assert titles(user_a.client.get(FEED)) == ["New", "Old"]
    assert titles(user_a.client.get(FEED, params={"sort": "newest"})) == ["New", "Old"]


def test_popular_orders_by_likes_then_publish_time(user_a, db_engine):
    few = publish_new(user_a, "Few likes")
    many = publish_new(user_a, "Many likes")
    none_old = publish_new(user_a, "No likes, old")
    none_new = publish_new(user_a, "No likes, new")
    set_published_at(db_engine, none_old, "2026-01-01T00:00:00Z")
    set_published_at(db_engine, none_new, "2026-02-01T00:00:00Z")
    add_likes(db_engine, many, 3)
    add_likes(db_engine, few, 1)
    assert titles(user_a.client.get(FEED, params={"sort": "popular"})) == [
        "Many likes", "Few likes", "No likes, new", "No likes, old",
    ]


def test_pages_with_ties_never_repeat_or_skip_a_song(user_a, db_engine):
    """All songs share one publish time and zero likes, so only the id breaks the ties (Req 26.10)."""
    ids = {publish_new(user_a, f"Song {i}") for i in range(7)}
    with db_engine.begin() as conn:
        conn.execute(text("UPDATE published_songs SET published_at = '2026-03-01T00:00:00Z'"))
    for sort in ("newest", "popular"):
        seen: list[str] = []
        for page in (1, 2, 3):
            res = user_a.client.get(FEED, params={"sort": sort, "page": page, "pageSize": 3})
            body = res.json()
            assert body["total"] == 7
            seen += [s["id"] for s in body["items"]]
        assert len(seen) == 7 and set(seen) == ids, sort
        # Asking again gives the same order.
        again = [s["id"] for s in user_a.client.get(FEED, params={"sort": sort, "pageSize": 7}).json()["items"]]
        assert again == seen


def test_bad_query_values_are_422(user_a):
    for params in ({"sort": "random"}, {"page": 0}, {"pageSize": 0}, {"pageSize": 101}):
        res = user_a.client.get(FEED, params=params)
        assert res.status_code == 422 and code(res) == "validation_error", params
    assert user_a.client.get(FEED, params={"pageSize": 100}).status_code == 200


def test_republishing_keeps_the_place_in_newest(user_a, db_engine):
    """Newest uses the FIRST publish time, so updating an old song does not push it to the top."""
    old = publish_new(user_a, "Old")
    publish_new(user_a, "New")
    set_published_at(db_engine, old, "2020-01-01T00:00:00Z")
    with db_engine.connect() as conn:
        project_id = conn.execute(text("SELECT project_id FROM published_songs WHERE id = :i"), {"i": old}).scalar_one()
    assert publish(user_a, str(project_id), title="Old, updated").status_code == 200
    assert titles(user_a.client.get(FEED)) == ["New", "Old, updated"]


# ---- the song page ----

def test_song_page_has_the_card_fields_plus_description_and_document(user_a, user_b):
    p = create(user_a, bpm=133)
    song_id = publish(user_a, p["id"], description="Late night loop").json()["songId"]
    res = user_b.client.get(song_url(song_id))
    assert res.status_code == 200, res.text
    body = res.json()
    assert set(body) == SUMMARY_KEYS | {"description", "document"}
    assert body["description"] == "Late night loop"
    assert body["document"]["settings"]["bpm"] == 133
    assert body["isMine"] is False
    assert str(user_a.id) not in str(body) and p["id"] not in str(body)


def test_unknown_or_unpublished_song_is_404(user_a):
    assert code(user_a.client.get(song_url(str(uuid4())))) == "not_found"
    p = create(user_a)
    song_id = publish(user_a, p["id"]).json()["songId"]
    user_a.client.delete(f"/api/v1/projects/{p['id']}/published")
    assert code(user_a.client.get(song_url(song_id))) == "not_found"
    assert user_a.client.get(song_url("not-a-uuid")).status_code == 422


# ---- who may read (Req 26.8) ----

def test_guests_can_read_the_feed_and_song_page(user_a, api_app):
    song_id = publish_new(user_a, "For everyone")
    guest = guest_client(api_app)
    try:
        assert titles(guest.get(FEED)) == ["For everyone"]
        assert guest.get(song_url(song_id)).status_code == 200
    finally:
        guest.close()


def test_without_a_token_the_feed_and_song_page_are_401(user_a, api_app):
    song_id = publish_new(user_a, "Private to signed-in users")
    anon = TestClient(api_app)
    for res in (anon.get(FEED), anon.get(song_url(song_id))):
        assert res.status_code == 401 and code(res) == "unauthorized"
