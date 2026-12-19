"""Task 56.5: property tests for publishing (Requirement 26, Properties 38, 39 and 40).

A property test states a rule and lets Hypothesis try it on at least 100 generated cases, instead of a few
hand-picked examples. Each case below uses FRESH users (new random ids), because the database is not
emptied between Hypothesis cases. That also keeps every case under the 50-song limit.

The per-endpoint example tests (401, 403, 404, 409, 422, cascades) are in test_publish_api.py,
test_feed_api.py and test_marks_api.py.

Runs against the Compose Postgres with MockVerifier (no network).
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi.testclient import TestClient
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from tests.conftest import TestUser
from tests.test_projects_api import code, doc

PROJECTS = "/api/v1/projects"
SONGS = "/api/v1/songs"
BOOKMARKS = "/api/v1/me/bookmarks"

PROPERTY_SETTINGS = settings(
    max_examples=100,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture],
)


def new_user(api_app) -> TestUser:
    """A brand-new signed-in user (random id) for one Hypothesis case."""
    user_id = uuid4()
    return TestUser(user_id, TestClient(api_app, headers={"Authorization": f"Bearer test:{user_id}"}))


def make_document(bpm: int, key: int, scale: str, bars: int, pitches: list[int]) -> dict:
    document = doc(bpm)
    document["settings"].update({"key": key, "scale": scale})
    document["settings"]["loop"]["bars"] = bars
    document["tracks"][0]["notes"] = [
        {"id": f"n{i}", "pitch": p, "startTick": i * 120, "durationTick": 120, "velocity": 90}
        for i, p in enumerate(pitches)
    ]
    return document


documents = st.builds(
    make_document,
    bpm=st.integers(40, 240),
    key=st.integers(0, 11),
    scale=st.sampled_from(["major", "natural_minor"]),
    bars=st.integers(1, 8),
    pitches=st.lists(st.integers(28, 60), max_size=4),
)
titles = st.text(alphabet="abcdefghijklmnopqrstuvwxyz ABC123", min_size=1, max_size=40).filter(lambda s: s.strip())
credits = st.one_of(st.none(), st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=1, max_size=20))

# Keys that must never appear on a song object in any response (Req 26.9).
PRIVATE_KEYS = {"ownerId", "owner_id", "userId", "projectId", "project_id", "name", "revision", "decisions", "aiLogs"}


# ---- [56.5] Property 38: Publishing never exposes private data ----

# Feature: ai-music-co-producer, Property 38: Publishing never exposes private data
@PROPERTY_SETTINGS
@given(first=documents, later=documents, title=titles, credit=credits)
def test_property_38_song_responses_hide_private_data_and_keep_the_published_copy(
    api_app, first, later, title, credit
):
    owner, viewer = new_user(api_app), new_user(api_app)
    try:
        # A project with a secret name, then publish it.
        secret_name = f"secret-{uuid4().hex}"
        res = owner.client.post(PROJECTS, json={"name": secret_name, "document": first})
        assert res.status_code == 201, res.text
        project = res.json()
        body = {"title": title} | ({"creditName": credit} if credit else {})
        status = owner.client.put(f"{PROJECTS}/{project['id']}/published", json=body)
        assert status.status_code == 201, status.text
        song_id = status.json()["songId"]
        viewer.client.put(f"{SONGS}/{song_id}/bookmark")

        # The owner saves a DIFFERENT document but does not republish.
        saved = owner.client.put(
            f"{PROJECTS}/{project['id']}", json={"document": later, "expectedRevision": project["revision"]}
        )
        assert saved.status_code == 200, saved.text

        # Every response that describes the song, for the owner and for someone else.
        detail = viewer.client.get(f"{SONGS}/{song_id}").json()
        responses = [
            status.json(),
            owner.client.get(f"{PROJECTS}/{project['id']}/published").json(),
            detail,
            owner.client.get(f"{SONGS}/{song_id}").json(),
            next(s for s in viewer.client.get(SONGS, params={"pageSize": 100}).json()["items"] if s["id"] == song_id),
            viewer.client.get(BOOKMARKS).json()["items"][0],
        ]
        for r in responses:
            assert not (PRIVATE_KEYS & set(r)), set(r)
            flat = str(r)
            assert str(owner.id) not in flat and project["id"] not in flat and secret_name not in flat

        # The public copy is the document as stored at publish time, not the later save (Req 26.2, 26.4).
        stored_at_publish = project["document"]
        assert detail["document"] == stored_at_publish
        assert detail["bpm"] == first["settings"]["bpm"]
    finally:
        owner.client.close()
        viewer.client.close()


# ---- [56.5] Property 39: Like and bookmark counts are exact ----

actions = st.lists(
    st.tuples(
        st.integers(0, 2),  # which user
        st.integers(0, 1),  # which song
        st.sampled_from(["like", "unlike", "bookmark", "unbookmark"]),
    ),
    min_size=1,
    max_size=12,
)


# Feature: ai-music-co-producer, Property 39: Like and bookmark counts are exact
@PROPERTY_SETTINGS
@given(steps=actions)
def test_property_39_counts_match_the_last_action_of_each_user(api_app, steps):
    owner = new_user(api_app)
    users = [new_user(api_app) for _ in range(3)]
    try:
        song_ids = []
        for i in range(2):
            p = owner.client.post(PROJECTS, json={"name": f"P{i}", "document": doc()}).json()
            song_ids.append(owner.client.put(f"{PROJECTS}/{p['id']}/published", json={"title": f"S{i}"}).json()["songId"])

        # The model: what each user's LAST action left behind, per song.
        liked: set[tuple[int, int]] = set()
        bookmarked: set[tuple[int, int]] = set()
        for u, s, action in steps:
            url = f"{SONGS}/{song_ids[s]}/{'like' if 'like' in action else 'bookmark'}"
            res = users[u].client.put(url) if action in ("like", "bookmark") else users[u].client.delete(url)
            assert res.status_code == 204, res.text
            target = liked if "like" in action else bookmarked
            if action in ("like", "bookmark"):
                target.add((u, s))
            else:
                target.discard((u, s))  # discard: no error when it was not there

        for s, song_id in enumerate(song_ids):
            expected_count = sum(1 for (_, ss) in liked if ss == s)
            for u, user in enumerate(users):
                card = user.client.get(f"{SONGS}/{song_id}").json()
                assert card["likeCount"] == expected_count
                assert card["likedByMe"] == ((u, s) in liked)
                assert card["bookmarkedByMe"] == ((u, s) in bookmarked)
        for u, user in enumerate(users):
            listed = user.client.get(BOOKMARKS).json()
            assert {i["id"] for i in listed["items"]} == {song_ids[s] for (uu, s) in bookmarked if uu == u}
            assert listed["total"] == len(listed["items"])
    finally:
        owner.client.close()
        for user in users:
            user.client.close()


def test_property_39_concurrent_likes_still_count_exactly(api_app):
    """Req 26.13: requests that arrive at the same moment. The primary key, not Python, keeps it exact."""
    owner = new_user(api_app)
    fans = [new_user(api_app) for _ in range(6)]
    try:
        p = owner.client.post(PROJECTS, json={"name": "Busy", "document": doc()}).json()
        song_id = owner.client.put(f"{PROJECTS}/{p['id']}/published", json={"title": "Busy"}).json()["songId"]
        url = f"{SONGS}/{song_id}/like"
        with ThreadPoolExecutor(max_workers=6) as pool:
            # One fan sends the same like 6 times at once, the others once each.
            same_user = list(pool.map(lambda _: fans[0].client.put(url).status_code, range(6)))
            others = list(pool.map(lambda f: f.client.put(url).status_code, fans[1:]))
        assert set(same_user) == set(others) == {204}
        assert owner.client.get(f"{SONGS}/{song_id}").json()["likeCount"] == len(fans)
    finally:
        owner.client.close()
        for fan in fans:
            fan.client.close()


# ---- [56.5] Property 40: Ownership isolation for publishing ----

foreign_ops = st.lists(
    st.tuples(st.sampled_from(["publish", "status", "unpublish"]), titles),
    min_size=1,
    max_size=6,
)


# Feature: ai-music-co-producer, Property 40: Ownership isolation for publishing
@PROPERTY_SETTINGS
@given(ops=foreign_ops, a_marks=st.booleans())
def test_property_40_b_can_read_but_never_change_a_or_see_a_marks(api_app, ops, a_marks):
    a, b = new_user(api_app), new_user(api_app)
    try:
        p = a.client.post(PROJECTS, json={"name": "A's", "document": doc()}).json()
        url = f"{PROJECTS}/{p['id']}/published"
        song_id = a.client.put(url, json={"title": "A's song"}).json()["songId"]
        if a_marks:
            a.client.put(f"{SONGS}/{song_id}/like")
            a.client.put(f"{SONGS}/{song_id}/bookmark")
        before = a.client.get(url).json()

        # Every write or status read by B on A's project is 404 and changes nothing.
        for op, title in ops:
            if op == "publish":
                res = b.client.put(url, json={"title": title})
            elif op == "status":
                res = b.client.get(url)
            else:
                res = b.client.delete(url)
            assert res.status_code == 404 and code(res) == "not_found", (op, res.text)
        assert a.client.get(url).json() == before

        # B can read the public song, but sees nothing of A's own likes or bookmarks.
        seen = b.client.get(f"{SONGS}/{song_id}")
        assert seen.status_code == 200
        assert seen.json()["likedByMe"] is False and seen.json()["bookmarkedByMe"] is False
        assert seen.json()["likeCount"] == (1 if a_marks else 0)  # the public count, not who liked it
        # B's bookmark list is B's own, even when B tries to name A in the query or a header.
        spoofed = b.client.get(BOOKMARKS, params={"userId": str(a.id)}, headers={"X-User-Id": str(a.id)})
        assert spoofed.status_code == 200 and spoofed.json()["items"] == []
    finally:
        a.client.close()
        b.client.close()
