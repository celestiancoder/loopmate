"""Plain-text and JSON output of the Evaluation_Harness (task 47). Pure formatting, no I/O."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from app.eval.harness import Report, Summary

# (label, attribute, kind). kind: "rate" prints a percentage, "ms" milliseconds, "num" two decimals.
METRICS: tuple[tuple[str, str, str], ...] = (
    ("Calls", "calls", "int"),
    ("Answered", "answered_rate", "rate"),
    ("Schema-valid rate", "schema_valid_rate", "rate"),
    ("Validator pass rate", "validator_pass_rate", "rate"),
    ("Fallback rate", "fallback_rate", "rate"),
    ("Mean latency", "mean_latency_ms", "ms"),
    ("Median latency", "median_latency_ms", "ms"),
    ("Max latency", "max_latency_ms", "ms"),
    ("Ideas per answer", "mean_ideas_per_answer", "num"),
    ("Answers with 3 ideas", "full_answer_rate", "rate"),
    ("Feature difference", "mean_feature_diversity", "rate"),
    ("Pattern overlap", "mean_pattern_overlap", "rate"),
    ("Input tokens (mean)", "mean_input_tokens", "int"),
    ("Output tokens (mean)", "mean_output_tokens", "int"),
)

# Higher is better for these, lower is better for the others. Used only for the comparison arrow.
HIGHER_IS_BETTER = {
    "answered_rate", "schema_valid_rate", "validator_pass_rate", "mean_ideas_per_answer", "full_answer_rate",
    "mean_feature_diversity",
}
LOWER_IS_BETTER = {"fallback_rate", "mean_latency_ms", "median_latency_ms", "max_latency_ms", "mean_pattern_overlap"}

LEGEND = (
    "Answered: calls that got any reply (not an outage, timeout or rate limit). Schema-valid: replies with the\n"
    "right JSON shape. Validator pass: share of returned ideas that passed the music checks. Ideas per answer\n"
    "and 3-idea answers count only schema-valid replies. Latency counts only calls that got a reply.\n"
    "Fallback: calls that gave the user nothing from this provider (the app would use the rule-based\n"
    "helper). Feature difference: how many of density, span, register and rhythm differ between\n"
    "two ideas in one answer (higher = more varied). Pattern overlap: shared notes or drum hits between two\n"
    "ideas (lower = more varied). One call per sample and repeat, no retry, no cache."
)


def fmt(value: Any, kind: str) -> str:
    if value is None:
        return "-"
    if kind == "rate":
        return f"{value * 100:.0f}%"
    if kind == "ms":
        return f"{value / 1000:.1f} s" if value >= 1000 else f"{value:.0f} ms"
    if kind == "int":
        return f"{value:.0f}"
    return f"{value:.2f}"


def _table(rows: list[list[str]]) -> str:
    widths = [max(len(r[i]) for r in rows) for i in range(len(rows[0]))]
    lines = ["  ".join(cell.ljust(widths[i]) for i, cell in enumerate(r)).rstrip() for r in rows]
    lines.insert(1, "  ".join("-" * w for w in widths))
    return "\n".join(lines)


def _arrow(attr: str, a: float | None, b: float | None) -> str:
    if a is None or b is None or abs(a - b) < 1e-9:
        return ""
    better = (b > a) if attr in HIGHER_IS_BETTER else (b < a) if attr in LOWER_IS_BETTER else None
    return "" if better is None else ("better" if better else "worse")


def summary_table(reports: Sequence[Report]) -> str:
    """Metrics side by side, one column per report. With two reports a last column says which is better."""
    header = ["Metric", *(r.label for r in reports)]
    if len(reports) == 2:
        header.append(f"{reports[1].label} vs {reports[0].label}")
    rows = [header]
    for title, attr, kind in METRICS:
        values = [getattr(r.summary, attr) for r in reports]
        row = [title, *(fmt(v, kind) for v in values)]
        if len(reports) == 2:
            row.append(_arrow(attr, values[0], values[1]))
        rows.append(row)
    return _table(rows)


def sample_table(report: Report) -> str:
    """One row per call: what each sample song got."""
    rows = [["Sample", "Run", "Result", "Layer", "Valid/returned", "Latency", "Feature diff", "Rejections"]]
    for c in report.calls:
        result = "ok" if c.outcome == "ok" else c.cause or c.outcome
        reasons = ", ".join(sorted(set(c.reasons))) or "-"
        rows.append([
            c.sample, str(c.repeat), result, c.target_layer or "-", f"{c.valid}/{c.returned}",
            fmt(c.latency_ms, "ms"), fmt(c.feature_diversity, "rate"), reasons,
        ])
    return _table(rows)


def _issues(summary: Summary) -> list[str]:
    lines = []
    if summary.errors_by_cause:
        lines.append("Failed calls: " + ", ".join(f"{k} x{v}" for k, v in sorted(summary.errors_by_cause.items())))
    if summary.top_rejection_reasons:
        lines.append("Most common rejection reasons: " + ", ".join(f"{k} x{v}" for k, v in summary.top_rejection_reasons))
    if summary.target_layers:
        lines.append("Layers chosen: " + ", ".join(f"{k} x{v}" for k, v in sorted(summary.target_layers.items())))
    return lines


def render_text(reports: Sequence[Report], *, details: bool = True) -> str:
    parts = []
    for r in reports:
        model = f", model {r.model}" if r.model else ""
        prompt = f", prompt {r.prompt_version}" if r.prompt_version else ""
        parts.append(f"[{r.label}] provider {r.provider}{model}{prompt}")
        if r.stopped_reason:
            parts.append(f"  WARNING: {r.stopped_reason}. {r.skipped} planned call(s) were not made, so these numbers are incomplete.")
        parts.extend(f"  {line}" for line in _issues(r.summary))
    parts.append("")
    parts.append(summary_table(reports))
    if details:
        for r in reports:
            parts.append("")
            parts.append(f"Per sample: {r.label}")
            parts.append(sample_table(r))
    parts.append("")
    parts.append(LEGEND)
    return "\n".join(parts)


def render_json(reports: Sequence[Report], meta: dict[str, Any]) -> dict[str, Any]:
    return {"meta": meta, "reports": [r.to_dict() for r in reports]}
