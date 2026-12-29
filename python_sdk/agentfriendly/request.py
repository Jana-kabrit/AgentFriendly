"""Framework-agnostic representation of an incoming HTTP request."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, unquote, urlsplit

MAX_REQUEST_BODY_BYTES = 1_000_000
"""Largest tool-call body the SDK reads."""


async def _no_body() -> bytes:
    return b""


@dataclass(frozen=True)
class AgentRequest:
    """What framework adapters pass to the pipeline."""

    method: str
    """HTTP method, uppercase."""

    url: str
    """
    Absolute public URL including the query string. Signature verification and generated
    links depend on the scheme and host being the ones the client used.
    """

    headers: Mapping[str, str]
    """All request headers with lowercase names."""

    ip: str | None = None
    """IP address of the client, used for rate limiting."""

    read_body: Callable[[], Awaitable[bytes]] = field(default=_no_body)
    """Reads the body on demand. Only called for tool endpoints."""

    @property
    def path(self) -> str:
        """URL path as received."""
        return urlsplit(self.url).path or "/"

    @property
    def query(self) -> dict[str, str]:
        """Query parameters. A repeated name keeps its last value."""
        return dict(parse_qsl(urlsplit(self.url).query, keep_blank_values=True))

    @property
    def origin(self) -> str:
        """Scheme and host, e.g. ``https://example.com``."""
        parts = urlsplit(self.url)
        return f"{parts.scheme}://{parts.netloc}"


def normalize_path(raw_path: str) -> str:
    """
    Reduce a raw request path to the one canonical form that rules are written against:
    percent-decoded, no duplicate slashes, no "." or ".." segments, no trailing slash.

    Without this, ``/%61dmin/users`` or ``//admin/users`` would slip past a rule for
    ``/admin/**`` and still reach the admin route.
    """
    segments: list[str] = []
    for segment in unquote(raw_path).split("/"):
        if segment in ("", "."):
            continue
        if segment == "..":
            if segments:
                segments.pop()
        else:
            segments.append(segment)
    return "/" + "/".join(segments)
