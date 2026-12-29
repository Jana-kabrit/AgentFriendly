"""
Signal 3 — HTTP header heuristics.

Looks for the gaps that programmatic clients leave in their headers. No single gap is
conclusive, so each has a weight and the total must reach a threshold.

The weights are chosen so that no combination a real browser produces reaches the threshold.
In particular, a missing Cookie or Referer is not evidence: every person has neither on a
first visit. Browsers also omit Sec-Fetch-* over plain HTTP, and send ``Accept: */*`` for
scripts, so those two together stay below the threshold.

An agent that drives a real browser cannot be recognised from headers alone.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

SUSPECTED_THRESHOLD = 3
"""Minimum total weight to classify a request as a suspected agent."""

_WEIGHTS = {
    "agent-custom-header": 3,
    "missing-accept-language": 2,
    "non-browser-user-agent": 2,
    "generic-accept-header": 1,
    "no-sec-fetch-headers": 1,
}

_AGENT_HEADERS = (
    "x-agent-id",
    "x-agent-name",
    "x-agent-version",
    "x-model-context",
    "x-mcp-session",
)
"""Headers that some agent frameworks add to identify themselves."""

_BROWSER_USER_AGENT = re.compile(r"Mozilla/5\.0 .*(AppleWebKit|Gecko)/")
"""Every current browser engine starts its user agent like this."""


@dataclass(frozen=True)
class HeaderHeuristicsResult:
    is_suspected: bool
    """Whether the total reaches the threshold for the "suspected-agent" tier."""

    total_score: int
    fired: tuple[str, ...]
    """Names of the gaps that were found."""


def run_header_heuristics(headers: Mapping[str, str]) -> HeaderHeuristicsResult:
    """Look for signs of a programmatic client in request headers (lowercase names)."""
    gaps = {
        "agent-custom-header": any(name in headers for name in _AGENT_HEADERS),
        "missing-accept-language": "accept-language" not in headers,
        "non-browser-user-agent": not _BROWSER_USER_AGENT.match(headers.get("user-agent", "")),
        "generic-accept-header": headers.get("accept", "") in ("", "*/*"),
        "no-sec-fetch-headers": "sec-fetch-site" not in headers and "sec-fetch-mode" not in headers,
    }
    fired = tuple(name for name, is_present in gaps.items() if is_present)
    total_score = sum(_WEIGHTS[name] for name in fired)
    return HeaderHeuristicsResult(total_score >= SUSPECTED_THRESHOLD, total_score, fired)
