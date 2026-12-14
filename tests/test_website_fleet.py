"""Website fleet pack: registry wiring, report reading, alert sync, CLI bridge."""

from __future__ import annotations

import json
import textwrap

import pytest

from buster.scheduler.alerts import get_alerts
from buster.skills import get_skill_registry
from buster.tools import get_registry
from buster.tools.packs import website_fleet as wf

REPORT = {
    "generated": "2026-11-26T08:00:00-08:00",
    "summary": {"sites": 2, "errors": 1, "warnings": 1},
    "sites": [
        {"id": "open-build", "name": "Open Build", "url": "https://www.open.build/", "worst": "error",
         "issues": [
             {"severity": "error", "code": "feed_title_mismatch",
              "message": "Feed item “Smart Building” links to day-4.html, which is a different article",
              "fix": "Point the feed entry at the right page"},
             {"severity": "info", "code": "repo_stale", "message": "No commits in 200 days", "fix": ""},
         ]},
        {"id": "radical", "name": "Radical", "url": "https://radicaltherapy.dev/", "worst": "warning",
         "issues": [{"severity": "warning", "code": "repo_behind", "message": "1 behind", "fix": ""}]},
    ],
}


@pytest.fixture
def fleet(tmp_path, monkeypatch):
    d = tmp_path / "fleet"
    (d / "reports").mkdir(parents=True)
    monkeypatch.setattr(wf, "fleet_dir", lambda: d)
    return d


def test_pack_registered_with_safe_metadata():
    reg = get_registry()
    ids = {t.id for t in reg.all()}
    assert {"fleet.sites", "fleet.report", "fleet.check", "fleet.update_forgeweb"} <= ids
    assert reg.get("fleet.report").risk_level == 0
    upd = reg.get("fleet.update_forgeweb")
    assert upd.requires_confirmation and upd.risk_level >= 2


def test_skill_bundled():
    skill = get_skill_registry().get("website-fleet-maintenance")
    assert skill is not None
    assert "fleet.report" in skill.tools


@pytest.mark.asyncio
async def test_report_missing(fleet):
    res = await get_registry().invoke("fleet.report", {})
    assert res.available is False


@pytest.mark.asyncio
async def test_report_filters_by_severity_and_site(fleet):
    (fleet / "reports" / "latest.json").write_text(json.dumps(REPORT))
    res = await get_registry().invoke("fleet.report", {"min_severity": "error"})
    by_id = {s["id"]: s for s in res.report["sites"]}
    assert [i["code"] for i in by_id["open-build"]["issues"]] == ["feed_title_mismatch"]
    assert by_id["radical"]["issues"] == []
    one = await get_registry().invoke("fleet.report", {"site": "radical"})
    assert [s["id"] for s in one.report["sites"]] == ["radical"]


@pytest.mark.asyncio
async def test_alerts_raised_and_resolved(fleet):
    raised = await wf.sync_fleet_alerts(REPORT)
    assert [a["code"] for a in raised] == ["site_open-build"]
    assert "Smart Building" in raised[0]["detail"]
    # Same report again: no duplicate alert.
    assert await wf.sync_fleet_alerts(REPORT) == []
    clean = {**REPORT, "sites": [{**REPORT["sites"][0], "issues": []}]}
    await wf.sync_fleet_alerts(clean)
    assert not [a for a in get_alerts().list() if a["code"] == "site_open-build"]


@pytest.mark.asyncio
async def test_check_runs_cli_and_parses_json(fleet):
    (fleet / "fleet.py").write_text(textwrap.dedent(f"""
        import json, sys
        print("noise before json")
        print(json.dumps({json.dumps(REPORT)}))
    """))
    res = await get_registry().invoke("fleet.check", {"network": False})
    assert res.available
    assert res.report["summary"]["errors"] == 1
    assert any(a["code"] == "site_open-build" for a in get_alerts().list())


@pytest.mark.asyncio
async def test_missing_checker_is_reported(fleet):
    res = await get_registry().invoke("fleet.sites", {})
    assert "not found" in res.sites[0]["error"]
