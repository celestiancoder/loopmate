"""Taste_Profile: the user's preferences across ALL their projects (Req 11.11, P1; task 46.2).

A new project has no decision history, so the co-producer knows nothing about the user. When a project has
fewer than `MIN_PROJECT_RECORDS` decisions of its own, the orchestrator adds a summary of the user's decisions
in their other projects, where recent decisions count more than old ones.

Weighting: a decision that is `age` days old counts `0.5 ** (age / 14)`. Today is 1.0, 14 days ago 0.5,
28 days ago 0.25. The weights are added up per layer, outcome and feature, then rounded to whole numbers,
because the memory summary the prompt reads holds whole counts. Counts that round to 0 are dropped, so very
old decisions fall away on their own. Decisions older than `LOOKBACK_DAYS` are not even loaded.

Deliberate limits, so this stays a gentle hint and cannot break the rules of Req 11.6:

* `blocked_features` always comes from the project's OWN decisions. Something rejected twice in another song
  is a taste signal (the rule-based scoring lowers it), not a ban in this one.
* `recent` always comes from the project's own decisions. Other projects' decision ids are never offered for
  citation, because the card builds its "Influenced by" lines from the current project's stored records.
* Only counts of coarse features and outcomes are used. No ids, titles, names or patterns.

Pure functions plus `make_memory_source`, which wires them to the database. Everything is filtered by the
verified `owner_id`.
"""

from __future__ import annotations

import datetime as dt
import uuid
from collections.abc import Callable, Iterable

from sqlalchemy.orm import Session

from app.ai.features import feature_keys
from app.ai.memory import summarize
from app.config import Settings
from app.db.repos import decisions as decisions_repo
from app.schemas.ai import DecisionMemorySummary
from app.schemas.decision import DecisionRecordOut

HALF_LIFE_DAYS = 14.0
LOOKBACK_DAYS = 90
MIN_PROJECT_RECORDS = 5  # Req 11.11: use the profile when the project has fewer than this many decisions


def weight(created_at: dt.datetime, now: dt.datetime) -> float:
    """`0.5 ** (age_days / 14)`. A decision from the future counts as brand new (weight 1)."""
    age_days = max(0.0, (now - created_at).total_seconds() / 86_400)
    return 0.5 ** (age_days / HALF_LIFE_DAYS)


def _whole(value: float) -> int:
    return int(value + 0.5)


def taste_summary(records: Iterable[DecisionRecordOut], now: dt.datetime) -> DecisionMemorySummary:
    """The weighted summary of decisions from other projects, as whole counts. No blocked features, no recent list."""
    by_layer: dict[str, dict[str, float]] = {}
    by_feature: dict[str, dict[str, dict[str, float]]] = {}
    for rec in records:
        w = weight(rec.created_at, now)
        outcomes = by_layer.setdefault(rec.layer, {})
        outcomes[rec.outcome] = outcomes.get(rec.outcome, 0.0) + w
        stats = by_feature.setdefault(rec.layer, {})
        for key in feature_keys(rec.features):
            per_key = stats.setdefault(key, {})
            per_key[rec.outcome] = per_key.get(rec.outcome, 0.0) + w

    counts: dict[str, dict[str, int]] = {}
    for layer, outcomes in by_layer.items():
        kept = {o: _whole(v) for o, v in outcomes.items() if _whole(v) > 0}
        if kept:
            counts[layer] = kept
    stats_out: dict[str, dict[str, dict[str, int]]] = {}
    for layer, keys in by_feature.items():
        layer_out: dict[str, dict[str, int]] = {}
        for key, outcomes in keys.items():
            kept = {o: _whole(v) for o, v in outcomes.items() if _whole(v) > 0}
            if kept:
                layer_out[key] = kept
        if layer_out:
            stats_out[layer] = layer_out
    return DecisionMemorySummary.model_validate(
        {"counts_by_layer": counts, "feature_stats": stats_out, "blocked_features": {}, "recent": []}
    )


def _add_counts(a: dict[str, int], b: dict[str, int]) -> dict[str, int]:
    out = dict(a)
    for outcome, n in b.items():
        out[outcome] = out.get(outcome, 0) + n
    return out


def merge_memory(own: DecisionMemorySummary, taste: DecisionMemorySummary) -> DecisionMemorySummary:
    """Own counts plus taste counts. Blocked features and the recent list stay exactly the project's own."""
    counts: dict[str, dict[str, int]] = {}
    for layer in {*own.counts_by_layer, *taste.counts_by_layer}:
        counts[layer] = _add_counts(own.counts_by_layer.get(layer, {}), taste.counts_by_layer.get(layer, {}))  # type: ignore[call-overload]
    stats: dict[str, dict[str, dict[str, int]]] = {}
    for layer in {*own.feature_stats, *taste.feature_stats}:
        mine = own.feature_stats.get(layer, {})  # type: ignore[call-overload]
        theirs = taste.feature_stats.get(layer, {})  # type: ignore[call-overload]
        stats[layer] = {key: _add_counts(mine.get(key, {}), theirs.get(key, {})) for key in {*mine, *theirs}}
    return DecisionMemorySummary.model_validate(
        {
            "counts_by_layer": counts,
            "feature_stats": stats,
            "blocked_features": own.blocked_features,
            "recent": own.recent,
        }
    )


def make_memory_source(
    settings: Settings,
    clock: Callable[[], dt.datetime] = lambda: dt.datetime.now(dt.UTC),
):
    """A `MemorySource` for the orchestrator: the project's memory, plus the taste profile where it applies.

    The profile is used only when it is switched on (`TASTE_PROFILE_ENABLED`) and the project has fewer than
    `MIN_PROJECT_RECORDS` decisions. Without other-project history the result is the project memory unchanged.
    """

    def source(session: Session, owner_id: uuid.UUID, project_id: uuid.UUID) -> DecisionMemorySummary:
        records = decisions_repo.list_decisions(session, owner_id, project_id)  # 404 for a foreign project
        own = summarize(records)
        if not settings.taste_profile_enabled or len(records) >= MIN_PROJECT_RECORDS:
            return own
        now = clock()
        others = decisions_repo.list_owner_decisions(
            session,
            owner_id,
            exclude_project_id=project_id,
            since=now - dt.timedelta(days=LOOKBACK_DAYS),
        )
        if not others:
            return own
        return merge_memory(own, taste_summary(others, now))

    return source
