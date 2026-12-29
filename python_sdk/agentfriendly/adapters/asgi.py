"""
Adapter for ASGI frameworks such as FastAPI and Starlette.

Written directly against the ASGI specification, so that responses that need no change are
streamed to the client without being buffered.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterable, MutableMapping
from typing import Any
from urllib.parse import quote

from ..config import AgentFriendlyConfig
from ..context import agent_context_variable
from ..middleware import AgentFriendlyMiddleware as CoreMiddleware
from ..request import MAX_REQUEST_BODY_BYTES, AgentRequest
from ..response import ProcessResult, header_changes, needs_body

Message = MutableMapping[str, Any]
Scope = MutableMapping[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]
RawHeaders = list[tuple[bytes, bytes]]


class AgentFriendlyMiddleware:
    """
    ASGI middleware. Accepts a configuration, or an ``agentfriendly.AgentFriendlyMiddleware``
    if you register tools::

        agent_friendly = agentfriendly.AgentFriendlyMiddleware(config)
        agent_friendly.register_tool(definition, handler)
        app.add_middleware(AgentFriendlyMiddleware, config=agent_friendly)
    """

    def __init__(
        self, app: ASGIApp, config: AgentFriendlyConfig | CoreMiddleware | None = None
    ) -> None:
        self._app = app
        self._agent_friendly = CoreMiddleware.create(config)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        result = await self._agent_friendly.process(_read_request(scope, receive))
        if result.early_response:
            response = result.early_response
            await _send_response(send, response.status, response.headers.items(), response.body)
            return

        # Starlette and FastAPI expose this as request.state.agent_context.
        scope.setdefault("state", {})["agent_context"] = result.context
        # With this extension, the server would read a file that never passes through here.
        scope.get("extensions", {}).pop("http.response.pathsend", None)

        variable_token = agent_context_variable.set(result.context)
        try:
            await self._app(scope, receive, _ResponseFinisher(self._agent_friendly, result, send))
        finally:
            agent_context_variable.reset(variable_token)


class _ResponseFinisher:
    """
    Takes the place of the server's ``send``. Collects a response that may have to change,
    and passes any other one on as it comes.
    """

    def __init__(self, agent_friendly: CoreMiddleware, result: ProcessResult, send: Send) -> None:
        self._agent_friendly = agent_friendly
        self._result = result
        self._send = send
        self._collected_start: Message | None = None
        self._body_chunks: list[bytes] = []

    async def __call__(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            await self._handle_start(message)
        elif message["type"] == "http.response.body" and self._collected_start:
            self._body_chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                await self._finish(self._collected_start, b"".join(self._body_chunks))
        else:
            await self._send(message)

    async def _handle_start(self, message: Message) -> None:
        raw_headers = list(message.get("headers", []))
        headers = _to_dict(raw_headers)
        if needs_body(self._result, headers):
            self._collected_start = message
            return
        changes = header_changes(self._result, headers)
        self._agent_friendly.record_response(self._result, message["status"])
        await self._send({**message, "headers": _replace_headers(raw_headers, changes)})

    async def _finish(self, start: Message, body: bytes) -> None:
        raw_headers = list(start.get("headers", []))
        changes = await self._agent_friendly.finalize(
            self._result, start["status"], _to_dict(raw_headers), body
        )
        if changes.body != body:
            changes.headers["content-length"] = str(len(changes.body))
        headers = _replace_headers(raw_headers, changes.headers, changes.removed_headers)
        await self._send({**start, "status": changes.status, "headers": headers})
        await self._send({"type": "http.response.body", "body": changes.body})


def _read_request(scope: Scope, receive: Receive) -> AgentRequest:
    headers = _to_dict(scope["headers"])
    host = headers.get("host") or ":".join(map(str, scope.get("server") or ("localhost",)))
    raw_path = scope.get("raw_path") or quote(scope["path"]).encode()
    query_string = scope.get("query_string", b"").decode("latin-1")
    url = f"{scope.get('scheme', 'http')}://{host}{raw_path.decode('latin-1').partition('?')[0]}"
    client = scope.get("client")

    async def read_body() -> bytes:
        body = b""
        has_more = True
        # Reads one chunk beyond the limit, so that the caller can tell that it was exceeded.
        while has_more and len(body) <= MAX_REQUEST_BODY_BYTES:
            message = await receive()
            body += message.get("body", b"")
            has_more = message.get("more_body", False)
        return body

    return AgentRequest(
        method=scope["method"].upper(),
        url=f"{url}?{query_string}" if query_string else url,
        headers=headers,
        ip=client[0] if client else None,
        read_body=read_body,
    )


def _to_dict(raw_headers: Iterable[tuple[bytes, bytes]]) -> dict[str, str]:
    """Header names in lowercase, with repeated headers joined as RFC 9110 describes."""
    headers: dict[str, str] = {}
    for raw_name, raw_value in raw_headers:
        name, value = raw_name.decode("latin-1").lower(), raw_value.decode("latin-1")
        headers[name] = f"{headers[name]}, {value}" if name in headers else value
    return headers


def _replace_headers(
    raw_headers: RawHeaders, changes: dict[str, str], removed: Iterable[str] = ()
) -> RawHeaders:
    outdated = {name.encode("latin-1") for name in (*removed, *changes)}
    kept = [(name, value) for name, value in raw_headers if name.lower() not in outdated]
    return [*kept, *_encode_headers(changes.items())]


def _encode_headers(headers: Iterable[tuple[str, str]]) -> RawHeaders:
    return [(name.encode("latin-1"), value.encode("latin-1", "replace")) for name, value in headers]


async def _send_response(
    send: Send, status: int, headers: Iterable[tuple[str, str]], body: bytes
) -> None:
    raw_headers = _encode_headers(headers)
    if not any(name == b"content-length" for name, _ in raw_headers):
        raw_headers.append((b"content-length", str(len(body)).encode()))
    await send({"type": "http.response.start", "status": status, "headers": raw_headers})
    await send({"type": "http.response.body", "body": body})
