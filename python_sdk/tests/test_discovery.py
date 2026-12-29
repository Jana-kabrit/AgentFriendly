"""Layer 1: discovery files."""

from __future__ import annotations

import json
from typing import Any

import pytest

from agentfriendly import (
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    ContentConfig,
    ContentSignalsConfig,
    DiscoveryConfig,
    EarlyResponse,
    LlmsTxtConfig,
    ToolDefinition,
    ToolsConfig,
)

from .support import CHROME_HEADERS, create_request, process

SEARCH = ToolDefinition(
    name="search",
    description="Search the catalog",
    schema={
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to look for"},
            "sort": {"enum": ["price", "name"]},
            "tags": {"type": ["array", "null"]},
            "limit": {"type": "integer"},
        },
        "required": ["query"],
    },
    price="$0.01",
    tags=["catalog"],
)


def with_tools(config: AgentFriendlyConfig | None = None) -> AgentFriendlyMiddleware:
    agent_friendly = AgentFriendlyMiddleware(config)
    agent_friendly.register_tool(SEARCH, lambda *_: None)
    return agent_friendly


async def fetch(
    path: str, agent_friendly: AgentFriendlyMiddleware, method: str = "GET"
) -> EarlyResponse | None:
    # The files are public, so even a browser gets them.
    request = create_request(path, CHROME_HEADERS, method=method)
    return (await agent_friendly.process(request)).early_response


async def fetch_text(path: str, agent_friendly: AgentFriendlyMiddleware) -> str:
    response = await fetch(path, agent_friendly)
    assert response is not None
    assert response.status == 200
    return response.body.decode()


async def test_llms_txt() -> None:
    llms_txt = LlmsTxtConfig(
        title="Shop",
        description="Shoes.",
        manual_entries=[
            {"url": "/docs", "description": "Documentation", "title": "Docs"},
            {"url": "https://blog.example/", "description": "Blog", "section": "Elsewhere"},
        ],
    )
    config = AgentFriendlyConfig(discovery=DiscoveryConfig(llms_txt=llms_txt))
    assert await fetch_text("/llms.txt", with_tools(config)) == (
        "# Shop\n\n> Shoes.\n\n"
        "## Pages\n\n- [Docs](https://shop.example/docs): Documentation\n\n"
        "## Elsewhere\n\n- [https://blog.example/](https://blog.example/): Blog\n\n"
        "## Tools\n\n"
        "- [search](https://shop.example/agent/tools/search): Search the catalog (POST)\n\n"
        "## Agent Discovery\n\n"
        "- [Agent Manifest](https://shop.example/.well-known/agent.json): "
        "Agent Handshake Protocol manifest\n"
        "- [Tool Definitions](https://shop.example/.well-known/agent-tools.json): "
        "JSON Schema definitions of all tools\n"
        "- [Tool Signatures](https://shop.example/webagents.md): Readable list of all tools\n"
    )


async def test_llms_txt_defaults_to_the_host_name() -> None:
    text = await fetch_text("/llms.txt", AgentFriendlyMiddleware())
    assert text.startswith("# shop.example\n\n> shop.example — an agent-friendly web application.")


async def test_agent_json() -> None:
    config = AgentFriendlyConfig(
        discovery=DiscoveryConfig(site_url="https://www.shop.example"),
        content=ContentConfig(signals=ContentSignalsConfig(ai_train=True)),
    )
    manifest = json.loads(await fetch_text("/.well-known/agent.json", with_tools(config)))
    assert manifest["name"] == "www.shop.example"
    assert manifest["modes"] == ["MODE1"]
    assert manifest["endpoints"] == {
        "content": "https://www.shop.example/llms.txt",
        "tools": "https://www.shop.example/.well-known/agent-tools.json",
    }
    assert manifest["content_signals"] == {"ai_train": True, "ai_input": True, "search": True}
    assert manifest["tools"][0]["pricing"] == {"model": "per-request", "amount": 0.01}


async def test_agent_json_names_only_what_exists() -> None:
    config = AgentFriendlyConfig(discovery=DiscoveryConfig(llms_txt=False, agent_tools=False))
    text = await fetch_text("/.well-known/agent.json", AgentFriendlyMiddleware(config))
    assert json.loads(text)["endpoints"] == {}
    assert "tools" not in json.loads(text)


async def test_agent_tools_json() -> None:
    text = await fetch_text("/.well-known/agent-tools.json", with_tools())
    tool = json.loads(text)["tools"]["search"]
    assert tool["endpoint"] == "https://shop.example/agent/tools/search"
    assert tool["method"] == "POST"
    assert tool["inputSchema"]["$schema"] == "http://json-schema.org/draft-07/schema#"
    assert tool["inputSchema"]["required"] == ["query"]
    assert tool["minTier"] == "known-agent"


async def test_versioned_tools() -> None:
    agent_friendly = with_tools()
    agent_friendly.register_tool(
        ToolDefinition("search", "Newer", version="2.1.0"), lambda *_: None
    )

    async def version_at(path: str) -> Any:
        return json.loads(await fetch_text(path, agent_friendly))["tools"]["search"]["version"]

    assert await version_at("/.well-known/agent-tools.json") == "2.1.0"
    assert await version_at("/.well-known/agent-tools/v1.json") == "1.0.0"
    assert await fetch("/.well-known/agent-tools/v3.json", agent_friendly) is None


async def test_webagents_md() -> None:
    text = await fetch_text("/webagents.md", with_tools())
    assert (
        'async function search(input: { query: string; sort?: "price" | "name"; '
        "tags?: unknown[] | null; limit?: number }): Promise<unknown>"
    ) in text
    assert "| `query` | `string` | Yes | What to look for |" in text
    assert '| `sort` | `"price" \\| "name"` | No |  |' in text
    assert "Endpoint: `POST https://shop.example/agent/tools/search`" in text
    assert "No tools" in await fetch_text("/webagents.md", AgentFriendlyMiddleware())


async def test_disabled_tools_are_not_listed() -> None:
    agent_friendly = with_tools(AgentFriendlyConfig(tools=ToolsConfig(enabled=False)))
    assert "search" not in await fetch_text("/llms.txt", agent_friendly)


@pytest.mark.parametrize(
    ("path", "option"),
    [
        ("/llms.txt", "llms_txt"),
        ("/.well-known/agent.json", "agent_json"),
        ("/webagents.md", "webagents_md"),
        ("/.well-known/agent-tools.json", "agent_tools"),
        ("/.well-known/agent-tools/v1.json", "agent_tools"),
    ],
)
async def test_files_can_be_switched_off(path: str, option: str) -> None:
    config = AgentFriendlyConfig(discovery=DiscoveryConfig(**{option: False}))  # type: ignore[arg-type]
    assert await fetch(path, with_tools(config)) is None


async def test_headers_and_methods() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    response = await fetch("/llms.txt", agent_friendly)
    assert response is not None
    assert response.headers["content-type"] == "text/markdown; charset=utf-8"
    assert response.headers["access-control-allow-origin"] == "*"
    assert response.headers["x-robots-tag"] == "noindex"
    assert response.headers["cache-control"].startswith("private, max-age=3600")

    head_response = await fetch("/llms.txt", agent_friendly, "HEAD")
    assert head_response is not None
    assert head_response.body == b""
    assert head_response.headers["content-length"] == str(len(response.body))
    assert await fetch("/llms.txt", agent_friendly, "POST") is None


async def test_shared_caches_only_store_files_whose_links_do_not_depend_on_the_client() -> None:
    config = AgentFriendlyConfig(discovery=DiscoveryConfig(site_url="https://www.shop.example"))
    agent_friendly = AgentFriendlyMiddleware(config)
    for path in ("/llms.txt", "/webagents.md", "/.well-known/agent.json"):
        response = await fetch(path, agent_friendly)
        assert response is not None
        assert response.headers["cache-control"].startswith("public, ")


async def test_other_files_are_left_to_the_site() -> None:
    for path in ("/robots.txt", "/.well-known/security.txt", "/LLMS.txt"):
        assert (await process(AgentFriendlyConfig(), path)).early_response is None
