"""Task 47: Evaluation_Harness (Req 22.10, 22.11, P1).

Only the mock and rule-based providers are used, and sockets stay blocked, so no test calls Gemini.
"""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from app.ai.orchestrator import AiOrchestrator
from app.ai.providers.mock import MockProvider
from app.ai.providers.rule_based import RuleBasedProvider
from app.eval import __main__ as cli
from app.eval.harness import (
    CORPUS_FILE,
    EMPTY_MEMORY,
    CallResult,
    Contender,
    build_input,
    evaluate,
    feature_diversity,
    load_corpus,
    pattern_overlap,
    run_call,
    summarize_calls,
)
from app.eval.report import render_json, render_text, summary_table
from app.schemas.ai import FallbackCause, LlmOutput, LlmSuggestion

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "scripts"))
import gen_eval_corpus  # noqa: E402

RULE = RuleBasedProvider()


def rule_output(inp) -> LlmOutput:
    return RULE.generate(inp, timeout_s=1).output


def rule_mock(**kw) -> MockProvider:
    return MockProvider(rule_output, latency_ms=0, **kw)


class FakeTimer:
    """Each call to the timer moves time forward by `step` seconds, so every provider call 'takes' `step`."""

    def __init__(self, step: float = 0.5) -> None:
        self.now = 0.0
        self.step = step

    def __call__(self) -> float:
        self.now += self.step
        return self.now


SAMPLES = load_corpus()


# ---- corpus ----

def test_corpus_has_at_least_10_valid_unique_samples_covering_the_edge_cases():
    assert len(SAMPLES) >= 10  # Req 22.10
    names = {s.name for s in SAMPLES}
    assert len(names) == len(SAMPLES)
    snaps = [s.snapshot for s in SAMPLES]
    assert any(s.loop_bars == 1 for s in snaps) and any(s.loop_bars == 8 for s in snaps)
    assert any(s.scale == "natural_minor" for s in snaps) and any(s.scale == "major" for s in snaps)
    assert any(set(s.missing_layers) == {"drums", "bass", "chords", "melody"} for s in snaps)  # empty song
    assert any(s.missing_layers == [] for s in snaps)  # every layer present
    assert min(s.bpm for s in snaps) <= 75 and max(s.bpm for s in snaps) >= 160


def test_committed_corpus_matches_the_generator():
    assert CORPUS_FILE.read_text(encoding="utf-8") == gen_eval_corpus.render()


def test_build_input_is_what_the_app_builds():
    snap = SAMPLES[2].snapshot
    assert build_input(snap) == AiOrchestrator._build_input("recommend", snap, EMPTY_MEMORY, None, None)
    inp = build_input(snap)
    assert inp.constraints.candidate_layers[: len(snap.missing_layers)] == snap.missing_layers  # missing first
    assert inp.constraints.blocked_features == {} and inp.memory.recent == []


# ---- one call ----

def test_a_good_answer_is_ok_with_its_numbers():
    c = run_call(rule_mock(input_tokens=100, output_tokens=40), SAMPLES[2], timeout_s=5, timer=FakeTimer(0.25))
    assert c.outcome == "ok" and c.cause is None and not c.fallback
    assert c.valid == c.returned == 3 and c.reasons == []
    assert c.latency_ms == pytest.approx(250)
    assert c.input_tokens == 100 and c.output_tokens == 40
    assert c.target_layer == "bass"
    assert c.feature_diversity is not None and 0 <= c.feature_diversity <= 1
    assert c.pattern_overlap is not None and 0 <= c.pattern_overlap <= 1


def test_rejected_ideas_are_counted_with_their_reason_codes():
    def bad_titles(inp):
        out = rule_output(inp)
        first = out.suggestions[0].model_copy(update={"title": ""})
        return out.model_copy(update={"suggestions": [first, *out.suggestions[1:]]})

    c = run_call(MockProvider(bad_titles), SAMPLES[2], timeout_s=5)
    assert c.outcome == "ok" and c.returned == 3 and c.valid == 2
    assert "title_length" in c.reasons


@pytest.mark.parametrize(
    ("step", "outcome", "cause"),
    [
        (FallbackCause.schema_invalid, "schema_invalid", "schema_invalid"),
        (FallbackCause.timeout, "provider_error", "timeout"),
        (FallbackCause.rate_limited, "provider_error", "rate_limited"),
        (FallbackCause.network_error, "provider_error", "network_error"),
        (FallbackCause.safety_block, "provider_error", "safety_block"),
    ],
)
def test_provider_failures_never_raise(step, outcome, cause):
    c = run_call(MockProvider([step]), SAMPLES[0], timeout_s=5)
    assert (c.outcome, c.cause, c.valid, c.returned) == (outcome, cause, 0, 0)
    assert c.fallback


def test_a_crash_or_malformed_body_is_recorded_not_raised():
    class Crashing:
        name = "crashy"

        def generate(self, inp, *, timeout_s):
            raise RuntimeError("secret detail that must not be shown")

    class Malformed:
        name = "bad"

        def generate(self, inp, *, timeout_s):
            LlmOutput.model_validate({"nope": 1})  # raises ValidationError

    crash = run_call(Crashing(), SAMPLES[0], timeout_s=5)
    assert crash.outcome == "provider_error" and crash.cause == "crash:RuntimeError"
    bad = run_call(Malformed(), SAMPLES[0], timeout_s=5)
    assert bad.outcome == "schema_invalid"


# ---- variety ----

def sugg(notes=None, drums=None, layer="bass") -> LlmSuggestion:
    return LlmSuggestion.model_validate({
        "layer": layer, "title": "T", "plainDescription": "D", "rationale": "120 BPM", "citedDecisionIds": [],
        "notes": notes, "drumSteps": drums,
    })


def notes(*pairs):
    return [{"pitch": p, "startStep": s, "lengthSteps": 1, "velocity": 90} for p, s in pairs]


def test_identical_ideas_have_no_difference_and_full_overlap():
    a = sugg(notes((40, 0), (43, 4)))
    snap = SAMPLES[2].snapshot
    assert feature_diversity([a, a], snap) == 0
    assert pattern_overlap([a, a]) == 1


def test_disjoint_ideas_have_no_overlap_and_one_idea_has_no_score():
    a = sugg(notes((40, 0), (43, 4)))
    b = sugg(notes((50, 8), (52, 12)))
    assert pattern_overlap([a, b]) == 0
    assert feature_diversity([a], SAMPLES[2].snapshot) is None and pattern_overlap([a]) is None
    drum = lambda k: {"kick": k, "snare": [], "closed_hat": [], "open_hat": []}  # noqa: E731
    assert pattern_overlap([sugg(drums=drum([0, 8]), layer="drums"), sugg(drums=drum([0, 4]), layer="drums")]) == pytest.approx(1 / 3)


note_lists = st.lists(st.tuples(st.integers(28, 60), st.integers(0, 63)), min_size=1, max_size=12, unique=True)


@settings(max_examples=100)
@given(st.lists(note_lists, min_size=2, max_size=4))
def test_variety_scores_stay_between_0_and_1_and_ignore_order(lists):
    ideas = [sugg(notes(*pairs)) for pairs in lists]
    snap = SAMPLES[2].snapshot
    d, o = feature_diversity(ideas, snap), pattern_overlap(ideas)
    assert 0 <= d <= 1 and 0 <= o <= 1
    assert feature_diversity(list(reversed(ideas)), snap) == pytest.approx(d)
    assert pattern_overlap(list(reversed(ideas))) == pytest.approx(o)


# ---- summary ----

def call(outcome="ok", cause=None, latency=1000.0, returned=3, valid=3, reasons=(), fd=None, po=None, layer="bass"):
    ok = outcome == "ok"
    return CallResult("s", 1, outcome, cause, latency, layer if ok else None, returned if ok else 0, valid if ok else 0,
                      list(reasons), None, None, fd, po)


def test_summary_rates():
    calls = [
        call(valid=3, fd=0.5, po=0.2),
        call(valid=1, returned=3, reasons=["scale_fit", "scale_fit"], latency=3000),
        call("schema_invalid", "schema_invalid", latency=2000),
        call("provider_error", "rate_limited", latency=5),
    ]
    s = summarize_calls(calls)
    assert s.calls == 4
    assert s.answered_rate == 0.75  # the rate-limited call got no reply
    assert s.schema_valid_rate == pytest.approx(2 / 3)
    assert s.validator_pass_rate == pytest.approx(4 / 6)
    assert s.fallback_rate == 0.5
    assert s.mean_latency_ms == pytest.approx(2000)  # the 5 ms rate-limit error is left out
    assert s.max_latency_ms == 3000
    assert s.mean_ideas_per_answer == 2.0 and s.full_answer_rate == 0.5
    assert s.mean_feature_diversity == 0.5 and s.mean_pattern_overlap == 0.2
    assert s.top_rejection_reasons == [("scale_fit", 2)]
    assert s.errors_by_cause == {"schema_invalid": 1, "rate_limited": 1}
    assert s.target_layers == {"bass": 2}


def test_summary_of_nothing_is_empty_not_an_error():
    s = summarize_calls([])
    assert s.calls == 0 and s.schema_valid_rate is None and s.fallback_rate is None and s.mean_latency_ms is None
    failed = summarize_calls([call("provider_error", "timeout")])
    assert failed.answered_rate == 0 and failed.schema_valid_rate is None and failed.mean_latency_ms is None


# ---- a run ----

def test_two_contenders_are_interleaved_and_delayed_between_calls():
    order: list[str] = []
    waits: list[float] = []
    reports = evaluate(
        [Contender("A", rule_mock(), "v1"), Contender("B", rule_mock(), "v2")],
        SAMPLES[:3], repeats=2, delay_s=1.5, sleep=waits.append,
        on_call=lambda label, c: order.append(f"{label}:{c.sample}:{c.repeat}"),
    )
    names = [s.name for s in SAMPLES[:3]]
    assert order[:4] == [f"A:{names[0]}:1", f"B:{names[0]}:1", f"A:{names[0]}:2", f"B:{names[0]}:2"]
    assert len(order) == 12 and waits == [1.5] * 11
    assert [r.label for r in reports] == ["A", "B"] and all(len(r.calls) == 6 for r in reports)
    assert reports[0].prompt_version == "v1" and reports[0].skipped == 0 and reports[0].stopped_reason is None


def test_run_stops_when_the_quota_is_used_up():
    provider = MockProvider([rule_output(build_input(SAMPLES[0].snapshot)), FallbackCause.rate_limited])
    [report] = evaluate([Contender("g", provider)], SAMPLES[:6])
    assert provider.call_count == 3  # one ok, then two rate limits in a row
    assert report.skipped == 3 and "rate-limited" in (report.stopped_reason or "")
    assert "incomplete" in render_text([report])


def test_never_stopping_runs_everything():
    provider = MockProvider([FallbackCause.rate_limited])
    [report] = evaluate([Contender("g", provider)], SAMPLES[:4], stop_after_rate_limits=0)
    assert provider.call_count == 4 and report.skipped == 0


def test_repeats_must_be_positive():
    with pytest.raises(ValueError):
        evaluate([Contender("g", rule_mock())], SAMPLES[:1], repeats=0)


# ---- report ----

def test_comparison_table_marks_better_and_worse():
    good = evaluate([Contender("v1", rule_mock())], SAMPLES[:2])[0]
    bad = evaluate([Contender("v2", MockProvider([FallbackCause.schema_invalid]))], SAMPLES[:2])[0]
    table = summary_table([good, bad])
    assert "v2 vs v1" in table
    fallback_row = next(line for line in table.splitlines() if line.startswith("Fallback rate"))
    assert fallback_row.rstrip().endswith("worse")


def test_json_report_holds_every_call_and_no_prompt_text():
    [report] = evaluate([Contender("rule", rule_mock())], SAMPLES[:2])
    data = render_json([report], {"repeats": 1})
    text = json.dumps(data)
    assert data["reports"][0]["summary"]["calls"] == 2 and len(data["reports"][0]["calls"]) == 2
    assert "fallback" in data["reports"][0]["calls"][0]
    assert "Recommend what to add next" not in text and "notes" not in data["reports"][0]["calls"][0]


# ---- command line ----

@pytest.fixture
def clean_env(monkeypatch):
    for key in ("GEMINI_API_KEY", "GEMINI_MODEL", "AI_PROVIDER", "PROMPT_VERSION"):
        monkeypatch.delenv(key, raising=False)
    return monkeypatch


def run_cli(args):
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(args, out=out, err=err, sleep=lambda s: None)
    return code, out.getvalue(), err.getvalue()


def test_cli_dry_run_with_the_mock_writes_a_report(clean_env, tmp_path):
    target = tmp_path / "result.json"
    code, out, err = run_cli(["--provider", "mock", "--samples", "demo_no_bass,minor_key", "--out", str(target)])
    assert code == 0
    assert "Validator pass rate" in out and "demo_no_bass" in out
    data = json.loads(target.read_text(encoding="utf-8"))
    assert data["meta"]["samples"] == ["demo_no_bass", "minor_key"] and data["meta"]["delaySeconds"] == 0
    assert data["reports"][0]["summary"]["calls"] == 2


def test_cli_compare_runs_two_versions(clean_env):
    code, out, _ = run_cli(["--provider", "mock", "--compare", "v1", "v2", "--samples", "empty_song", "--brief"])
    assert code == 0 and "v2 vs v1" in out and "Per sample" not in out
    assert run_cli(["--provider", "mock", "--compare", "v1", "v1"])[0] == 2


def test_cli_lists_samples_and_rejects_unknown_ones(clean_env):
    code, out, _ = run_cli(["--list-samples"])
    assert code == 0 and "one_bar_loop" in out and "1 bar," in out
    code, _, err = run_cli(["--provider", "mock", "--samples", "nope"])
    assert code == 2 and "unknown sample" in err
    assert run_cli(["--provider", "mock", "--repeats", "0"])[0] == 2


def test_cli_gemini_without_a_key_stops_before_any_request(clean_env):
    code, _, err = run_cli(["--provider", "gemini", "--yes"])
    assert code == 2 and "GEMINI_API_KEY" in err


def test_cli_gemini_asks_first_and_never_prints_the_key(clean_env, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key-123456")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-test")
    monkeypatch.setattr(sys, "stdin", io.StringIO())  # not a terminal
    code, out, err = run_cli(["--provider", "gemini"])
    assert code == 2 and "--yes" in err
    assert "fake-key-123456" not in out + err


def test_confirm():
    ns = cli.parse_args([])
    assert cli.confirm(5, ns, ask=lambda _: "y", interactive=True) is True
    assert cli.confirm(5, ns, ask=lambda _: "", interactive=True) is False
    assert cli.confirm(5, cli.parse_args(["--yes"]), interactive=False) is True
    with pytest.raises(cli.ConfigProblem):
        cli.confirm(5, ns, interactive=False)


def test_env_file_reader(tmp_path):
    f = tmp_path / ".env"
    f.write_text(
        "# comment\n\nA=1\nexport B=two\nC=\"quoted value\"\nD='single'\nEXISTING=new\nnot a line\n",
        encoding="utf-8",
    )
    env = {"EXISTING": "old"}
    assert cli.load_env_file(f, env) == 4
    assert env == {"EXISTING": "old", "A": "1", "B": "two", "C": "quoted value", "D": "single"}
    with pytest.raises(cli.ConfigProblem):
        cli.load_env_file(tmp_path / "missing", {})
