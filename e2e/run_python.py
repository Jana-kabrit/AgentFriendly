"""
End-to-end tests of the Python package: builds the wheel, installs it the way a user would
into a new environment, and sends requests to real servers.

    python e2e/run_python.py

Unit tests cannot replace this. They import from the source folder, where a data file or a
dependency that is missing from the package goes unnoticed.
"""

from __future__ import annotations

import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import venv
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

PYTHON_SDK = Path(__file__).resolve().parents[1] / "python_sdk"
STARTUP_TIMEOUT_SECONDS = 30

AGENT = {
    "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; "
    "+https://openai.com/gptbot"
}
PERSON = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/143.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "en",
}

SHARED = '''
from agentfriendly import (
    AccessConfig, AgentFriendlyConfig, AgentFriendlyMiddleware, PrivacyConfig, ToolDefinition,
)

PAGE = (
    "<html><head><title>Probe</title></head><body><nav>Menu</nav><main><h1>Docs</h1>"
    "<p>Mail jane@example.com or see <a href='/pricing'>pricing</a>.</p></main></body></html>"
)
agent_friendly = AgentFriendlyMiddleware(
    AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"]), privacy=PrivacyConfig(enabled=True))
)
agent_friendly.register_tool(
    ToolDefinition("add", "Add two numbers"),
    lambda tool_input, context: tool_input["first"] + tool_input["second"],
)
'''

FASTAPI = '''
from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware as Adapter
from shared import PAGE, agent_friendly

app = FastAPI()
app.add_middleware(Adapter, config=agent_friendly)

@app.get("/docs-page", response_class=HTMLResponse)
def docs() -> str:
    return PAGE
'''

FLASK = '''
from flask import Flask
from agentfriendly.adapters.flask import init_app
from shared import PAGE, agent_friendly

app = Flask(__name__)
init_app(app, agent_friendly)

@app.get("/docs-page")
def docs():
    return PAGE
'''

DJANGO = '''
import django
from django.conf import settings
from django.http import HttpResponse
from django.urls import path

settings.configure(
    ALLOWED_HOSTS=["localhost"],
    ROOT_URLCONF=__name__,
    MIDDLEWARE=["agentfriendly.adapters.django.AgentFriendlyMiddleware"],
    AGENTFRIENDLY="shared.agent_friendly",
)
django.setup()

from shared import PAGE

urlpatterns = [path("docs-page", lambda request: HttpResponse(PAGE))]

from django.core.asgi import get_asgi_application
from django.core.wsgi import get_wsgi_application

asgi = get_asgi_application()
wsgi = get_wsgi_application()
'''

FILES = {
    "shared.py": SHARED,
    "fastapi_app.py": FASTAPI,
    "flask_app.py": FLASK,
    "django_app.py": DJANGO,
}
# Two processes, because state that does not survive a fork would show there.
GUNICORN = ["gunicorn", "--workers", "2", "--preload", "--bind", "127.0.0.1:{port}"]
UVICORN = ["uvicorn", "--port", "{port}"]
APPS = {
    "FastAPI on Uvicorn": [*UVICORN, "fastapi_app:app"],
    "Flask on Gunicorn": [*GUNICORN, "flask_app:app"],
    "Django on Gunicorn": [*GUNICORN, "django_app:wsgi"],
    "Django on Uvicorn": [*UVICORN, "django_app:asgi"],
}


@dataclass(frozen=True)
class Response:
    status: int
    headers: dict[str, str]
    text: str


def send(
    port: int, path: str, headers: dict[str, str], method: str = "GET", body: str | None = None
) -> Response:
    connection = http.client.HTTPConnection("localhost", port, timeout=10)
    try:
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        response_headers = {name.lower(): value for name, value in response.getheaders()}
        return Response(response.status, response_headers, response.read().decode())
    finally:
        connection.close()


def check(port: int) -> None:
    """What every application has to do, whatever framework and server it uses."""
    for_agent = send(port, "/docs-page", AGENT)
    assert for_agent.status == 200, for_agent
    assert for_agent.headers["content-type"].startswith("text/markdown"), for_agent
    assert for_agent.headers["cache-control"] == "private", for_agent
    assert for_agent.text.startswith('---\ntitle: "Probe"\n---\n\n# Docs\n'), for_agent
    link = f"[pricing](http://localhost:{port}/pricing)"
    assert f"Mail [EMAIL] or see {link}." in for_agent.text, for_agent

    for_person = send(port, "/docs-page", PERSON)
    assert for_person.headers["content-type"].startswith("text/html"), for_person
    assert for_person.headers["vary"] == "Accept", for_person
    assert "jane@example.com" in for_person.text, for_person

    for path in ("/admin/users", "/%61dmin/users", "//admin/users", "/ADMIN", "/x/../admin"):
        assert send(port, path, AGENT).status == 403, path
    assert send(port, "/admin/users", PERSON).status == 404

    head = send(port, "/llms.txt", AGENT, "HEAD")
    assert (head.status, head.text) == (200, ""), head
    assert "agent/tools/add" in send(port, "/llms.txt", PERSON).text

    headers = {**AGENT, "Content-Type": "application/json"}
    tool_input = json.dumps({"first": 1, "second": 2})
    result = send(port, "/agent/tools/add", headers, "POST", tool_input)
    assert (result.status, result.text) == (200, "3"), result
    assert send(port, "/agent/tools/add", headers, "POST", "{").status == 400

    with ThreadPoolExecutor(8) as executor:
        kinds = list(executor.map(lambda index: _content_type(port, index % 2 == 0), range(80)))
    assert kinds == ["text/markdown", "text/html"] * 40


def _content_type(port: int, is_agent: bool) -> str:
    response = send(port, "/docs-page", AGENT if is_agent else PERSON)
    return response.headers["content-type"].split(";")[0]


def run_with_server(command: list[str], folder: Path, callback: Callable[[int], None]) -> None:
    """Start a server, wait until it answers, run the callback, and stop it."""
    with socket.create_server(("127.0.0.1", 0)) as probe:
        port: int = probe.getsockname()[1]
    with (folder / f"server-{port}.log").open("w+") as log:
        server = subprocess.Popen(
            [part.format(port=port) for part in command],
            cwd=folder,
            stdout=log,
            stderr=log,
            start_new_session=True,  # So that worker processes stop as well.
        )
        try:
            deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
            while True:
                try:
                    send(port, "/docs-page", PERSON)
                    break
                except OSError:
                    if server.poll() is not None or time.monotonic() > deadline:
                        raise
                    time.sleep(0.1)
            callback(port)
        except Exception as error:
            log.seek(0)
            error.add_note(f"--- server output ---\n{log.read()[-3000:]}")
            raise
        finally:
            os.killpg(server.pid, signal.SIGKILL)
            server.wait()


def install(folder: Path) -> Path:
    """Build the wheel, install it into a new environment and return its folder of commands."""
    subprocess.run(
        [sys.executable, "-m", "build", "--outdir", str(folder / "dist"), str(PYTHON_SDK)],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    [wheel] = (folder / "dist").glob("*.whl")
    venv.create(folder / "environment", with_pip=True)
    commands = folder / "environment" / "bin"

    def pip_install(*requirements: str) -> None:
        subprocess.run([commands / "pip", "install", "--quiet", *requirements], check=True)

    # Without any framework first: the package itself must not depend on one.
    pip_install(str(wheel))
    script = "import agentfriendly as package; package.AgentFriendlyMiddleware()"
    subprocess.run([commands / "python", "-c", script], cwd=folder, check=True)
    pip_install(f"{wheel}[fastapi,django,flask]", "uvicorn", "gunicorn")
    return commands


def main() -> None:
    has_failed = False
    with tempfile.TemporaryDirectory() as folder_name:
        folder = Path(folder_name)
        commands = install(folder)
        for name, content in FILES.items():
            (folder / name).write_text(content)
        for name, (program, *parameters) in APPS.items():
            try:
                run_with_server([str(commands / program), *parameters], folder, check)
                print(f"ok      {name}", flush=True)
            except Exception as error:
                has_failed = True
                print(f"FAILED  {name}: {error!r}\n" + "\n".join(getattr(error, "__notes__", [])))
    sys.exit(1 if has_failed else 0)


if __name__ == "__main__":
    main()
