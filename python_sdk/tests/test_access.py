"""Layer 4: policies, rate limits and robots.txt."""

from __future__ import annotations

import dataclasses
import threading
from typing import Any

import pytest

from agentfriendly import (
    AccessConfig,
    ContentSignalsConfig,
    VerifiedIdentity,
    generate_robots_txt_ai_section,
)
from agentfriendly.access import rate_limiter
from agentfriendly.access.policy_engine import find_denial
from agentfriendly.access.rate_limiter import InMemoryRateLimiter, get_rate_limit_key
from agentfriendly.config import AgentTypePolicy

from .support import CHROME_HEADERS, GPTBOT_HEADERS, create_context

SUSPECTED_HEADERS = {"user-agent": "curl/8.9.1", "accept": "*/*"}


@pytest.mark.parametrize(
    ("path", "options", "denial"),
    [
        ("/docs", {}, None),
        ("/admin", {"deny": ["/admin/**"]}, 'Path "/admin" is not available to agents'),
        ("/%61dmin", {"deny": ["/admin/**"]}, 'Path "/admin" is not available to agents'),
        ("/admin/help", {"deny": ["/admin/**"], "allow": ["/admin/help"]}, None),
        ("/", {"agent_types": {"training-crawler": "deny-all"}}, "training-crawler is not allowed"),
        ("/", {"agent_types": {"search-bot": "deny-all"}}, None),
        ("/", {"agent_types": {"suspected-agent": "deny-all"}}, None),
        ("/", {"operators": {"OpenAI": "deny-all"}}, "OpenAI is not allowed on this site"),
        (
            "/private",
            {"operators": {"OpenAI": "allow-public"}, "allow": ["/docs/**"]},
            "OpenAI may only access public routes",
        ),
        ("/docs/a", {"operators": {"OpenAI": "allow-public"}, "allow": ["/docs/**"]}, None),
        ("/docs/a", {"operators": {"OpenAI": "allow-public"}}, None),
        # An allowed path does not lift a ban of the agent itself.
        (
            "/docs/a",
            {"operators": {"OpenAI": "deny-all"}, "allow": ["/docs/**"]},
            "OpenAI is not allowed",
        ),
        # Allowing an operator does not lift the ban of its category.
        (
            "/",
            {
                "operators": {"OpenAI": "allow-all"},
                "agent_types": {"training-crawler": "deny-all"},
            },
            "training-crawler is not allowed",
        ),
    ],
)
async def test_policy(path: str, options: dict[str, Any], denial: str | None) -> None:
    reason = find_denial(await create_context(path), AccessConfig(**options))
    if denial is None:
        assert reason is None
    else:
        assert reason is not None
        assert denial in reason


async def test_people_are_never_denied() -> None:
    context = await create_context("/admin", CHROME_HEADERS)
    assert find_denial(context, AccessConfig(deny=["**"])) is None


async def test_policy_for_suspected_agents() -> None:
    config = AccessConfig(agent_types={"suspected-agent": "deny-all"})
    assert find_denial(await create_context(headers=SUSPECTED_HEADERS), config)


async def test_policy_for_verified_domain() -> None:
    identity = VerifiedIdentity("operator.example", "https://operator.example/keys")
    context = await create_context(headers=SUSPECTED_HEADERS)
    context = dataclasses.replace(context, tier="verified-agent", verified_identity=identity)
    denial = find_denial(context, AccessConfig(operators={"operator.example": "deny-all"}))
    assert denial == "operator.example is not allowed on this site"


class TestRateLimiter:
    @pytest.fixture
    def clock(self, monkeypatch: pytest.MonkeyPatch) -> dict[str, float]:
        clock = {"now": 1000.0}
        monkeypatch.setattr(rate_limiter.time, "monotonic", lambda: clock["now"])
        return clock

    def test_sliding_window(self, clock: dict[str, float]) -> None:
        limiter = InMemoryRateLimiter(max_requests=2, window_seconds=60)
        assert limiter.seconds_until_allowed("a") == 0
        clock["now"] += 20
        assert limiter.seconds_until_allowed("a") == 0
        clock["now"] += 0.5
        assert limiter.seconds_until_allowed("a") == 40
        assert limiter.seconds_until_allowed("b") == 0
        clock["now"] += 39.5
        assert limiter.seconds_until_allowed("a") == 0  # The first request has left the window.
        assert limiter.seconds_until_allowed("a") == 20

    def test_refused_requests_do_not_extend_the_wait(self, clock: dict[str, float]) -> None:
        limiter = InMemoryRateLimiter(max_requests=1, window_seconds=10)
        limiter.seconds_until_allowed("a")
        for _ in range(9):
            clock["now"] += 1
            assert limiter.seconds_until_allowed("a") > 0
        clock["now"] += 1
        assert limiter.seconds_until_allowed("a") == 0

    def test_number_of_keys_is_bounded(self) -> None:
        limiter = InMemoryRateLimiter(max_requests=1, window_seconds=60, max_tracked_keys=2)
        limiter.seconds_until_allowed("a")
        limiter.seconds_until_allowed("b")
        limiter.seconds_until_allowed("a")  # "b" is now the least recently used key.
        limiter.seconds_until_allowed("c")
        assert limiter.seconds_until_allowed("a") > 0
        assert limiter.seconds_until_allowed("b") == 0

    def test_threads_share_one_limit(self) -> None:
        limiter = InMemoryRateLimiter(max_requests=100, window_seconds=60)
        allowed: list[bool] = []

        def send_requests() -> None:
            for _ in range(50):
                allowed.append(limiter.seconds_until_allowed("a") == 0)

        threads = [threading.Thread(target=send_requests) for _ in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert allowed.count(True) == 100


async def test_rate_limit_key() -> None:
    context = await create_context()
    identity = VerifiedIdentity("operator.example", "https://operator.example/keys")
    verified_context = dataclasses.replace(context, verified_identity=identity)

    assert get_rate_limit_key(context, "identity") == "ip:203.0.113.7"
    assert get_rate_limit_key(verified_context, "identity") == f"identity:{identity.agent_id}"
    assert get_rate_limit_key(verified_context, "ip") == "ip:203.0.113.7"
    assert get_rate_limit_key(context, "ua") == f"ua:{GPTBOT_HEADERS['user-agent']}"
    assert get_rate_limit_key(await create_context(ip=None), "identity") == "ip:unknown"


def test_robots_txt() -> None:
    config = AccessConfig(
        deny=["/admin/**", "/*/private/**"],
        agent_types={"training-crawler": "deny-all", "search-bot": "allow-all"},
    )
    text = generate_robots_txt_ai_section(config, ContentSignalsConfig())
    training_section, search_section = text.split("# search-bot: allow-all")

    assert "User-agent: *\nContent-Signal: ai-train=no, ai-input=yes, search=yes\n" in text
    assert "User-agent: GPTBot\n" in training_section
    assert training_section.rstrip().endswith("Disallow: /")
    assert "User-agent: OAI-SearchBot\n" in search_section
    assert _rules_of(search_section) == [
        "Disallow: /admin$",
        "Disallow: /admin?",
        "Disallow: /admin/",
        "Disallow: /*/private$",
        "Disallow: /*/private?",
        "Disallow: /*/private/",
    ]


def _rules_of(robots_txt: str) -> list[str]:
    return [line for line in robots_txt.splitlines() if line.startswith(("Allow:", "Disallow:"))]


@pytest.mark.parametrize(
    ("policy", "options", "rules"),
    [
        (
            "allow-public",
            {"allow": ["/docs/**", "/"], "deny": ["/admin/**"]},
            [
                "Allow: /docs$",
                "Allow: /docs?",
                "Allow: /docs/",
                "Allow: /$",
                "Allow: /?",
                "Disallow: /",
            ],
        ),
        (
            "allow-all",
            {"allow": ["/admin/help*"], "deny": ["/**"]},
            ["Allow: /admin/help", "Disallow: /"],
        ),
        ("allow-public", {}, ["Allow: /"]),
    ],
)
def test_robots_txt_allows_what_the_server_allows(
    policy: AgentTypePolicy, options: dict[str, list[str]], rules: list[str]
) -> None:
    config = AccessConfig(agent_types={"search-bot": policy}, **options)
    assert _rules_of(generate_robots_txt_ai_section(config)) == rules


def test_robots_txt_without_policies_or_signals() -> None:
    assert "User-agent" not in generate_robots_txt_ai_section(AccessConfig())
