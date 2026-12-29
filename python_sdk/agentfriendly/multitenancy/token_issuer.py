"""
Delegation tokens for agents that act on behalf of a user, inspired by OAuth 2.0 Token
Exchange (RFC 8693).

1. A user of your application authorizes an agent, and you issue a token for that user
2. The user gives the token to the agent, which sends it with every request:
   ``Authorization: Bearer <token>`` or ``X-Agent-Session: <token>``
3. The middleware validates the token and puts the user into ``AgentContext.tenant_context``

Tokens are signed with HS256 and expire. The format is shared with the TypeScript SDK, so
either one accepts tokens issued by the other when both use the same secret.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt

from ..config import MultiTenancyConfig
from ..types import TenantContext

_CLOCK_TOLERANCE_SECONDS = 30

_revoked_session_ids: set[str] = set()


@dataclass(frozen=True)
class IssuedToken:
    token: str
    session_id: str
    """Pass this to ``revoke_session`` to withdraw the token."""

    expires_at: str
    """ISO 8601 timestamp."""


@dataclass(frozen=True)
class TokenValidationResult:
    tenant_context: TenantContext | None
    error_reason: str | None
    """Why the token was rejected, or None if it is valid."""


def issue_delegation_token(
    *, tenant_id: str, user_id: str, scopes: list[str], config: MultiTenancyConfig
) -> IssuedToken:
    """Issue a token that lets an agent act for a user. Call this when the user agrees."""
    if not config.token_secret:
        raise ValueError("multi_tenancy.token_secret is required to issue delegation tokens")

    session_id = str(uuid.uuid4())
    issued_at = datetime.now(UTC)
    expires_at = issued_at + timedelta(seconds=config.session_ttl_seconds)
    claims = {
        "uid": user_id,
        "tid": tenant_id,
        "sid": session_id,
        "scopes": scopes,
        "iat": issued_at,
        "exp": expires_at,
        "jti": session_id,
    }
    token = jwt.encode(claims, config.token_secret, algorithm="HS256")
    return IssuedToken(token, session_id, expires_at.isoformat())


def validate_delegation_token(header: str, config: MultiTenancyConfig) -> TokenValidationResult:
    """
    Validate a token and extract the user it stands for.

    :param header: The token, with or without the scheme "Bearer" or "AgentSession"
    """
    if not config.enabled or not config.token_secret:
        return TokenValidationResult(None, "multi-tenancy-disabled")
    token = re.sub(r"^(bearer|agentsession)\s+", "", header.strip(), flags=re.IGNORECASE)
    try:
        claims = jwt.decode(
            token,
            config.token_secret,
            algorithms=["HS256"],
            leeway=_CLOCK_TOLERANCE_SECONDS,
            options={"require": ["exp"]},
        )
    except jwt.InvalidTokenError as error:
        return TokenValidationResult(None, f"jwt-invalid: {error}")

    user_id, tenant_id, session_id = (claims.get(name) for name in ("uid", "tid", "sid"))
    if not user_id or not tenant_id or not session_id:
        return TokenValidationResult(None, "missing-required-claims")
    if session_id in _revoked_session_ids:
        return TokenValidationResult(None, "session-revoked")
    return TokenValidationResult(
        TenantContext(
            tenant_id=tenant_id,
            user_id=user_id,
            session_id=session_id,
            granted_scopes=tuple(claims.get("scopes") or ()),
            expires_at=datetime.fromtimestamp(claims["exp"], tz=UTC).isoformat(),
        ),
        None,
    )


def revoke_session(session_id: str) -> None:
    """
    Reject a session's token from now on. Revocations are kept in the memory of this process:
    store them in your database, and call this for each one when the application starts.
    """
    _revoked_session_ids.add(session_id)


def is_session_revoked(session_id: str) -> bool:
    """Whether a session has been revoked in this process."""
    return session_id in _revoked_session_ids
