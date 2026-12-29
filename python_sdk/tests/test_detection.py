"""Layer 0: rules that the shared fixtures do not cover."""

from __future__ import annotations

from pathlib import Path

import pytest

from agentfriendly.detection.signal_ua_database import AGENT_DATABASE, match_user_agent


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
