"""The ASGI adapter in real FastAPI and Starlette applications."""

from __future__ import annotations

import asyncio
import gzip
import json
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi import Depends, FastAPI, Request, Response, WebSocket
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.testclient import TestClient
from starlette.middleware.gzip import GZipMiddleware

import agentfriendly
from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    PrivacyConfig,
    ToolDefinition,
    get_agent_context,
)
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware
from agentfriendly.request import MAX_REQUEST_BODY_BYTES

from ..support import CHROME_HEADERS, CLAUDE_CODE_HEADERS, GPTBOT_HEADERS, PAGE

LARGE_PAGE = f"<h1>Large</h1>{'<p>Some text to compress.</p>' * 100}"


def create_app(
    config: AgentFriendlyConfig | agentfriendly.AgentFriendlyMiddleware | None, tmp_path: Path
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[dict[str, str]]:
        yield {"database": "connected"}

    app = FastAPI(lifespan=lifespan)
    app.add_middleware(AgentFriendlyMiddleware, config=config)
    (tmp_path / "page.html").write_text(PAGE)

    @app.get("/pricing", response_class=HTMLResponse)
    async def pricing(response: Response) -> str:
        response.set_cookie("first", "1")
        response.set_cookie("second", "2")
        response.headers["etag"] = '"html"'
        return PAGE

    @app.get("/large", response_class=HTMLResponse)
    async def large() -> str:
        return LARGE_PAGE

    @app.get("/file")
    async def file() -> FileResponse:
        return FileResponse(tmp_path / "page.html")

    @app.get("/stream")
    async def stream() -> StreamingResponse:
        async def chunks() -> AsyncIterator[bytes]:
            for character in "<h1>Crème</h1>".encode():
                yield bytes([character])

        return StreamingResponse(chunks(), media_type="text/html")

    @app.get("/context")
    async def context(request: Request) -> dict[str, Any]:
        current = get_agent_context()
        assert current is request.state.agent_context
        assert current is not None
        return {"tier": current.tier, "path": current.path, "ip": current.ip}

    def tier_in_a_thread() -> str | None:
        current = get_agent_context()
        return current.tier if current else None

    @app.get("/sync-context")
    def sync_context(tier: str | None = Depends(tier_in_a_thread)) -> dict[str, Any]:
        return {"dependency": tier, "route": tier_in_a_thread()}

    @app.get("/lifespan-state")
    async def lifespan_state(request: Request) -> str:
        database: str = request.state.database
        return database

    @app.get("/account")
    async def account() -> JSONResponse:
        return JSONResponse({"email": "jane@example.com"})

    @app.get("/broken")
    async def broken() -> None:
        raise RuntimeError("Something went wrong")

    @app.post("/echo")
    async def echo(request: Request) -> Response:
        return Response(await request.body(), media_type="application/octet-stream")

    @app.websocket("/socket")
    async def socket(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.send_text(await websocket.receive_text())

    return app


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    config = AgentFriendlyConfig(
        access=AccessConfig(deny=["/admin/**"]), privacy=PrivacyConfig(enabled=True)
    )
    agent_friendly = agentfriendly.AgentFriendlyMiddleware(config)
    agent_friendly.register_tool(
        ToolDefinition("add", "Add"),
        lambda tool_input, _: tool_input["first"] + tool_input["second"],
    )
    app = create_app(agent_friendly, tmp_path)
    with TestClient(app, base_url="https://shop.example", raise_server_exceptions=False) as client:
        yield client


def test_agent_gets_markdown(client: TestClient) -> None:
    response = client.get("/pricing", headers=GPTBOT_HEADERS)
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/markdown; charset=utf-8"
    assert response.headers["content-length"] == str(len(response.content))
    assert response.headers["cache-control"] == "private"
    assert response.headers["vary"] == "Accept"
    assert "etag" not in response.headers
    assert response.headers.get_list("set-cookie") == [
        "first=1; Path=/; SameSite=lax",
        "second=2; Path=/; SameSite=lax",
    ]
    assert "Contact [EMAIL] about [plans](https://shop.example/plans)." in response.text


def test_browser_gets_the_page_as_it_is(client: TestClient) -> None:
    response = client.get("/pricing", headers=CHROME_HEADERS)
    assert response.text == PAGE
    assert response.headers["etag"] == '"html"'
    assert response.headers["vary"] == "Accept"
    assert "content-signal" not in response.headers
    assert len(response.headers.get_list("set-cookie")) == 2


@pytest.mark.parametrize("path", ["/file", "/stream"])
def test_files_and_streams_are_converted(path: str, client: TestClient) -> None:
    response = client.get(path, headers=CLAUDE_CODE_HEADERS)
    assert response.headers["content-type"] == "text/markdown; charset=utf-8"
    assert response.text.lstrip("-\n").startswith(("title:", "# Crème"))
    assert "last-modified" not in response.headers


def test_head_request(client: TestClient) -> None:
    response = client.head("/llms.txt", headers=GPTBOT_HEADERS)
    assert response.status_code == 200
    assert int(response.headers["content-length"]) > 0


def test_context_is_available_in_routes(client: TestClient) -> None:
    response = client.get("/context", headers=GPTBOT_HEADERS)
    assert response.json() == {"tier": "known-agent", "path": "/context", "ip": "testclient"}
    response = client.get("/sync-context", headers=CHROME_HEADERS)
    assert response.json() == {"dependency": "human", "route": "human"}
    assert get_agent_context() is None


def test_lifespan_state_survives(client: TestClient) -> None:
    assert client.get("/lifespan-state", headers=GPTBOT_HEADERS).json() == "connected"


def test_json_is_masked(client: TestClient) -> None:
    assert client.get("/account", headers=GPTBOT_HEADERS).json() == {"email": "[EMAIL]"}
    assert client.get("/account", headers=CHROME_HEADERS).json() == {"email": "jane@example.com"}


@pytest.mark.parametrize("path", ["/admin", "/%61dmin/users", "/admin/.env", "/ADMIN"])
def test_access_rules(path: str, client: TestClient) -> None:
    assert client.get(path, headers=GPTBOT_HEADERS).status_code == 403
    assert client.get(path, headers=CHROME_HEADERS).status_code == 404


def test_tool_call(client: TestClient) -> None:
    body = {"first": 1, "second": 2}
    response = client.post("/agent/tools/add", json=body, headers=GPTBOT_HEADERS)
    assert (response.status_code, response.json()) == (200, 3)
    assert "add" in client.get("/llms.txt").text


def test_tool_call_with_a_chunked_body_beyond_the_limit(client: TestClient) -> None:
    def chunks() -> Iterator[bytes]:
        for _ in range(MAX_REQUEST_BODY_BYTES // 100_000 + 5):
            yield b" " * 100_000

    response = client.post("/agent/tools/add", content=chunks(), headers=GPTBOT_HEADERS)
    assert response.status_code == 413


def test_other_request_bodies_reach_the_route(client: TestClient) -> None:
    response = client.post("/echo", content=b"\x00\x01", headers=GPTBOT_HEADERS)
    assert response.content == b"\x00\x01"


def test_errors_of_the_application_pass_through(client: TestClient) -> None:
    for headers in (GPTBOT_HEADERS, CHROME_HEADERS):
        response = client.get("/broken", headers=headers)
        assert (response.status_code, response.text) == (500, "Internal Server Error")


def test_websockets_are_not_touched(client: TestClient) -> None:
    with client.websocket_connect("/socket", headers=GPTBOT_HEADERS) as websocket:
        websocket.send_text("hello")
        assert websocket.receive_text() == "hello"


def test_compression_that_is_added_after_the_middleware(tmp_path: Path) -> None:
    app = create_app(None, tmp_path)
    app.add_middleware(GZipMiddleware, minimum_size=100)
    response = TestClient(app).get("/large", headers=GPTBOT_HEADERS)
    assert response.headers["content-encoding"] == "gzip"
    assert response.headers["content-type"] == "text/markdown; charset=utf-8"
    assert response.text.startswith("# Large\n")
    assert response.headers["vary"] == "Accept, Accept-Encoding"


def test_compression_that_runs_first_is_left_intact(tmp_path: Path) -> None:
    app = create_app(None, tmp_path)

    @app.get("/compressed")
    async def compressed() -> Response:
        body = gzip.compress(PAGE.encode())
        return Response(body, media_type="text/html", headers={"content-encoding": "gzip"})

    response = TestClient(app).get("/compressed", headers=GPTBOT_HEADERS)
    assert response.text == PAGE


def test_works_without_a_configuration(tmp_path: Path) -> None:
    app = FastAPI()
    app.add_middleware(AgentFriendlyMiddleware)
    assert TestClient(app).get("/llms.txt").status_code == 200


async def call_directly(
    config: AgentFriendlyConfig | None, scope: dict[str, Any], messages: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Call an ASGI application without a client library in between."""
    sent: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def site(_scope: Any, _receive: Any, send: Any) -> None:
        for message in messages:
            await send(message)
            await asyncio.sleep(0)

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    await AgentFriendlyMiddleware(site, config)(scope, receive, send)
    assert get_agent_context() is None, "The context must not outlive the request"
    return sent


def minimal_scope(headers: dict[str, str]) -> dict[str, Any]:
    """Only what the ASGI specification requires."""
    raw_headers = [(name.encode(), value.encode()) for name, value in headers.items()]
    return {"type": "http", "method": "GET", "path": "/crème", "headers": raw_headers}


@pytest.mark.parametrize("config", [None, AgentFriendlyConfig(privacy=PrivacyConfig(enabled=True))])
async def test_streams_that_need_no_change_are_not_buffered(
    config: AgentFriendlyConfig | None,
) -> None:
    messages: list[dict[str, Any]] = [
        {
            "type": "http.response.start",
            "status": 200,
            "headers": [(b"Content-Type", b"text/event-stream")],
        },
        {"type": "http.response.body", "body": b"data: 1\n\n", "more_body": True},
        {"type": "http.response.body", "body": b"data: 2\n\n", "more_body": False},
    ]
    sent = await call_directly(config, minimal_scope(GPTBOT_HEADERS), messages)
    assert [message.get("body") for message in sent] == [None, b"data: 1\n\n", b"data: 2\n\n"]
    assert (b"Content-Type", b"text/event-stream") in sent[0]["headers"]


async def test_response_without_optional_fields() -> None:
    messages: list[dict[str, Any]] = [
        {"type": "http.response.start", "status": 204},
        {"type": "http.response.body"},
    ]
    sent = await call_directly(None, minimal_scope(CHROME_HEADERS), messages)
    assert sent == [{"type": "http.response.start", "status": 204, "headers": []}, messages[1]]


async def test_server_cannot_bypass_the_conversion_by_sending_a_file() -> None:
    scope = minimal_scope(GPTBOT_HEADERS) | {"extensions": {"http.response.pathsend": {}}}
    await call_directly(None, scope, [{"type": "http.response.start", "status": 204}])
    assert scope["extensions"] == {}


def test_two_requests_at_the_same_time_keep_their_own_context(client: TestClient) -> None:
    responses = [
        client.get("/context", headers=headers).json()["tier"]
        for headers in (GPTBOT_HEADERS, CHROME_HEADERS, GPTBOT_HEADERS)
    ]
    assert responses == ["known-agent", "human", "known-agent"]
    assert json.dumps(responses)
