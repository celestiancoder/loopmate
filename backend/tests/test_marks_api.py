"""Task 56.4: likes, bookmarks, my bookmarks and copy (Requirement 26.7, 26.12 to 26.15).

Runs against the Compose Postgres with MockVerifier (no network).
"""

from __future__ import annotations

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from tests.test_feed_api import FEED, publish_new, song_url
from tests.test_projects_api import code, create
from tests.test_publish_api import guest_client, publish

BOOKMARKS = "/api/v1/me/bookmarks"


def like_url(song_id: str) -> str:
    return f"{song_url(song_id)}/like"


def bookmark_url(song_id: str) -> str:
    return f"{song_url(song_id)}/bookmark"


def card(user, song_id: str) -> dict:
    res = user.client.get(song_url(song_id))
    assert res.status_code == 200, res.text
    return res.json()


# ---- [56.4] likes (Req 26.12, 26.13) ----

def test_like_twice_counts_once_and_unlike_twice_is_fine(user_a, user_b):
    song = publish_new(user_a, "Liked")
    for _ in range(2):
        assert user_b.client.put(like_url(song)).status_code == 204
    after_like = card(user_b, song)
    assert after_like["likeCount"] == 1 and after_like["likedByMe"] is True
    assert card(user_a, song)["likedByMe"] is False  # A did not like it

    for _ in range(2):
        assert user_b.client.delete(like_url(song)).status_code == 204
    after_unlike = card(user_b, song)
    assert after_unlike["likeCount"] == 0 and after_unlike["likedByMe"] is False


def test_owner_can_like_their_own_song(user_a):
    song = publish_new(user_a, "Mine")
    assert user_a.client.put(like_url(song)).status_code == 204
    assert card(user_a, song)["likeCount"] == 1


def test_guest_cannot_like_but_can_unlike_and_bookmark(user_a, api_app):
    song = publish_new(user_a, "For guests")
    guest = guest_client(api_app)
    try:
        res = guest.put(like_url(song))
        assert res.status_code == 403 and code(res) == "account_required"
        assert guest.delete(like_url(song)).status_code == 204  # removing is always allowed
        assert guest.put(bookmark_url(song)).status_code == 204
        assert [s["id"] for s in guest.get(BOOKMARKS).json()["items"]] == [song]
    finally:
        guest.close()
    assert card(user_a, song)["likeCount"] == 0


# ---- [56.4] bookmarks (Req 26.14) ----

def test_bookmark_is_idempotent_and_private(user_a, user_b):
    song = publish_new(user_a, "Bookmarked")
    for _ in range(2):
        assert user_b.client.put(bookmark_url(song)).status_code == 204
    b_list = user_b.client.get(BOOKMARKS).json()
    assert b_list["total"] == 1 and [s["id"] for s in b_list["items"]] == [song]
    assert b_list["items"][0]["bookmarkedByMe"] is True
    # A owns the song but never sees B's bookmark: not in A's list, not as a flag.
    a_list = user_a.client.get(BOOKMARKS).json()
    assert a_list["total"] == 0 and a_list["items"] == []
    assert card(user_a, song)["bookmarkedByMe"] is False

    for _ in range(2):
        assert user_b.client.delete(bookmark_url(song)).status_code == 204
    assert user_b.client.get(BOOKMARKS).json()["total"] == 0


def test_bookmarks_are_listed_newest_bookmark_first_and_paginated(user_a, user_b, db_engine):
    songs = [publish_new(user_a, f"Song {i}") for i in range(3)]
    for s in songs:
        user_b.client.put(bookmark_url(s))
    # Same transaction time otherwise, so set clear times: Song 1 newest, then Song 0, then Song 2.
    with db_engine.begin() as conn:
        for s, t in zip(songs, ("2026-02-01", "2026-03-01", "2026-01-01"), strict=True):
            conn.execute(
                text("UPDATE song_bookmarks SET created_at = :t WHERE song_id = :s AND user_id = :u"),
                {"t": t, "s": s, "u": user_b.id},
            )
    page1 = user_b.client.get(BOOKMARKS, params={"pageSize": 2}).json()
    page2 = user_b.client.get(BOOKMARKS, params={"pageSize": 2, "page": 2}).json()
    assert [s["title"] for s in page1["items"]] == ["Song 1", "Song 0"]
    assert [s["title"] for s in page2["items"]] == ["Song 2"]
    assert page1["total"] == page2["total"] == 3
    assert user_b.client.get(BOOKMARKS, params={"pageSize": 101}).status_code == 422


def test_unpublishing_removes_the_song_from_bookmarks(user_a, user_b):
    p = create(user_a)
    song = publish(user_a, p["id"]).json()["songId"]
    user_b.client.put(bookmark_url(song))
    user_b.client.put(like_url(song))
    user_a.client.delete(f"/api/v1/projects/{p['id']}/published")
    assert user_b.client.get(BOOKMARKS).json()["total"] == 0


# ---- [56.4] unknown songs and no token ----

def test_unknown_song_is_404_for_every_mark_route(user_a):
    missing = str(uuid4())
    for res in (
        user_a.client.put(like_url(missing)),
        user_a.client.delete(like_url(missing)),
        user_a.client.put(bookmark_url(missing)),
        user_a.client.delete(bookmark_url(missing)),
        user_a.client.post(f"{song_url(missing)}/copy"),
    ):
        assert res.status_code == 404 and code(res) == "not_found"
    assert user_a.client.put(like_url("not-a-uuid")).status_code == 422


def test_without_a_token_every_new_route_is_401(user_a, api_app):
    song = publish_new(user_a, "x")
    anon = TestClient(api_app)
    for res in (
        anon.put(like_url(song)),
        anon.delete(like_url(song)),
        anon.put(bookmark_url(song)),
        anon.delete(bookmark_url(song)),
        anon.get(BOOKMARKS),
        anon.post(f"{song_url(song)}/copy"),
    ):
        assert res.status_code == 401 and code(res) == "unauthorized"


# ---- [56.4] copy to my projects (Req 26.15) ----

def test_copy_creates_my_own_project_with_the_published_document(user_a, user_b):
    p = create(user_a, name="A's private name", bpm=111)
    song = publish(user_a, p["id"], title="Night drive").json()["songId"]

    res = user_b.client.post(f"{song_url(song)}/copy")
    assert res.status_code == 201, res.text
    copy = res.json()
    assert copy["name"] == "Night drive (copy)"  # from the public title, not A's project name
    assert copy["document"]["settings"]["bpm"] == 111 and copy["revision"] == 1
    assert copy["id"] != p["id"]
    b_projects = [i["id"] for i in user_b.client.get("/api/v1/projects").json()["items"]]
    assert b_projects == [copy["id"]]
    # A's project is untouched and A's list did not grow.
    assert [i["id"] for i in user_a.client.get("/api/v1/projects").json()["items"]] == [p["id"]]


def test_copying_again_picks_the_next_free_name(user_a, user_b):
    song = publish_new(user_a, "Loop")
    names = [user_b.client.post(f"{song_url(song)}/copy").json()["name"] for _ in range(3)]
    assert names == ["Loop (copy)", "Loop (copy 2)", "Loop (copy 3)"]


def test_a_guest_may_copy(user_a, api_app):
    song = publish_new(user_a, "Remix me")
    guest = guest_client(api_app)
    try:
        res = guest.post(f"{song_url(song)}/copy")
        assert res.status_code == 201, res.text
    finally:
        guest.close()


def test_the_feed_shows_the_likes(user_a, user_b):
    song = publish_new(user_a, "Popular")
    user_b.client.put(like_url(song))
    item = user_a.client.get(FEED).json()["items"][0]
    assert item["likeCount"] == 1 and item["likedByMe"] is False
