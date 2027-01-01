"""
Signal 2 — User-Agent database lookup.

Matches the User-Agent string against the agent database that both SDKs share, and against
the custom agents from the configuration. A User-Agent is only a claim: anyone can send any
value. Use signature verification where the identity has to be proven.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from importlib import resources

from ..types import AgentCategory, AgentEntry, MatchType


def _load_database() -> tuple[AgentEntry, ...]:
    text = resources.files("agentfriendly.data").joinpath("agents.json").read_text("utf-8")
    return tuple(
        AgentEntry(
            pattern=agent["pattern"],
            match_type=agent["matchType"],
            agent_name=agent["agentName"],
            operator=agent["operator"],
            operator_url=agent["operatorUrl"],
            category=agent["category"],
            description=agent["description"],
            verification_support=agent["verificationSupport"],
            first_seen=agent["firstSeen"],
            sources=tuple(agent["sources"]),
        )
        for agent in json.loads(text)["agents"]
    )


AGENT_DATABASE = _load_database()
"""All known agents. Generated from packages/ua-database; do not edit the copy."""


def _entries_of_type(match_type: MatchType) -> list[AgentEntry]:
    """
    Entries of one match type, longest pattern first, so that a specific pattern
    ("Applebot-Extended") always wins over a shorter one ("Applebot").
    """
    entries = [entry for entry in AGENT_DATABASE if entry.match_type == match_type]
    return sorted(entries, key=lambda entry: len(entry.pattern), reverse=True)


def _token_regex(token: str) -> re.Pattern[str]:
    """Match a product token as a word of its own, so not inside "Fake-Googlebot"."""
    return re.compile(rf"(?<![a-z0-9_-]){re.escape(token.lower())}(?![a-z0-9])")


_EXACT_ENTRIES = {entry.pattern: entry for entry in _entries_of_type("exact")}
_TOKEN_ENTRIES = [(_token_regex(entry.pattern), entry) for entry in _entries_of_type("token")]
_PREFIX_ENTRIES = _entries_of_type("prefix")
_REGEX_ENTRIES = [(re.compile(entry.pattern), entry) for entry in _entries_of_type("regex")]


def match_user_agent(user_agent: str, custom_agents: Sequence[str] = ()) -> AgentEntry | None:
    """
    Find the database entry for a User-Agent string.

    Order: custom agents, then exact, token, prefix and regex entries.
    """
    if not user_agent.strip():
        return None
    for prefix in custom_agents:
        if user_agent.startswith(prefix):
            return _custom_agent(prefix)
    if user_agent in _EXACT_ENTRIES:
        return _EXACT_ENTRIES[user_agent]

    lowercase_user_agent = user_agent.lower()
    for token, entry in _TOKEN_ENTRIES:
        if token.search(lowercase_user_agent):
            return entry
    for entry in _PREFIX_ENTRIES:
        if user_agent.startswith(entry.pattern):
            return entry
    for regex, entry in _REGEX_ENTRIES:
        if regex.search(user_agent):
            return entry
    return None


def agents_by_category(category: AgentCategory) -> Iterable[AgentEntry]:
    """All agents of a category."""
    return (entry for entry in AGENT_DATABASE if entry.category == category)


def _custom_agent(prefix: str) -> AgentEntry:
    return AgentEntry(
        pattern=prefix,
        match_type="prefix",
        agent_name=prefix,
        operator="Custom",
        operator_url=None,
        category="interactive-agent",
        description="Custom agent from detection.custom_agents",
        verification_support=False,
        first_seen=None,
        sources=(),
    )


@dataclass(frozen=True)
class UaDatabaseResult:
    """What the detection pipeline needs to know about a User-Agent."""

    matched: bool
    match: AgentEntry | None
    signals: tuple[str, ...]


def check_ua_database(
    user_agent: str | None, custom_agents: Sequence[str] | None = None
) -> UaDatabaseResult:
    """Check whether the User-Agent belongs to an agent."""
    entry = match_user_agent(user_agent or "", custom_agents or ())
    # Search engines and link previews have to receive exactly what a browser receives.
    if entry is None or entry.category == "traditional-crawler":
        return UaDatabaseResult(matched=False, match=None, signals=())
    return UaDatabaseResult(matched=True, match=entry, signals=("ua-database",))
