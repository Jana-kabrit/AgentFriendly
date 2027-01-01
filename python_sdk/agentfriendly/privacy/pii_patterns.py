"""
Built-in PII patterns, applied to text sent to agents when ``privacy.enabled`` is true.

Each pattern needs some structure beyond "a number of this length": masking every 5-digit
number or every date would destroy prices, order counts and publication dates. The patterns
are the same as in the TypeScript SDK.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True)
class PiiPattern:
    name: str
    """Used in ``reveal:<name>`` scopes to exempt a delegated agent from this pattern."""

    pattern: re.Pattern[str]
    placeholder: str
    is_pii: Callable[[str], bool] = lambda _match: True
    """Extra check on each match, for rules a regular expression cannot express."""


def _passes_luhn_check(candidate: str) -> bool:
    """The check digit test that all payment cards pass and 90% of other numbers fail."""
    digits = [int(character) for character in candidate if character.isdigit()]
    doubled = [digit * 2 for digit in digits[-2::-2]]
    return (sum(digits[::-2]) + sum(value // 10 + value % 10 for value in doubled)) % 10 == 0


_OCTET = r"(?:25[0-5]|2[0-4]\d|1?\d?\d)"

BUILT_IN_PII_PATTERNS: tuple[PiiPattern, ...] = (
    # Longer digit sequences come first, so that shorter patterns do not split them.
    PiiPattern(
        # 13 to 19 digits with optional separators, and a valid check digit.
        "credit-card",
        re.compile(r"\b\d(?:[ -]?\d){12,18}\b", re.ASCII),
        "[CREDIT_CARD]",
        _passes_luhn_check,
    ),
    PiiPattern(
        # US Social Security Number, without the ranges that are never issued.
        "ssn",
        re.compile(r"\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b", re.ASCII),
        "[SSN]",
    ),
    PiiPattern(
        # The lookbehind lets a long run of characters be tried only once.
        "email",
        re.compile(
            r"(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}"
        ),
        "[EMAIL]",
    ),
    PiiPattern(
        # North American numbers with separators, and international numbers with a "+".
        "phone",
        re.compile(
            r"(?<![\d+])(?:\+?1[-. ]?)?(?:\(\d{3}\) ?|\d{3}[-. ])\d{3}[-. ]\d{4}(?!\d)"
            r"|(?<!\d)\+\d(?:[-. ]?\d){7,14}(?!\d)",
            re.ASCII,
        ),
        "[PHONE]",
    ),
    PiiPattern(
        "ipv4",
        re.compile(rf"(?<![\d.])(?:{_OCTET}\.){{3}}{_OCTET}(?![\d.]*\d)", re.ASCII),
        "[IP_ADDRESS]",
    ),
    PiiPattern(
        # A date only counts as a date of birth when the text says so.
        "date-of-birth",
        re.compile(
            r"(?P<label>\b(?:born|dob|d\.o\.b\.|birth ?date|date of birth)(?: on|:| is)? ?)"
            r"(?:\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}|(?:19|20)\d{2}-\d{1,2}-\d{1,2})\b",
            re.ASCII | re.IGNORECASE,
        ),
        r"\g<label>[DATE_OF_BIRTH]",
    ),
    PiiPattern(
        # US ZIP code after a state abbreviation, as in a postal address.
        "zip-code",
        re.compile(r"(?P<label>\b[A-Z]{2} )\d{5}(?:-\d{4})?\b", re.ASCII),
        r"\g<label>[ZIP_CODE]",
    ),
)
