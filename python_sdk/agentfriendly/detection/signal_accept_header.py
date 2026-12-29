"""
Signal 1 — Accept header analysis.

Browsers never name ``text/markdown`` or ``application/agent+json``, so either one is a
reliable sign of an agent. Only an explicit entry counts: a wildcard such as ``*/*`` is what
browsers send for scripts and ``fetch()`` calls, and says nothing.
"""

from __future__ import annotations

from dataclasses import dataclass

_MARKDOWN_TYPES = ("text/markdown", "text/x-markdown")
"""Media types that ask for markdown. ``text/x-markdown`` predates the registered type."""


@dataclass(frozen=True)
class AcceptHeaderResult:
    prefers_markdown: bool
    """Whether the client names markdown and ranks it at least as high as HTML."""

    prefers_agent_json: bool
    """Whether the client asks for the agent manifest (``application/agent+json``)."""


def analyze_accept_header(accept_header: str | None) -> AcceptHeaderResult:
    """Analyze the Accept header for agent-specific media types."""
    qualities = parse_accept_header(accept_header or "")
    markdown_quality = max(qualities.get(media_type, 0.0) for media_type in _MARKDOWN_TYPES)
    html_quality = next(
        (qualities[name] for name in ("text/html", "text/*", "*/*") if name in qualities), 0.0
    )
    return AcceptHeaderResult(
        prefers_markdown=markdown_quality > 0 and markdown_quality >= html_quality,
        prefers_agent_json="application/agent+json" in qualities,
    )


def parse_accept_header(accept_header: str) -> dict[str, float]:
    """
    Parse an Accept header into media types and their quality factors, where 1.0 is the
    highest preference. Entries with an invalid quality factor are dropped, and the highest
    one counts for a type that is listed twice.
    """
    qualities: dict[str, float] = {}
    for entry in accept_header.lower().split(","):
        media_type, *parameters = (part.strip() for part in entry.split(";"))
        quality_text = next(
            (parameter.removeprefix("q=") for parameter in parameters if parameter[:2] == "q="),
            "1",
        )
        try:
            quality = float(quality_text)
        except ValueError:
            continue
        if media_type:
            qualities[media_type] = max(quality, qualities.get(media_type, 0.0))
    return qualities
