"""Write the Evaluation_Harness sample songs to app/eval/corpus.json (task 47.1, Req 22.10).

Usage (from backend/):  .venv/Scripts/python scripts/gen_eval_corpus.py

The songs are FIXED on purpose: every run of the harness uses the same input, so a change in the numbers
comes from a prompt or model change and not from different songs. Each entry is a Composition_Snapshot in
the same wire format the browser sends, so the harness exercises the real input path.
tests/test_eval_harness.py checks that the committed file still equals what this script writes.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "eval" / "corpus.json"
LAYERS = ("drums", "bass", "chords", "melody")
STEPS_PER_BAR = 16


def drums(bars: int, kick=(), snare=(), closed_hat=(), open_hat=()) -> dict:
    """One bar's pattern (steps 0..15), repeated across the loop like the browser does."""
    lanes = {"kick": kick, "snare": snare, "closed_hat": closed_hat, "open_hat": open_hat}
    return {
        lane: [bar * STEPS_PER_BAR + s for bar in range(bars) for s in sorted(set(steps))]
        for lane, steps in lanes.items()
    }


def track(kind: str, notes_per_bar: float = 0, bars: int = 4, low: int = 0, high: int = 0, vel: int = 90) -> dict:
    count = round(notes_per_bar * bars)
    if kind == "drums" or count == 0:
        return {"type": kind, "noteCount": 0, "lowestPitch": None, "highestPitch": None,
                "avgVelocity": None, "notesPerBar": 0}
    return {"type": kind, "noteCount": count, "lowestPitch": low, "highestPitch": high,
            "avgVelocity": vel, "notesPerBar": round(count / bars, 2)}


def song(name: str, description: str, *, bpm: int, key: int, scale: str, bars: int,
         tracks: list[dict], chords: list[list[str]] | None = None, drum_steps: dict | None = None) -> dict:
    steps = drum_steps or drums(bars)
    has_drums = any(steps[lane] for lane in steps)
    present = {t["type"] for t in tracks if t["noteCount"] > 0}
    missing = [layer for layer in LAYERS if (not has_drums if layer == "drums" else layer not in present)]
    return {
        "name": name,
        "description": description,
        "snapshot": {
            "snapshotVersion": 1, "bpm": bpm, "key": key, "scale": scale, "loopBars": bars, "tracks": tracks,
            "chordsPerBar": chords or [[] for _ in range(bars)], "drumSteps": steps, "missingLayers": missing,
        },
    }


BACKBEAT = {"kick": (0, 8), "snare": (4, 12), "closed_hat": (0, 2, 4, 6, 8, 10, 12, 14)}


def corpus() -> list[dict]:
    return [
        song("empty_song", "Nothing yet: what does it suggest first?",
             bpm=120, key=0, scale="major", bars=4, tracks=[]),
        song("drums_only", "A basic backbeat and nothing else.",
             bpm=100, key=0, scale="major", bars=4, tracks=[track("drums")], drum_steps=drums(4, **BACKBEAT)),
        song("demo_no_bass", "Like the demo: drums and chords, no bass.",
             bpm=120, key=0, scale="major", bars=4,
             tracks=[track("drums"), track("chords", 3, 4, 48, 67, 85)],
             chords=[["C"], ["G"], ["Am"], ["F"]], drum_steps=drums(4, **BACKBEAT)),
        song("minor_key", "A minor with drums and chords: notes must fit a minor scale.",
             bpm=92, key=9, scale="natural_minor", bars=4,
             tracks=[track("drums"), track("chords", 3, 4, 45, 64, 80)],
             chords=[["Am"], ["F"], ["C"], ["G"]], drum_steps=drums(4, kick=(0, 10), snare=(4, 12))),
        song("slow_chords", "70 BPM, E minor chords only: room for long notes.",
             bpm=70, key=4, scale="natural_minor", bars=4,
             tracks=[track("chords", 3, 4, 47, 67, 75)], chords=[["Em"], ["C"], ["G"], ["D"]]),
        song("fast_drums_bass", "174 BPM in D minor with drums and bass, no chords.",
             bpm=174, key=2, scale="natural_minor", bars=4,
             tracks=[track("drums"), track("bass", 4, 4, 38, 50, 100)],
             drum_steps=drums(4, kick=(0, 10), snare=(4, 12), closed_hat=(0, 2, 4, 6, 8, 10, 12, 14))),
        song("one_bar_loop", "The shortest loop: 1 bar, so 16 steps in total.",
             bpm=95, key=7, scale="major", bars=1, tracks=[track("drums")],
             drum_steps=drums(1, kick=(0, 6, 8), snare=(4, 12))),
        song("eight_bar_loop", "The longest loop: 8 bars of G major chords.",
             bpm=110, key=7, scale="major", bars=8, tracks=[track("chords", 3, 8, 43, 66, 85)],
             chords=[["G"], ["D"], ["Em"], ["C"], ["G"], ["D"], ["Em"], ["C"]]),
        song("almost_complete", "F major with drums, bass and chords: only the melody is missing.",
             bpm=118, key=5, scale="major", bars=4,
             tracks=[track("drums"), track("bass", 4, 4, 41, 53, 95), track("chords", 3, 4, 53, 72, 85)],
             chords=[["F"], ["C"], ["Dm"], ["C"]], drum_steps=drums(4, **BACKBEAT)),
        song("full_song", "Every layer is there: it can only improve one.",
             bpm=124, key=0, scale="major", bars=4,
             tracks=[track("drums"), track("bass", 4, 4, 36, 48, 100), track("chords", 3, 4, 48, 67, 85),
                     track("melody", 6, 4, 64, 79, 90)],
             chords=[["C"], ["Am"], ["F"], ["G"]], drum_steps=drums(4, **BACKBEAT)),
        song("melody_only", "A major with only a melody: chords and rhythm are missing.",
             bpm=105, key=9, scale="major", bars=4, tracks=[track("melody", 5, 4, 64, 81, 88)]),
        song("sparse_hats", "B minor at 85 BPM with chords and only hi-hats.",
             bpm=85, key=11, scale="natural_minor", bars=4,
             tracks=[track("drums"), track("chords", 3, 4, 47, 66, 80)],
             chords=[["Bm"], ["G"], ["D"], ["A"]], drum_steps=drums(4, closed_hat=(0, 4, 8, 12), open_hat=(14,))),
    ]


def render() -> str:
    return json.dumps({"version": 1, "samples": corpus()}, indent=2) + "\n"


def main() -> None:
    OUT.write_text(render(), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(corpus())} samples)")


if __name__ == "__main__":
    sys.exit(main())
