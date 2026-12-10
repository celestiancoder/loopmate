"""Task 46.2: Taste_Profile across a user's projects (Req 11.11, P1).

Pure parts (weight, taste_summary, merge_memory) need no database. `make_memory_source` uses the Compose
Postgres through the fixtures, and checks that another user's history is never used (Property 23).
"""

from __future__ import annotations

import datetime as dt
import uuid

from hypothesis import given, settings
from hypothesis import strategies as st

from app.ai.memory import summarize
from app.ai.taste import (
    HALF_LIFE_DAYS,
    LOOKBACK_DAYS,
    MIN_PROJECT_RECORDS,
    make_memory_source,
    merge_memory,
    taste_summary,
    weight,
)
from app.config import Settings
from app.schemas.ai import PatternFeatures
from app.schemas.decision import DecisionRecordOut
from tests.test_decisions_api import body, url
from tests.test_projects_api import create

NOW = dt.datetime(2026, 12, 1, 12, 0, tzinfo=dt.UTC)


def rec(days_ago: float, outcome: str = "accepted", layer: str = "bass", density: str = "high", i: int = 0):
    return DecisionRecordOut(
        id=uuid.UUID(int=i + 1),
        project_id=uuid.UUID(int=777),
        suggestion_id=f"s{i}",
        layer=layer,
        outcome=outcome,
        provider="rule_based",
        features=PatternFeatures(density=density, span="medium", register="low", rhythm="straight"),
        cited_decision_ids=[],
        edit_summary=None,
        created_at=NOW - dt.timedelta(days=days_ago),
    )


# ---- weight ----

def test_weight_halves_every_14_days():
    assert weight(NOW, NOW) == 1.0
    assert abs(weight(NOW - dt.timedelta(days=14), NOW) - 0.5) < 1e-9
    assert abs(weight(NOW - dt.timedelta(days=28), NOW) - 0.25) < 1e-9
    assert weight(NOW + dt.timedelta(days=3), NOW) == 1.0  # a future timestamp counts as new
    assert HALF_LIFE_DAYS == 14


@settings(max_examples=200)
@given(st.floats(min_value=0, max_value=365), st.floats(min_value=0, max_value=365))
def test_weight_favours_recent_decisions(a: float, b: float):
    """Property: a newer decision never weighs less than an older one, and every weight is in (0, 1]."""
    wa = weight(NOW - dt.timedelta(days=a), NOW)
    wb = weight(NOW - dt.timedelta(days=b), NOW)
    assert 0 < wa <= 1 and 0 < wb <= 1
    if a <= b:
        assert wa >= wb


# ---- taste_summary ----

def test_recent_decisions_count_more_and_old_ones_fall_away():
    s = taste_summary([rec(0, i=1), rec(0, i=2), rec(60, "rejected", i=3)], NOW)
    # Two fresh accepts count 2. One reject 60 days old counts 0.5 ** (60/14) = 0.05, rounded to 0: dropped.
    assert s.counts_by_layer == {"bass": {"accepted": 2}}
    assert s.feature_stats["bass"]["density=high"] == {"accepted": 2}


def test_never_blocks_and_never_offers_other_projects_for_citation():
    many_rejections = [rec(0, "rejected", i=i) for i in range(6)]
    s = taste_summary(many_rejections, NOW)
    assert s.counts_by_layer == {"bass": {"rejected": 6}}
    assert s.blocked_features == {}
    assert s.recent == []


def test_empty_history_gives_an_empty_summary():
    s = taste_summary([], NOW)
    assert s.counts_by_layer == {} and s.feature_stats == {} and s.blocked_features == {} and s.recent == []


@settings(max_examples=150)
@given(
    st.lists(
        st.tuples(
            st.floats(min_value=0, max_value=LOOKBACK_DAYS),
            st.sampled_from(["accepted", "rejected", "refined", "modified"]),
            st.sampled_from(["drums", "bass", "chords", "melody"]),
            st.sampled_from(["low", "medium", "high"]),
        ),
        max_size=40,
    )
)
def test_weighted_counts_never_exceed_the_plain_counts(items):
    """Property: weighting only shrinks counts, and the summary is always valid with no bans or citations."""
    records = [rec(a, o, layer, d, i) for i, (a, o, layer, d) in enumerate(items)]
    weighted = taste_summary(records, NOW)
    plain = summarize(records)
    assert weighted.blocked_features == {} and weighted.recent == []
    for layer, outcomes in weighted.counts_by_layer.items():
        for outcome, n in outcomes.items():
            assert 1 <= n <= plain.counts_by_layer[layer][outcome]
    for layer, keys in weighted.feature_stats.items():
        for key, outcomes in keys.items():
            for outcome, n in outcomes.items():
                assert 1 <= n <= plain.feature_stats[layer][key][outcome]


# ---- merge_memory ----

def test_merge_adds_counts_but_keeps_own_blocked_and_recent():
    own = summarize([rec(0, "rejected", i=10), rec(0, "rejected", i=11)])  # blocks density=high for bass
    taste = taste_summary([rec(0, "accepted", density="low", i=1), rec(0, "accepted", layer="drums", i=2)], NOW)
    merged = merge_memory(own, taste)
    assert merged.counts_by_layer == {"bass": {"rejected": 2, "accepted": 1}, "drums": {"accepted": 1}}
    assert merged.feature_stats["bass"]["density=low"] == {"accepted": 1}
    assert merged.feature_stats["bass"]["density=high"] == {"rejected": 2}
    assert merged.blocked_features == own.blocked_features
    assert merged.recent == own.recent


def test_merge_with_empty_taste_is_unchanged():
    own = summarize([rec(0, i=1), rec(1, "rejected", i=2)])
    assert merge_memory(own, taste_summary([], NOW)).model_dump() == own.model_dump()


# ---- make_memory_source, against the database ----

def post_decision(user, pid: str, outcome: str = "accepted", created_at: dt.datetime = NOW, layer: str = "bass") -> None:
    res = user.client.post(url(pid), json=body(outcome=outcome, layer=layer, createdAt=created_at.isoformat()))
    assert res.status_code == 201, res.text


def source(enabled: bool = True):
    return make_memory_source(Settings(taste_profile_enabled=enabled), clock=lambda: NOW)


def as_uuid(p: dict) -> uuid.UUID:
    return uuid.UUID(p["id"])


def test_new_project_uses_the_users_other_projects(api_app, user_a, db_engine):
    from sqlalchemy.orm import Session

    old, new = create(user_a, "Old song"), create(user_a, "New song")
    for _ in range(3):
        post_decision(user_a, old["id"])
    with Session(db_engine) as s:
        memory = source()(s, user_a.id, as_uuid(new))
    assert memory.counts_by_layer == {"bass": {"accepted": 3}}
    assert memory.recent == [] and memory.blocked_features == {}


def test_profile_is_off_by_default_and_when_disabled(api_app, user_a, db_engine):
    from sqlalchemy.orm import Session

    assert Settings().taste_profile_enabled is False
    old, new = create(user_a, "Old song"), create(user_a, "New song")
    post_decision(user_a, old["id"])
    with Session(db_engine) as s:
        memory = source(enabled=False)(s, user_a.id, as_uuid(new))
    assert memory.counts_by_layer == {}


def test_profile_is_not_used_once_the_project_has_5_decisions(api_app, user_a, db_engine):
    from sqlalchemy.orm import Session

    old, new = create(user_a, "Old song"), create(user_a, "New song")
    for _ in range(4):
        post_decision(user_a, old["id"], outcome="rejected")
    for _ in range(MIN_PROJECT_RECORDS):
        post_decision(user_a, new["id"])
    with Session(db_engine) as s:
        memory = source()(s, user_a.id, as_uuid(new))
    assert memory.counts_by_layer == {"bass": {"accepted": MIN_PROJECT_RECORDS}}  # own history only


def test_below_5_own_decisions_are_merged_with_the_profile(api_app, user_a, db_engine):
    from sqlalchemy.orm import Session

    old, new = create(user_a, "Old song"), create(user_a, "New song")
    post_decision(user_a, old["id"], layer="chords")
    post_decision(user_a, new["id"])
    with Session(db_engine) as s:
        memory = source()(s, user_a.id, as_uuid(new))
    assert memory.counts_by_layer == {"bass": {"accepted": 1}, "chords": {"accepted": 1}}
    assert len(memory.recent) == 1  # only the project's own decision can be cited


def test_decisions_older_than_the_lookback_are_ignored(api_app, user_a, db_engine):
    from sqlalchemy.orm import Session

    old, new = create(user_a, "Old song"), create(user_a, "New song")
    post_decision(user_a, old["id"], created_at=NOW - dt.timedelta(days=LOOKBACK_DAYS + 1))
    with Session(db_engine) as s:
        memory = source()(s, user_a.id, as_uuid(new))
    assert memory.counts_by_layer == {}


def test_another_users_history_is_never_used(api_app, user_a, user_b, db_engine):
    """Property 23 for the taste profile: only the verified owner's decisions are read."""
    from sqlalchemy.orm import Session

    b_project = create(user_b, "B song")
    for _ in range(4):
        post_decision(user_b, b_project["id"])
    a_project = create(user_a, "A song")
    with Session(db_engine) as s:
        memory = source()(s, user_a.id, as_uuid(a_project))
    assert memory.counts_by_layer == {}


def test_foreign_project_is_still_404(api_app, user_a, user_b, db_engine):
    import pytest
    from sqlalchemy.orm import Session

    from app.errors import AppError

    a_project = create(user_a, "A song")
    with Session(db_engine) as s, pytest.raises(AppError) as err:
        source()(s, user_b.id, as_uuid(a_project))
    assert err.value.status_code == 404
