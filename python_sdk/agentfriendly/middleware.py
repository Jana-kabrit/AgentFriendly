"""
Composes the layers into two steps that every framework adapter calls:

1. ``process()`` runs before the route handler and decides who is asking and whether the
   request may proceed
2. ``finalize()`` runs after the route handler and turns its response into what the agent
   should receive

Mirrors packages/core/src/middleware.ts in the TypeScript SDK.
"""

from __future__ import annotations

import dataclasses
import json
import re
from collections.abc import Mapping

from .access.policy_engine import find_denial
from .access.rate_limiter import InMemoryRateLimiter, get_rate_limit_key
from .analytics import create_collector
from .config import AgentFriendlyConfig
from .content.negotiator import (
    build_agent_response_headers,
    is_excluded_from_markdown,
    should_serve_markdown,
)
from .context import agent_context_variable
from .detection.pipeline import run_detection_pipeline
from .discovery.router import serve_discovery_file
from .monetization.pricing import parse_price, units_to_usdc
from .monetization.x402 import PaymentRefusal, X402PaymentGate
from .multitenancy.token_issuer import validate_delegation_token
from .privacy.masker import should_mask_pii
from .request import AgentRequest
from .response import (
    ProcessResult,
    ResponseChanges,
    ResponseInstructions,
    private_cache_control,
    rewrite_body,
)
from .threads import run_blocking
from .tools.endpoints import ToolCall, resolve_tool_call, run_tool_call
from .tools.registry import ToolDefinition, ToolHandler, ToolRegistry
from .types import AgentContext, EarlyResponse, meets_minimum_tier


class AgentFriendlyMiddleware:
    """
    The framework-independent core. Create one per application, register tools on it, and
    pass it to the adapter of your framework.
    """

    def __init__(self, config: AgentFriendlyConfig | None = None) -> None:
        self.config = config or AgentFriendlyConfig()
        self.config.validate()
        self.tool_registry = ToolRegistry()
        self._analytics = create_collector(self.config.analytics)
        self._payment_gate = X402PaymentGate(self.config.monetization)
        rate_limit = self.config.access.rate_limit
        self._rate_limiter = (
            InMemoryRateLimiter(rate_limit.max_requests, rate_limit.window_seconds)
            if rate_limit
            else None
        )

    @classmethod
    def create(
        cls, config: AgentFriendlyConfig | AgentFriendlyMiddleware | None = None
    ) -> AgentFriendlyMiddleware:
        """Accept either a configuration or an existing instance, as adapters do."""
        return config if isinstance(config, AgentFriendlyMiddleware) else cls(config)

    def register_tool(self, definition: ToolDefinition, handler: ToolHandler) -> None:
        """
        Offer a tool to agents. It becomes callable at POST {base_path}/tools/{name} and is
        listed in the discovery files.
        """
        if definition.price is not None:
            parse_price(definition.price)
        self.tool_registry.register(definition, handler)

    # -----------------------------------------------------------------------
    # Before the route handler
    # -----------------------------------------------------------------------

    async def process(self, request: AgentRequest) -> ProcessResult:
        """Decide what happens to a request."""
        context = await self.identify(request)
        early_response, instructions = await self._decide(request, context)
        if early_response and request.method == "HEAD":
            headers = {**early_response.headers, "content-length": str(len(early_response.body))}
            early_response = dataclasses.replace(early_response, headers=headers, body=b"")
        return ProcessResult(context, request.url, early_response, instructions)

    async def _decide(
        self, request: AgentRequest, context: AgentContext
    ) -> tuple[EarlyResponse | None, ResponseInstructions]:
        """The response to send now, if any, and what to do with the site's own response."""
        config = self.config
        nothing_to_do = ResponseInstructions()

        public_file = self._debug_info(context) or serve_discovery_file(
            request, config, self.tool_registry
        )
        if public_file:
            return public_file, nothing_to_do

        tool_call = (
            resolve_tool_call(request, config.tools.base_path, self.tool_registry)
            if config.tools.enabled
            else None
        )
        has_markdown_version = config.content.markdown and not is_excluded_from_markdown(
            context.path, config.content.exclude_from_markdown
        )
        if not context.is_agent and tool_call is None:
            return None, ResponseInstructions(varies_by_accept=has_markdown_version)

        payment = None
        # Tools are only for agents, so their rules and prices apply whatever
        # `min_agent_tier` says.
        if tool_call or meets_minimum_tier(context.tier, config.min_agent_tier):
            refusal = self._enforce_access(context) or self._enforce_rate_limit(context)
            if refusal:
                return refusal, nothing_to_do
            decision = await self._payment_gate.check(
                context, request.url, tool_call.pricing if tool_call else None
            )
            if isinstance(decision, PaymentRefusal):
                self._track(
                    context,
                    decision.response.status,
                    "payment-challenged",
                    amountUsdc=decision.amount_usdc,
                )
                return decision.response, nothing_to_do
            payment = decision

        mask_pii = should_mask_pii(context, config.privacy)
        if tool_call:
            result = ProcessResult(
                context,
                request.url,
                instructions=ResponseInstructions(mask_pii=mask_pii, payment=payment),
            )
            return await self._respond_to_tool_call(tool_call, request, result), nothing_to_do

        return None, ResponseInstructions(
            convert_to_markdown=has_markdown_version
            and should_serve_markdown(context, config.detection.proactive_markdown),
            mask_pii=mask_pii,
            varies_by_accept=has_markdown_version,
            payment=payment,
            headers=build_agent_response_headers(context, config.content, config.debug),
        )

    async def identify(self, request: AgentRequest) -> AgentContext:
        """Layers 0 and 8: work out who is asking, and on whose behalf, without any rules."""
        context = await run_detection_pipeline(
            request, self.config.detection, self.config.discovery.site_url
        )
        if not self.config.multi_tenancy.enabled:
            return context

        authorization = request.headers.get("authorization", "")
        has_token = re.match(r"(bearer|agentsession)\s", authorization, re.IGNORECASE)
        token = request.headers.get("x-agent-session") or (authorization if has_token else None)
        if not token:
            return context

        validation = validate_delegation_token(token, self.config.multi_tenancy)
        if validation.tenant_context is None:
            reason = f"{context.tier_reason}. Token rejected: {validation.error_reason}"
            return dataclasses.replace(context, tier_reason=reason)

        context = dataclasses.replace(
            context,
            tenant_context=validation.tenant_context,
            signals=(*context.signals, "delegation-token"),
        )
        if meets_minimum_tier(context.tier, "known-agent"):
            return context
        # The user has authorized this agent, which says more than any User-Agent string.
        return dataclasses.replace(
            context, tier="known-agent", tier_reason="Valid delegation token"
        )

    def _enforce_access(self, context: AgentContext) -> EarlyResponse | None:
        """Layer 4: apply access policies."""
        reason = find_denial(context, self.config.access)
        if reason is None:
            return None
        self._track(context, 403, "access-denied", reason=reason)
        return _refusal(403, "Access Denied", reason)

    def _enforce_rate_limit(self, context: AgentContext) -> EarlyResponse | None:
        """Layer 4: count the request against the rate limit."""
        rate_limit = self.config.access.rate_limit
        if self._rate_limiter is None or rate_limit is None:
            return None
        key = get_rate_limit_key(context, rate_limit.key_by)
        seconds_to_wait = self._rate_limiter.seconds_until_allowed(key)
        if seconds_to_wait == 0:
            return None
        self._track(context, 429, "rate-limited")
        explanation = (
            f"The limit is {rate_limit.max_requests} requests per {rate_limit.window_seconds} "
            f"seconds. Retry in {seconds_to_wait} seconds."
        )
        return _refusal(
            429, "Rate Limit Exceeded", explanation, {"retry-after": str(seconds_to_wait)}
        )

    async def _respond_to_tool_call(
        self, tool_call: ToolCall, request: AgentRequest, result: ProcessResult
    ) -> EarlyResponse:
        """Layer 6: run the tool. Its output still has to be masked and paid for."""
        variable_token = agent_context_variable.set(result.context)
        try:
            response = await run_tool_call(tool_call, request, result.context)
        finally:
            agent_context_variable.reset(variable_token)
        self._track(result.context, response.status, "tool-call")

        changes = await self._finish(result, response.status, response.headers, response.body)
        kept_headers = {
            name: value
            for name, value in response.headers.items()
            if name not in changes.removed_headers
        }
        return EarlyResponse(changes.status, kept_headers | changes.headers, changes.body)

    def _debug_info(self, context: AgentContext) -> EarlyResponse | None:
        """In debug mode, GET /agent-debug shows how the request was classified."""
        if not self.config.debug or context.path != "/agent-debug":
            return None
        details = dataclasses.asdict(context)
        del details["headers"]  # They may contain credentials.
        return EarlyResponse(
            status=200,
            headers={
                "content-type": "application/json; charset=utf-8",
                "cache-control": "no-store",
                "x-robots-tag": "noindex",
            },
            body=json.dumps(details, indent=2, ensure_ascii=False).encode(),
        )

    # -----------------------------------------------------------------------
    # After the route handler
    # -----------------------------------------------------------------------

    async def finalize(
        self,
        result: ProcessResult,
        status: int,
        response_headers: Mapping[str, str],
        body: bytes,
    ) -> ResponseChanges:
        """
        Turn the response of the route handler into what the agent should receive. Adapters
        call this if ``needs_body()`` says so.

        :param response_headers: Headers of the response, with lowercase names
        """
        changes = await self._finish(result, status, response_headers, body)
        self.record_response(result, changes.status, changes.markdown_tokens)
        return changes

    async def _finish(
        self,
        result: ProcessResult,
        status: int,
        response_headers: Mapping[str, str],
        body: bytes,
    ) -> ResponseChanges:
        changes = await run_blocking(
            rewrite_body, result, status, response_headers, body, self.config
        )
        payment = result.instructions.payment
        # Settled last, so that an agent does not pay for a request that failed.
        if payment is None or not 200 <= status < 300:
            return changes

        settlement = await self._payment_gate.settle(payment, result.url)
        if settlement.refusal:
            refusal = settlement.refusal
            return ResponseChanges(
                refusal.status, refusal.body, refusal.headers, frozenset(response_headers)
            )
        self._track(
            result.context,
            status,
            "payment-completed",
            amountUsdc=units_to_usdc(payment.requirements["amount"]),
            network=payment.requirements["network"],
        )
        # A shared cache would hand the paid content to the next agent for free.
        headers = {
            **changes.headers,
            **settlement.receipt_headers,
            "cache-control": private_cache_control({**response_headers, **changes.headers}),
        }
        return dataclasses.replace(changes, headers=headers)

    def record_response(
        self, result: ProcessResult, status: int, markdown_tokens: int | None = None
    ) -> None:
        """
        Record a response in analytics. ``finalize()`` does this already; adapters only call
        it for responses that did not go through there.
        """
        if self._analytics:
            self._analytics.track_response(result.context, status, markdown_tokens)

    def _track(
        self, context: AgentContext, status: int, event_type: str, **details: object
    ) -> None:
        if self._analytics:
            self._analytics.track(context, status, event_type, **details)

    def flush(self) -> None:
        """Write buffered analytics events now. Happens by itself when the process exits."""
        if self._analytics:
            self._analytics.flush()


def _refusal(
    status: int, title: str, explanation: str, headers: Mapping[str, str] | None = None
) -> EarlyResponse:
    """A refusal in markdown, which must not be cached and served to somebody else."""
    return EarlyResponse(
        status=status,
        headers={
            "content-type": "text/markdown; charset=utf-8",
            "cache-control": "no-store",
            **(headers or {}),
        },
        body=f"# {title}\n\n{explanation}\n".encode(),
    )
