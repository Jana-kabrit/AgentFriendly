"""Runs every Python sample in the documentation, so that no page describes something that does
not exist. The TypeScript samples are checked by e2e/check_docs.mjs.
"""

from __future__ import annotations

import re
import sys
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType
from typing import Any
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI

import agentfriendly
from agentfriendly import AgentFriendlyConfig, AgentFriendlyMiddleware

REPOSITORY = Path(__file__).parents[2]
DOCUMENTS = [
    REPOSITORY / "README.md",
    REPOSITORY / "python_sdk" / "README.md",
    *sorted((REPOSITORY / "docs-site/src/content/docs").rglob("*.md*")),
]
PYTHON_BLOCK = re.compile(r"^```python\b[^\n]*\n(.*?)^```$", re.MULTILINE | re.DOTALL)


def find_samples() -> Iterator[Any]:
    for document in DOCUMENTS:
        text = document.read_text("utf-8")
        for sample in PYTHON_BLOCK.finditer(text):
            line = text.count("\n", 0, sample.start()) + 1
            yield pytest.param(
                sample[1], id=f"{document.relative_to(REPOSITORY).as_posix()}:{line}"
            )


SAMPLES = list(find_samples())


def test_samples_are_found() -> None:
    assert len(SAMPLES) > 20


@pytest.mark.parametrize("code", SAMPLES)
def test_sample(code: str, monkeypatch: pytest.MonkeyPatch) -> None:
    shop_models = ModuleType("shop.models")
    shop_models.Order = MagicMock()  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "shop", ModuleType("shop"))
    monkeypatch.setitem(sys.modules, "shop.models", shop_models)

    # What samples take for granted, such as the reader's own database.
    namespace: dict[str, Any] = {"__name__": __name__, "app": FastAPI(), "database": MagicMock()}
    if "import" not in code:
        namespace |= {name: getattr(agentfriendly, name) for name in agentfriendly.__all__}
    exec(compile(code, "sample", "exec"), namespace)

    settings = namespace.get("AGENTFRIENDLY")
    if isinstance(settings, dict):
        AgentFriendlyMiddleware(AgentFriendlyConfig.from_dict(settings))
    if isinstance(namespace.get("config"), AgentFriendlyConfig):
        AgentFriendlyMiddleware(namespace["config"])
