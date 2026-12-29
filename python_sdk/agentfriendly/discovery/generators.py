"""
Builds the files that tell agents what a site offers, from the configuration and the
registered tools:

- /llms.txt                     — overview for language models (llmstxt.org)
- /.well-known/agent.json       — Agent Handshake Protocol manifest (draft 0.1)
- /webagents.md                 — tool signatures for browser agents
- /.well-known/agent-tools.json — full JSON Schema tool definitions
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any
from urllib.parse import urljoin, urlsplit

from ..config import ContentSignalsConfig, LlmsTxtConfig
from ..tools.registry import ToolDefinition


@dataclass(frozen=True)
class SiteDescription:
    """What every generator needs to know about the site."""

    site_url: str
    """Origin that links are built from, e.g. "https://example.com"."""

    tools_base_path: str
    """Path below which tool endpoints live, e.g. "/agent"."""

    tools: Sequence[ToolDefinition]
    name: str
    description: str

    def absolute(self, path: str) -> str:
        return urljoin(self.site_url, path)

    def tool_url(self, tool: ToolDefinition) -> str:
        return self.absolute(f"{self.tools_base_path}/tools/{tool.name}")


def describe_site(
    site_url: str,
    tools_base_path: str,
    tools: Sequence[ToolDefinition],
    llms_txt: LlmsTxtConfig,
) -> SiteDescription:
    """Combine the configured title and description with their defaults."""
    name = llms_txt.title or urlsplit(site_url).netloc
    description = llms_txt.description or f"{name} — an agent-friendly web application."
    return SiteDescription(site_url, tools_base_path, tools, name, description)


@dataclass(frozen=True)
class LinkedDiscoveryFile:
    """An optional file that llms.txt links to."""

    title: str
    path: str
    description: str


def generate_llms_txt(
    site: SiteDescription,
    entries: Iterable[Mapping[str, str]],
    linked_files: Iterable[LinkedDiscoveryFile],
) -> str:
    """
    Generate /llms.txt following the llmstxt.org format: a title, a summary, and sections of
    links in the form ``- [title](url): description``.
    """
    sections: dict[str, list[str]] = {}

    def add_link(section: str, title: str, url: str, description: str) -> None:
        link = f"- [{title}]({site.absolute(url)}): {description}"
        sections.setdefault(section, []).append(link)

    for entry in entries:
        url = entry["url"]
        add_link(entry.get("section", "Pages"), entry.get("title", url), url, entry["description"])
    for tool in site.tools:
        add_link("Tools", tool.name, site.tool_url(tool), f"{tool.description} (POST)")
    for file in linked_files:
        add_link("Agent Discovery", file.title, file.path, file.description)

    lines = [f"# {site.name}", "", f"> {site.description}", ""]
    for section, links in sections.items():
        lines += [f"## {section}", "", *links, ""]
    return "\n".join(lines)


def generate_agent_json(
    site: SiteDescription,
    signals: ContentSignalsConfig,
    *,
    has_llms_txt: bool,
    has_tool_definitions: bool,
) -> str:
    """Generate the AHP manifest served at /.well-known/agent.json."""
    endpoints = {}
    if has_llms_txt:
        endpoints["content"] = site.absolute("/llms.txt")
    if has_tool_definitions:
        endpoints["tools"] = site.absolute("/.well-known/agent-tools.json")
    manifest: dict[str, Any] = {
        "ahp": "0.1",
        "modes": ["MODE1"],
        "name": site.name,
        "description": site.description,
        "endpoints": endpoints,
        "content_signals": {
            "ai_train": signals.ai_train,
            "ai_input": signals.ai_input,
            "search": signals.search,
        },
    }
    if site.tools:
        manifest["tools"] = [_summarize_tool(tool) for tool in site.tools]
    return json.dumps(manifest, indent=2, ensure_ascii=False)


def _summarize_tool(tool: ToolDefinition) -> dict[str, Any]:
    summary: dict[str, Any] = {
        "name": tool.name,
        "description": tool.description,
        "version": tool.version,
        "tags": tool.tags,
    }
    if tool.price is not None:
        summary["pricing"] = _pricing(tool)
    return summary


def _pricing(tool: ToolDefinition) -> dict[str, Any] | None:
    if tool.price is None:
        return None
    return {"model": "per-request", "amount": float(str(tool.price).replace("$", ""))}


def generate_agent_tools_json(site: SiteDescription) -> str:
    """Generate /.well-known/agent-tools.json: everything an agent needs to call the tools."""
    tools = {
        tool.name: {
            "name": tool.name,
            "description": tool.description,
            "version": tool.version,
            "endpoint": site.tool_url(tool),
            "method": "POST",
            "inputSchema": {"$schema": "http://json-schema.org/draft-07/schema#", **tool.schema}
            if tool.schema
            else None,
            "pricing": _pricing(tool),
            "minTier": tool.min_tier,
            "tenantScoped": tool.tenant_scoped,
            "tags": tool.tags,
        }
        for tool in site.tools
    }
    manifest = {
        "$schema": "https://agentfriendly.dev/schemas/agent-tools.json",
        "version": "1.0.0",
        "site": site.site_url,
        "tools": tools,
    }
    return json.dumps(manifest, indent=2, ensure_ascii=False)


def generate_webagents_md(site: SiteDescription) -> str:
    """Generate /webagents.md: the signature and endpoint of every tool, for agents to read."""
    if not site.tools:
        return "# Agent Tools\n\nNo tools are currently registered.\n"
    lines = [
        "# Agent Tools",
        "",
        "Functions that AI agents can call on this site. Send the arguments as a JSON object in",
        "a POST request to the endpoint of the function.",
        "",
    ]
    for tool in site.tools:
        lines += _describe_tool(tool, site)
    return "\n".join(lines)


def _describe_tool(tool: ToolDefinition, site: SiteDescription) -> list[str]:
    schema = tool.schema or {}
    properties: dict[str, dict[str, Any]] = schema.get("properties", {})
    required = schema.get("required", [])

    signature = "; ".join(
        f"{name}{'' if name in required else '?'}: {_typescript_type(schema_property)}"
        for name, schema_property in properties.items()
    )
    lines = [
        f"## {tool.name}",
        "",
        tool.description,
        "",
        f"Endpoint: `POST {site.tool_url(tool)}`",
        f"Version: {tool.version}",
        "",
        "```typescript",
        f"async function {tool.name}(input: {{ {signature} }}): Promise<unknown>",
        "```",
        "",
    ]
    if properties:
        lines += ["| Parameter | Type | Required | Description |", "| --- | --- | --- | --- |"]
        for name, schema_property in properties.items():
            type_text = _typescript_type(schema_property).replace("|", "\\|")
            is_required = "Yes" if name in required else "No"
            description = schema_property.get("description", "")
            lines.append(f"| `{name}` | `{type_text}` | {is_required} | {description} |")
        lines.append("")
    return lines


_TYPESCRIPT_TYPES = {
    "integer": "number",
    "array": "unknown[]",
    "object": "Record<string, unknown>",
}


def _typescript_type(schema_property: Mapping[str, Any]) -> str:
    if "enum" in schema_property:
        return " | ".join(json.dumps(value) for value in schema_property["enum"])
    json_types = schema_property.get("type", "unknown")
    if isinstance(json_types, str):
        json_types = [json_types]
    return " | ".join(_TYPESCRIPT_TYPES.get(json_type, json_type) for json_type in json_types)
