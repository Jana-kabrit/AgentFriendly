"""Layer 8: delegation tokens."""

from __future__ import annotations

import base64
import json
import time
from typing import Any

import jwt
import pytest

from agentfriendly import (
    AgentFriendlyConfig,
    MultiTenancyConfig,
    is_session_revoked,
    issue_delegation_token,
    revoke_session,
    validate_delegation_token,
)

from .support import CHROME_HEADERS, GPTBOT_HEADERS, process

SECRET = "a secret that is long enough to use"
CONFIG = MultiTenancyConfig(enabled=True, token_secret=SECRET)
CLAIMS = {"uid": "jane", "tid": "acme", "sid": "session-1", "scopes": ["orders:read"]}


def issue(**options: Any) -> str:
    config = MultiTenancyConfig(enabled=True, token_secret=SECRET, **options)
    return issue_delegation_token(
        tenant_id="acme", user_id="jane", scopes=["orders:read"], config=config
    ).token


def test_issue_and_validate() -> None:
    issued = issue_delegation_token(
        tenant_id="acme", user_id="jane", scopes=["orders:read"], config=CONFIG
    )
    result = validate_delegation_token(f"Bearer {issued.token}", CONFIG)
    assert result.error_reason is None
    assert result.tenant_context is not None
    assert result.tenant_context.user_id == "jane"
    assert result.tenant_context.tenant_id == "acme"
    assert result.tenant_context.session_id == issued.session_id
    assert result.tenant_context.granted_scopes == ("orders:read",)
    assert result.tenant_context.expires_at[:19] == issued.expires_at[:19]


@pytest.mark.parametrize("scheme", ["", "Bearer ", "bearer  ", "AgentSession "])
def test_schemes(scheme: str) -> None:
    assert validate_delegation_token(scheme + issue(), CONFIG).tenant_context


def test_revoked_session() -> None:
    issued = issue_delegation_token(tenant_id="acme", user_id="jane", scopes=[], config=CONFIG)
    assert not is_session_revoked(issued.session_id)
    revoke_session(issued.session_id)
    assert is_session_revoked(issued.session_id)
    assert validate_delegation_token(issued.token, CONFIG).error_reason == "session-revoked"


def unsigned(claims: dict[str, Any]) -> str:
    def encode(part: dict[str, Any]) -> str:
        return base64.urlsafe_b64encode(json.dumps(part).encode()).decode().rstrip("=")

    return f"{encode({'alg': 'none', 'typ': 'JWT'})}.{encode(claims)}."


NEXT_HOUR = int(time.time()) + 3600


@pytest.mark.parametrize(
    ("token", "error"),
    [
        ("", "jwt-invalid"),
        ("not a token", "jwt-invalid"),
        (jwt.encode({**CLAIMS, "exp": NEXT_HOUR}, "x" * 32), "jwt-invalid"),
        (jwt.encode({**CLAIMS, "exp": NEXT_HOUR}, SECRET, algorithm="HS512"), "jwt-invalid"),
        (jwt.encode({**CLAIMS, "exp": int(time.time()) - 60}, SECRET), "expired"),
        (jwt.encode(CLAIMS, SECRET), 'missing the "exp" claim'),
        (jwt.encode({**CLAIMS, "uid": "", "exp": NEXT_HOUR}, SECRET), "missing-required-claims"),
        (jwt.encode({"uid": "a", "tid": "b", "exp": NEXT_HOUR}, SECRET), "missing-required-claims"),
        (unsigned({**CLAIMS, "exp": NEXT_HOUR}), "jwt-invalid"),
    ],
)
def test_unusable_token(token: str, error: str) -> None:
    result = validate_delegation_token(token, CONFIG)
    assert result.tenant_context is None
    assert result.error_reason is not None
    assert error in result.error_reason


def test_disabled() -> None:
    result = validate_delegation_token(issue(), MultiTenancyConfig(token_secret=SECRET))
    assert result.error_reason == "multi-tenancy-disabled"
    with pytest.raises(ValueError, match="token_secret is required"):
        issue_delegation_token(
            tenant_id="a", user_id="b", scopes=[], config=MultiTenancyConfig(enabled=True)
        )


async def test_token_makes_a_browser_like_client_a_known_agent() -> None:
    config = AgentFriendlyConfig(multi_tenancy=CONFIG)
    for headers in (
        {**CHROME_HEADERS, "x-agent-session": issue()},
        {**CHROME_HEADERS, "authorization": f"Bearer {issue()}"},
    ):
        context = (await process(config, "/", headers)).context
        assert context.tier == "known-agent"
        assert context.signals == ("delegation-token",)
        assert context.tenant_context is not None


async def test_rejected_token_changes_nothing() -> None:
    config = AgentFriendlyConfig(multi_tenancy=CONFIG)
    for headers, tier in ((CHROME_HEADERS, "human"), (GPTBOT_HEADERS, "known-agent")):
        # A person's own bearer token for the site's API must not make them an agent.
        with_token = {**headers, "authorization": "Bearer some-other-token"}
        context = (await process(config, "/", with_token)).context
        assert context.tier == tier
        assert context.tenant_context is None
        assert "Token rejected" in context.tier_reason


async def test_other_authorization_schemes_are_ignored() -> None:
    config = AgentFriendlyConfig(multi_tenancy=CONFIG)
    headers = {**CHROME_HEADERS, "authorization": "Basic amFuZTpzZWNyZXQ="}
    assert (await process(config, "/", headers)).context.tier_reason == "No agent signals"


async def test_token_is_ignored_when_multi_tenancy_is_off() -> None:
    headers = {**CHROME_HEADERS, "x-agent-session": issue()}
    context = (await process(AgentFriendlyConfig(), "/", headers)).context
    assert context.tier == "human"
    assert context.tenant_context is None
