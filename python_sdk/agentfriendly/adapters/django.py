"""
Django adapter. Add it to MIDDLEWARE, after compression and before everything else::

    MIDDLEWARE = [
        "django.middleware.gzip.GZipMiddleware",  # if you use it
        "agentfriendly.adapters.django.AgentFriendlyMiddleware",
        ...
    ]

Configure it with nested dictionaries::

    AGENTFRIENDLY = {
        "access": {"deny": ["/admin/**"]},
    }

or, to register tools, with the dotted path of an ``agentfriendly.AgentFriendlyMiddleware``::

    AGENTFRIENDLY = "myproject.agents.agent_friendly"

Views get the context with ``get_agent_context()`` or as ``request.agent_context``.
"""

from __future__ import annotations

from collections.abc import Callable

from asgiref.sync import async_to_sync
from django.conf import settings
from django.http import HttpRequest, HttpResponse
from django.http.response import HttpResponseBase
from django.utils.module_loading import import_string

from ..config import AgentFriendlyConfig
from ..context import agent_context_variable
from ..middleware import AgentFriendlyMiddleware as CoreMiddleware
from ..request import AgentRequest
from ..response import ProcessResult, header_changes, needs_body


class AgentFriendlyMiddleware:
    """Django middleware, configured by ``settings.AGENTFRIENDLY``."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponseBase]) -> None:
        self._get_response = get_response
        self._agent_friendly = _create_from_settings()

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        result = async_to_sync(self._agent_friendly.process)(_read_request(request))
        if result.early_response:
            early_response = result.early_response
            return HttpResponse(
                early_response.body, status=early_response.status, headers=early_response.headers
            )

        request.agent_context = result.context  # type: ignore[attr-defined]
        variable_token = agent_context_variable.set(result.context)
        try:
            response = self._get_response(request)
        finally:
            agent_context_variable.reset(variable_token)
        return self._finish(result, response)

    def _finish(self, result: ProcessResult, response: HttpResponseBase) -> HttpResponseBase:
        headers = {name.lower(): value for name, value in response.items()}
        if not needs_body(result, headers):
            for name, value in header_changes(result, headers).items():
                response[name] = value
            self._agent_friendly.record_response(result, response.status_code)
            return response

        complete_response = _collect(response)
        original_body = complete_response.content
        changes = async_to_sync(self._agent_friendly.finalize)(
            result, response.status_code, headers, original_body
        )
        complete_response.status_code = changes.status
        for name in changes.removed_headers:
            del complete_response[name]
        for name, value in changes.headers.items():
            complete_response[name] = value
        if changes.body != original_body:
            complete_response.content = changes.body
            complete_response["Content-Length"] = str(len(changes.body))
        return complete_response


def _create_from_settings() -> CoreMiddleware:
    setting = getattr(settings, "AGENTFRIENDLY", None)
    if isinstance(setting, str):
        setting = import_string(setting)
    if isinstance(setting, dict):
        setting = AgentFriendlyConfig.from_dict(setting)
    return CoreMiddleware.create(setting)


def _read_request(request: HttpRequest) -> AgentRequest:
    async def read_body() -> bytes:
        return request.body

    return AgentRequest(
        method=(request.method or "GET").upper(),
        url=request.build_absolute_uri(),
        headers={name.lower(): value for name, value in request.headers.items()},
        ip=request.META.get("REMOTE_ADDR") or None,
        read_body=read_body,
    )


def _collect(response: HttpResponseBase) -> HttpResponse:
    """Read a streaming response, such as a FileResponse, into a normal one."""
    if isinstance(response, HttpResponse):
        return response
    collected = HttpResponse(
        b"".join(response), status=response.status_code, headers=dict(response.items())
    )
    collected.cookies = response.cookies
    response.close()
    return collected
