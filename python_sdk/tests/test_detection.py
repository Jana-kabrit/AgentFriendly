"""Layer 0: rules that the shared fixtures do not cover."""

from __future__ import annotations

from pathlib import Path

import pytest

from agentfriendly import AgentFriendlyConfig, DetectionConfig
from agentfriendly.detection.pipeline import run_detection_pipeline
from agentfriendly.detection.signal_accept_header import parse_accept_header
from agentfriendly.detection.signal_header_heuristics import run_header_heuristics
from agentfriendly.detection.signal_ua_database import AGENT_DATABASE, match_user_agent
from agentfriendly.types import AgentContext

from .support import CHROME_HEADERS, GPTBOT_HEADERS, create_context, create_request

PLAIN_CLIENT_HEADERS = {"user-agent": "python-requests/2.32", "accept": "*/*"}


async def detect(headers: dict[str, str], **options: object) -> AgentContext:
    config = DetectionConfig(**options)  # type: ignore[arg-type]
    return await run_detection_pipeline(create_request("/", headers), config)


def test_database_is_the_one_that_both_sdks_share() -> None:
    """Run `pnpm --filter @agent-friendly/ua-database sync` if this fails."""
    repository = Path(__file__).parents[2]
    source = repository / "packages/ua-database/data/agents.json"
    copy = repository / "python_sdk/agentfriendly/data/agents.json"
    assert copy.read_text("utf-8") == source.read_text("utf-8")
    assert len(AGENT_DATABASE) > 50


@pytest.mark.parametrize("user_agent", ["", "   "])
def test_empty_user_agent_matches_nothing(user_agent: str) -> None:
    assert match_user_agent(user_agent, custom_agents=[""]) is None


async def test_context_describes_the_request() -> None:
    context = await create_context("//Docs/%41/../intro/?page=2", GPTBOT_HEADERS)
    assert context.path == "/Docs/intro"
    assert context.method == "GET"
    assert context.ip == "203.0.113.7"
    assert context.user_agent == GPTBOT_HEADERS["user-agent"]
    assert context.agent_category == "training-crawler"
    assert context.signals == ("ua-database", "header-heuristics")
    assert context.tier_reason == "User-Agent matches GPTBot"


async def test_context_does_not_print_headers() -> None:
    context = await create_context(headers={**GPTBOT_HEADERS, "authorization": "Bearer secret"})
    assert "secret" not in repr(context)


async def test_custom_agent() -> None:
    context = await detect(
        {**CHROME_HEADERS, "user-agent": "AcmeAgent/2"}, custom_agents=["AcmeAgent/"]
    )
    assert context.tier == "known-agent"
    assert context.matched_agent is not None
    assert context.matched_agent.operator == "Custom"


async def test_header_heuristics_can_be_disabled() -> None:
    assert (await detect(PLAIN_CLIENT_HEADERS)).tier == "suspected-agent"
    assert (await detect(PLAIN_CLIENT_HEADERS, header_heuristics=False)).tier == "human"


async def test_agent_json_accept_header_can_be_ignored() -> None:
    headers = {**CHROME_HEADERS, "accept": "application/agent+json"}
    assert (await detect(headers)).tier == "suspected-agent"
    assert (await detect(headers, agent_json_accept_header=False)).tier == "human"


async def test_request_without_any_header_is_suspected() -> None:
    assert (await detect({})).tier == "suspected-agent"


def test_heuristics_name_the_gaps() -> None:
    result = run_header_heuristics({"user-agent": "curl/8", "accept-language": "en"})
    assert result.fired == (
        "non-browser-user-agent",
        "generic-accept-header",
        "no-sec-fetch-headers",
    )
    assert result.total_score == 4
    assert result.is_suspected


@pytest.mark.parametrize(
    ("accept", "expected"),
    [
        ("", {}),
        (",;,", {}),
        ("text/html;q=high, text/plain", {"text/plain": 1.0}),
        ("text/html;q=0.1, text/html;q=0.9", {"text/html": 0.9}),
        ("TEXT/HTML ; Q=0.5", {"text/html": 0.5}),
    ],
)
def test_parse_accept_header(accept: str, expected: dict[str, float]) -> None:
    assert parse_accept_header(accept) == expected


def test_default_configuration_trusts_known_signers() -> None:
    assert AgentFriendlyConfig().detection.trusted_signature_agents == [
        "chatgpt.com",
        "agent.bot.goog",
    ]
