"""
Replaces personal data with placeholders such as [EMAIL] before a response is sent to an
agent. Masking is one-way: the original value cannot be recovered from the output.

A delegation token (Layer 8) can lift masking for one kind of data with a scope such as
``reveal:email``, where the part after the colon is a pattern name or a JSON field path.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from typing import Any

from ..access.path_patterns import matches_any_pattern
from ..config import PrivacyConfig
from ..types import AgentContext
from .pii_patterns import BUILT_IN_PII_PATTERNS, PiiPattern

_REVEAL_SCOPE_PREFIX = "reveal:"
_REDACTED = "[REDACTED]"

_JSON_STRING_LITERAL = re.compile(r'"(?:[^"\\]|\\.)*"(?P<colon>\s*:)?')
"""A string literal in JSON text, with the colon that follows it if it is a key."""


def should_mask_pii(context: AgentContext, config: PrivacyConfig) -> bool:
    """Whether responses for this request have to be masked."""
    return (
        config.enabled
        and context.is_agent
        and matches_any_pattern(context.path, config.apply_to_routes)
        and not matches_any_pattern(context.path, config.exclude_routes)
    )


def mask_text(text: str, config: PrivacyConfig, context: AgentContext | None = None) -> str:
    """
    Mask all PII in a text.

    :param context: When given, data that the request's delegation token reveals is kept
    """
    revealed = _revealed_names(context)
    custom_patterns = [
        PiiPattern(f"custom-{index}", pattern, _REDACTED)
        for index, pattern in enumerate(config.additional_patterns)
    ]
    for pii_pattern in (*custom_patterns, *BUILT_IN_PII_PATTERNS):
        if pii_pattern.name not in revealed:
            text = _replace(text, pii_pattern)
    return text


def _replace(text: str, pii_pattern: PiiPattern) -> str:
    def replacement(match: re.Match[str]) -> str:
        if not pii_pattern.is_pii(match.group()):
            return match.group()
        return match.expand(pii_pattern.placeholder)

    return pii_pattern.pattern.sub(replacement, text)


def mask_json(text: str, config: PrivacyConfig, context: AgentContext | None = None) -> str:
    """
    Mask PII in the string values of a JSON document. Works on the text itself, so that keys,
    formatting and numbers come out exactly as they went in.
    """

    def replacement(match: re.Match[str]) -> str:
        literal = match.group()
        if match["colon"] is not None:
            return literal
        value = json.loads(literal)
        masked = mask_text(value, config, context)
        if masked == value:
            return literal
        # Half of a surrogate pair cannot be encoded, but its escape sequence is valid JSON.
        encoded = json.dumps(masked, ensure_ascii=False).encode("utf-8", "backslashreplace")
        return encoded.decode()

    try:
        json.loads(text)
    except ValueError:
        return mask_text(text, config, context)
    return _JSON_STRING_LITERAL.sub(replacement, text)


def mask_json_fields(value: Any, pii_fields: Iterable[str], context: AgentContext) -> Any:
    """
    Mask specific fields of a JSON value, whatever they contain. Used for the ``pii_fields``
    of a tool. Does not change the original.

    Field paths use dots, and reach into arrays without extra syntax: "users.email" is the
    email of every element of ``value["users"]``.
    """
    revealed = _revealed_names(context)
    for field_path in pii_fields:
        if field_path not in revealed:
            value = _mask_field_path(value, field_path.split("."))
    return value


def _mask_field_path(value: Any, field_path: list[str]) -> Any:
    if isinstance(value, list | tuple):
        return [_mask_field_path(item, field_path) for item in value]
    field_name, *remaining_path = field_path
    if not isinstance(value, dict) or field_name not in value:
        return value
    masked = _mask_field_path(value[field_name], remaining_path) if remaining_path else _REDACTED
    return {**value, field_name: masked}


def _revealed_names(context: AgentContext | None) -> set[str]:
    tenant_context = context.tenant_context if context else None
    return {
        scope.removeprefix(_REVEAL_SCOPE_PREFIX)
        for scope in (tenant_context.granted_scopes if tenant_context else ())
        if scope.startswith(_REVEAL_SCOPE_PREFIX)
    }
