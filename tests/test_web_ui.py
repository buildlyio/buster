"""Web UI shell (Buster design system): routes, mode cookie, seasons, live stats."""

import datetime as dt

import pytest
from starlette.testclient import TestClient

from buster.api import create_app
from buster.config import load_config, save_config
from buster.web.mount import _SECTIONS, NAV
from buster.web.seasons import resolve_season


@pytest.fixture
def client():
    # No lifespan (scheduler / advertiser / update checker): pages + API only.
    return TestClient(create_app())


def test_every_section_is_in_exactly_one_nav_group():
    owned = [s for g in NAV for s in g["sections"]]
    assert sorted(owned) == sorted(k for k, _ in _SECTIONS)
    assert len(owned) == len(set(owned))


def test_index_renders_design_system_shell(client):
    html = client.get("/").text
    assert 'class="bds"' in html
    assert "/static/ds/buster.js" in html and "/static/app.js" in html
    assert "<buster-companion" in html and "data-bds-mode-toggle" in html
    assert 'data-mode="companion"' in html and "data-mode-auto" in html


@pytest.mark.parametrize("section", [k for k, _ in _SECTIONS])
def test_every_section_route_renders(client, section):
    r = client.get(f"/ui/{section}")
    assert r.status_code == 200
    assert f'data-section="{section}"' in r.text


def test_unknown_section_falls_back_to_overview(client):
    assert 'data-section="overview"' in client.get("/ui/nope").text


def test_mode_cookie_is_read_server_side(client):
    client.cookies.set("buster_mode", "operations")
    html = client.get("/ui/system").text
    assert 'data-mode="operations"' in html
    assert "data-mode-auto" not in html


def test_config_season_override_locks_season(client):
    cfg = load_config()
    cfg.ui.season = "newyear"
    save_config(cfg)
    html = client.get("/").text
    assert 'data-season="winter"' in html
    assert 'data-season-variant="newyear"' in html
    assert "data-season-lock" in html


def test_seasons_can_be_disabled(client):
    cfg = load_config()
    cfg.ui.seasons_enabled = False
    save_config(cfg)
    html = client.get("/").text
    assert 'data-season="none"' in html
    assert '"enabled": false' in html


def test_vendored_design_system_is_served(client):
    for f in ("tokens.css", "components.css", "buster.js", "companion.js", "seasons.json"):
        assert client.get(f"/static/ds/{f}").status_code == 200


def test_season_calendar_matches_design_system():
    assert resolve_season(dt.date(2026, 10, 18)) == ("halloween", "")
    assert resolve_season(dt.date(2026, 12, 31)) == ("winter", "newyear")
    assert resolve_season(dt.date(2026, 11, 20)) == ("thanksgiving", "")
    assert resolve_season(dt.date(2026, 7, 4)) == ("none", "")


def test_system_stats_shape(client):
    d = client.get("/api/system/stats").json()
    cur = d["current"]
    for k in ("cpu", "memory", "disk", "net_mbps", "temperature_c"):
        assert k in cur
    assert d["history"] and {"t", "cpu", "memory"} <= set(d["history"][-1])


def test_new_conversation_accepts_title(client):
    d = client.post("/api/conversations", json={"title": "Why is my Mac slow?"}).json()
    assert d["title"] == "Why is my Mac slow?"
    titles = [c["title"] for c in client.get("/api/conversations").json()["conversations"]]
    assert "Why is my Mac slow?" in titles
    # body stays optional (old clients)
    assert client.post("/api/conversations").json()["id"]
