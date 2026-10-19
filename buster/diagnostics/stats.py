"""Lightweight live system stats for the web UI (read-only, psutil).

``sample()`` returns current CPU / memory / disk / network-throughput /
temperature figures and records them in a small in-process ring buffer, so the
web UI's CPU & Memory chart has recent history across page loads without a
database table. Samples are recorded at most every ``MIN_INTERVAL_S`` seconds
regardless of how many clients poll.
"""

from __future__ import annotations

import threading
import time
from collections import deque

import psutil

MIN_INTERVAL_S = 5.0
MAX_SAMPLES = 720  # 1 hour at 5 s

_lock = threading.Lock()
_history: deque[dict] = deque(maxlen=MAX_SAMPLES)
_last_net: tuple[float, int, int] | None = None

try:  # prime the CPU counter: the first non-blocking call always reports 0.0
    psutil.cpu_percent(interval=None)
except Exception:  # noqa: BLE001
    pass


def _temperature_c() -> float | None:
    fn = getattr(psutil, "sensors_temperatures", None)
    if fn is None:  # macOS / Windows: not exposed by psutil
        return None
    try:
        temps = fn() or {}
    except Exception:  # noqa: BLE001
        return None
    for key in ("coretemp", "k10temp", "cpu_thermal", "cpu-thermal", "soc_thermal", "acpitz"):
        for entry in temps.get(key, []):
            if entry.current:
                return round(float(entry.current), 1)
    for entries in temps.values():
        for entry in entries:
            if entry.current:
                return round(float(entry.current), 1)
    return None


def _net_rate_mbps(now: float) -> float | None:
    global _last_net
    try:
        io = psutil.net_io_counters()
    except Exception:  # noqa: BLE001
        return None
    prev, _last_net = _last_net, (now, io.bytes_sent, io.bytes_recv)
    if prev is None or now <= prev[0]:
        return None
    delta = (io.bytes_sent - prev[1]) + (io.bytes_recv - prev[2])
    return round(max(delta, 0) * 8 / (now - prev[0]) / 1_000_000, 2)


def sample() -> dict:
    """Current stats plus the recorded history (oldest first)."""
    now = time.time()
    with _lock:
        last = _history[-1] if _history else None
        if last is not None and now - last["t"] < MIN_INTERVAL_S:
            current = last
        else:
            vm = psutil.virtual_memory()
            du = psutil.disk_usage("/")
            try:
                load = list(psutil.getloadavg())
            except (AttributeError, OSError):
                load = None
            current = {
                "t": round(now, 1),
                "cpu": round(psutil.cpu_percent(interval=None), 1),
                "memory": round(vm.percent, 1),
                "disk": round(du.percent, 1),
                "disk_free_gb": round(du.free / 1024**3, 1),
                "memory_available_gb": round(vm.available / 1024**3, 1),
                "net_mbps": _net_rate_mbps(now),
                "temperature_c": _temperature_c(),
                "load": load,
                "cores": psutil.cpu_count(),
            }
            _history.append(current)
        history = [{"t": h["t"], "cpu": h["cpu"], "memory": h["memory"]} for h in _history]
    return {"current": current, "history": history, "interval_s": MIN_INTERVAL_S}
