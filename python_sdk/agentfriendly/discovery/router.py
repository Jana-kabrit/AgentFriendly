"""
Serves the discovery files. They are public: people may read what agents can do. A file that
is switched off is left to the site, which may serve its own.
"""

from __future__ import annotations

import re

from ..config import AgentFriendlyConfig, DiscoveryConfig, LlmsTxtConfig
from ..request import AgentRequest, normalize_path
from ..tools.registry import ToolRegistry
from ..types import EarlyResponse
from .generators import (
    LinkedDiscoveryFile,
    describe_site,
    generate_agent_json,
    generate_agent_tools_json,
    generate_llms_txt,
    generate_webagents_md,
)

_LLMS_TXT_PATH = "/llms.txt"
_AGENT_JSON_PATH = "/.well-known/agent.json"
_WEBAGENTS_PATH = "/webagents.md"
_AGENT_TOOLS_PATH = "/.well-known/agent-tools.json"
_FIXED_PATHS = {_LLMS_TXT_PATH, _AGENT_JSON_PATH, _WEBAGENTS_PATH, _AGENT_TOOLS_PATH}
_VERSIONED_TOOLS_PATH = re.compile(r"/\.well-known/agent-tools/v(\d+)\.json", re.ASCII)
"""Tool definitions of one major version, e.g. /.well-known/agent-tools/v2.json (ADR-006)."""

_ONE_HOUR = "max-age=3600, stale-while-revalidate=86400"
_FIVE_MINUTES = "max-age=300, stale-while-revalidate=3600"


def serve_discovery_file(
    request: AgentRequest, config: AgentFriendlyConfig, registry: ToolRegistry
) -> EarlyResponse | None:
    """Serve a discovery file, or return None if the request is not for an enabled one."""
    if request.method not in ("GET", "HEAD"):
        return None

    path = request.path
    versioned_tools = _VERSIONED_TOOLS_PATH.fullmatch(path)
    if path not in _FIXED_PATHS and not versioned_tools:
        return None

    discovery = config.discovery
    major_version = int(versioned_tools[1]) if versioned_tools else None
    has_llms_txt = isinstance(discovery.llms_txt, LlmsTxtConfig)
    llms_txt = discovery.llms_txt or LlmsTxtConfig()
    site = describe_site(
        discovery.site_url or request.origin,
        normalize_path(config.tools.base_path),
        registry.get_definitions(major_version) if config.tools.enabled else [],
        llms_txt,
    )

    # Without a configured address, links are built from the host that the client names. A
    # shared cache must not keep them, or a forged host would reach everybody.
    cache_scope = "public" if discovery.site_url else "private"

    def create_file(content_type: str, text: str, lifetime: str) -> EarlyResponse:
        return _create_file(content_type, text, f"{cache_scope}, {lifetime}")

    if path == _LLMS_TXT_PATH and has_llms_txt:
        text = generate_llms_txt(site, llms_txt.manual_entries, _linked_files(discovery))
        return create_file("text/markdown", text, _ONE_HOUR)
    if path == _AGENT_JSON_PATH and discovery.agent_json:
        text = generate_agent_json(
            site,
            config.content.signals,
            has_llms_txt=has_llms_txt,
            has_tool_definitions=discovery.agent_tools,
        )
        return create_file("application/json", text, _ONE_HOUR)
    if path == _WEBAGENTS_PATH and discovery.webagents_md:
        return create_file("text/markdown", generate_webagents_md(site), _ONE_HOUR)
    if discovery.agent_tools and (path == _AGENT_TOOLS_PATH or (versioned_tools and site.tools)):
        return create_file("application/json", generate_agent_tools_json(site), _FIVE_MINUTES)
    return None


def _linked_files(discovery: DiscoveryConfig) -> list[LinkedDiscoveryFile]:
    files = []
    if discovery.agent_json:
        files.append(
            LinkedDiscoveryFile(
                "Agent Manifest", _AGENT_JSON_PATH, "Agent Handshake Protocol manifest"
            )
        )
    if discovery.agent_tools:
        files.append(
            LinkedDiscoveryFile(
                "Tool Definitions", _AGENT_TOOLS_PATH, "JSON Schema definitions of all tools"
            )
        )
    if discovery.webagents_md:
        files.append(
            LinkedDiscoveryFile("Tool Signatures", _WEBAGENTS_PATH, "Readable list of all tools")
        )
    return files


def _create_file(content_type: str, text: str, cache_control: str) -> EarlyResponse:
    return EarlyResponse(
        status=200,
        headers={
            "content-type": f"{content_type}; charset=utf-8",
            "cache-control": cache_control,
            "access-control-allow-origin": "*",
            "x-robots-tag": "noindex",
        },
        body=text.encode(),
    )
