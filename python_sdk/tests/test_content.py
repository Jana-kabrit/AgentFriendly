"""Layer 2: conversion details and the decision to convert."""

from __future__ import annotations

import time
from typing import Any

import pytest

from agentfriendly import AgentFriendlyConfig, ContentConfig, ContentSignalsConfig, html_to_markdown
from agentfriendly.content.html_to_markdown import MAX_HTML_LENGTH
from agentfriendly.content.negotiator import (
    build_agent_response_headers,
    build_content_signal_header,
    is_excluded_from_markdown,
    should_serve_markdown,
)

from .support import CHROME_HEADERS, CLAUDE_CODE_HEADERS, GPTBOT_HEADERS, create_context

PAGE_URL = "https://shop.example/docs/intro"


def convert(html: str, *selectors: str) -> str:
    return html_to_markdown(html, PAGE_URL, selectors).markdown


def test_lists() -> None:
    html = (
        "<ul><li>one<ol start='3'><li>third</li><li><p>fourth</p><p>more</p></li></ol></li>"
        "<li></li><li>two</li></ul>"
    )
    assert convert(html) == ("- one\n  3. third\n  4. fourth\n\n     more\n- \n- two\n")


def test_strip_selectors_of_the_site_apply_without_exception() -> None:
    assert convert("<p>Keep</p><div class='promo'><h1>Drop</h1></div>", ".promo") == "Keep\n"


def test_invalid_url_is_left_alone() -> None:
    assert convert("<p><a href='http://[broken'>Link</a></p>") == "[Link](http://[broken)\n"


def test_token_estimate() -> None:
    result = html_to_markdown("<p>Hello world</p>", PAGE_URL)
    assert result.estimated_tokens == 3


def test_document_beyond_the_limit_is_refused() -> None:
    with pytest.raises(ValueError, match="longer than"):
        convert("x" * (MAX_HTML_LENGTH + 1))


def test_time_grows_linearly_with_the_length_of_a_list() -> None:
    def seconds_for(number_of_items: int) -> float:
        started_at = time.perf_counter()
        convert(f"<ol>{'<li>entry</li>' * number_of_items}</ol>")
        return time.perf_counter() - started_at

    seconds_for(100)
    # Eight times as long. A quadratic algorithm would take 64 times as long.
    assert seconds_for(8_000) < seconds_for(1_000) * 30


@pytest.mark.parametrize(
    ("headers", "proactive_markdown", "expected"),
    [
        (CLAUDE_CODE_HEADERS, False, True),
        (GPTBOT_HEADERS, "known", True),
        (GPTBOT_HEADERS, "suspected", True),
        (GPTBOT_HEADERS, "verified", False),
        (GPTBOT_HEADERS, False, False),
        ({"user-agent": "curl/8", "accept": "*/*"}, "known", False),
        ({"user-agent": "curl/8", "accept": "*/*"}, "suspected", True),
        ({"user-agent": "curl/8", "accept": "text/markdown"}, "verified", True),
        (CHROME_HEADERS, "suspected", False),
    ],
)
async def test_should_serve_markdown(
    headers: dict[str, str], proactive_markdown: Any, expected: bool
) -> None:
    context = await create_context(headers=headers)
    assert should_serve_markdown(context, proactive_markdown) is expected


@pytest.mark.parametrize(
    ("path", "is_excluded"),
    [
        ("/docs", False),
        ("/data.json", True),
        ("/api/users", True),
        ("/v1/api/users", True),
        ("/apiary", False),
        ("/legal/terms", True),
    ],
)
def test_excluded_paths(path: str, is_excluded: bool) -> None:
    assert is_excluded_from_markdown(path, ["/legal/**"]) is is_excluded


def test_content_signal_header() -> None:
    signals = ContentSignalsConfig(ai_train=True, search=False)
    assert build_content_signal_header(signals) == "ai-train=yes, ai-input=yes, search=no"


async def test_debug_headers() -> None:
    context = await create_context()
    config = AgentFriendlyConfig(content=ContentConfig())
    assert build_agent_response_headers(context, config.content, False) == {
        "content-signal": "ai-train=no, ai-input=yes, search=yes"
    }
    headers = build_agent_response_headers(context, config.content, True)
    assert headers["x-agentfriendly-tier"] == "known-agent"
    assert headers["x-agentfriendly-agent-name"] == "GPTBot"
    assert headers["x-agentfriendly-agent-operator"] == "OpenAI"
    assert headers["x-agentfriendly-signals"] == "ua-database,header-heuristics"
