"""
Fetches and caches the public keys that agent operators publish for Web Bot Auth.

The directory URL comes from a request header, so it is attacker-controlled. The caller only
passes URLs on trusted hosts; the limits below bound what even those can do. See "Server-Side
Request Forgery" and "Cache Behaviour" in draft-ietf-webbotauth-httpsig-protocol.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from jwt.algorithms import OKPAlgorithm, RSAAlgorithm

logger = logging.getLogger("agentfriendly")

PublicKey = Ed25519PublicKey | RSAPublicKey

_FETCH_TIMEOUT_SECONDS = 5.0
_MAX_DIRECTORY_BYTES = 64_000
_MAX_KEYS = 50
_KEYS_TTL_SECONDS = 60 * 60
_FAILURE_TTL_SECONDS = 60
"""After a failed fetch, wait this long before trying the same directory again."""


@dataclass(frozen=True)
class _CachedDirectory:
    keys: Mapping[str, PublicKey]
    expires_at: float


_directories: dict[str, _CachedDirectory] = {}
"""
Keyed by directory URL and never by key ID alone: a key learned from one operator must not
verify a request that claims to come from another.
"""


async def find_public_key(directory_url: str, key_id: str) -> PublicKey | None:
    """Find a key published at the given directory URL."""
    cached = _directories.get(directory_url)
    if cached is None or cached.expires_at <= time.monotonic():
        cached = await _refresh(directory_url, cached)
    return cached.keys.get(key_id)


async def _refresh(directory_url: str, previous: _CachedDirectory | None) -> _CachedDirectory:
    try:
        keys = await _fetch_directory(directory_url)
        lifetime = _KEYS_TTL_SECONDS
    except Exception as error:
        logger.warning("Could not load signing keys: %s", error)
        # An outage is not a revocation, so previously loaded keys stay valid.
        keys = previous.keys if previous else {}
        lifetime = _FAILURE_TTL_SECONDS
    refreshed = _CachedDirectory(keys, time.monotonic() + lifetime)
    _directories[directory_url] = refreshed
    return refreshed


async def _fetch_directory(directory_url: str) -> Mapping[str, PublicKey]:
    accept = "application/http-message-signatures-directory+json, application/json"
    async with httpx.AsyncClient(timeout=_FETCH_TIMEOUT_SECONDS) as client:
        response = await client.get(directory_url, headers={"Accept": accept})
    if response.status_code != 200:
        raise ValueError(f"{directory_url} returned {response.status_code}")
    if len(response.content) > _MAX_DIRECTORY_BYTES:
        raise ValueError(f"{directory_url} is too large")

    directory = response.json()
    keys = directory.get("keys") if isinstance(directory, dict) else None
    if not isinstance(keys, list):
        raise ValueError(f"{directory_url} is not a JSON Web Key Set")

    public_keys: dict[str, PublicKey] = {}
    for json_web_key in keys[:_MAX_KEYS]:
        try:
            # The ID is derived from the key itself, so the directory's label is not trusted.
            public_keys[_thumbprint(json_web_key)] = _load_public_key(json_web_key)
        except Exception:
            continue  # Unsupported key type: other keys may still be usable.
    return public_keys


def _load_public_key(json_web_key: Mapping[str, Any]) -> PublicKey:
    text = json.dumps(json_web_key)
    algorithm = OKPAlgorithm if json_web_key["kty"] == "OKP" else RSAAlgorithm
    public_key = algorithm.from_jwk(text)
    if not isinstance(public_key, Ed25519PublicKey | RSAPublicKey):
        raise ValueError("Not a public key that Web Bot Auth supports")
    return public_key


def _thumbprint(json_web_key: Mapping[str, Any]) -> str:
    """The key ID that Web Bot Auth uses: the JWK thumbprint (RFC 7638)."""
    members = ("crv", "kty", "x") if json_web_key["kty"] == "OKP" else ("e", "kty", "n")
    canonical = json.dumps(
        {member: json_web_key[member] for member in members}, separators=(",", ":")
    )
    digest = hashlib.sha256(canonical.encode()).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def clear_signature_directories() -> None:
    """Forget all cached directories. Only needed in tests."""
    _directories.clear()
