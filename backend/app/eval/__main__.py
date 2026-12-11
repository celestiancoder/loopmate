"""Command line for the Evaluation_Harness (Req 22.10, 22.11, P1; task 47).

Examples (from backend/):

    python -m app.eval --provider mock                      # dry run, no network, proves the tool works
    python -m app.eval --env-file .env --yes                # real Gemini, prompt version from PROMPT_VERSION
    python -m app.eval --env-file .env --compare v1 v2 --yes   # two prompt folders side by side
    python -m app.eval --env-file .env --samples demo_no_bass,minor_key --repeats 3 --yes
    python -m app.eval --env-file .env --yes --out eval-results.json

Or inside Docker, where backend/.env is already loaded:  docker compose run --rm --no-deps api python -m app.eval --yes

A real Gemini run makes one request per sample, per repeat and per prompt version, so it uses your free-tier
quota. It asks before starting unless you pass --yes. It writes nothing to the database.
Exit codes: 0 done, 2 bad arguments or configuration, 3 the user said no.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path
from typing import Any

from app.config import Settings
from app.eval.harness import Contender, Sample, evaluate, load_corpus
from app.eval.report import render_json, render_text

GEMINI_DEFAULT_DELAY_S = 6.0  # about 10 requests a minute, inside the usual free-tier limit


class ConfigProblem(Exception):
    """Bad arguments or configuration. The message is safe to print (it never holds a key)."""


def load_env_file(path: Path, environ: dict[str, str] | None = None) -> int:
    """Read KEY=VALUE lines into the environment without overriding values already set. Returns how many were set.

    A tiny reader on purpose (no new dependency): `#` comments, blank lines, optional `export `, and values in
    single or double quotes. Values are never printed.
    """
    env = os.environ if environ is None else environ
    if not path.is_file():
        raise ConfigProblem(f"env file not found: {path}")
    count = 0
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):]
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and key not in env:
            env[key] = value
            count += 1
    return count


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="python -m app.eval", description="Measure the AI co-producer on fixed sample songs.")
    p.add_argument("--provider", choices=["gemini", "rule_based", "mock"], help="default: AI_PROVIDER from the environment")
    p.add_argument("--prompt-version", help="prompt folder to use, default: PROMPT_VERSION (v1)")
    p.add_argument("--compare", nargs=2, metavar=("A", "B"), help="compare two prompt versions side by side")
    p.add_argument("--samples", help="comma-separated sample names, default: all")
    p.add_argument("--list-samples", action="store_true", help="print the sample songs and exit")
    p.add_argument("--repeats", type=int, default=1, help="calls per sample (Gemini varies, 2 or 3 gives steadier numbers)")
    p.add_argument("--delay", type=float, help=f"seconds between calls, default {GEMINI_DEFAULT_DELAY_S:g} for Gemini, else 0")
    p.add_argument("--timeout", type=float, help="seconds per call, default AI_TIMEOUT_SECONDS capped at 120")
    p.add_argument("--env-file", type=Path, help="read settings from this file first (for example .env)")
    p.add_argument("--out", type=Path, help="also write the full results as JSON to this file")
    p.add_argument("--brief", action="store_true", help="only the summary table, no per-sample rows")
    p.add_argument("--yes", action="store_true", help="do not ask before making real Gemini requests")
    return p.parse_args(argv)


def pick_samples(all_samples: list[Sample], names: str | None) -> list[Sample]:
    if not names:
        return all_samples
    wanted = [n.strip() for n in names.split(",") if n.strip()]
    by_name = {s.name: s for s in all_samples}
    unknown = [n for n in wanted if n not in by_name]
    if unknown:
        raise ConfigProblem(f"unknown sample(s): {', '.join(unknown)}. Use --list-samples to see them.")
    return [by_name[n] for n in wanted]


def build_provider(name: str, settings: Settings):
    if name == "mock":
        # A dry run: the mock replays the rule-based answer, so the report has real-looking rows.
        from app.ai.providers.mock import MockProvider
        from app.ai.providers.rule_based import RuleBasedProvider

        rule = RuleBasedProvider()
        return MockProvider(lambda inp: rule.generate(inp, timeout_s=1).output, latency_ms=0, model="mock")
    if name == "gemini" and not (settings.gemini_api_key and settings.gemini_model):
        raise ConfigProblem("Gemini needs GEMINI_API_KEY and GEMINI_MODEL. Pass --env-file .env or set them.")
    from app.ai.providers.registry import ProviderConfigError, get_provider

    try:
        return get_provider(settings.model_copy(update={"ai_provider": name}))
    except ProviderConfigError as exc:
        raise ConfigProblem(str(exc)) from None


def build_contenders(args: argparse.Namespace, settings: Settings) -> list[Contender]:
    name = (args.provider or settings.ai_provider or "gemini").strip().lower()
    versions = list(args.compare) if args.compare else [args.prompt_version or settings.prompt_version]
    if args.compare and args.compare[0] == args.compare[1]:
        raise ConfigProblem("--compare needs two different prompt versions")
    contenders = []
    for version in versions:
        provider = build_provider(name, settings.model_copy(update={"prompt_version": version}))
        uses_prompt = name == "gemini"
        label = version if args.compare else name
        contenders.append(Contender(label=label, provider=provider, prompt_version=version if uses_prompt else None))
    return contenders


def confirm(planned_calls: int, args: argparse.Namespace, ask=input, interactive: bool | None = None) -> bool:
    if args.yes:
        return True
    tty = sys.stdin.isatty() if interactive is None else interactive
    if not tty:
        raise ConfigProblem(f"this would make {planned_calls} real Gemini requests. Pass --yes to go ahead.")
    answer = ask(f"This makes {planned_calls} real Gemini requests and uses your quota. Continue? [y/N] ")
    return answer.strip().lower() in ("y", "yes")


def main(argv: list[str] | None = None, *, out=sys.stdout, err=sys.stderr, sleep=None) -> int:
    args = parse_args(argv)
    try:
        if args.env_file:
            load_env_file(args.env_file)
        settings = Settings()
        samples = load_corpus()
        if args.list_samples:
            for s in samples:
                bars = f"{s.snapshot.loop_bars} bar" + ("" if s.snapshot.loop_bars == 1 else "s")
                print(f"{s.name:<18} {bars}, {s.snapshot.bpm} BPM. {s.description}", file=out)
            return 0
        samples = pick_samples(samples, args.samples)
        if args.repeats < 1:
            raise ConfigProblem("--repeats must be at least 1")
        contenders = build_contenders(args, settings)
        is_gemini = contenders[0].provider.name == "gemini"
        planned = len(samples) * args.repeats * len(contenders)
        if is_gemini and not confirm(planned, args):
            print("Stopped. No requests were made.", file=err)
            return 3
    except ConfigProblem as exc:
        print(f"error: {exc}", file=err)
        return 2

    delay = args.delay if args.delay is not None else (GEMINI_DEFAULT_DELAY_S if is_gemini else 0.0)
    timeout = args.timeout if args.timeout is not None else float(min(settings.ai_timeout_seconds, 120))
    started = dt.datetime.now(dt.UTC)
    done = 0

    def progress(label: str, call) -> None:
        nonlocal done
        done += 1
        result = "ok" if call.outcome == "ok" else call.cause
        print(f"  [{done}/{planned}] {label} {call.sample} #{call.repeat}: {result}, {call.valid} valid, "
              f"{call.latency_ms / 1000:.1f} s", file=err)

    print(f"Running {planned} call(s) on {len(samples)} sample(s)...", file=err)
    kwargs: dict[str, Any] = {"repeats": args.repeats, "timeout_s": timeout, "delay_s": delay, "on_call": progress}
    if sleep is not None:
        kwargs["sleep"] = sleep
    reports = evaluate(contenders, samples, **kwargs)
    print(render_text(reports, details=not args.brief), file=out)

    if args.out:
        meta = {
            "startedAt": started.isoformat(),
            "finishedAt": dt.datetime.now(dt.UTC).isoformat(),
            "samples": [s.name for s in samples],
            "repeats": args.repeats,
            "timeoutSeconds": timeout,
            "delaySeconds": delay,
        }
        args.out.write_text(json.dumps(render_json(reports, meta), indent=2), encoding="utf-8")
        print(f"\nWrote {args.out}", file=err)
    return 0


if __name__ == "__main__":
    sys.exit(main())
