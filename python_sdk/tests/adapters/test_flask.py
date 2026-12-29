"""The Flask adapter in a real Flask application."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from flask import Flask, Response, abort, g, jsonify, make_response, request, send_file
from flask.testing import FlaskClient

import agentfriendly
from agentfriendly import (
    AccessConfig,
    AgentContext,
    AgentFriendlyConfig,
    PrivacyConfig,
    ToolDefinition,
    get_agent_context,
)
from agentfriendly.adapters.flask import init_app

from ..support import CHROME_HEADERS, CLAUDE_CODE_HEADERS, GPTBOT_HEADERS, PAGE


@pytest.fixture
def client(tmp_path: Path) -> FlaskClient:
    config = AgentFriendlyConfig(
        access=AccessConfig(deny=["/admin/**"]), privacy=PrivacyConfig(enabled=True)
    )
    agent_friendly = agentfriendly.AgentFriendlyMiddleware(config)

    def add(tool_input: dict[str, Any], context: AgentContext) -> dict[str, Any]:
        # Runs in the thread of the request, so Flask's own context is available as well.
        return {"sum": tool_input["first"] + tool_input["second"], "path": request.path}

    agent_friendly.register_tool(ToolDefinition("add", "Add"), add)

    app = Flask(__name__)
    init_app(app, agent_friendly)
    (tmp_path / "page.html").write_text(PAGE)

    @app.route("/pricing")
    def pricing() -> Response:
        response = make_response(PAGE)
        response.set_cookie("first", "1")
        response.set_cookie("second", "2")
        response.set_etag("html")
        return response

    @app.route("/file")
    def file() -> Response:
        return send_file(tmp_path / "page.html")

    @app.route("/stream")
    def stream() -> Response:
        def chunks() -> Iterator[str]:
            yield "<h1>One</h1>"
            yield "<p>Two</p>"

        return Response(chunks())

    @app.route("/data-stream")
    def data_stream() -> Response:
        return Response(iter([b"a", b"b"]), mimetype="application/octet-stream")

    @app.route("/context")
    def context() -> Response:
        current = get_agent_context()
        assert current is not None
        assert current is g.agent_context
        return jsonify(tier=current.tier, ip=current.ip)

    @app.route("/account")
    def account() -> Response:
        return jsonify(email="jane@example.com")

    @app.route("/broken")
    def broken() -> Response:
        raise RuntimeError("Something went wrong")

    @app.route("/gone")
    def gone() -> Response:
        abort(410)

    return app.test_client()


def test_agent_gets_markdown(client: FlaskClient) -> None:
    response = client.get("/pricing", headers=GPTBOT_HEADERS, base_url="https://shop.example")
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "text/markdown; charset=utf-8"
    assert response.headers["Content-Length"] == str(len(response.data))
    assert response.headers["Cache-Control"] == "private"
    assert response.headers["Vary"] == "Accept"
    assert "ETag" not in response.headers
    assert len(response.headers.getlist("Set-Cookie")) == 2
    assert "Contact [EMAIL] about [plans](https://shop.example/plans)." in response.text


def test_browser_gets_the_page_as_it_is(client: FlaskClient) -> None:
    response = client.get("/pricing", headers=CHROME_HEADERS)
    assert response.text == PAGE
    assert response.headers["ETag"] == '"html"'
    assert response.headers["Vary"] == "Accept"
    assert "Content-Signal" not in response.headers


@pytest.mark.parametrize(
    ("path", "markdown"), [("/file", "# Pricing"), ("/stream", "# One\n\nTwo")]
)
def test_files_and_streams_are_converted(path: str, markdown: str, client: FlaskClient) -> None:
    response = client.get(path, headers=CLAUDE_CODE_HEADERS)
    assert response.headers["Content-Type"] == "text/markdown; charset=utf-8"
    assert markdown in response.text
    assert "Last-Modified" not in response.headers


@pytest.mark.parametrize(
    ("path", "headers"), [("/file", CHROME_HEADERS), ("/data-stream", GPTBOT_HEADERS)]
)
def test_responses_that_need_no_change_are_not_read_into_memory(
    path: str, headers: dict[str, str], client: FlaskClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_args: object, **_options: object) -> bytes:
        raise AssertionError("The body was read")

    client.application.testing = True  # Errors reach the test.
    monkeypatch.setattr(Response, "get_data", fail)
    assert client.get(path, headers=headers).status_code == 200
    with pytest.raises(AssertionError, match="The body was read"):
        client.get("/pricing", headers=GPTBOT_HEADERS)


def test_context_is_available_in_views_and_forgotten_afterwards(client: FlaskClient) -> None:
    environment = {"REMOTE_ADDR": "203.0.113.7"}
    response = client.get("/context", headers=CHROME_HEADERS, environ_base=environment)
    assert response.json == {"tier": "human", "ip": "203.0.113.7"}
    response = client.get("/context", headers=GPTBOT_HEADERS)
    assert response.json is not None
    assert response.json["tier"] == "known-agent"
    client.get("/llms.txt")
    client.get("/broken")
    assert get_agent_context() is None


def test_json_is_masked(client: FlaskClient) -> None:
    assert client.get("/account", headers=GPTBOT_HEADERS).json == {"email": "[EMAIL]"}
    assert client.get("/account", headers=CHROME_HEADERS).json == {"email": "jane@example.com"}


@pytest.mark.parametrize("path", ["/admin", "/%61dmin/users", "/admin/.env"])
def test_access_rules(path: str, client: FlaskClient) -> None:
    response = client.get(path, headers=GPTBOT_HEADERS)
    assert response.status_code == 403
    assert "content-signal" not in response.headers
    assert client.get(path, headers=CHROME_HEADERS).status_code == 404


def test_tool_call(client: FlaskClient) -> None:
    body = {"first": 1, "second": 2}
    response = client.post("/agent/tools/add", json=body, headers=GPTBOT_HEADERS)
    assert response.json == {"sum": 3, "path": "/agent/tools/add"}


def test_error_pages(client: FlaskClient) -> None:
    response = client.get("/gone", headers=GPTBOT_HEADERS)
    assert response.status_code == 410
    assert response.headers["Content-Type"] == "text/markdown; charset=utf-8"
    assert response.text.startswith('---\ntitle: "410 Gone"')
    assert client.get("/broken", headers=CHROME_HEADERS).status_code == 500


def test_head_request(client: FlaskClient) -> None:
    for path in ("/llms.txt", "/pricing"):
        response = client.head(path, headers=GPTBOT_HEADERS)
        assert response.status_code == 200
        assert response.data == b""


def test_works_without_a_configuration() -> None:
    app = Flask(__name__)
    init_app(app)
    assert app.test_client().get("/llms.txt").status_code == 200
