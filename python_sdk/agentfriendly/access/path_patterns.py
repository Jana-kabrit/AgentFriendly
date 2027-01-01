"""
Glob matching for request paths, shared by every layer that has path rules.

- ``*`` matches within one path segment, ``**`` matches any depth
- ``/admin/**`` also covers ``/admin`` itself
- ``?`` matches one character, ``{a,b}`` matches either alternative
- matching ignores case, because a rule that is too strict is a nuisance while a rule that
  can be bypassed is a security hole
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from functools import lru_cache

from ..request import normalize_path

_TOKENS = re.compile(r"/\*\*(?=/|$)|\*\*/|\*+|\?|\{[^{}]*\}|[^*?{/]+|.")


def matches_any_pattern(path: str, patterns: Iterable[str]) -> bool:
    """Whether a request path matches at least one of the patterns."""
    normalized_path = normalize_path(path)
    return any(_compile(pattern).fullmatch(normalized_path) for pattern in patterns)


@lru_cache(maxsize=1024)
def _compile(pattern: str) -> re.Pattern[str]:
    return re.compile(_translate(pattern), re.IGNORECASE)


def _translate(pattern: str) -> str:
    if pattern == "**":
        return ".*"
    return "".join(_translate_token(token) for token in _TOKENS.findall(pattern))


def _translate_token(token: str) -> str:
    match token:
        case "/**":
            return "(?:/.*)?"  # Also matches nothing, so "/admin/**" covers "/admin".
        case "**/":
            return "(?:.*/)?"
        case "*" | "**" | "***":
            return "[^/]*"
        case "?":
            return "[^/]"
    if token.startswith("{") and token.endswith("}"):
        alternatives = token[1:-1].split(",")
        return "(?:" + "|".join(_translate(alternative) for alternative in alternatives) + ")"
    return re.escape(token)
