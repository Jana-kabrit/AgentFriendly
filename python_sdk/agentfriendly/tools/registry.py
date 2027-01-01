"""
Holds the tools a site offers to agents. It supplies definitions to the discovery files and
checks the caller and the input of each call.

A tool can have several versions. All of them stay callable; the highest one is used when a
call names none.
"""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from jsonschema import Draft7Validator

from ..types import AgentContext, JsonObject, meets_minimum_tier

ToolHandler = Callable[[JsonObject, AgentContext], Any | Awaitable[Any]]
"""
Implementation of a tool: a function or coroutine function that receives the input and the
context of the caller. Its return value is sent to the agent as JSON.
"""


@dataclass(frozen=True)
class ToolDefinition:
    """
    Describes a tool: a function of the site that agents can call.

    One definition drives several layers: the discovery files, input validation, the trust
    tier check, the price, and the masking of personal data in the result.
    """

    name: str
    """Used in the endpoint URL. Letters, digits, "_" and "-" only."""

    description: str
    """What the tool does, written for a language model."""

    schema: JsonObject | None = None
    """
    JSON Schema (draft 7) of the input. Calls that do not match are rejected before the
    handler runs. Without a schema, any JSON object is accepted.
    """

    version: str = "1.0.0"
    """
    Semantic version of the input schema. Increment the major version for incompatible
    changes; old versions stay callable.
    """

    tenant_scoped: bool = False
    """Whether calls need a valid delegation token (Layer 8)."""

    pii_fields: list[str] = field(default_factory=list)
    """
    Fields of the result that are always masked, unless the delegation token reveals them.
    Use dots for nested fields, e.g. ``["user.email", "phone_number"]``.
    """

    price: str | float | None = None
    """Price per call in USDC, e.g. ``"$0.01"``. Requires ``monetization.enabled``."""

    min_tier: Literal["known-agent", "verified-agent"] = "known-agent"
    """Lowest trust tier that may call this tool."""

    tags: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class RegisteredTool:
    definition: ToolDefinition
    handler: ToolHandler


@dataclass(frozen=True)
class CallRefusal:
    status: Literal[400, 403]
    error: str


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, list[RegisteredTool]] = {}
        """Tool name → versions, lowest version first."""

    def register(self, definition: ToolDefinition, handler: ToolHandler) -> None:
        """Register a tool. Registering the same name and version again replaces it."""
        name, version = definition.name, definition.version
        if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError(f'Invalid name "{name}": use letters, digits, "_" and "-" only')
        if not re.fullmatch(r"\d+\.\d+\.\d+", version):
            raise ValueError(f'Tool "{name}": version "{version}" is not like "1.0.0"')
        if definition.schema is not None:
            Draft7Validator.check_schema(definition.schema)

        other_versions = [
            tool for tool in self._tools.get(name, []) if tool.definition.version != version
        ]
        self._tools[name] = sorted(
            [*other_versions, RegisteredTool(definition, handler)],
            key=lambda tool: [int(part) for part in tool.definition.version.split(".")],
        )

    def get_tool(self, name: str, version: str | None = None) -> RegisteredTool | None:
        """
        Look up a tool. ``version`` is an exact version ("1.2.0") or a major version ("1"),
        which selects the highest 1.x.x. Without it, the highest version is returned.
        """
        candidates = [
            tool
            for tool in self._tools.get(name, [])
            if not version or f"{tool.definition.version}.".startswith(f"{version}.")
        ]
        return candidates[-1] if candidates else None

    def get_definitions(self, major_version: int | None = None) -> list[ToolDefinition]:
        """The highest version of every tool, optionally within one major version."""
        version = None if major_version is None else str(major_version)
        tools = (self.get_tool(name, version) for name in self._tools)
        return [tool.definition for tool in tools if tool is not None]


def find_refusal(
    definition: ToolDefinition, tool_input: JsonObject, context: AgentContext
) -> CallRefusal | None:
    """Check whether a caller may run a tool with this input. Returns None if so."""
    if not meets_minimum_tier(context.tier, definition.min_tier):
        return CallRefusal(
            403,
            f'Requires trust tier "{definition.min_tier}". This request has "{context.tier}".',
        )
    if definition.tenant_scoped and context.tenant_context is None:
        return CallRefusal(403, "Requires a delegation token in the X-Agent-Session header.")
    if definition.schema is not None:
        errors = [
            f"{error.json_path}: {error.message}."
            for error in Draft7Validator(definition.schema).iter_errors(tool_input)
        ]
        if errors:
            return CallRefusal(400, f"Invalid input. {' '.join(errors)}")
    return None
