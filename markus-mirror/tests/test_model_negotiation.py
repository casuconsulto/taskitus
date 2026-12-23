#!/usr/bin/env python3
"""Tests for negotiated model selection in api/respond.py (mocked list).

No model name is pinned in code: GEMINI_MODEL wins if set, otherwise the
provider's advertised list is ranked cheapest tier first
(flash-lite < flash < other < pro). Run:
    python3 tests/test_model_negotiation.py   (or pytest)
"""
import importlib.util
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
_SPEC = importlib.util.spec_from_file_location(
    "respond", os.path.join(_HERE, "..", "api", "respond.py"))
respond = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(respond)

FAKE_MODELS = [
    # non-chat modalities / other families / aliases: must be excluded
    {"name": "models/gemini-9-flash-lite-image", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    {"name": "models/gemini-9-flash-tts", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    {"name": "models/gemini-9-embedding", "supportedGenerationMethods": ["embedContent"], "inputTokenLimit": 2048, "outputTokenLimit": 1},
    {"name": "models/gemini-flash-latest", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    {"name": "models/other-family-flash-lite", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    # real chat candidates across tiers (pro deliberately smallest context:
    # tier must beat context size, or "cheapest" is a lie)
    {"name": "models/gemini-9-pro", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 131072, "outputTokenLimit": 8192},
    {"name": "models/gemini-9-plain", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 262144, "outputTokenLimit": 8192},
    {"name": "models/gemini-9-flash", "supportedGenerationMethods": ["generateContent", "countTokens"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    {"name": "models/gemini-9-flash-lite", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
    # below the mirror's floor: excluded when the floor is applied
    {"name": "models/gemini-8-flash-lite", "supportedGenerationMethods": ["generateContent"], "inputTokenLimit": 32768, "outputTokenLimit": 1024},
]


def _reset_cache():
    respond._MODEL_CACHE.update(models=None, fetched_at=0.0)


def test_ranking_and_filters():
    rank = respond.rank_gemini_models
    # cheapest tier first, regardless of context size
    assert rank(FAKE_MODELS, 131072, 8192) == [
        "gemini-9-flash-lite", "gemini-9-flash",
        "gemini-9-plain", "gemini-9-pro"]
    # no floor: the small flash-lite joins, still tier-first
    assert rank(FAKE_MODELS)[0] == "gemini-8-flash-lite"
    # impossible floor: empty, not a hardcoded fallback
    assert rank(FAKE_MODELS, 10**9, 0) == []
    assert rank([]) == [] and rank(None) == []
    print("ranking/filters ok")


def test_pin_wins_and_survives_list_outage():
    respond.fetch_gemini_models = lambda key: FAKE_MODELS
    _reset_cache()
    got = respond.negotiated_models(
        "k", pins=("operator-pin",),
        min_input_tokens=respond.MIN_INPUT_TOKENS,
        min_output_tokens=respond.MIN_OUTPUT_TOKENS)
    assert got[0] == "operator-pin" and got[1] == "gemini-9-flash-lite", got

    def boom(key):
        raise RuntimeError("list endpoint down")
    respond.fetch_gemini_models = boom
    _reset_cache()
    assert respond.negotiated_models("k", pins=("operator-pin",)) == ["operator-pin"]
    print("pin wins ok")


def test_loud_failure_without_pin():
    def boom(key):
        raise RuntimeError(f"GET https://example.invalid/models?key={key} failed")
    respond.fetch_gemini_models = boom
    _reset_cache()
    try:
        respond.negotiated_models("sekrit-key")
    except RuntimeError as e:
        assert "negotiation failed" in str(e)
        assert "sekrit-key" not in str(e), "key leaked into error"
    else:
        raise AssertionError("negotiation failure must raise, not guess a name")
    # empty advertised list also fails loudly
    respond.fetch_gemini_models = lambda key: []
    _reset_cache()
    try:
        respond.negotiated_models("k")
    except RuntimeError as e:
        assert "no advertised" in str(e)
    else:
        raise AssertionError("empty list must raise")
    print("loud failure ok")


def test_cache():
    calls = []
    def fetch(key):
        calls.append(key)
        return FAKE_MODELS
    respond.fetch_gemini_models = fetch
    _reset_cache()
    respond.negotiated_models("k")
    respond.negotiated_models("k")
    assert len(calls) == 1, calls
    print("cache ok")


def test_stream_falls_through_to_next_cheapest():
    respond.fetch_gemini_models = lambda key: FAKE_MODELS
    _reset_cache()
    os.environ["GEMINI_API_KEY"] = "k"
    os.environ.pop("GEMINI_MODEL", None)
    os.environ.pop("HARNESS_TOKEN", None)
    tried = []

    def fake_stream(api_key, payload, model):
        tried.append(model)
        if model == "gemini-9-flash-lite":
            raise RuntimeError("404 retired")
            yield  # pragma: no cover - makes this a generator
        yield "hello "

    def fake_nonstream(api_key, payload, model):
        raise RuntimeError("404 retired")

    respond._streaming_call = fake_stream
    respond._nonstreaming_call = fake_nonstream
    events = list(respond.query_mirror_stream([], "hi"))
    assert tried == ["gemini-9-flash-lite", "gemini-9-flash"], tried
    assert events == [("served", "gemini/gemini-9-flash"), ("delta", "hello ")], events

    # env pin is tried before any negotiated model
    os.environ["GEMINI_MODEL"] = "operator-pin"
    tried.clear()
    events = list(respond.query_mirror_stream([], "hi"))
    assert tried[0] == "operator-pin", tried
    os.environ.pop("GEMINI_MODEL", None)
    print("stream fallthrough ok")


def test_negotiation_failure_is_error_event():
    def boom(key):
        raise RuntimeError("down")
    respond.fetch_gemini_models = boom
    _reset_cache()
    os.environ["GEMINI_API_KEY"] = "k"
    os.environ.pop("GEMINI_MODEL", None)
    os.environ.pop("HARNESS_TOKEN", None)
    events = list(respond.query_mirror_stream([], "hi"))
    assert len(events) == 1 and events[0][0] == "error", events
    assert "negotiation failed" in events[0][1], events
    print("error event ok")


def test_harness_preferred_then_gemini_fallback():
    # oz dec 22 a/b: ultra 8/12 -> harness child lane first, gemini fallback
    respond.fetch_gemini_models = lambda key: FAKE_MODELS
    _reset_cache()
    os.environ["GEMINI_API_KEY"] = "k"
    os.environ["HARNESS_TOKEN"] = "t"
    os.environ.pop("GEMINI_MODEL", None)
    respond._harness_call = lambda h, p: ("ultra reply", "nvidia-ultra/some-model")
    events = list(respond.query_mirror_stream([], "hi"))
    assert events == [("served", "nvidia-ultra/some-model"),
                      ("delta", "ultra reply")], events

    def boom(h, p):
        raise TimeoutError("ultra timed out")
    respond._harness_call = boom
    respond._streaming_call = lambda k, payload, m: iter(["gemini reply"])
    events = list(respond.query_mirror_stream([], "hi"))
    assert events[0][0] == "served" and events[0][1].startswith("gemini/"), events
    assert events[1] == ("delta", "gemini reply"), events

    # explicit gemini pin wins over harness preference
    os.environ["GEMINI_MODEL"] = "operator-pin"
    respond._harness_call = lambda h, p: (_ for _ in ()).throw(
        AssertionError("harness must not run when pin set"))
    events = list(respond.query_mirror_stream([], "hi"))
    assert events[0] == ("served", "gemini/operator-pin"), events
    os.environ.pop("GEMINI_MODEL", None)
    os.environ.pop("HARNESS_TOKEN", None)
    print("harness preference/fallback/pin ok")


if __name__ == "__main__":
    test_ranking_and_filters()
    test_pin_wins_and_survives_list_outage()
    test_loud_failure_without_pin()
    test_cache()
    test_stream_falls_through_to_next_cheapest()
    test_negotiation_failure_is_error_event()
    test_harness_preferred_then_gemini_fallback()
    print("all tests passed")
