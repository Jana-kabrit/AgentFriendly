"""Layer 3: events and how they are delivered."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    AnalyticsConfig,
    AnalyticsEvent,
    RateLimitConfig,
    ToolDefinition,
)
from agentfriendly.analytics import detect_llm_referral

from .support import CHROME_HEADERS, GPTBOT_HEADERS, create_request


class RecordingAdapter:
    def __init__(self, fails: bool = False) -> None:
        self.batches: list[list[AnalyticsEvent]] = []
        self.thread_names: set[str] = set()
        self.fails = fails

    def write_batch(self, events: list[AnalyticsEvent]) -> None:
        self.thread_names.add(threading.current_thread().name)
        if self.fails:
            raise ConnectionError("The database is down")
        self.batches.append(events)


def create_middleware(adapter: RecordingAdapter, **options: Any) -> AgentFriendlyMiddleware:
    analytics = AnalyticsConfig(adapter=adapter, **options)
    access = AccessConfig(deny=["/admin"], rate_limit=RateLimitConfig(max_requests=1))
    return AgentFriendlyMiddleware(AgentFriendlyConfig(analytics=analytics, access=access))


def wait_until(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + 5
    while not condition():
        assert time.monotonic() < deadline, "Waited too long"
        time.sleep(0.005)


async def test_events_of_a_visit() -> None:
    adapter = RecordingAdapter()
    agent_friendly = create_middleware(adapter)
    agent_friendly.register_tool(ToolDefinition("ping", "Ping"), lambda *_: "pong")

    person = {**CHROME_HEADERS, "referer": "https://www.perplexity.ai/search?q=shoes"}
    for headers in (person, CHROME_HEADERS):
        result = await agent_friendly.process(create_request("/docs", headers))
        agent_friendly.record_response(result, 200)

    await agent_friendly.process(create_request("/admin", ip="203.0.113.1"))
    result = await agent_friendly.process(create_request("/docs", ip="203.0.113.2"))
    html = {"content-type": "text/html"}
    await agent_friendly.finalize(result, 200, html, b"<h1>Hello world</h1>")
    await agent_friendly.process(create_request("/docs", ip="203.0.113.2"))
    await agent_friendly.process(
        create_request("/agent/tools/ping", method="POST", ip="203.0.113.3")
    )
    agent_friendly.flush()

    [events] = adapter.batches
    assert [(event["type"], event["statusCode"]) for event in events] == [
        ("llm-referral", 200),
        ("page-view", 200),
        ("access-denied", 403),
        ("page-view", 200),
        ("rate-limited", 429),
        ("tool-call", 200),
    ]
    assert events[0]["referrerPlatform"] == "perplexity.ai"
    assert events[0]["agentName"] is None
    assert events[1]["markdownTokens"] is None
    assert events[2]["reason"] == 'Path "/admin" is not available to agents'
    assert events[3]["markdownTokens"] == 4
    assert events[3]["agentName"] == "GPTBot"
    assert events[3]["agentCategory"] == "training-crawler"
    assert 0 <= events[3]["responseTimeMs"] < 5000
    assert len({event["eventId"] for event in events}) == len(events)
    json.dumps(events)


async def test_event_fields_match_the_typescript_sdk() -> None:
    adapter = RecordingAdapter()
    agent_friendly = create_middleware(adapter)
    result = await agent_friendly.process(create_request())
    agent_friendly.record_response(result, 200)
    agent_friendly.flush()
    assert set(adapter.batches[0][0]) == {
        "type",
        "eventId",
        "timestamp",
        "requestId",
        "tier",
        "path",
        "method",
        "statusCode",
        "responseTimeMs",
        "userAgent",
        "agentName",
        "agentOperator",
        "agentCategory",
        "signals",
        "verifiedAgentId",
        "tenantId",
        "sessionId",
        "markdownTokens",
    }


async def test_full_batch_is_written_by_the_background_thread() -> None:
    adapter = RecordingAdapter()
    agent_friendly = create_middleware(adapter, batch_size=3, flush_interval_seconds=60)
    result = await agent_friendly.process(create_request())
    for _ in range(3):
        agent_friendly.record_response(result, 200)
    wait_until(lambda: len(adapter.batches) == 1)
    assert len(adapter.batches[0]) == 3
    assert adapter.thread_names == {"agentfriendly-analytics"}


async def test_incomplete_batch_is_written_after_the_interval() -> None:
    adapter = RecordingAdapter()
    agent_friendly = create_middleware(adapter, flush_interval_seconds=0.02)
    result = await agent_friendly.process(create_request())
    agent_friendly.record_response(result, 200)
    wait_until(lambda: len(adapter.batches) == 1)
    agent_friendly.record_response(result, 200)
    wait_until(lambda: len(adapter.batches) == 2)


async def test_failing_backend_never_reaches_the_site(caplog: pytest.LogCaptureFixture) -> None:
    adapter = RecordingAdapter(fails=True)
    agent_friendly = create_middleware(adapter)
    result = await agent_friendly.process(create_request())
    agent_friendly.record_response(result, 200)
    agent_friendly.flush()
    assert "1 analytics events were lost: The database is down" in caplog.text


async def test_webhook(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, Any]] = []

    def post(url: str, **options: Any) -> httpx.Response:
        calls.append({"url": url, **options})
        return httpx.Response(200, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    config = AnalyticsConfig(webhook_url="https://hook.example", webhook_headers={"x-key": "k"})
    agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig(analytics=config))
    result = await agent_friendly.process(create_request())
    agent_friendly.record_response(result, 200)
    agent_friendly.flush()
    [call] = calls
    assert call["url"] == "https://hook.example"
    assert call["headers"] == {"x-key": "k"}
    assert call["json"]["events"][0]["type"] == "page-view"


async def test_nothing_is_collected_by_default() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    result = await agent_friendly.process(create_request(headers=GPTBOT_HEADERS))
    agent_friendly.record_response(result, 200)
    agent_friendly.flush()
    assert not any(
        thread.name == "agentfriendly-analytics" and thread.is_alive() and agent_friendly._analytics
        for thread in threading.enumerate()
    )


def test_buffered_events_are_written_when_the_process_exits() -> None:
    script = """
import asyncio
from agentfriendly import *

class Printer:
    def write_batch(self, events):
        print("wrote", len(events))

analytics = AnalyticsConfig(adapter=Printer(), flush_interval_seconds=60)
agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig(analytics=analytics))
result = asyncio.run(agent_friendly.process(AgentRequest("GET", "https://a.example/", {})))
agent_friendly.record_response(result, 200)
"""
    completed = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True, timeout=30, check=True
    )
    assert completed.stdout == "wrote 1\n"


@pytest.mark.parametrize(
    ("referer", "platform"),
    [
        ("https://chatgpt.com/", "chatgpt.com"),
        ("https://www.perplexity.ai/search", "perplexity.ai"),
        ("https://notchatgpt.com/", None),
        ("https://example.com/?from=chatgpt.com", None),
        ("http://[broken", None),
        ("", None),
        (None, None),
    ],
)
def test_detect_llm_referral(referer: str | None, platform: str | None) -> None:
    assert detect_llm_referral(referer) == platform


async def test_referral_tracking_can_be_disabled() -> None:
    adapter = RecordingAdapter()
    agent_friendly = create_middleware(adapter, track_llm_referrals=False)
    headers = {**CHROME_HEADERS, "referer": "https://chatgpt.com/"}
    result = await agent_friendly.process(create_request("/", headers))
    agent_friendly.record_response(result, 200)
    agent_friendly.flush()
    assert adapter.batches[0][0]["type"] == "page-view"
