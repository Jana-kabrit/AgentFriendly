"""Layer 6: registry and endpoints."""

from __future__ import annotations

import asyncio
import json
import threading
from typing import Any

import pytest

from agentfriendly import (
    AccessConfig,
    AgentContext,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    MultiTenancyConfig,
    PrivacyConfig,
    ToolDefinition,
    ToolsConfig,
    get_agent_context,
    issue_delegation_token,
)
from agentfriendly.request import MAX_REQUEST_BODY_BYTES
from agentfriendly.tools.registry import ToolRegistry

from .support import CHROME_HEADERS, GPTBOT_HEADERS, create_request

SEARCH = ToolDefinition(
    name="search_products",
    description="Search the catalog",
    schema={
        "type": "object",
        "properties": {"query": {"type": "string"}, "limit": {"type": "integer", "maximum": 50}},
        "required": ["query"],
        "additionalProperties": False,
    },
)


def search(tool_input: dict[str, Any], context: AgentContext) -> dict[str, Any]:
    return {"query": tool_input["query"], "tier": context.tier, "contact": "jane@example.com"}


def create_middleware(config: AgentFriendlyConfig | None = None) -> AgentFriendlyMiddleware:
    agent_friendly = AgentFriendlyMiddleware(config)
    agent_friendly.register_tool(SEARCH, search)
    return agent_friendly


async def call(
    agent_friendly: AgentFriendlyMiddleware,
    path: str = "/agent/tools/search_products",
    body: Any = None,
    headers: dict[str, str] = GPTBOT_HEADERS,
    method: str = "POST",
) -> tuple[int, Any]:
    raw_body = body if isinstance(body, bytes) else json.dumps(body or {"query": "shoes"}).encode()
    request = create_request(path, headers, method=method, body=raw_body)
    response = (await agent_friendly.process(request)).early_response
    assert response is not None
    assert response.headers["content-type"] == "application/json; charset=utf-8"
    assert response.headers["cache-control"] == "no-store"
    return response.status, json.loads(response.body)


async def test_call() -> None:
    status, output = await call(create_middleware())
    assert status == 200
    assert output == {"query": "shoes", "tier": "known-agent", "contact": "jane@example.com"}


@pytest.mark.parametrize(
    ("body", "status", "error"),
    [
        ({"limit": 5}, 400, "Invalid input. $: 'query' is a required property."),
        ({"query": 5}, 400, "Invalid input. $.query: 5 is not of type 'string'."),
        ({"query": "a", "limit": 51}, 400, "$.limit: 51 is greater than the maximum of 50."),
        ({"query": "a", "admin": True}, 400, "Additional properties are not allowed"),
        (b"[1]", 400, "The request body has to be a JSON object."),
        (b"{broken", 400, "The request body has to be a JSON object."),
        (b"\xff\xfe", 400, "The request body has to be a JSON object."),
        (b"[" * 100_000, 400, "The request body has to be a JSON object."),
        (b" " * (MAX_REQUEST_BODY_BYTES + 1), 413, "The request body is too large."),
    ],
)
async def test_unusable_input(body: Any, status: int, error: str) -> None:
    actual_status, output = await call(create_middleware(), body=body)
    assert actual_status == status
    assert error in output["error"]


async def test_large_body_is_refused_before_it_is_read() -> None:
    async def fail() -> bytes:
        raise AssertionError("The body was read")

    headers = {**GPTBOT_HEADERS, "content-length": "5000000"}
    request = create_request("/agent/tools/search_products", headers, method="POST")
    object.__setattr__(request, "read_body", fail)
    response = (await create_middleware().process(request)).early_response
    assert response is not None
    assert response.status == 413


async def test_empty_body_counts_as_empty_object() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    agent_friendly.register_tool(ToolDefinition("ping", "Ping"), lambda tool_input, _: tool_input)
    assert await call(agent_friendly, "/agent/tools/ping", b"") == (200, {})


async def test_unknown_tool() -> None:
    status, output = await call(create_middleware(), "/agent/tools/nothing")
    assert (status, output) == (404, {"error": '"nothing" does not exist.'})


async def test_people_cannot_call_tools() -> None:
    status, output = await call(create_middleware(), headers=CHROME_HEADERS)
    assert status == 403
    assert output["error"] == 'Requires trust tier "known-agent". This request has "human".'


async def test_minimum_tier() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    definition = ToolDefinition("order", "Order", min_tier="verified-agent")
    agent_friendly.register_tool(definition, search)
    assert (await call(agent_friendly, "/agent/tools/order"))[0] == 403


async def test_error_details_stay_on_the_server(caplog: pytest.LogCaptureFixture) -> None:
    def fail(_input: dict[str, Any], _context: AgentContext) -> None:
        raise RuntimeError("password=hunter2")

    agent_friendly = AgentFriendlyMiddleware()
    agent_friendly.register_tool(ToolDefinition("fail", "Fail"), fail)
    assert await call(agent_friendly, "/agent/tools/fail") == (500, {"error": "The tool failed."})
    assert "password=hunter2" in caplog.text


async def test_output_that_is_not_json_is_an_error() -> None:
    agent_friendly = AgentFriendlyMiddleware()
    agent_friendly.register_tool(ToolDefinition("bad", "Bad"), lambda *_: object())
    assert (await call(agent_friendly, "/agent/tools/bad"))[0] == 500


async def test_async_handler_runs_in_the_event_loop_of_the_application() -> None:
    application_loop = asyncio.get_running_loop()

    async def handler(_input: dict[str, Any], context: AgentContext) -> bool:
        await asyncio.sleep(0)
        assert get_agent_context() is context
        return asyncio.get_running_loop() is application_loop

    agent_friendly = AgentFriendlyMiddleware()
    agent_friendly.register_tool(ToolDefinition("loop", "Loop"), handler)
    assert await call(agent_friendly, "/agent/tools/loop") == (200, True)
    assert get_agent_context() is None


async def test_blocking_handlers_run_at_the_same_time_and_do_not_block_the_loop() -> None:
    both_are_running = threading.Barrier(2, timeout=5)

    def handler(_input: dict[str, Any], context: AgentContext) -> bool:
        both_are_running.wait()
        assert get_agent_context() is context
        return threading.current_thread() is not threading.main_thread()

    agent_friendly = AgentFriendlyMiddleware()
    agent_friendly.register_tool(ToolDefinition("block", "Block"), handler)
    path = "/agent/tools/block"
    outputs = await asyncio.gather(call(agent_friendly, path), call(agent_friendly, path))
    assert outputs == [(200, True), (200, True)]


@pytest.mark.parametrize(
    ("path", "method"),
    [
        ("/agent/tools/search_products", "GET"),
        ("/agent/tools", "POST"),
        ("/agent/tools/", "POST"),
        ("/agent/tools/a/b", "POST"),
        ("/agent", "POST"),
        ("/agents/tools/search_products", "POST"),
    ],
)
async def test_other_paths_are_left_to_the_site(path: str, method: str) -> None:
    result = await create_middleware().process(create_request(path, method=method))
    assert result.early_response is None


async def test_tools_can_be_disabled_or_moved() -> None:
    disabled = create_middleware(AgentFriendlyConfig(tools=ToolsConfig(enabled=False)))
    request = create_request("/agent/tools/search_products", method="POST")
    assert (await disabled.process(request)).early_response is None

    moved = create_middleware(AgentFriendlyConfig(tools=ToolsConfig(base_path="/ai/")))
    assert (await call(moved, "/ai/tools/search_products"))[0] == 200


async def test_access_rules_apply_to_tools_whatever_the_minimum_tier_is() -> None:
    config = AgentFriendlyConfig(
        access=AccessConfig(deny=["/agent/**"]), min_agent_tier="verified-agent"
    )
    request = create_request("/agent/tools/search_products", method="POST")
    response = (await create_middleware(config).process(request)).early_response
    assert response is not None
    assert response.status == 403


async def test_output_is_masked() -> None:
    agent_friendly = AgentFriendlyMiddleware(
        AgentFriendlyConfig(privacy=PrivacyConfig(enabled=True))
    )
    definition = ToolDefinition("find", "Find", pii_fields=["name"])
    agent_friendly.register_tool(
        definition, lambda *_: {"name": "Jane", "note": "Mail jane@example.com"}
    )
    status, output = await call(agent_friendly, "/agent/tools/find")
    assert (status, output) == (200, {"name": "[REDACTED]", "note": "Mail [EMAIL]"})


async def test_tenant_scoped_tool() -> None:
    tenancy = MultiTenancyConfig(enabled=True, token_secret="s" * 32)
    agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig(multi_tenancy=tenancy))

    def whose(_input: dict[str, Any], context: AgentContext) -> str:
        assert context.tenant_context is not None
        return context.tenant_context.user_id

    agent_friendly.register_tool(ToolDefinition("whose", "Whose", tenant_scoped=True), whose)
    assert (await call(agent_friendly, "/agent/tools/whose"))[0] == 403

    issued = issue_delegation_token(tenant_id="acme", user_id="jane", scopes=[], config=tenancy)
    headers = {**CHROME_HEADERS, "x-agent-session": issued.token}
    assert await call(agent_friendly, "/agent/tools/whose", headers=headers) == (200, "jane")


def test_versions() -> None:
    registry = ToolRegistry()
    for version in ("1.10.0", "2.0.0", "1.9.0"):
        registry.register(ToolDefinition("tool", version, version=version), search)

    def description_of(version: str | None) -> str | None:
        tool = registry.get_tool("tool", version)
        return tool.definition.description if tool else None

    assert description_of(None) == "2.0.0"
    assert description_of("1") == "1.10.0"
    assert description_of("1.9") == "1.9.0"
    assert description_of("1.9.0") == "1.9.0"
    assert description_of("1.1") is None
    assert description_of("3") is None
    assert [definition.version for definition in registry.get_definitions(1)] == ["1.10.0"]
    assert registry.get_definitions(3) == []


async def test_version_is_selected_in_the_url() -> None:
    agent_friendly = create_middleware()
    newer = ToolDefinition("search_products", "Newer", version="2.0.0")
    agent_friendly.register_tool(newer, lambda *_: "newer")
    path = "/agent/tools/search_products"
    assert await call(agent_friendly, path) == (200, "newer")
    assert (await call(agent_friendly, f"{path}?version=1"))[1]["query"] == "shoes"
    assert (await call(agent_friendly, f"{path}?version=9"))[0] == 404


def test_registering_a_version_again_replaces_it() -> None:
    registry = ToolRegistry()
    registry.register(ToolDefinition("tool", "old"), search)
    registry.register(ToolDefinition("tool", "new"), search)
    assert [definition.description for definition in registry.get_definitions()] == ["new"]


@pytest.mark.parametrize(
    "definition",
    [
        ToolDefinition("search products", "Space in the name"),
        ToolDefinition("../admin", "Path in the name"),
        ToolDefinition("tool", "Bad version", version="1"),
        ToolDefinition("tool", "Bad schema", schema={"type": "text"}),
        ToolDefinition("tool", "Bad price", price="free"),
    ],
)
def test_unusable_definitions(definition: ToolDefinition) -> None:
    with pytest.raises(Exception):  # noqa: B017 - jsonschema has an error type of its own
        AgentFriendlyMiddleware().register_tool(definition, search)
