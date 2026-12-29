"""
Serves the tools at POST {base_path}/tools/{name}; ``?version=`` selects a version. Other
paths below the base path are left to the site.
"""

from __future__ import annotations

import inspect
import json
import logging
from dataclasses import dataclass
from typing import Any

from ..config import X402RouteConfig
from ..privacy.masker import mask_json_fields
from ..request import MAX_REQUEST_BODY_BYTES, AgentRequest, normalize_path
from ..threads import run_blocking
from ..types import AgentContext, EarlyResponse, JsonObject
from .registry import RegisteredTool, ToolRegistry, find_refusal

logger = logging.getLogger("agentfriendly")


@dataclass(frozen=True)
class ToolCall:
    """A request for a tool endpoint."""

    name: str
    tool: RegisteredTool | None
    """None if no tool has this name and version."""

    @property
    def pricing(self) -> X402RouteConfig | None:
        """The price of the call, for tools that have one."""
        definition = self.tool.definition if self.tool else None
        if definition is None or definition.price is None:
            return None
        return X402RouteConfig(price=definition.price, description=definition.description)


def resolve_tool_call(
    request: AgentRequest, base_path: str, registry: ToolRegistry
) -> ToolCall | None:
    """Work out which tool a request is for, or None if it is not for a tool endpoint."""
    prefix = f"{normalize_path(base_path)}/tools/"
    path = normalize_path(request.path)
    name = path.removeprefix(prefix)
    if request.method != "POST" or name == path or "/" in name:
        return None
    return ToolCall(name, registry.get_tool(name, request.query.get("version")))


async def run_tool_call(
    call: ToolCall, request: AgentRequest, context: AgentContext
) -> EarlyResponse:
    """Check a call, run the tool and build the response."""
    if call.tool is None:
        return _error_response(404, f'"{call.name}" does not exist.')
    declared_length = request.headers.get("content-length", "")
    if declared_length.isdecimal() and int(declared_length) > MAX_REQUEST_BODY_BYTES:
        return _error_response(413, "The request body is too large.")
    body = await request.read_body()
    if len(body) > MAX_REQUEST_BODY_BYTES:
        return _error_response(413, "The request body is too large.")
    tool_input = _parse_json_object(body)
    if tool_input is None:
        return _error_response(400, "The request body has to be a JSON object.")

    definition = call.tool.definition
    refusal = find_refusal(definition, tool_input, context)
    if refusal:
        return _error_response(refusal.status, refusal.error)

    try:
        output = await _call_handler(call.tool, tool_input, context)
        return _json_response(200, mask_json_fields(output, definition.pii_fields, context))
    except Exception:
        # The error message may contain internals, so the agent does not see it.
        logger.exception('Tool "%s" failed', call.name)
        return _error_response(500, "The tool failed.")


async def _call_handler(tool: RegisteredTool, tool_input: JsonObject, context: AgentContext) -> Any:
    if inspect.iscoroutinefunction(tool.handler):
        return await tool.handler(tool_input, context)
    output = await run_blocking(tool.handler, tool_input, context)
    return await output if inspect.isawaitable(output) else output


def _parse_json_object(body: bytes) -> JsonObject | None:
    """Parse the request body. An empty body counts as an empty object."""
    try:
        value = json.loads(body) if body.strip() else {}
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _error_response(status: int, error: str) -> EarlyResponse:
    return _json_response(status, {"error": error})


def _json_response(status: int, body: Any) -> EarlyResponse:
    return EarlyResponse(
        status=status,
        headers={
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        },
        body=json.dumps(body, ensure_ascii=False).encode(),
    )
