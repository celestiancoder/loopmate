"""Prompt loader: versioned templates, strict Jinja2 rendering, params (Req 10.12, 22.9)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from hypothesis import given, settings, strategies as st

from app.ai import prompts
from app.ai.prompts import PromptError, load_prompts, make_renderer, render_prompt, render_template
from app.ai.providers.gemini import create_provider
from app.ai.providers.registry import ProviderConfigError
from app.schemas.ai import LlmInput
from tests.test_ai_providers import make_input

KEY = "test-key-123"


def refine_input(instruction: str) -> LlmInput:
    d = make_input().model_dump(by_alias=True, mode="json")
    base = {
        "layer": "drums", "title": "Basic beat", "plainDescription": "A steady beat.",
        "rationale": "Fits 120 BPM.", "citedDecisionIds": [], "notes": None,
        "drumSteps": {"kick": [0, 8], "snare": [4, 12], "closed_hat": [0, 4], "open_hat": []},
    }
    d["task"] = "refine"
    d["refinement"] = {"instruction": instruction, "baseSuggestion": base}
    return LlmInput.model_validate(d)


def test_prompt_version_exposed_and_params_parsed():
    b = load_prompts("v1")
    assert b.version == "v1" and prompts.prompt_version("v1") == "v1"
    assert (b.params.temperature, b.params.top_p, b.params.max_output_tokens) == (0.9, 0.95, 6144)
    assert b.params.response_mime_type == "application/json"
    assert load_prompts("v1") is b  # cached: loaded once


def test_recommend_renders_with_real_files():
    inp = make_input()
    r = render_prompt(inp, load_prompts("v1"))
    assert "{{" not in r.user and "{%" not in r.user
    assert inp.model_dump_json(by_alias=True) in r.user
    assert f"The loop is {inp.constraints.loop_steps} steps long" in r.user
    assert "up to 3" in r.user
    assert "targetLayer" in r.user  # schema hint present
    assert "Example input:" in r.user
    assert r.system.startswith("You are a friendly co-producer")
    assert (r.temperature, r.top_p, r.max_output_tokens) == (0.9, 0.95, 6144)


def test_refine_instruction_appears_only_inside_input_json():
    marker = "make it simpler zzq-marker"
    inp = refine_input(marker)
    r = render_prompt(inp, load_prompts("v1"))
    assert "Change one existing suggestion" in r.user
    assert r.user.count(marker) == 1
    assert r.system.count(marker) == 0
    json_text = inp.model_dump_json(by_alias=True)
    start = r.user.index(json_text)
    assert start <= r.user.index(marker) < start + len(json_text)


def test_rendered_text_has_no_user_identity():
    r = render_prompt(make_input(), load_prompts("v1"))
    for word in ("ownerId", "owner_id", "userId", "user_id", "email", "@"):
        assert word not in r.user


def test_missing_variable_raises_in_strict_mode():
    with pytest.raises(PromptError):
        render_template("Hello {{ input_json }} {{ not_provided }}", input_json="x")


def test_unknown_or_unsafe_version_raises_clear_error(tmp_path):
    with pytest.raises(PromptError, match="unknown prompt version"):
        load_prompts("v999")
    with pytest.raises(PromptError, match="invalid prompt version"):
        load_prompts("../v1")
    with pytest.raises(PromptError):
        make_renderer("v1", tmp_path)  # directory without v1/


def test_create_provider_uses_templates_by_default_and_falls_back_on_missing(tmp_path):
    ok = SimpleNamespace(gemini_api_key=KEY, gemini_model="m", prompt_version="v1")
    p = create_provider(ok)
    assert p._render is not None and p._render(make_input()).system.startswith("You are a friendly")
    bad = SimpleNamespace(gemini_api_key=KEY, gemini_model="m", prompt_version="v1", prompts_dir=str(tmp_path))
    with pytest.raises(ProviderConfigError):
        create_provider(bad)
    assert KEY not in str(ProviderConfigError)


# Feature: ai-music-co-producer, prompt rendering never executes user text as template code (Req 10.12)
@settings(max_examples=100, deadline=None)
@given(st.text(min_size=1, max_size=200))
def test_instruction_is_never_interpreted_as_template(text):
    inp = refine_input(text)
    r = render_prompt(inp, load_prompts("v1"))
    assert inp.model_dump_json(by_alias=True) in r.user
