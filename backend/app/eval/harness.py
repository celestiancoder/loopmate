"""The measuring part of the Evaluation_Harness (task 47). No CLI, no printing.

For each sample song and each provider being compared, `evaluate` makes ONE provider call per repeat:

1. build the LlmInput exactly as the orchestrator does (no decision memory, so nothing is blocked)
2. call `provider.generate` once, timed
3. run the Suggestion_Validator on the answer

It deliberately makes a single call, with no retry and no rule-based fallback. That way the numbers describe
the prompt and the model on their own. The app itself retries once in some cases, so its real fallback rate
can be a little lower than the one measured here.

Variety metrics are computed only from the suggestions that passed the validator, because those are the ones
a user would see.
"""

from __future__ import annotations

import json
import statistics
import time
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass, field
from itertools import combinations
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.ai.orchestrator import AiOrchestrator
from app.ai.providers.base import AiProvider, ProviderError
from app.ai.providers.rule_based import suggestion_feature_keys
from app.ai.validator import validate_suggestions
from app.schemas.ai import CompositionSnapshot, DecisionMemorySummary, FallbackCause, LlmInput, LlmSuggestion

CORPUS_FILE = Path(__file__).with_name("corpus.json")
EMPTY_MEMORY = DecisionMemorySummary(counts_by_layer={}, feature_stats={}, blocked_features={}, recent=[])


@dataclass(frozen=True)
class Sample:
    name: str
    description: str
    snapshot: CompositionSnapshot


def load_corpus(path: Path = CORPUS_FILE) -> list[Sample]:
    """The fixed sample songs. Every snapshot is validated, so a broken file fails loudly."""
    data = json.loads(path.read_text(encoding="utf-8"))
    samples = [
        Sample(s["name"], s["description"], CompositionSnapshot.model_validate(s["snapshot"]))
        for s in data["samples"]
    ]
    names = [s.name for s in samples]
    if len(set(names)) != len(names):
        raise ValueError("sample names in the corpus must be unique")
    return samples


def build_input(snapshot: CompositionSnapshot) -> LlmInput:
    """The same LlmInput the app builds for a recommend request, with empty decision memory."""
    return AiOrchestrator._build_input("recommend", snapshot, EMPTY_MEMORY, None, None)


# ---- one call ---------------------------------------------------------------------------------------------


@dataclass
class CallResult:
    sample: str
    repeat: int
    #: "ok" (the answer fit the schema), "schema_invalid", or "provider_error"
    outcome: str
    #: machine-readable cause for a failed call, for example "timeout" or "rate_limited"
    cause: str | None
    latency_ms: float
    target_layer: str | None = None
    returned: int = 0
    valid: int = 0
    #: validator reason codes of the rejected suggestions, one entry per code
    reasons: list[str] = field(default_factory=list)
    input_tokens: int | None = None
    output_tokens: int | None = None
    #: mean share of features (density, span, register, rhythm) that differ between two ideas, 0..1
    feature_diversity: float | None = None
    #: mean overlap of the notes or drum hits of two ideas (Jaccard), 0..1. Lower means more different.
    pattern_overlap: float | None = None

    @property
    def fallback(self) -> bool:
        """True when the app would have had nothing from this provider to show."""
        return self.valid == 0


def _features(s: LlmSuggestion, snapshot: CompositionSnapshot) -> dict[str, str]:
    return dict(k.split("=", 1) for k in suggestion_feature_keys(s, snapshot))


def _events(s: LlmSuggestion) -> frozenset[tuple[Any, ...]]:
    if s.drum_steps is not None:
        return frozenset(
            (lane, step) for lane in ("kick", "snare", "closed_hat", "open_hat") for step in getattr(s.drum_steps, lane)
        )
    return frozenset((n.pitch, n.start_step) for n in s.notes or [])


def feature_diversity(ideas: Sequence[LlmSuggestion], snapshot: CompositionSnapshot) -> float | None:
    """Mean, over every pair of ideas, of the share of features that differ. None with fewer than 2 ideas."""
    if len(ideas) < 2:
        return None
    feats = [_features(s, snapshot) for s in ideas]
    scores = []
    for a, b in combinations(feats, 2):
        keys = set(a) | set(b)
        scores.append(sum(a.get(k) != b.get(k) for k in keys) / len(keys) if keys else 0.0)
    return statistics.fmean(scores)


def pattern_overlap(ideas: Sequence[LlmSuggestion]) -> float | None:
    """Mean Jaccard overlap of the note or hit sets of every pair of ideas. None with fewer than 2 ideas."""
    if len(ideas) < 2:
        return None
    scores = []
    for a, b in combinations([_events(s) for s in ideas], 2):
        union = a | b
        scores.append(len(a & b) / len(union) if union else 1.0)
    return statistics.fmean(scores)


def run_call(
    provider: AiProvider,
    sample: Sample,
    *,
    repeat: int = 1,
    timeout_s: float,
    timer: Callable[[], float] = time.monotonic,
) -> CallResult:
    """One timed provider call for one sample, then validation. Never raises for a provider failure."""
    inp = build_input(sample.snapshot)
    started = timer()
    try:
        result = provider.generate(inp, timeout_s=timeout_s)
    except ProviderError as exc:
        outcome = "schema_invalid" if exc.cause == FallbackCause.schema_invalid else "provider_error"
        return CallResult(sample.name, repeat, outcome, exc.cause.value, (timer() - started) * 1000)
    except (ValidationError, ValueError):
        return CallResult(sample.name, repeat, "schema_invalid", FallbackCause.schema_invalid.value,
                          (timer() - started) * 1000)
    except Exception as exc:  # noqa: BLE001 - a crash must not stop the whole run
        return CallResult(sample.name, repeat, "provider_error", f"crash:{type(exc).__name__}",
                          (timer() - started) * 1000)
    latency = (timer() - started) * 1000

    verdicts = validate_suggestions(result.output, inp.snapshot, inp.constraints)
    ideas = [v.suggestion for v in verdicts if v.suggestion is not None]
    reasons = [r for v in verdicts for r in v.reasons]
    return CallResult(
        sample=sample.name,
        repeat=repeat,
        outcome="ok",
        cause=None,
        latency_ms=latency,
        target_layer=result.output.target_layer,
        returned=len(result.output.suggestions),
        valid=len(ideas),
        reasons=reasons,
        input_tokens=result.input_tokens,
        output_tokens=result.output_tokens,
        feature_diversity=feature_diversity(ideas, inp.snapshot),
        pattern_overlap=pattern_overlap(ideas),
    )


# ---- a whole run ------------------------------------------------------------------------------------------


@dataclass
class Summary:
    calls: int
    #: share of calls that got any answer back (not a timeout, rate limit, outage or safety block)
    answered_rate: float | None
    #: share of the answers that had the right JSON shape. Calls with no answer do not count here.
    schema_valid_rate: float | None
    validator_pass_rate: float | None
    fallback_rate: float | None
    mean_latency_ms: float | None
    median_latency_ms: float | None
    max_latency_ms: float | None
    errors_by_cause: dict[str, int]
    top_rejection_reasons: list[tuple[str, int]]
    mean_ideas_per_answer: float | None
    full_answer_rate: float | None
    mean_feature_diversity: float | None
    mean_pattern_overlap: float | None
    target_layers: dict[str, int]
    mean_input_tokens: float | None
    mean_output_tokens: float | None


def _mean(values: Iterable[float | None]) -> float | None:
    kept = [v for v in values if v is not None]
    return statistics.fmean(kept) if kept else None


def summarize_calls(calls: Sequence[CallResult], max_suggestions: int = 3) -> Summary:
    """The report numbers for a list of calls. Rates are 0..1, or None when there is nothing to divide by."""
    n = len(calls)
    ok = [c for c in calls if c.outcome == "ok"]
    answered = [c for c in calls if c.outcome in ("ok", "schema_invalid")]
    returned = sum(c.returned for c in ok)
    # Latency of calls that got a reply. A rate-limit or outage error comes back in milliseconds and would make
    # the model look fast, so those calls are left out.
    latencies = [c.latency_ms for c in answered]
    return Summary(
        calls=n,
        answered_rate=len(answered) / n if n else None,
        schema_valid_rate=len(ok) / len(answered) if answered else None,
        validator_pass_rate=sum(c.valid for c in ok) / returned if returned else None,
        fallback_rate=sum(c.fallback for c in calls) / n if n else None,
        mean_latency_ms=_mean(latencies),
        median_latency_ms=statistics.median(latencies) if latencies else None,
        max_latency_ms=max(latencies) if latencies else None,
        errors_by_cause=dict(Counter(c.cause for c in calls if c.cause is not None)),
        top_rejection_reasons=Counter(r for c in calls for r in c.reasons).most_common(5),
        mean_ideas_per_answer=_mean(float(c.valid) for c in ok),
        full_answer_rate=sum(c.valid >= max_suggestions for c in ok) / len(ok) if ok else None,
        mean_feature_diversity=_mean(c.feature_diversity for c in calls),
        mean_pattern_overlap=_mean(c.pattern_overlap for c in calls),
        target_layers=dict(Counter(c.target_layer for c in ok if c.target_layer)),
        mean_input_tokens=_mean(c.input_tokens for c in calls),
        mean_output_tokens=_mean(c.output_tokens for c in calls),
    )


@dataclass
class Report:
    label: str
    provider: str
    model: str | None
    prompt_version: str | None
    calls: list[CallResult]
    summary: Summary
    #: planned calls that were not made because the run stopped early (see `stop_after_rate_limits`)
    skipped: int = 0
    stopped_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "label": self.label,
            "provider": self.provider,
            "model": self.model,
            "promptVersion": self.prompt_version,
            "skipped": self.skipped,
            "stoppedReason": self.stopped_reason,
            "summary": asdict(self.summary),
            "calls": [asdict(c) | {"fallback": c.fallback} for c in self.calls],
        }


@dataclass(frozen=True)
class Contender:
    """One thing being measured: a provider, with the prompt version it uses, under a label for the report."""

    label: str
    provider: AiProvider
    prompt_version: str | None = None


def evaluate(
    contenders: Sequence[Contender],
    samples: Sequence[Sample],
    *,
    repeats: int = 1,
    timeout_s: float = 60.0,
    delay_s: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
    timer: Callable[[], float] = time.monotonic,
    on_call: Callable[[str, CallResult], None] | None = None,
    stop_after_rate_limits: int = 2,
) -> list[Report]:
    """Run every sample against every contender and return one report per contender.

    Calls are interleaved (sample 1 for A then B, sample 2 for A then B...), so when two prompt versions are
    compared, a slow minute at the provider hurts both equally. `delay_s` waits between calls to stay inside
    free-tier rate limits.

    After `stop_after_rate_limits` rate-limited calls in a row (0 = never) the whole run stops: the quota is
    used up, so further calls would only add empty rows. The remaining calls are counted as skipped.
    """
    if repeats < 1:
        raise ValueError("repeats must be at least 1")
    results: dict[str, list[CallResult]] = {c.label: [] for c in contenders}
    planned = len(samples) * repeats * len(contenders)
    made = 0
    in_a_row = 0
    stopped: str | None = None
    first = True
    for sample in samples:
        for repeat in range(1, repeats + 1):
            for c in contenders:
                if stopped:
                    break
                if not first and delay_s > 0:
                    sleep(delay_s)
                first = False
                call = run_call(c.provider, sample, repeat=repeat, timeout_s=timeout_s, timer=timer)
                made += 1
                results[c.label].append(call)
                if on_call:
                    on_call(c.label, call)
                in_a_row = in_a_row + 1 if call.cause == FallbackCause.rate_limited.value else 0
                if stop_after_rate_limits and in_a_row >= stop_after_rate_limits and made < planned:
                    stopped = f"stopped after {in_a_row} rate-limited calls in a row (quota used up)"
    per_contender_planned = len(samples) * repeats
    return [
        Report(
            label=c.label,
            provider=c.provider.name,
            model=getattr(c.provider, "model", None),
            prompt_version=c.prompt_version,
            calls=results[c.label],
            summary=summarize_calls(results[c.label]),
            skipped=per_contender_planned - len(results[c.label]),
            stopped_reason=stopped,
        )
        for c in contenders
    ]
