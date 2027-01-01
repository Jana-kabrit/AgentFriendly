"""Cases that the TypeScript and Python SDKs both have to pass. See /conformance."""

from __future__ import annotations

import pytest

from agentfriendly.detection.signal_ua_database import match_user_agent

from .support import read_fixture

USER_AGENTS = read_fixture("user-agents.json")


@pytest.mark.parametrize(
    "case",
    [*USER_AGENTS["agents"], *USER_AGENTS["traditionalCrawlers"], *USER_AGENTS["noMatch"]],
    ids=lambda case: case.get("agentName") or case["label"],
)
def test_user_agent(case: dict[str, str]) -> None:
    agent = match_user_agent(case["userAgent"])
    assert (agent.agent_name if agent else None) == case.get("agentName")
