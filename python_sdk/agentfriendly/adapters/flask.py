"""
Flask adapter::

    from flask import Flask
    from agentfriendly import AgentFriendlyConfig, get_agent_context
    from agentfriendly.adapters.flask import init_app

    app = Flask(__name__)
    init_app(app, AgentFriendlyConfig())

    @app.route("/docs")
    def docs():
        context = get_agent_context()  # or flask.g.agent_context

Flask runs response hooks in reverse order, so initialize compression (Flask-Compress) before
this extension.
"""

from __future__ import annotations

from asgiref.sync import async_to_sync
from flask import Flask, Response, g
from flask import request as flask_request

from ..config import AgentFriendlyConfig
from ..context import agent_context_variable
from ..middleware import AgentFriendlyMiddleware as CoreMiddleware
from ..request import AgentRequest
from ..response import ProcessResult, header_changes, needs_body


def init_app(app: Flask, config: AgentFriendlyConfig | CoreMiddleware | None = None) -> None:
    """
    Add the middleware to a Flask application.

    :param config: A configuration, or an ``agentfriendly.AgentFriendlyMiddleware`` if you
        register tools
    """
    agent_friendly = CoreMiddleware.create(config)

    @app.before_request
    def process_request() -> Response | None:
        result = async_to_sync(agent_friendly.process)(_read_request())
        g.agent_context = result.context
        g.agent_context_token = agent_context_variable.set(result.context)
        if result.early_response is None:
            g.agent_friendly_result = result
            return None
        early_response = result.early_response
        return Response(early_response.body, early_response.status, early_response.headers)

    @app.after_request
    def finish_response(response: Response) -> Response:
        # Early responses are complete, so process_request does not store their result.
        result: ProcessResult | None = g.pop("agent_friendly_result", None)
        return response if result is None else _finish(agent_friendly, result, response)

    @app.teardown_request
    def forget_context(_error: BaseException | None) -> None:
        variable_token = g.pop("agent_context_token", None)
        if variable_token is not None:
            agent_context_variable.reset(variable_token)


def _read_request() -> AgentRequest:
    request = flask_request

    async def read_body() -> bytes:
        return request.get_data()

    return AgentRequest(
        method=request.method.upper(),
        url=request.url,
        headers={name.lower(): value for name, value in request.headers.items()},
        ip=request.remote_addr,
        read_body=read_body,
    )


def _finish(agent_friendly: CoreMiddleware, result: ProcessResult, response: Response) -> Response:
    headers = {
        name.lower(): ", ".join(response.headers.getlist(name)) for name, _ in response.headers
    }
    if not needs_body(result, headers):
        response.headers.update(header_changes(result, headers))
        agent_friendly.record_response(result, response.status_code)
        return response

    response.direct_passthrough = False  # Files are not read into memory otherwise.
    original_body = response.get_data()
    changes = async_to_sync(agent_friendly.finalize)(
        result, response.status_code, headers, original_body
    )
    response.status_code = changes.status
    for name in changes.removed_headers:
        response.headers.pop(name, None)
    response.headers.update(changes.headers)
    if changes.body != original_body:
        response.set_data(changes.body)
    return response
