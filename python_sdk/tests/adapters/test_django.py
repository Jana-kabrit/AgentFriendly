"""The Django adapter in a real Django project, over WSGI and ASGI."""

from __future__ import annotations

import gzip
from collections.abc import Iterator
from typing import Any

import pytest

from ..support import CHROME_HEADERS, CLAUDE_CODE_HEADERS, GPTBOT_HEADERS, PAGE
from . import django_project

from django.contrib.auth.models import User  # isort: skip
from django.core.management import call_command  # isort: skip
from django.db import connection, transaction  # isort: skip
from django.test import AsyncClient, Client, override_settings  # isort: skip

from agentfriendly import get_agent_context  # isort: skip

TOOLS_SETTING = f"{django_project.__name__}.agent_friendly"
HOST = "shop.example"


@pytest.fixture
def client() -> Client:
    return Client(raise_request_exception=False, SERVER_NAME=HOST)


@pytest.fixture
def database() -> Iterator[None]:
    call_command("migrate", verbosity=0)
    with transaction.atomic():
        yield
        transaction.set_rollback(True)
    connection.close()


def get(client: Client, path: str, headers: dict[str, str], **options: Any) -> Any:
    return client.get(path, headers=headers, secure=True, **options)


def test_agent_gets_markdown(client: Client) -> None:
    response = get(client, "/pricing", GPTBOT_HEADERS)
    assert response.status_code == 200
    assert response["Content-Type"] == "text/markdown; charset=utf-8"
    assert response["Cache-Control"] == "private"
    assert response["Vary"] == "Accept"
    assert response["Content-Length"] == str(len(response.content))
    assert "ETag" not in response
    assert set(response.cookies) == {"first", "second"}
    assert "Contact [EMAIL] about [plans](https://shop.example/plans)." in response.content.decode()


def test_browser_gets_the_page_as_it_is(client: Client) -> None:
    response = get(client, "/pricing", CHROME_HEADERS)
    assert response.content.decode() == PAGE
    assert response["Vary"] == "Accept"
    assert "ETag" in response
    assert "Content-Signal" not in response


def test_people_are_people(client: Client) -> None:
    """In version 0.1.0, header names were wrong, so that every person was a suspect."""
    response = get(client, "/context", CHROME_HEADERS, REMOTE_ADDR="203.0.113.7")
    assert response.json() == {"tier": "human", "ip": "203.0.113.7"}


def test_context_is_available_in_views(client: Client) -> None:
    assert get(client, "/context", GPTBOT_HEADERS).json()["tier"] == "known-agent"
    assert get(client, "/async-context", GPTBOT_HEADERS).json()["tier"] == "known-agent"
    assert get_agent_context() is None


@pytest.mark.parametrize(
    ("path", "markdown"),
    [("/template", "# T\n"), ("/stream", "# One\n\nTwo\n"), ("/file", "# Pricing\n")],
)
def test_other_kinds_of_responses(path: str, markdown: str, client: Client) -> None:
    response = get(client, path, CLAUDE_CODE_HEADERS)
    assert response["Content-Type"] == "text/markdown; charset=utf-8"
    assert markdown in response.content.decode()
    if path == "/file":
        assert "file" in response.cookies


def test_streams_that_need_no_change_are_not_collected(client: Client) -> None:
    response = get(client, "/data-stream", GPTBOT_HEADERS)
    assert response.streaming
    assert response["Content-Signal"]
    assert list(response.streaming_content) == [b"a", b"b"]


def test_json_is_masked(client: Client) -> None:
    assert get(client, "/account", GPTBOT_HEADERS).json() == {"email": "[EMAIL]"}
    assert get(client, "/account", CHROME_HEADERS).json() == {"email": "jane@example.com"}


@pytest.mark.parametrize("path", ["/admin", "/%61dmin/users", "/admin/.env", "/ADMIN"])
def test_access_rules(path: str, client: Client) -> None:
    response = get(client, path, GPTBOT_HEADERS)
    assert response.status_code == 403
    assert b"# Access Denied" in response.content
    assert get(client, path, CHROME_HEADERS).status_code == 404


def test_duplicate_slashes_do_not_bypass_access_rules(client: Client) -> None:
    # The test client would read "//admin/users" as a host name, so the path is set directly.
    response = get(client, "/", GPTBOT_HEADERS, PATH_INFO="//admin/users")
    assert response.status_code == 403


def test_errors_pass_through(client: Client) -> None:
    response = get(client, "/broken", CHROME_HEADERS)
    assert response.status_code == 500
    assert get(client, "/broken", GPTBOT_HEADERS).status_code == 500


def test_unknown_host_is_refused(client: Client) -> None:
    response = client.get("/llms.txt", headers={"host": "attacker.example"})
    assert response.status_code == 400


def test_compression_before_the_middleware(client: Client) -> None:
    headers = {**GPTBOT_HEADERS, "accept-encoding": "gzip"}
    response = get(client, "/llms.txt", headers)
    assert response["Content-Encoding"] == "gzip"
    assert gzip.decompress(response.content).startswith(b"# shop.example")


def test_django_cache_never_mixes_the_versions(client: Client) -> None:
    for _ in range(2):
        assert get(client, "/cached", CHROME_HEADERS).content.decode() == PAGE
        assert b"# Pricing" in get(client, "/cached", GPTBOT_HEADERS).content


@pytest.mark.usefixtures("database")
def test_tool_can_use_the_orm() -> None:
    """The user only exists in the open transaction of this thread."""
    User.objects.create(username="jane")
    with override_settings(AGENTFRIENDLY=TOOLS_SETTING):
        client = Client(SERVER_NAME=HOST, enforce_csrf_checks=True)
        response = client.post(
            "/agent/tools/count_users", b"", "application/json", headers=GPTBOT_HEADERS
        )
    assert (response.status_code, response.json()) == (200, 1)


async def test_asgi() -> None:
    client = AsyncClient()
    response = await client.get("/pricing", headers=GPTBOT_HEADERS)
    assert response["Content-Type"] == "text/markdown; charset=utf-8"
    assert b"# Pricing" in response.content
    response = await client.get("/async-context", headers=GPTBOT_HEADERS)
    assert response.json() == {"tier": "known-agent"}
    response = await client.get("/pricing", headers=CHROME_HEADERS)
    assert response.content.decode() == PAGE


@pytest.mark.parametrize("setting", [None, {}])
def test_works_without_a_configuration(setting: Any) -> None:
    with override_settings(AGENTFRIENDLY=setting):
        assert Client(SERVER_NAME=HOST).get("/llms.txt").status_code == 200


def test_typo_in_the_settings_is_reported() -> None:
    with (
        override_settings(AGENTFRIENDLY={"access": {"denny": []}}),
        pytest.raises(ValueError, match='"access.denny" is not an option'),
    ):
        Client(SERVER_NAME=HOST).get("/llms.txt")
