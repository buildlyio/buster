"""Mount the web UI onto the FastAPI app.

Assets are precompiled/self-contained: the Buster design system is vendored
under ``static/ds`` (synced from buster-design with ``sync.sh``) and the app's
own ``app.js`` / ``app.css`` are plain files. The destination machine never
needs Node.js.
"""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from buster.config import load_config
from buster.web.seasons import DEFAULT_WINDOWS, SEASONS, resolve_season

_WEB_DIR = Path(__file__).parent
_TEMPLATES = Jinja2Templates(directory=str(_WEB_DIR / "templates"))

MODE_COOKIE = "buster_mode"

# Every UI section (client-rendered by app.js), in nav order.
_SECTIONS = [
    ("overview", "Overview"),
    ("chat", "Chat"),
    ("system", "System"),
    ("alerts", "Alerts"),
    ("network", "Network"),
    ("agents", "Agents"),
    ("actions", "Actions"),
    ("nodes", "Nodes & services"),
    ("tools", "Tools"),
    ("research", "Research"),
    ("reports", "Reports"),
    ("memory", "Memory"),
    ("prompts", "Prompts"),
    ("dev", "Dev workflow"),
    ("tokens", "Tokens"),
    ("settings", "Settings"),
]

# Primary navigation (design-system sidebar). Each group lists the sections it
# owns; the first one is where the nav item lands. Every section above is
# reachable from exactly one group.
NAV = [
    {"key": "overview", "label": "Overview", "icon": "overview", "sections": ["overview"]},
    {"key": "chat", "label": "Chat", "icon": "chat", "sections": ["chat"]},
    {"key": "systems", "label": "Systems", "icon": "systems", "sections": ["system", "alerts"]},
    {"key": "network", "label": "Network", "icon": "network", "sections": ["network"]},
    {"key": "agents", "label": "Agents", "icon": "agents", "sections": ["agents"]},
    {"key": "workflows", "label": "Workflows", "icon": "workflows", "sections": ["actions"]},
    {"key": "connections", "label": "Connections", "icon": "connections",
     "sections": ["nodes", "tools"]},
    {"key": "knowledge", "label": "Knowledge", "icon": "knowledge",
     "sections": ["research", "reports", "memory", "prompts"]},
    {"key": "projects", "label": "Projects", "icon": "projects", "sections": ["dev", "tokens"]},
    # Reached from the top bar (orb / Local AI chip), not the sidebar.
    {"key": "settings", "label": "Settings", "icon": "settings", "sections": ["settings"],
     "sidebar": False},
]

_VALID = {s for s, _ in _SECTIONS}


def _group_for(section: str) -> dict:
    return next((g for g in NAV if section in g["sections"]), NAV[0])


def _ui_context(request: Request, active: str) -> dict:
    cfg = load_config().ui
    cookie_mode = request.cookies.get(MODE_COOKIE)
    mode = cookie_mode if cookie_mode in ("companion", "operations") else cfg.mode

    windows = cfg.season_windows or DEFAULT_WINDOWS
    season_lock = False
    if not cfg.seasons_enabled:
        season, variant = "none", ""
    elif cfg.season != "auto":
        season_lock = True
        season, variant = ("winter", "newyear") if cfg.season == "newyear" else (cfg.season, "")
    else:
        try:
            season, variant = resolve_season(windows=windows)
        except (KeyError, ValueError):  # malformed custom window -> defaults
            windows = DEFAULT_WINDOWS
            season, variant = resolve_season(windows=windows)
    if season not in SEASONS:
        season, variant = "none", ""

    group = _group_for(active)
    labels = dict(_SECTIONS)
    return {
        "active": active,
        "active_label": labels.get(active, active.title()),
        "group": group,
        "nav": NAV,
        "sections": _SECTIONS,
        "tabs": [(s, labels[s]) for s in group["sections"]] if len(group["sections"]) > 1 else [],
        "mode": mode,
        # No cookie yet: let the design system restore the browser's saved choice.
        "mode_auto": cookie_mode is None,
        "season": season,
        "season_variant": variant,
        "season_lock": season_lock,
        "seasons_json": json.dumps({"windows": windows, "enabled": cfg.seasons_enabled}),
    }


def mount_web(app: FastAPI) -> None:
    static_dir = _WEB_DIR / "static"
    static_dir.mkdir(exist_ok=True)
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    @app.get("/", response_class=HTMLResponse)
    async def index(request: Request):
        return _TEMPLATES.TemplateResponse(request, "index.html", _ui_context(request, "overview"))

    @app.get("/ui", include_in_schema=False)
    async def ui_root():
        return RedirectResponse("/")

    @app.get("/ui/{section}", response_class=HTMLResponse)
    async def section(request: Request, section: str):
        active = section if section in _VALID else "overview"
        return _TEMPLATES.TemplateResponse(request, "index.html", _ui_context(request, active))

    @app.get("/voice", response_class=HTMLResponse)
    async def voice(request: Request):
        # Full-screen hands-free conversation page (mic + speak-back + agent-done
        # announcements). Meant to be opened on any device across the room.
        return _TEMPLATES.TemplateResponse(request, "voice.html", _ui_context(request, "chat"))
