"""
Applies the content and privacy layers to a response of the site: converts HTML to markdown,
masks personal data, and sets the headers that go with it.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass, field

from .config import AgentFriendlyConfig
from .content.html_to_markdown import MAX_HTML_LENGTH, html_to_markdown
from .monetization.facilitator import VerifiedPayment
from .privacy.masker import mask_json, mask_text
from .types import AgentContext, EarlyResponse

logger = logging.getLogger("agentfriendly")

_BODY_SPECIFIC_HEADERS = frozenset(
    {"content-length", "content-range", "accept-ranges", "etag", "last-modified"}
)
"""
Headers that describe the original body byte for byte. Once the body changes they are wrong,
and a wrong ETag would make caches serve markdown to browsers.
"""


@dataclass(frozen=True)
class ResponseInstructions:
    """What to do with the response of the route handler. By default, nothing."""

    convert_to_markdown: bool = False
    """Convert an HTML body to markdown."""

    mask_pii: bool = False
    """Mask personal data in a text or JSON body."""

    varies_by_accept: bool = False
    """The page has a markdown version, so HTML responses need ``Vary: Accept``."""

    payment: VerifiedPayment | None = None
    """Settle this payment once the handler has succeeded."""

    headers: Mapping[str, str] = field(default_factory=dict)
    """Headers to add to the response."""


@dataclass(frozen=True)
class ProcessResult:
    """The decision of the pipeline about a request."""

    context: AgentContext
    """Who is asking. Always present, also for people."""

    url: str
    """URL of the request, for links and payment terms."""

    early_response: EarlyResponse | None = None
    """If set, send this response and do not call the route handler."""

    instructions: ResponseInstructions = field(default_factory=ResponseInstructions)
    """How to finish the response of the route handler."""


@dataclass(frozen=True)
class ResponseChanges:
    """
    What an adapter has to change in a response. These are changes rather than a complete
    response, because frameworks represent some headers, such as Set-Cookie, as objects.
    """

    status: int
    body: bytes
    headers: dict[str, str]
    """Headers to set, replacing any existing value. Names are lowercase."""

    removed_headers: frozenset[str] = frozenset()
    """Lowercase names of headers to remove, before the others are set."""

    markdown_tokens: int | None = None
    """Estimated tokens of the markdown, or None if the body was not converted."""


def header_changes(result: ProcessResult, response_headers: Mapping[str, str]) -> dict[str, str]:
    """
    Headers to set on a response, whatever happens to its body.

    :param response_headers: Headers of the response, with lowercase names
    """
    changes = dict(result.instructions.headers)
    if result.instructions.varies_by_accept and _is_html(response_headers):
        # A shared cache must not answer a markdown request with HTML or the reverse.
        changes["vary"] = _add_to_vary(response_headers.get("vary", ""), "Accept")
    return changes


def needs_body(result: ProcessResult, response_headers: Mapping[str, str]) -> bool:
    """
    Whether an adapter has to collect the whole body and call ``finalize()``. Otherwise the
    body may be streamed to the client as it is.
    """
    return result.instructions.payment is not None or _is_rewritable(result, response_headers)


def _is_rewritable(result: ProcessResult, response_headers: Mapping[str, str]) -> bool:
    instructions = result.instructions
    is_affected = (instructions.convert_to_markdown and _is_html(response_headers)) or (
        instructions.mask_pii and _is_textual(response_headers)
    )
    if not is_affected or result.context.method == "HEAD":
        return False
    if response_headers.get("content-encoding", "identity") != "identity":
        logger.warning(
            "%s is already compressed, so it was sent to an agent unchanged. Compression has "
            "to run after this middleware.",
            result.context.path,
        )
        return False
    return True


def rewrite_body(
    result: ProcessResult,
    status: int,
    response_headers: Mapping[str, str],
    body: bytes,
    config: AgentFriendlyConfig,
) -> ResponseChanges:
    """
    Convert and mask a body. Never raises because of its content: a page that cannot be
    converted is sent as HTML.
    """
    headers = header_changes(result, response_headers)
    if not body or not _is_rewritable(result, response_headers):
        return ResponseChanges(status, body, headers)

    original_text = _decode(body, response_headers)
    text = original_text
    markdown_tokens = None

    if result.instructions.convert_to_markdown and _is_html(response_headers):
        try:
            if len(text) <= MAX_HTML_LENGTH:
                conversion = html_to_markdown(text, result.url, config.content.strip_selectors)
                text, markdown_tokens = conversion.markdown, conversion.estimated_tokens
        except Exception:
            logger.exception("Could not convert %s", result.context.path)
    if result.instructions.mask_pii:
        mask = mask_json if _is_json(response_headers) else mask_text
        text = mask(text, config.privacy, result.context)

    if text == original_text:
        return ResponseChanges(status, body, headers)

    if markdown_tokens is not None:
        headers["content-type"] = "text/markdown; charset=utf-8"
        if config.content.token_header:
            headers["x-markdown-tokens"] = str(markdown_tokens)
    else:
        headers["content-type"] = _with_utf8_charset(response_headers["content-type"])
    # Several CDNs ignore `Vary: Accept` and cache by URL alone. A shared cache must never
    # hold this version, or it would serve markdown to people.
    headers["cache-control"] = private_cache_control(response_headers)
    return ResponseChanges(
        status, text.encode("utf-8", "replace"), headers, _BODY_SPECIFIC_HEADERS, markdown_tokens
    )


def private_cache_control(response_headers: Mapping[str, str]) -> str:
    """Keep a response out of shared caches, unless its Cache-Control is already strict."""
    cache_control = response_headers.get("cache-control", "")
    is_strict = re.search(r"\b(private|no-store)\b", cache_control, re.IGNORECASE)
    return cache_control if is_strict else "private"


_CHARSET = re.compile(r"charset=[\"']?([\w.:-]+)[\"']?", re.IGNORECASE)


def _decode(body: bytes, headers: Mapping[str, str]) -> str:
    charset = _CHARSET.search(headers.get("content-type", ""))
    try:
        return body.decode(charset[1] if charset else "utf-8", "replace")
    except LookupError:
        return body.decode("utf-8", "replace")


def _with_utf8_charset(content_type: str) -> str:
    return _CHARSET.sub("charset=utf-8", content_type)


def _add_to_vary(current: str, field_name: str) -> str:
    names = [name.strip().lower() for name in current.split(",")]
    if "*" in names or field_name.lower() in names:
        return current
    return f"{current}, {field_name}" if current else field_name


def _is_html(headers: Mapping[str, str]) -> bool:
    return re.match(r"text/html\b", headers.get("content-type", ""), re.IGNORECASE) is not None


def _is_json(headers: Mapping[str, str]) -> bool:
    content_type = headers.get("content-type", "")
    return re.match(r"application/([\w.-]+\+)?json\b", content_type, re.IGNORECASE) is not None


def _is_textual(headers: Mapping[str, str]) -> bool:
    """Except for event streams: they may never end, so their body cannot be collected."""
    is_text = re.match(r"text/(?!event-stream\b)", headers.get("content-type", ""), re.IGNORECASE)
    return is_text is not None or _is_json(headers)
