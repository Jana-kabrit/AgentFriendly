"""
Layer 1 — Discovery Router

Serves pre-generated discovery files for agent requests.
Mirrors packages/core/src/discovery/router.ts
"""

from __future__ import annotations

import re

from ..config import AgentFriendlyConfig
from ..types import EarlyResponse
from .generators import (
    generate_agent_json,
    generate_agent_tools_json,
    generate_llms_txt,
    generate_webagents_md,
)

DISCOVERY_PATHS = {
    "/llms.txt",
    "/.well-known/agent.json",
    "/webagents.md",
    "/.well-known/agent-tools.json",
}


def serve_discovery_file(path: str, config: AgentFriendlyConfig) -> EarlyResponse | None:
    """Serve a discovery file response. Returns None if not a discovery path."""
    if path not in DISCOVERY_PATHS and not re.match(
        r"^/\.well-known/agent-tools/v\d+\.json$", path
    ):
        return None

    if path == "/llms.txt":
        return EarlyResponse(
            status=200,
            headers={
                "content-type": "text/markdown; charset=utf-8",
                "cache-control": "public, max-age=3600",
                "x-robots-tag": "noindex",
            },
            body=generate_llms_txt(config).encode(),
        )

    if path == "/.well-known/agent.json":
        return EarlyResponse(
            status=200,
            headers={
                "content-type": "application/json; charset=utf-8",
                "access-control-allow-origin": "*",
                "cache-control": "public, max-age=3600",
            },
            body=generate_agent_json(config).encode(),
        )

    if path == "/webagents.md":
        return EarlyResponse(
            status=200,
            headers={
                "content-type": "text/markdown; charset=utf-8",
                "cache-control": "public, max-age=3600",
            },
            body=generate_webagents_md(config).encode(),
        )

    if path == "/.well-known/agent-tools.json":
        return EarlyResponse(
            status=200,
            headers={
                "content-type": "application/json; charset=utf-8",
                "access-control-allow-origin": "*",
                "cache-control": "public, max-age=300",
            },
            body=generate_agent_tools_json(config).encode(),
        )

    import json

    return EarlyResponse(
        status=404,
        headers={"content-type": "application/json"},
        body=json.dumps({"error": "Discovery file not found", "path": path}).encode(),
    )
