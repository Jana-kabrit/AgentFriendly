"""Helpers shared by the tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def read_fixture(name: str) -> dict[str, Any]:
    """Read a fixture that both SDKs share."""
    path = Path(__file__).parents[2] / "conformance" / name
    fixture: dict[str, Any] = json.loads(path.read_text("utf-8"))
    return fixture
