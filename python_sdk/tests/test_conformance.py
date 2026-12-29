"""Cases that the TypeScript and Python SDKs both have to pass. See /conformance."""

from __future__ import annotations

from typing import Any

import pytest

from agentfriendly.access.path_patterns import matches_any_pattern
from agentfriendly.detection.signal_accept_header import analyze_accept_header
from agentfriendly.detection.signal_ua_database import match_user_agent

from .support import create_context, read_fixture

ACCEPT_HEADERS = read_fixture("accept-headers.json")["cases"]
PATH_PATTERNS = read_fixture("path-patterns.json")["cases"]
REQUESTS = read_fixture("requests.json")["cases"]
USER_AGENTS = read_fixture("user-agents.json")


def by_label(cases: list[dict[str, Any]]) -> Any:
    return pytest.mark.parametrize("case", cases, ids=[case["label"] for case in cases])


@by_label(ACCEPT_HEADERS)
def test_accept_header(case: dict[str, Any]) -> None:
    assert analyze_accept_header(case["accept"]).prefers_markdown is case["prefersMarkdown"]


@by_label(REQUESTS)
async def test_trust_tier(case: dict[str, Any]) -> None:
    context = await create_context(headers=case["headers"])
    assert context.tier == case["tier"], context.tier_reason
    assert context.is_agent is (case["tier"] != "human")


@pytest.mark.parametrize(
    "case",
    [*USER_AGENTS["agents"], *USER_AGENTS["traditionalCrawlers"], *USER_AGENTS["noMatch"]],
    ids=lambda case: case.get("agentName") or case["label"],
)
def test_user_agent(case: dict[str, str]) -> None:
    agent = match_user_agent(case["userAgent"])
    assert (agent.agent_name if agent else None) == case.get("agentName")


@pytest.mark.parametrize(
    "case", PATH_PATTERNS, ids=lambda case: f"{case['pattern']} against {case['path']}"
)
def test_path_pattern(case: dict[str, Any]) -> None:
    assert matches_any_pattern(case["path"], [case["pattern"]]) is case["matches"]
