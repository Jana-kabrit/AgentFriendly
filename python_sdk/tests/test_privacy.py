"""Layer 5: masking rules that the shared fixtures do not cover."""

from __future__ import annotations

import dataclasses
import json
import re
import time

import pytest

from agentfriendly import AgentContext, PrivacyConfig, TenantContext
from agentfriendly.privacy.masker import mask_json, mask_json_fields, mask_text, should_mask_pii

from .support import CHROME_HEADERS, create_context

ENABLED = PrivacyConfig(enabled=True)


async def context_with_scopes(*scopes: str) -> AgentContext:
    tenant = TenantContext("acme", "jane", "session", scopes, "2030-01-01T00:00:00+00:00")
    return dataclasses.replace(await create_context(), tenant_context=tenant)


@pytest.mark.parametrize(
    ("path", "options", "expected"),
    [
        ("/", {}, True),
        ("/", {"enabled": False}, False),
        ("/public", {"apply_to_routes": ["/account/**"]}, False),
        ("/account/me", {"apply_to_routes": ["/account/**"]}, True),
        ("/contact", {"exclude_routes": ["/contact"]}, False),
    ],
)
async def test_should_mask_pii(path: str, options: dict[str, object], expected: bool) -> None:
    config = PrivacyConfig(**{"enabled": True, **options})  # type: ignore[arg-type]
    assert should_mask_pii(await create_context(path), config) is expected


async def test_people_see_personal_data() -> None:
    assert not should_mask_pii(await create_context(headers=CHROME_HEADERS), ENABLED)


async def test_reveal_scope_lifts_masking_of_one_pattern() -> None:
    text = "jane@example.com, 555-123-4567"
    context = await context_with_scopes("orders:read", "reveal:email")
    assert mask_text(text, ENABLED, context) == "jane@example.com, [PHONE]"


def test_additional_patterns() -> None:
    config = PrivacyConfig(enabled=True, additional_patterns=[re.compile(r"CUST-\d+")])
    assert mask_text("CUST-1 and CUST-22", config) == "[REDACTED] and [REDACTED]"


def test_json_keys_numbers_and_formatting_stay_as_they_are() -> None:
    text = '{ "jane@example.com" : 12345678901234567890.10,\n  "mail":"jane@example.com" }'
    assert mask_json(text, ENABLED) == text.replace('"jane@example.com" }', '"[EMAIL]" }')


def test_json_with_escapes_stays_valid() -> None:
    text = r'{"note": "\"jane@example.com\" \u00e9 \ud83d\ude00 \ud800"}'
    masked = mask_json(text, ENABLED)
    assert json.loads(masked)["note"] == '"[EMAIL]" é 😀 \ud800'
    masked.encode()


def test_text_that_is_not_json_is_masked_as_text() -> None:
    assert mask_json("{broken: jane@example.com", ENABLED) == "{broken: [EMAIL]"


async def test_fields_are_masked_whatever_they_contain() -> None:
    value = {"id": 7, "users": [{"email": "x", "age": 30}, {"email": None}, "text"], "email": 1}
    masked = mask_json_fields(
        value, ["users.email", "email", "missing.path"], await create_context()
    )
    assert masked == {
        "id": 7,
        "users": [{"email": "[REDACTED]", "age": 30}, {"email": "[REDACTED]"}, "text"],
        "email": "[REDACTED]",
    }
    assert value["email"] == 1, "The original must not change"


async def test_reveal_scope_lifts_masking_of_a_field() -> None:
    context = await context_with_scopes("reveal:user.email")
    value = {"user": {"email": "a", "phone": "b"}}
    masked = mask_json_fields(value, ["user.email", "user.phone"], context)
    assert masked == {"user": {"email": "a", "phone": "[REDACTED]"}}


@pytest.mark.parametrize(
    "text", ["1" * 50_000, "a" * 50_000 + "@", "1.1." * 12_000, "a@a." * 12_000]
)
def test_hostile_text_does_not_take_long(text: str) -> None:
    started_at = time.perf_counter()
    mask_text(text, ENABLED)
    assert time.perf_counter() - started_at < 1
