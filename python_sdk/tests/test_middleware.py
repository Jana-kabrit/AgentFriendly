"""How the layers work together, without a framework."""

from __future__ import annotations

import json
from typing import Any

import pytest

from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    ContentConfig,
    PrivacyConfig,
    RateLimitConfig,
    ResponseChanges,
)
from agentfriendly.content.html_to_markdown import MAX_HTML_LENGTH
from agentfriendly.response import header_changes, needs_body

from .support import (
    CHROME_HEADERS,
    CLAUDE_CODE_HEADERS,
    GPTBOT_HEADERS,
    PAGE,
    create_request,
    process,
)

HTML = {"content-type": "text/html; charset=utf-8"}
MASKING = AgentFriendlyConfig(privacy=PrivacyConfig(enabled=True))


async def finish(
    config: AgentFriendlyConfig | None = None,
    response_headers: dict[str, str] | None = None,
    body: bytes = PAGE.encode(),
    status: int = 200,
    **request_options: Any,
) -> ResponseChanges:
    agent_friendly = AgentFriendlyMiddleware(config)
    result = await agent_friendly.process(create_request(**request_options))
    assert result.early_response is None
    return await agent_friendly.finalize(
        result, status, HTML if response_headers is None else response_headers, body
    )


async def test_page_becomes_markdown() -> None:
    changes = await finish(
        response_headers={**HTML, "etag": '"1"', "content-length": "9", "vary": "Cookie"},
        path="/pricing",
    )
    assert changes.body.decode() == (
        '---\ntitle: "Pricing"\n---\n\n# Pricing\n\n'
        "Contact jane@example.com about [plans](https://shop.example/plans).\n"
    )
    assert changes.headers == {
        "content-signal": "ai-train=no, ai-input=yes, search=yes",
        "content-type": "text/markdown; charset=utf-8",
        "vary": "Cookie, Accept",
        "x-markdown-tokens": str(changes.markdown_tokens),
        "cache-control": "private",
    }
    assert {"etag", "content-length", "last-modified"} <= changes.removed_headers


async def test_people_get_the_page_as_it_is() -> None:
    agent_friendly = AgentFriendlyMiddleware(MASKING)
    result = await agent_friendly.process(create_request("/", CHROME_HEADERS))
    assert not needs_body(result, HTML)
    assert header_changes(result, HTML) == {"vary": "Accept"}
    assert header_changes(result, {**HTML, "vary": "accept"}) == {"vary": "accept"}
    assert header_changes(result, {**HTML, "vary": "*"}) == {"vary": "*"}
    assert header_changes(result, {"content-type": "image/png"}) == {}


async def test_masking_applies_to_the_markdown() -> None:
    changes = await finish(MASKING)
    assert b"Contact [EMAIL] about" in changes.body


async def test_masking_without_conversion_keeps_the_format() -> None:
    config = AgentFriendlyConfig(
        privacy=PrivacyConfig(enabled=True), content=ContentConfig(markdown=False)
    )
    changes = await finish(config)
    assert b"<p>Contact [EMAIL] about" in changes.body
    assert changes.headers["content-type"] == "text/html; charset=utf-8"
    assert changes.headers["cache-control"] == "private"
    assert "vary" not in changes.headers

    body = json.dumps({"email": "jane@example.com"}).encode()
    changes = await finish(config, {"content-type": "application/problem+json"}, body)
    assert json.loads(changes.body) == {"email": "[EMAIL]"}


@pytest.mark.parametrize(
    ("response_headers", "body"),
    [
        ({"content-type": "application/json"}, b'{"a": 1}'),
        ({"content-type": "image/png"}, b"\x89PNG"),
        ({}, b"unknown"),
        ({**HTML, "content-encoding": "gzip"}, b"\x1f\x8b"),
        (HTML, b""),
        (HTML, b"<p>" + b"x" * MAX_HTML_LENGTH),
    ],
    ids=["JSON", "image", "no type", "compressed", "empty", "too long"],
)
async def test_other_responses_are_not_converted(
    response_headers: dict[str, str], body: bytes
) -> None:
    changes = await finish(None, response_headers, body)
    assert changes.body == body
    assert changes.markdown_tokens is None
    assert changes.removed_headers == frozenset()
    assert "content-type" not in changes.headers


async def test_compressed_response_is_explained(caplog: pytest.LogCaptureFixture) -> None:
    agent_friendly = AgentFriendlyMiddleware()
    result = await agent_friendly.process(create_request("/page"))
    assert not needs_body(result, {**HTML, "content-encoding": "br"})
    assert "/page is already compressed" in caplog.text


async def test_page_that_cannot_be_converted_is_sent_as_html(
    caplog: pytest.LogCaptureFixture,
) -> None:
    body = b"<div>" * 50_000
    changes = await finish(None, HTML, body, path="/deep")
    assert changes.body == body
    assert "Could not convert /deep" in caplog.text


async def test_other_encodings() -> None:
    body = "<h1>Crème</h1>".encode("latin-1")
    changes = await finish(None, {"content-type": 'text/html; charset="ISO-8859-1"'}, body)
    assert changes.body.decode() == "# Crème\n"
    changes = await finish(None, {"content-type": "text/html; charset=unknown"}, "<p>é".encode())
    assert changes.body.decode() == "é\n"


async def test_masked_text_is_declared_as_utf8() -> None:
    body = "é jane@example.com".encode("latin-1")
    changes = await finish(MASKING, {"content-type": "text/plain; charset=latin-1"}, body)
    assert changes.body.decode() == "é [EMAIL]"
    assert changes.headers["content-type"] == "text/plain; charset=utf-8"


async def test_error_pages_are_converted_too() -> None:
    changes = await finish(body=b"<h1>Not found</h1>", status=404)
    assert (changes.status, changes.body) == (404, b"# Not found\n")


async def test_head_requests_need_no_body() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    result = await agent_friendly.process(create_request(method="HEAD"))
    assert not needs_body(result, HTML)


async def test_excluded_paths() -> None:
    config = AgentFriendlyConfig(content=ContentConfig(exclude_from_markdown=["/legal/**"]))
    changes = await finish(config, path="/legal/terms", headers=CLAUDE_CODE_HEADERS)
    assert changes.body == PAGE.encode()
    assert "vary" not in changes.headers


async def test_token_header_and_strip_selectors() -> None:
    config = AgentFriendlyConfig(content=ContentConfig(token_header=False, strip_selectors=["p"]))
    changes = await finish(config)
    assert "x-markdown-tokens" not in changes.headers
    assert b"Contact" not in changes.body


async def test_access_denied() -> None:
    config = AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"]))
    for path in ("/admin/users", "/%61dmin/users", "//admin/users", "/Admin", "/a/../admin/x"):
        response = (await process(config, path)).early_response
        assert response is not None, path
        assert response.status == 403
        assert response.headers["cache-control"] == "no-store"
        assert b"# Access Denied" in response.body
    assert (await process(config, "/admin/users", CHROME_HEADERS)).early_response is None


async def test_rate_limit() -> None:
    access = AccessConfig(rate_limit=RateLimitConfig(max_requests=2, window_seconds=30))
    agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig(access=access))
    for _ in range(5):
        assert (await process(agent_friendly, "/", CHROME_HEADERS)).early_response is None
    for _ in range(2):
        assert (await process(agent_friendly)).early_response is None
    response = (await process(agent_friendly)).early_response
    assert response is not None
    assert response.status == 429
    assert response.headers["retry-after"] == "30"
    assert b"The limit is 2 requests per 30 seconds. Retry in 30 seconds." in response.body
    assert (await process(agent_friendly, ip="203.0.113.99")).early_response is None


async def test_minimum_tier_for_rules() -> None:
    config = AgentFriendlyConfig(access=AccessConfig(deny=["/admin"]), min_agent_tier="known-agent")
    suspected = {"user-agent": "curl/8", "accept": "*/*"}
    assert (await process(config, "/admin", suspected)).early_response is None
    assert (await process(config, "/admin", GPTBOT_HEADERS)).early_response is not None


async def test_debug_endpoint() -> None:
    headers = {**GPTBOT_HEADERS, "authorization": "Bearer secret"}
    assert (await process(AgentFriendlyConfig(), "/agent-debug", headers)).early_response is None
    result = await process(AgentFriendlyConfig(debug=True), "/agent-debug", headers)
    assert result.early_response is not None
    details = json.loads(result.early_response.body)
    assert details["tier"] == "known-agent"
    assert details["matched_agent"]["agent_name"] == "GPTBot"
    assert b"secret" not in result.early_response.body


async def test_debug_headers() -> None:
    changes = await finish(AgentFriendlyConfig(debug=True))
    assert changes.headers["x-agentfriendly-tier"] == "known-agent"
