"""Runs blocking code from the async pipeline without blocking an event loop."""

from __future__ import annotations

from collections.abc import Callable
from typing import ParamSpec, TypeVar

from asgiref.sync import ThreadSensitiveContext, sync_to_async

_Parameters = ParamSpec("_Parameters")
_Result = TypeVar("_Result")


async def run_blocking(
    function: Callable[_Parameters, _Result],
    *args: _Parameters.args,
    **kwargs: _Parameters.kwargs,
) -> _Result:
    """
    Run a regular function in the thread that handles the request, if the framework has one
    (Django, Flask), and otherwise in a worker thread (FastAPI). The first matters for
    libraries that keep a connection per thread and refuse to run in an event loop, such as
    the Django ORM.
    """
    async with ThreadSensitiveContext():
        return await sync_to_async(function)(*args, **kwargs)
