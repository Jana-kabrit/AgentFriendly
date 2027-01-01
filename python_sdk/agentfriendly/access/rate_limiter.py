"""
A sliding-window rate limiter that keeps request timestamps per key in process memory. Each
worker process counts separately; put a shared limiter in front of the application if you
need one limit across processes.
"""

from __future__ import annotations

import math
import threading
import time
from collections import OrderedDict, deque

from ..types import AgentContext


class InMemoryRateLimiter:
    """Safe to use from several threads."""

    def __init__(self, max_requests: int, window_seconds: float, max_tracked_keys: int = 10_000):
        """
        :param max_tracked_keys: Callers choose their keys, so the number of tracked keys has
            to be bounded. The least recently used key is forgotten first.
        """
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._max_tracked_keys = max_tracked_keys
        self._timestamps_by_key: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = threading.Lock()

    def seconds_until_allowed(self, key: str) -> int:
        """
        Count a request against the limit. Returns 0 if it is allowed, otherwise the number of
        whole seconds to wait.
        """
        now = time.monotonic()
        with self._lock:
            timestamps = self._timestamps_by_key.setdefault(key, deque())
            self._timestamps_by_key.move_to_end(key)
            if len(self._timestamps_by_key) > self._max_tracked_keys:
                self._timestamps_by_key.popitem(last=False)

            while timestamps and timestamps[0] <= now - self._window_seconds:
                timestamps.popleft()
            if len(timestamps) < self._max_requests:
                timestamps.append(now)
                return 0
            return max(1, math.ceil(timestamps[0] + self._window_seconds - now))


def get_rate_limit_key(context: AgentContext, key_by: str) -> str:
    """
    Derive the key to count a request by. The name an unverified agent claims is never used,
    because anyone could use up its quota.
    """
    if key_by == "ua":
        return f"ua:{context.user_agent}"
    if key_by == "identity" and context.verified_identity:
        return f"identity:{context.verified_identity.agent_id}"
    return f"ip:{context.ip or 'unknown'}"
