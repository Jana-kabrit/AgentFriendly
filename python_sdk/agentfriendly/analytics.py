"""
Layer 3 — Analytics: events about what agents do on the site.

Events are buffered and written in batches by a background thread, so that no request waits
for the storage backend. A batch that cannot be written is dropped: losing analytics is
acceptable, slowing down or breaking the site is not.
"""

from __future__ import annotations

import atexit
import logging
import threading
import uuid
from datetime import UTC, datetime
from typing import Any, Protocol
from urllib.parse import urlsplit

import httpx

from .config import AnalyticsConfig
from .types import AgentContext

logger = logging.getLogger("agentfriendly")

AnalyticsEvent = dict[str, Any]
"""
A JSON-ready event. All events have a ``type``: "page-view", "llm-referral", "tool-call",
"access-denied", "rate-limited", "payment-challenged" or "payment-completed". The field names
are the same as in the TypeScript SDK, so that one backend can collect events from both.
"""

_WEBHOOK_TIMEOUT_SECONDS = 10.0

_LLM_REFERRER_DOMAINS = (
    "chatgpt.com",
    "chat.openai.com",
    "claude.ai",
    "perplexity.ai",
    "gemini.google.com",
    "copilot.microsoft.com",
    "you.com",
    "phind.com",
    "poe.com",
    "chat.mistral.ai",
    "grok.com",
    "meta.ai",
    "chat.deepseek.com",
)
"""AI products that send visitors to the pages they cite."""


class AnalyticsAdapter(Protocol):
    """Implement this to store events in a database of your choice."""

    def write_batch(self, events: list[AnalyticsEvent]) -> None:
        """Store a batch of events. Called from a background thread."""


class WebhookAnalyticsAdapter:
    """Sends each batch to an HTTP endpoint as ``{"events": [...]}``."""

    def __init__(self, url: str, headers: dict[str, str]) -> None:
        self._url = url
        self._headers = headers

    def write_batch(self, events: list[AnalyticsEvent]) -> None:
        response = httpx.post(
            self._url,
            json={"events": events},
            headers=self._headers,
            timeout=_WEBHOOK_TIMEOUT_SECONDS,
        )
        response.raise_for_status()


class AnalyticsCollector:
    """Buffers events and writes them in batches."""

    def __init__(self, adapter: AnalyticsAdapter, config: AnalyticsConfig) -> None:
        self._adapter = adapter
        self._config = config
        self._buffered_events: list[AnalyticsEvent] = []
        self._buffer_lock = threading.Lock()
        self._is_batch_ready = threading.Event()
        self._writer: threading.Thread | None = None
        atexit.register(self.flush)

    def track(self, context: AgentContext, status: int, event_type: str, **details: object) -> None:
        """Record an event."""
        with self._buffer_lock:
            self._buffered_events.append(_create_event(context, status, event_type, details))
            is_batch_full = len(self._buffered_events) >= self._config.batch_size
            self._ensure_writer_is_running()
        if is_batch_full:
            self._is_batch_ready.set()

    def track_response(
        self, context: AgentContext, status: int, markdown_tokens: int | None
    ) -> None:
        """Record a response of the site, as a referral if an AI product sent the visitor."""
        if self._config.track_llm_referrals and not context.is_agent:
            platform = detect_llm_referral(context.headers.get("referer"))
            if platform:
                self.track(context, status, "llm-referral", referrerPlatform=platform)
                return
        self.track(context, status, "page-view", markdownTokens=markdown_tokens)

    def flush(self) -> None:
        """Write all buffered events now."""
        with self._buffer_lock:
            events, self._buffered_events = self._buffered_events, []
        if not events:
            return
        try:
            self._adapter.write_batch(events)
        except Exception as error:
            logger.warning("%d analytics events were lost: %s", len(events), error)

    def _ensure_writer_is_running(self) -> None:
        # Started on demand, because threads do not survive when a server forks its workers.
        if self._writer is None or not self._writer.is_alive():
            self._writer = threading.Thread(
                target=self._write_continuously, name="agentfriendly-analytics", daemon=True
            )
            self._writer.start()

    def _write_continuously(self) -> None:
        while True:
            self._is_batch_ready.wait(self._config.flush_interval_seconds)
            self._is_batch_ready.clear()
            self.flush()


def create_collector(config: AnalyticsConfig) -> AnalyticsCollector | None:
    """Create a collector, or return None if analytics are not configured."""
    if config.adapter is not None:
        return AnalyticsCollector(config.adapter, config)
    if config.webhook_url:
        webhook = WebhookAnalyticsAdapter(config.webhook_url, config.webhook_headers)
        return AnalyticsCollector(webhook, config)
    return None


def detect_llm_referral(referer: str | None) -> str | None:
    """The AI product a visitor came from, or None."""
    try:
        host_name = urlsplit(referer or "").hostname or ""
    except ValueError:
        return None
    return next(
        (domain for domain in _LLM_REFERRER_DOMAINS if f".{host_name}".endswith(f".{domain}")),
        None,
    )


def _create_event(
    context: AgentContext, status: int, event_type: str, details: dict[str, object]
) -> AnalyticsEvent:
    now = datetime.now(UTC)
    elapsed = now - datetime.fromisoformat(context.received_at)
    agent = context.matched_agent
    tenant = context.tenant_context
    return {
        "type": event_type,
        "eventId": str(uuid.uuid4()),
        "timestamp": now.isoformat(),
        "requestId": context.request_id,
        "tier": context.tier,
        "path": context.path,
        "method": context.method,
        "statusCode": status,
        "responseTimeMs": round(elapsed.total_seconds() * 1000),
        "userAgent": context.user_agent,
        "agentName": agent.agent_name if agent else None,
        "agentOperator": agent.operator if agent else None,
        "agentCategory": agent.category if agent else None,
        "signals": list(context.signals),
        "verifiedAgentId": context.verified_identity.agent_id
        if context.verified_identity
        else None,
        "tenantId": tenant.tenant_id if tenant else None,
        "sessionId": tenant.session_id if tenant else None,
        **details,
    }
