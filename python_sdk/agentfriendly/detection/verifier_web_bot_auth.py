"""
Web Bot Auth: verifies HTTP Message Signatures (RFC 9421) from AI agents, following
draft-ietf-webbotauth-httpsig-protocol. The parsing and cryptography come from the
``http-message-signatures`` library.

A valid signature proves that the request was signed by whoever controls the key directory
named in its Signature-Agent header. It does not prove that this party is honest: anyone can
publish a directory. The SDK therefore only accepts directories the site owner trusts, which
also means that a request can never make the server fetch an arbitrary URL.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlsplit

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from http_message_signatures import HTTPMessageVerifier, HTTPSignatureKeyResolver, algorithms
from http_sf.compat import Dictionary, InnerList, Item

from ..request import AgentRequest
from ..types import VerifiedIdentity
from .signature_directory import PublicKey, find_public_key

DIRECTORY_PATH = "/.well-known/http-message-signatures-directory"
_SIGNATURE_TAG = "web-bot-auth"
_MAX_SIGNATURE_AGE = timedelta(days=1)


@dataclass(frozen=True)
class SignatureVerificationResult:
    identity: VerifiedIdentity | None
    error_reason: str | None
    """Why verification failed, or None if it succeeded."""


@dataclass(frozen=True)
class _SignatureClaim:
    """What a signature says about itself, before any of it is verified."""

    label: str
    key_id: str
    directory_url: str


async def verify_web_bot_auth(
    request: AgentRequest, trusted_signature_agents: Iterable[str]
) -> SignatureVerificationResult:
    """
    Verify the Web Bot Auth signature on a request. Never raises.

    :param request: ``url`` has to start with the site's own origin, not with the host that
        the client names. Otherwise a request that was signed for another site is accepted here.
    """
    try:
        claim = _read_claim(request)
        trusted_directories = {to_directory_url(agent) for agent in trusted_signature_agents}
        if claim.directory_url not in trusted_directories:
            raise ValueError(f"{claim.directory_url} is not a trusted signature agent")

        public_key = await find_public_key(claim.directory_url, claim.key_id)
        if public_key is None:
            raise ValueError(f"{claim.directory_url} does not list the key {claim.key_id}")
        _verify_signature(request, claim, public_key)
    except Exception as error:
        return SignatureVerificationResult(None, str(error) or type(error).__name__)

    operator_domain = urlsplit(claim.directory_url).hostname or ""
    return SignatureVerificationResult(VerifiedIdentity(operator_domain, claim.directory_url), None)


def to_directory_url(signature_agent: str) -> str:
    """
    The key directory for a signature agent, which is either a host name or an https URL. A
    host, or a URL without a path, uses the well-known location.
    """
    url = urlsplit(signature_agent if "://" in signature_agent else f"https://{signature_agent}")
    if url.scheme != "https" or not url.hostname or url.username is not None:
        raise ValueError(f'"{signature_agent}" is not a host or https URL')
    port = f":{url.port}" if url.port not in (None, 443) else ""
    path = url.path if url.path not in ("", "/") else DIRECTORY_PATH
    return f"https://{url.hostname}{port}{path}"


def _read_claim(request: AgentRequest) -> _SignatureClaim:
    """Find the Web Bot Auth signature and the signature agent that it covers."""
    signature_input = Dictionary()
    signature_input.parse(request.headers.get("signature-input", "").encode())
    label, signature = next(
        (
            (label, member)
            for label, member in signature_input.items()
            if isinstance(member, InnerList) and member.params.get("tag") == _SIGNATURE_TAG
        ),
        (None, None),
    )
    if label is None or signature is None:
        raise ValueError(f'No signature with the tag "{_SIGNATURE_TAG}"')

    parameters = signature.params
    components = {component.value: component.params for component in signature}
    if "signature-agent" not in request.headers:
        raise ValueError("The Signature-Agent header is missing")
    if "signature-agent" not in components:
        raise ValueError("The signature does not cover the Signature-Agent header")
    if not any(components.get(name) == {} for name in ("@authority", "@target-uri")):
        raise ValueError("The signature does not cover the host it was made for")
    if "expires" not in parameters:
        raise ValueError("The signature does not expire")

    signature_agent = _read_signature_agent(
        request.headers["signature-agent"], components["signature-agent"].get("key")
    )
    return _SignatureClaim(
        label=label,
        key_id=str(parameters.get("keyid", "")),
        directory_url=to_directory_url(signature_agent),
    )


def _read_signature_agent(header: str, dictionary_key: object) -> str:
    """The header is a dictionary, or a single string in earlier versions of the draft."""
    member: object
    if dictionary_key is None:
        member = Item()
        member.parse(header.encode())
    else:
        members = Dictionary()
        members.parse(header.encode())
        member = members[str(dictionary_key)]
    if not isinstance(member, Item) or not isinstance(member.value, str):
        raise ValueError("The Signature-Agent header is malformed")
    return member.value


class _SingleKeyResolver(HTTPSignatureKeyResolver):
    """Hands the key that was looked up beforehand to the library, which cannot await."""

    def __init__(self, key_id: str, public_key: PublicKey) -> None:
        self._key_id = key_id
        self._public_key = public_key

    def resolve_public_key(self, key_id: str) -> PublicKey | None:
        return self._public_key if key_id == self._key_id else None


class _WebBotAuthVerifier(HTTPMessageVerifier):
    max_clock_skew = timedelta(seconds=60)


def _verify_signature(request: AgentRequest, claim: _SignatureClaim, public_key: PublicKey) -> None:
    is_ed25519 = isinstance(public_key, Ed25519PublicKey)
    verifier = _WebBotAuthVerifier(
        signature_algorithm=algorithms.ED25519 if is_ed25519 else algorithms.RSA_PSS_SHA512,
        key_resolver=_SingleKeyResolver(claim.key_id, public_key),
    )
    verifier.verify(
        request, max_age=_MAX_SIGNATURE_AGE, expect_tag=_SIGNATURE_TAG, expect_label=claim.label
    )
