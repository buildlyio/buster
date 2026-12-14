"""Website fleet tool pack: monitor and maintain ForgeWeb-managed sites.

The heavy lifting lives in the fleet checker (``fleet.py`` next to the
``sites.yaml`` registry, path set by ``[fleet] dir`` in config.toml). Buster
runs it as a subprocess and reads its JSON report, so the checker also works
from cron or a terminal without Buster. Detection is deterministic; the model
only explains results and proposes fixes.

Alert codes raised by the scheduler: ``site_<id>`` (one per site with errors).
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path

from pydantic import BaseModel, Field

from buster.config import load_config
from buster.tools.registry import tool


def fleet_dir() -> Path:
    return Path(load_config().fleet.dir).expanduser()


def latest_report_path() -> Path:
    return fleet_dir() / "reports" / "latest.json"


def load_latest_report() -> dict | None:
    p = latest_report_path()
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text())
    except (OSError, json.JSONDecodeError):
        return None


def report_age_hours() -> float | None:
    p = latest_report_path()
    return (time.time() - p.stat().st_mtime) / 3600 if p.exists() else None


async def run_fleet(*args: str, timeout: int = 900) -> tuple[int, str]:
    script = fleet_dir() / "fleet.py"
    if not script.exists():
        return 127, f"Fleet checker not found at {script} (set [fleet] dir in config.toml)"
    proc = await asyncio.create_subprocess_exec(
        sys.executable, str(script), *args,
        cwd=str(fleet_dir().parent),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except TimeoutError:
        proc.kill()
        return 124, "Fleet check timed out"
    return proc.returncode or 0, out.decode("utf-8", "replace")


def _issue_view(site: dict, min_severity: str) -> list[dict]:
    order = {"error": 0, "warning": 1, "info": 2}
    cutoff = order[min_severity]
    return [i for i in site.get("issues", []) if order.get(i["severity"], 2) <= cutoff]


def _summarize(report: dict, site: str | None, min_severity: str) -> dict:
    sites = report.get("sites", [])
    if site:
        sites = [s for s in sites if s["id"] == site]
    return {
        "generated": report.get("generated"),
        "summary": report.get("summary"),
        "sites": [
            {"id": s["id"], "name": s["name"], "url": s.get("url"), "worst": s.get("worst"),
             "issues": _issue_view(s, min_severity)}
            for s in sites
        ],
    }


# ------------------------------------------------------------------ tools ---

class Empty(BaseModel):
    pass


class SitesResult(BaseModel):
    sites: list[dict]


@tool(
    id="fleet.sites",
    description="List every website in the fleet registry (URL, repo, local checkout, ForgeWeb status).",
    pack="website_fleet",
)
async def fleet_sites(_: Empty | None = None) -> SitesResult:
    code, out = await run_fleet("list", "--json", timeout=60)
    if code != 0:
        return SitesResult(sites=[{"error": out.strip()[:500]}])
    return SitesResult(sites=json.loads(out))


class ReportArgs(BaseModel):
    site: str | None = Field(default=None, description="Limit to one site id")
    min_severity: str = Field(default="warning", pattern="^(error|warning|info)$")


class ReportResult(BaseModel):
    available: bool
    age_hours: float | None = None
    report: dict = Field(default_factory=dict)
    markdown_path: str = ""


@tool(
    id="fleet.report",
    description=("Read the latest website fleet health report: broken feed/sitemap links, title mismatches, "
                 "sites down, repos behind upstream, outdated ForgeWeb. Fast; does not re-run checks."),
    pack="website_fleet",
    untrusted_output=True,
)
async def fleet_report(args: ReportArgs) -> ReportResult:
    report = load_latest_report()
    if report is None:
        return ReportResult(available=False)
    age = report_age_hours()
    return ReportResult(
        available=True,
        age_hours=round(age, 1) if age is not None else None,
        report=_summarize(report, args.site, args.min_severity),
        markdown_path=str(latest_report_path().with_suffix(".md")),
    )


class CheckArgs(BaseModel):
    site: str | None = Field(default=None, description="Check one site id; omit to check the whole fleet")
    network: bool = Field(default=True, description="Include live HTTP and GitHub Pages checks")


@tool(
    id="fleet.check",
    description=("Run the website fleet health check now (git fetch, ForgeWeb drift, GitHub Pages config, live "
                 "status, feed/sitemap/link integrity). Read-only. Takes about a minute for the full fleet."),
    pack="website_fleet",
    network_access=True,
    untrusted_output=True,
    timeout_seconds=900,
)
async def fleet_check(args: CheckArgs) -> ReportResult:
    cli = ["check", "--json"]
    if args.site:
        cli += ["--site", args.site]
    if not args.network:
        cli.append("--no-network")
    code, out = await run_fleet(*cli)
    try:
        payload = json.loads(out[out.index("{"):])
    except ValueError:
        return ReportResult(available=False, report={"error": out.strip()[-1000:]})
    if not args.site:
        await sync_fleet_alerts(payload)
    return ReportResult(available=True, age_hours=0.0, report=_summarize(payload, args.site, "info"),
                        markdown_path=str(latest_report_path().with_suffix(".md")))


class UpdateArgs(BaseModel):
    site: str | None = Field(default=None, description="One site id; omit for all sites")
    apply: bool = Field(default=False, description="False = dry run showing what would change")


class TextResult(BaseModel):
    output: str


@tool(
    id="fleet.update_forgeweb",
    description=("Fast-forward ForgeWeb checkouts to upstream. Only touches clean git clones on the upstream "
                 "branch; pinned submodules and feature branches are reported, not changed. Dry run by default."),
    pack="website_fleet",
    permission="files.write",
    risk_level=2,
    network_access=True,
    requires_confirmation=True,
    timeout_seconds=600,
)
async def fleet_update_forgeweb(args: UpdateArgs) -> TextResult:
    cli = ["update-forgeweb"]
    if args.site:
        cli += ["--site", args.site]
    if args.apply:
        cli.append("--apply")
    _, out = await run_fleet(*cli, timeout=600)
    return TextResult(output=out.strip())


# ------------------------------------------------------------- scheduler ---

async def sync_fleet_alerts(report: dict | None = None) -> list[dict]:
    """Raise one alert per site with errors; resolve alerts for sites that are clean."""
    from buster.scheduler.alerts import get_alerts

    report = report or load_latest_report()
    if not report:
        return []
    alerts = get_alerts()
    raised = []
    for s in report.get("sites", []):
        code = f"site_{s['id']}"
        errors = [i for i in s.get("issues", []) if i["severity"] == "error"]
        if errors:
            detail = "\n".join(f"- {i['message']}" + (f" (fix: {i['fix']})" if i.get("fix") else "")
                               for i in errors)
            a = alerts.raise_alert(code, f"{s['name']}: {len(errors)} website problem(s)",
                                   severity="warning", detail=detail)
            if a:
                raised.append(a.model_dump())
        else:
            alerts.resolve(code)
    return raised


_running: asyncio.Task | None = None


async def scheduled_fleet_tick() -> list[dict]:
    """Called from the scheduler loop: start a background check when the report is stale,
    and keep alerts in sync with the latest report. Never blocks the loop."""
    global _running
    cfg = load_config().fleet
    if not cfg.enabled or not (fleet_dir() / "sites.yaml").exists():
        return []
    age = report_age_hours()
    if (age is None or age >= cfg.check_interval_hours) and (_running is None or _running.done()):
        _running = asyncio.create_task(run_fleet("check", "--json"))
    return await sync_fleet_alerts()
