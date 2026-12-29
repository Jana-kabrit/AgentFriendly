"""Helpers shared by the tests."""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from agentfriendly import AgentContext, AgentFriendlyConfig, AgentFriendlyMiddleware, AgentRequest
from agentfriendly.detection.pipeline import run_detection_pipeline
from agentfriendly.response import ProcessResult

CHROME_HEADERS = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)"
    " Chrome/143.0.0.0 Safari/537.36",
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
    "sec-fetch-mode": "navigate",
}
GPTBOT_HEADERS = {
    "user-agent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3;"
    " +https://openai.com/gptbot)",
    "accept": "*/*",
}
CLAUDE_CODE_HEADERS = {
    "user-agent": "Claude-User (claude-code/2.1.86; +https://support.anthropic.com/)",
    "accept": "text/markdown, text/html, */*",
}

PAGE = (
    "<html><head><title>Pricing</title></head><body><nav>Home</nav>"
    "<main><h1>Pricing</h1><p>Contact jane@example.com about <a href='/plans'>plans</a>.</p></main>"
    "</body></html>"
)


def read_fixture(name: str) -> dict[str, Any]:
    """Read a fixture that both SDKs share."""
    path = Path(__file__).parents[2] / "conformance" / name
    fixture: dict[str, Any] = json.loads(path.read_text("utf-8"))
    return fixture


def create_request(
    path: str = "/",
    headers: Mapping[str, str] = GPTBOT_HEADERS,
    method: str = "GET",
    body: bytes = b"",
    ip: str | None = "203.0.113.7",
) -> AgentRequest:
    async def read_body() -> bytes:
        return body

    return AgentRequest(
        method=method,
        url=f"https://shop.example{path}",
        headers=headers,
        ip=ip,
        read_body=read_body,
    )


async def create_context(
    path: str = "/", headers: Mapping[str, str] = GPTBOT_HEADERS, **options: Any
) -> AgentContext:
    """The context of a request with the default detection settings."""
    request = create_request(path, headers, **options)
    return await run_detection_pipeline(request, AgentFriendlyConfig().detection)


async def process(
    config: AgentFriendlyConfig | AgentFriendlyMiddleware, *args: Any, **kwargs: Any
) -> ProcessResult:
    """Run a request through the pipeline."""
    return await AgentFriendlyMiddleware.create(config).process(create_request(*args, **kwargs))
