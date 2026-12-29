"""A small Django project for the tests: settings, model, views and URLs in one module."""

from __future__ import annotations

from collections.abc import Iterator
from io import BytesIO
from typing import Any

import django
from django.conf import settings
from django.http import (
    FileResponse,
    HttpRequest,
    HttpResponse,
    HttpResponseBase,
    JsonResponse,
    StreamingHttpResponse,
)
from django.template import engines
from django.template.response import TemplateResponse
from django.urls import path
from django.views.decorators.cache import cache_page

from agentfriendly import (
    AgentContext,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    MonetizationConfig,
    ToolDefinition,
    get_agent_context,
)

from ..support import PAGE

if not settings.configured:
    settings.configure(
        DEBUG=False,
        SECRET_KEY="only for tests",
        ALLOWED_HOSTS=["shop.example", "testserver"],
        ROOT_URLCONF=__name__,
        DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}},
        INSTALLED_APPS=["django.contrib.contenttypes", "django.contrib.auth"],
        TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates"}],
        MIDDLEWARE=[
            "django.middleware.gzip.GZipMiddleware",
            "agentfriendly.adapters.django.AgentFriendlyMiddleware",
            "django.middleware.common.CommonMiddleware",
            "django.middleware.csrf.CsrfViewMiddleware",
            "django.middleware.http.ConditionalGetMiddleware",
        ],
        AGENTFRIENDLY={"access": {"deny": ["/admin/**"]}, "privacy": {"enabled": True}},
    )
    django.setup()


def pricing(_request: HttpRequest) -> HttpResponse:
    response = HttpResponse(PAGE)
    response.set_cookie("first", "1")
    response.set_cookie("second", "2")
    return response


def template(request: HttpRequest) -> TemplateResponse:
    return TemplateResponse(
        request, engines["django"].from_string("<h1>{{ name }}</h1>"), {"name": "T"}
    )


def file(_request: HttpRequest) -> FileResponse:
    response = FileResponse(BytesIO(PAGE.encode()), filename="page.html")
    response.set_cookie("file", "1")
    return response


def stream(_request: HttpRequest) -> StreamingHttpResponse:
    def chunks() -> Iterator[bytes]:
        yield b"<h1>One</h1>"
        yield b"<p>Two</p>"

    return StreamingHttpResponse(chunks())


def data_stream(_request: HttpRequest) -> StreamingHttpResponse:
    return StreamingHttpResponse(iter([b"a", b"b"]), content_type="application/octet-stream")


def context(request: HttpRequest) -> JsonResponse:
    current = get_agent_context()
    assert current is not None
    assert current is request.agent_context  # type: ignore[attr-defined]
    return JsonResponse({"tier": current.tier, "ip": current.ip})


async def async_context(_request: HttpRequest) -> JsonResponse:
    current = get_agent_context()
    return JsonResponse({"tier": current.tier if current else None})


def account(_request: HttpRequest) -> JsonResponse:
    return JsonResponse({"email": "jane@example.com"})


def broken(_request: HttpRequest) -> HttpResponseBase:
    raise RuntimeError("Something went wrong")


urlpatterns = [
    path("pricing", pricing),
    path("template", template),
    path("file", file),
    path("stream", stream),
    path("data-stream", data_stream),
    path("context", context),
    path("async-context", async_context),
    path("account", account),
    path("broken", broken),
    path("cached", cache_page(60)(pricing)),
]


def count_users(_input: dict[str, Any], _context: AgentContext) -> int:
    """Uses the ORM, which refuses to run in an event loop or on another thread's database."""
    from django.contrib.auth.models import User

    return User.objects.count()


agent_friendly = AgentFriendlyMiddleware(
    AgentFriendlyConfig(monetization=MonetizationConfig(enabled=False))
)
"""For settings.AGENTFRIENDLY = "tests.adapters.django_project.agent_friendly"."""
agent_friendly.register_tool(ToolDefinition("count_users", "Count users"), count_users)
