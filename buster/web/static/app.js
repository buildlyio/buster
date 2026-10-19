// Buster web UI — built on the vendored Buster design system (/static/ds).
// Vanilla ES module, no build step. Every section is client-rendered from the
// Core API (/api/*) and the SSE event stream (/api/events).
import { BusterDS } from "/static/ds/buster.js";

const { toast, getMode, setMode, Motion } = BusterDS;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ico = (name, size = 16) => `<buster-icon name="${name}" size="${size}"></buster-icon>`;
const UI = JSON.parse($("#buster-ui").textContent);
const LABELS = Object.fromEntries(UI.sections);
const PAGE_LOADED = Date.now();

async function api(path, opts = {}) {
  const init = { ...opts };
  if (init.body && typeof init.body !== "string") {
    init.body = JSON.stringify(init.body);
    init.headers = { "Content-Type": "application/json", ...(init.headers || {}) };
  }
  const r = await fetch("/api" + path, init);
  let data = null;
  try { data = await r.json(); } catch (_) { /* empty body */ }
  if (!r.ok) throw new Error((data && (data.detail || data.error)) || `${r.status} ${r.statusText}`);
  return data;
}
const post = (path, body) => api(path, { method: "POST", body: body ?? {} });

function timeAgo(ts) {
  const t = typeof ts === "number" ? ts * (ts < 1e12 ? 1000 : 1) : Date.parse(ts);
  if (!t) return "";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
const fmtTime = (ts) => { const d = new Date(ts); return isNaN(d) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }); };
const pct = (v) => (v == null ? "–" : `${Math.round(v)}%`);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const STATUS_BADGE = { ok: "ok", warning: "warn", critical: "error", unknown: "info", completed: "ok", failed: "error", running: "info", queued: "info", trusted: "ok", ignored: "info", discovered: "info" };
const badge = (status, text) => `<span class="bds-badge bds-badge--${STATUS_BADGE[status] || "info"}">${esc(text ?? status)}</span>`;
const empty = (text, iconName = "sparkle") => `<div class="empty">${ico(iconName, 18)}<span>${esc(text)}</span></div>`;
const humanize = (s) => String(s || "").replace(/[_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/* =====================================================================
   Companion helpers — one "buddy" per page reacts to everything
   ===================================================================== */
const listener = $("#listener");
function buddy() {
  const c = $("#view buster-companion[data-primary]");
  return c && c.getClientRects().length ? c : listener; // page buddy is hidden in operations mode
}
function react(state, say, duration = 4500) {
  const all = new Set([buddy(), listener]);
  for (const c of all) {
    if (!c) continue;
    if (state === "success") c.celebrate?.(); else if (state) c.state = state;
  }
  if (say) buddy()?.say?.(say, { duration });
}
let busy = 0; // in-flight agent work (keeps "thinking" until done)
function thinking(on, say) {
  busy = Math.max(0, busy + (on ? 1 : -1));
  if (on) react("thinking", say, 0);
}

/* =====================================================================
   Shared data (top bar chips, badges, overview)
   ===================================================================== */
const store = { status: null, services: [], nodes: [], runtimes: [], runs: [], alerts: [], tasks: [], stats: null, check: null };

function localModel(status) {
  const models = status?.models || [];
  const local = models.filter((m) => m.inference_location === "device" || m.inference_location === "lan");
  return { models, local, primary: local[0] || models[0] || null };
}

async function refreshShell() {
  const [status, services, nodes, runtimes, alerts] = await Promise.allSettled([
    api("/status"), api("/services"), api("/nodes"), api("/runtimes"), api("/alerts"),
  ]);
  if (status.status === "fulfilled") store.status = status.value;
  if (services.status === "fulfilled") store.services = services.value.services || [];
  if (nodes.status === "fulfilled") store.nodes = nodes.value.nodes || [];
  if (runtimes.status === "fulfilled") store.runtimes = runtimes.value.runtimes || [];
  if (alerts.status === "fulfilled") store.alerts = alerts.value.alerts || [];

  // Local AI chip: model router status
  const chip = $("#chip-ai");
  const { models, local, primary } = localModel(store.status);
  const dot = chip.querySelector(".bds-dot");
  if (status.status !== "fulfilled") {
    chip.dataset.accent = "red"; dot.className = "bds-dot bds-dot--error"; chip.lastElementChild.textContent = "Offline";
    chip.title = "Buster Core is not responding";
  } else if (local.length) {
    chip.dataset.accent = "green"; dot.className = "bds-dot bds-dot--ok"; chip.lastElementChild.textContent = "Local AI";
    chip.title = `${primary.name} · ${primary.provider} · ${local.length} local model(s)`;
  } else if (models.length) {
    chip.dataset.accent = "amber"; dot.className = "bds-dot bds-dot--warn"; chip.lastElementChild.textContent = "Remote AI";
    chip.title = `${primary.name} · ${primary.inference_location} — prompts leave this network`;
  } else {
    chip.dataset.accent = "amber"; dot.className = "bds-dot bds-dot--warn"; chip.lastElementChild.textContent = "No model";
    chip.title = "No model available — start Ollama or configure a provider";
  }
  // Services chip: discovery
  const svcCount = store.services.filter((s) => s.trust !== "ignored").length + store.nodes.filter((n) => n.trust !== "ignored").length;
  $("#chip-services span").textContent = plural(svcCount, "Service");
  // Agents chip: runtimes
  $("#chip-agents span").textContent = plural(store.runtimes.length, "Agent");
  const navAgents = $("#nav-agents-count");
  navAgents.hidden = !store.runtimes.length; navAgents.textContent = store.runtimes.length;
  const open = store.alerts.filter((a) => !a.acknowledged);
  const navAlerts = $("#nav-alerts-count"), bell = $("#bell-count");
  navAlerts.hidden = bell.hidden = !open.length;
  navAlerts.textContent = bell.textContent = open.length;
}

/* =====================================================================
   Router
   ===================================================================== */
const SUBTITLES = {
  chat: "Ask anything. I'll use local models and tools first.",
  system: "Health checks for this machine — read-only.",
  alerts: "Things I noticed that may need your attention.",
  network: "Interfaces, DNS, gateway and internet reachability.",
  agents: "Agent runtimes I can see, and tasks you've delegated.",
  actions: "Safe, previewed actions. Nothing runs until you approve.",
  nodes: "Other Busters and services discovered on your network.",
  tools: "Every tool I can use, grouped by pack, with its risk level.",
  research: "Deep research with sources, reports and next steps.",
  reports: "Reports I've written. Versioned and kept locally.",
  memory: "Search everything I remember.",
  prompts: "Your reusable prompt library.",
  dev: "Buildly AI-native workflow for your repositories.",
  tokens: "Token usage insights from TokenJam.",
  settings: "Appearance, personality, voice and configuration.",
};
const groupFor = (section) => UI.nav.find((g) => g.sections.includes(section)) || UI.nav[0];
const view = $("#view");
let current = null;
let cleanup = [];
const onLeave = (fn) => cleanup.push(fn);

function go(section, opts = {}) {
  if (!LABELS[section]) section = "overview";
  const { push = true, params = {} } = opts;
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* ignore */ } });
  cleanup = [];
  current = section;
  const g = groupFor(section);
  $$("#nav .bds-nav-item").forEach((a) => (a.dataset.group === g.key ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  const url = section === "overview" ? "/" : "/ui/" + section;
  if (push && location.pathname !== url) history.pushState({ section }, "", url);
  document.title = `Buster · ${LABELS[section]}`;
  view.dataset.section = section;
  $("#app").removeAttribute("data-sidebar-open");
  if (section === "overview") view.innerHTML = "";
  else view.innerHTML = pageHead(section, g) + `<div class="sec" id="sec"><div class="loading">${ico("refresh")}<span>Loading…</span></div></div>`;
  $("#main").scrollTop = 0;
  const render = SECTIONS[section];
  Promise.resolve()
    .then(() => render(section === "overview" ? view : $("#sec"), params))
    .catch((e) => {
      const target = $("#sec") || view;
      target.innerHTML = `<div class="bds-card notice notice--error">${ico("alert")}<div><b>Couldn't load ${esc(LABELS[section])}</b><div class="bds-muted">${esc(e.message)}</div></div></div>`;
      react("error", "Hmm, that didn't load. Is Buster Core running?");
    });
}

function pageHead(section, g) {
  const tabs = g.sections.length > 1
    ? `<div class="bds-seg bds-seg--lg page-tabs" role="radiogroup" aria-label="${esc(g.label)} sections">${g.sections.map((s) =>
        `<button type="button" role="radio" value="${s}" aria-checked="${s === section}" tabindex="${s === section ? 0 : -1}">${esc(LABELS[s])}</button>`).join("")}</div>`
    : "";
  return `<header class="page-head">
    <div class="page-head__text"><h1 class="page-title">${esc(g.sections.length > 1 ? g.label : LABELS[section])}</h1>
      <p class="page-sub">${esc(SUBTITLES[section] || "")}</p></div>
    ${tabs}
    <div class="page-actions" id="page-actions"></div>
    <buster-companion data-primary size="sm" class="page-head__buddy bds-only-companion" bubble="left" aria-hidden="true"></buster-companion>
  </header>`;
}

document.addEventListener("bds-change", (e) => {
  if (e.target.classList.contains("page-tabs")) go(e.detail.value);
});
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav], [data-go]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
  e.preventDefault();
  const section = a.dataset.nav || a.dataset.go;
  const params = a.dataset.params ? JSON.parse(a.dataset.params) : {};
  go(section, { params });
});
addEventListener("popstate", () => go(sectionFromPath(), { push: false }));
function sectionFromPath() {
  const m = location.pathname.match(/^\/ui\/([\w-]+)/);
  return m ? m[1] : "overview";
}

/* ---- shortcuts (⌘1–⌘5) ---- */
const SHORTCUTS = {
  1: () => go("chat", { params: { send: "Give me a daily brief: system health, open alerts, and what my agents are doing." } }),
  2: () => go("system", { params: { doctor: true } }),
  3: () => go("network"),
  4: () => go("agents", { params: { focus: true } }),
  5: () => { location.href = "/voice"; },
};
$$("[data-shortcut]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); SHORTCUTS[a.dataset.shortcut](); }));
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && SHORTCUTS[e.key]) { e.preventDefault(); SHORTCUTS[e.key](); }
  if (e.altKey && e.code === "Space") { e.preventDefault(); voice.toggle(); }
});

/* ---- search (⌘K) ---- */
$("#search").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = e.target.q.value.trim();
  if (!q) return;
  const low = q.toLowerCase();
  const hit = UI.sections.find(([k, l]) => l.toLowerCase() === low || k === low)
    || UI.nav.find((g) => g.label.toLowerCase() === low)
    || UI.sections.find(([k, l]) => l.toLowerCase().startsWith(low));
  e.target.q.value = "";
  e.target.q.blur();
  if (hit) go(Array.isArray(hit) ? hit[0] : hit.sections[0]);
  else go("memory", { params: { q } });
});

/* ---- sidebar collapse + mode cookie ---- */
const app = $("#app");
try { if (localStorage.getItem("buster.sidebar") === "collapsed") app.setAttribute("data-sidebar-collapsed", ""); } catch (_) { /* ignore */ }
$("#sidebar-toggle").setAttribute("aria-pressed", String(app.hasAttribute("data-sidebar-collapsed")));
$("#sidebar-toggle").addEventListener("click", (e) => {
  const on = !app.hasAttribute("data-sidebar-collapsed");
  app.toggleAttribute("data-sidebar-collapsed", on);
  e.currentTarget.setAttribute("aria-pressed", String(on));
  try { localStorage.setItem("buster.sidebar", on ? "collapsed" : "open"); } catch (_) { /* ignore */ }
});
function saveModeCookie(m) { document.cookie = `buster_mode=${m}; path=/; max-age=31536000; SameSite=Lax`; }
document.addEventListener("buster:mode", (e) => {
  saveModeCookie(e.detail.mode);
  if (current === "overview" && overview.chart) overview.drawChart();
});
if (!document.cookie.includes("buster_mode=")) saveModeCookie(getMode());

/* =====================================================================
   Voice: listening card + ⌥Space (Web Speech API; mic level drives the
   waveform and the companion). Falls back to the /voice page.
   ===================================================================== */
const voice = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const card = $("#listening"), wave = $("#wave"), title = $("#listening-title");
  let rec = null, stream = null, active = false;
  function setUi(on, text) {
    active = on;
    card.setAttribute("aria-pressed", String(on));
    title.textContent = text || (on ? "I'm listening…" : "Tap to talk");
    on ? wave.setAttribute("active", "") : wave.removeAttribute("active");
    listener.state = on ? "listening" : "idle";
    const b = buddy(); if (b && b !== listener) b.state = on ? "listening" : "idle";
  }
  function release() {
    try { wave.detachAudio?.(); listener.detachAudio?.(); } catch (_) { /* ignore */ }
    wave._meter?.stop?.(); wave._meter = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
  }
  async function start() {
    if (!SR) {
      toast({ title: "Voice input isn't available here", body: "This browser has no speech recognition. Try Chrome or Edge, or open voice mode.", tone: "info", action: { label: "Open voice mode", onClick: () => { location.href = "/voice"; } } });
      return;
    }
    rec = new SR(); rec.lang = navigator.language || "en-US"; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const r = e.results[e.results.length - 1];
      title.textContent = `“${r[0].transcript}”`;
      if (r.isFinal) { const text = r[0].transcript.trim(); stop(); if (text) sendToChat(text); }
    };
    rec.onerror = (e) => { if (e.error !== "aborted" && e.error !== "no-speech") toast({ title: "Microphone error", body: e.error, tone: "warn" }); stop(); };
    rec.onend = () => { if (active) stop(); };
    try {
      rec.start();
      setUi(true);
      if (navigator.mediaDevices?.getUserMedia) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (active) { wave.attachStream(stream); listener.attachStream?.(stream); } else release();
      }
    } catch (err) { stop(); toast({ title: "Couldn't start the microphone", body: err.message, tone: "warn" }); }
  }
  function stop() { try { rec?.stop(); } catch (_) { /* ignore */ } rec = null; release(); setUi(false); }
  card.addEventListener("click", (e) => { if (!e.target.closest("a")) toggle(); });
  card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  function toggle() { active ? stop() : start(); }
  return { toggle, start, stop, get supported() { return !!SR; } };
})();
function sendToChat(text) {
  if (current === "chat" && chat.send) chat.send(text);
  else go("chat", { params: { send: text } });
}

/* =====================================================================
   Live events (SSE) — activity feed + global companion reactions
   ===================================================================== */
const EVENT_TYPES = ["assistant.status", "task.created", "task.started", "task.completed", "task.failed",
  "model.selected", "context.loaded", "research.started", "research.source_found", "research.source_saved",
  "research.report_updated", "tool.started", "tool.completed", "tool.failed", "permission.requested",
  "permission.approved", "permission.denied", "action.started", "action.verified", "alert.created",
  "service.discovered", "node.discovered", "runtime.discovered", "runtime.task.started", "runtime.task.progress",
  "runtime.task.completed", "runtime.task.failed", "runtime.task.cancelled", "message.completed", "voice.announce"];
const QUIET = new Set(["model.selected", "thinking", "thought.step", "message.delta", "context.loaded", "assistant.status", "voice.announce"]);
const EVT_STYLE = {
  "task.created": ["agents", "violet"], "task.started": ["agents", "violet"], "task.completed": ["check", "green"],
  "task.failed": ["alert", "red"], "model.selected": ["cpu", "cyan"], "research.started": ["research", "pink"],
  "research.source_found": ["web", "pink"], "research.source_saved": ["file", "pink"], "research.report_updated": ["file", "violet"],
  "tool.started": ["build", "cyan"], "tool.completed": ["build", "green"], "tool.failed": ["build", "amber"],
  "permission.requested": ["lock", "amber"], "permission.approved": ["lock", "green"], "permission.denied": ["lock", "red"],
  "action.started": ["fix", "orange"], "action.verified": ["shield", "green"], "alert.created": ["alert", "amber"],
  "service.discovered": ["wifi", "blue"], "node.discovered": ["wifi", "blue"], "runtime.discovered": ["agents", "blue"],
  "runtime.task.started": ["agents", "violet"], "runtime.task.progress": ["agents", "violet"],
  "runtime.task.completed": ["check", "green"], "runtime.task.failed": ["alert", "red"], "runtime.task.cancelled": ["close", "amber"],
  "message.completed": ["chat", "blue"],
};
const activity = [];
const seen = new Set();
const evtKey = (d) => `${d.type}|${d.timestamp}|${d.title}|${d.task_id || ""}`;
function evtSub(d) {
  const m = d.metadata || {};
  return d.tool || m.tool || m.model || m.summary || m.url || m.source || m.detail || humanize(d.type);
}
function activityRow(d) {
  const [icon, accent] = EVT_STYLE[d.type] || ["activity", "cyan"];
  let title = d.title || humanize(d.type), sub = evtSub(d);
  const task = d.task_id && store.tasks.find((t) => t.id === d.task_id);
  if (task && title.toLowerCase() === humanize(d.type).toLowerCase()) { sub = title; title = task.title; }
  return `<li class="bds-row"><span class="bds-row__tile" data-accent="${accent}">${ico(icon)}</span>
    <div class="bds-row__text"><div class="bds-row__title">${esc(title)}</div><div class="bds-row__sub">${esc(sub)}</div></div>
    <span class="bds-row__meta" data-ts="${esc(d.timestamp)}">${esc(timeAgo(d.timestamp))}</span></li>`;
}
function ingest(d, live) {
  if (!d || !d.type) return false;
  if (QUIET.has(d.type)) { if (live) document.dispatchEvent(new CustomEvent("buster:activity", { detail: d })); return false; }
  const k = evtKey(d);
  if (seen.has(k)) return false;
  seen.add(k);
  activity.unshift(d);
  activity.length = Math.min(activity.length, 100);
  if (live) onLiveEvent(d);
  document.dispatchEvent(new CustomEvent("buster:activity", { detail: d }));
  return true;
}
function onLiveEvent(d) {
  // Ignore anything older than this page (the SSE stream replays history on connect).
  if (Date.parse(d.timestamp) < PAGE_LOADED - 3000) return;
  const t = d.type;
  // Work started from this page reacts in place (chat bubble, result card) — don't double up.
  if (d.task_id && ownTasks.has(d.task_id)) return;
  if ((t === "task.completed" || t === "task.failed") && busy) return;
  if (t === "task.completed" || t === "runtime.task.completed") {
    react("success", "Done! ✨", 2500);
    toast({ title: t === "task.completed" ? "Task completed" : "Agent finished", body: d.title !== "Task completed" ? d.title : "", tone: "ok" });
    refreshSoon();
  } else if (t === "task.failed" || t === "runtime.task.failed") {
    react("error", "Something went wrong — I logged the details.");
    toast({ title: "Task failed", body: d.title, tone: "error" });
  } else if (t === "alert.created") {
    react("needs-help", d.title, 6000);
    toast({ title: "New alert", body: d.title, tone: "warn", action: { label: "View alerts", onClick: () => go("alerts") } });
    refreshSoon();
  } else if (t === "research.report_updated") {
    react("discovering", "I updated a research report.");
    toast({ title: "Report updated", body: d.title, tone: "info", action: { label: "Open reports", onClick: () => go("reports") } });
  } else if (t === "research.source_found" || t === "tool.started") {
    react("discovering");
  } else if (t === "service.discovered" || t === "node.discovered" || t === "runtime.discovered") {
    react("discovering", `Ooh — ${d.title || "something new"} appeared on your network!`);
    toast({ title: humanize(t), body: d.title, tone: "info" });
    refreshSoon();
  } else if (t === "permission.requested") {
    react("needs-help", "I need your approval for something.");
    toast({ title: "Approval needed", body: d.title, tone: "warn" });
  } else if (t === "action.verified") {
    react("success", "Action verified. ✅");
  }
}
const ownTasks = new Set(); // task ids started from this page
let refreshTimer = 0;
function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refreshShell().catch(() => {}), 800); }

function startEvents() {
  const src = new EventSource("/api/events");
  const handle = (e) => { let d = {}; try { d = JSON.parse(e.data); } catch (_) { return; } ingest(d, true); };
  EVENT_TYPES.forEach((t) => src.addEventListener(t, handle));
  src.onerror = () => { $("#chip-ai")?.classList.add("is-stale"); };
  src.onopen = () => { $("#chip-ai")?.classList.remove("is-stale"); };
}
setInterval(() => $$("[data-ts]").forEach((el) => { el.textContent = timeAgo(el.dataset.ts); }), 30000);

/* =====================================================================
   OVERVIEW
   ===================================================================== */
const MAC_ILLUS = `<svg class="mac-illus" viewBox="0 0 120 92" aria-hidden="true"><defs>
  <linearGradient id="macScreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset=".5" stop-color="#6366f1"/><stop offset="1" stop-color="#c026d3"/></linearGradient>
  <linearGradient id="macBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a3170"/><stop offset="1" stop-color="#121640"/></linearGradient>
  <filter id="macGlow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="6"/></filter></defs>
  <rect x="14" y="8" width="92" height="60" rx="7" fill="url(#macScreen)" opacity=".55" filter="url(#macGlow)"/>
  <rect x="12" y="6" width="96" height="62" rx="7" fill="url(#macBody)" stroke="rgba(148,163,255,.45)"/>
  <rect x="17" y="11" width="86" height="48" rx="4" fill="url(#macScreen)"/>
  <path d="M17 50 C35 38 48 46 62 34 C74 24 88 30 103 20 V59 H17Z" fill="rgba(255,255,255,.14)"/>
  <circle cx="60" cy="63.5" r="1.5" fill="rgba(255,255,255,.35)"/>
  <path d="M50 68 L47 82 H73 L70 68Z" fill="url(#macBody)" stroke="rgba(148,163,255,.35)"/>
  <rect x="40" y="81" width="40" height="4" rx="2" fill="#2a3170"/></svg>`;

const RANGES = { "5m": 60, "15m": 180, "1h": 720 };
const overview = {
  range: "15m",
  chart: null,
  drawChart() {
    const h = store.stats?.history || [];
    if (!this.chart) return;
    const pts = h.slice(-RANGES[this.range]);
    const cpu = pts.map((p) => p.cpu), mem = pts.map((p) => p.memory);
    if (pts.length === 1) { cpu.unshift(cpu[0]); mem.unshift(mem[0]); }
    this.chart.labels = (pts.length === 1 ? [pts[0], pts[0]] : pts).map((p) => fmtTime(p.t * 1000));
    this.chart.series = [{ name: "CPU", color: "#22d3ee", values: cpu }, { name: "Memory", color: "#a78bfa", values: mem }];
  },
};

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

async function renderOverview(root) {
  root.innerHTML = `
  <div class="bds-page">
    <div class="bds-content">
      <section class="bds-hero" aria-labelledby="greet">
        <div class="bds-hero__text">
          <h1 class="bds-hero__title" id="greet">${greeting()}</h1>
          <p class="bds-hero__sub" id="hero-sub">Checking in on your systems…</p>
          <div class="bds-hero__actions">
            <a class="bds-chip bds-chip--lg" href="/ui/alerts" data-go="alerts" data-accent="coral">${ico("focus", 18)}Focus</a>
            <a class="bds-chip bds-chip--lg" href="/ui/dev" data-go="dev" data-accent="green">${ico("build", 18)}Build</a>
            <a class="bds-chip bds-chip--lg" href="/ui/system" data-go="system" data-params='{"doctor":true}' data-accent="orange">${ico("fix", 18)}Fix</a>
            <a class="bds-chip bds-chip--lg" href="/ui/research" data-go="research" data-params='{"focus":true}' data-accent="blue">${ico("research", 18)}Research</a>
            <a class="bds-chip bds-chip--lg" href="/ui/actions" data-go="actions" data-accent="violet">${ico("automate", 18)}Automate</a>
          </div>
        </div>
        <div class="bds-hero__stage">
          <buster-companion id="buster" data-primary size="lg" name="Buster" message="Hey! 👋 I'm Buster. What can I help you with today?"></buster-companion>
        </div>
      </section>

      <form class="bds-card bds-ask" id="ask" autocomplete="off">
        <div class="bds-ask__row">
          <buster-icon name="sparkle" class="ask-spark"></buster-icon>
          <input class="bds-ask__input" name="q" placeholder="Ask Buster anything…" aria-label="Ask Buster anything">
          <button class="bds-iconbtn bds-iconbtn--ghost" type="button" data-voice aria-label="Voice input">${ico("mic", 18)}</button>
          <button class="bds-send" type="submit" aria-label="Send">${ico("send", 20)}</button>
        </div>
        <div class="bds-ask__tools" role="group" aria-label="Ask mode">
          <button class="bds-pill" type="button" data-intent="memory" aria-pressed="false">${ico("search", 14)}Search memory</button>
          <button class="bds-pill" type="button" data-intent="research" aria-pressed="false">${ico("web", 14)}Deep research</button>
          <button class="bds-pill" type="button" data-intent="agent" aria-pressed="false">${ico("agents", 14)}Delegate</button>
          <span class="bds-spacer"></span>
          <span class="bds-muted ask-hint bds-hide-phone" id="ask-hint">…</span>
        </div>
      </form>

      <div class="bds-actions">
        <a class="bds-card bds-card--interactive bds-action" href="/ui/network" data-go="network" data-accent="cyan"><span class="bds-action__icon">${ico("network", 20)}</span><span><span class="bds-action__title">Analyze my network</span><span class="bds-action__sub">Interfaces, DNS &amp; gateway</span></span></a>
        <a class="bds-card bds-card--interactive bds-action" href="/ui/system" data-go="system" data-params='{"doctor":true}' data-accent="orange"><span class="bds-action__icon">${ico("fix", 20)}</span><span><span class="bds-action__title">Fix system issues</span><span class="bds-action__sub">Diagnose &amp; repair</span></span></a>
        <a class="bds-card bds-card--interactive bds-action" href="/ui/agents" data-go="agents" data-params='{"focus":true}' data-accent="violet"><span class="bds-action__icon">${ico("agents", 20)}</span><span><span class="bds-action__title">Create an agent</span><span class="bds-action__sub">Delegate a task</span></span></a>
        <a class="bds-card bds-card--interactive bds-action" href="/ui/nodes" data-go="nodes" data-accent="green"><span class="bds-action__icon">${ico("connections", 20)}</span><span><span class="bds-action__title">Connect an app</span><span class="bds-action__sub">Services &amp; nodes</span></span></a>
        <a class="bds-card bds-card--interactive bds-action" href="/ui/research" data-go="research" data-params='{"focus":true}' data-accent="pink"><span class="bds-action__icon">${ico("research", 20)}</span><span><span class="bds-action__title">Deep research</span><span class="bds-action__sub">Sources &amp; summary</span></span></a>
      </div>

      <div class="bds-grid bottom-row">
        <section class="bds-card" aria-labelledby="act-h">
          <header class="bds-card__header">
            <h2 class="bds-card__title" id="act-h">${ico("activity", 18)}Live Activity</h2>
            <div class="bds-card__actions"><i class="bds-dot bds-dot--ok bds-dot--pulse" title="Live"></i></div>
          </header>
          <ul class="bds-list" id="activity"></ul>
        </section>
        <section class="bds-card" aria-labelledby="net-h">
          <header class="bds-card__header">
            <h2 class="bds-card__title" id="net-h">${ico("network", 18)}Network Map</h2>
            <div class="bds-card__actions"><a class="bds-chip" href="/ui/network" data-go="network" data-accent="cyan"><i class="bds-dot bds-dot--cyan"></i><span id="dev-count">–</span></a></div>
          </header>
          <buster-network id="net" height="248"></buster-network>
        </section>
        <section class="bds-card" aria-labelledby="cpu-h">
          <header class="bds-card__header">
            <h2 class="bds-card__title" id="cpu-h">${ico("cpu", 18)}CPU &amp; Memory</h2>
            <div class="bds-card__actions">
              <div class="bds-seg" role="radiogroup" aria-label="Range" id="range-seg">
                ${Object.keys(RANGES).map((r) => `<button type="button" role="radio" value="${r}" aria-checked="${r === overview.range}" tabindex="${r === overview.range ? 0 : -1}">${r.toUpperCase()}</button>`).join("")}
              </div>
            </div>
          </header>
          <buster-area-chart id="chart" height="142" max="100" unit="%" label="CPU and memory, recent samples"></buster-area-chart>
          <div class="bds-stats" style="margin-top: 12px">
            <div class="bds-stat" data-accent="cyan"><span class="bds-stat__label"><i class="bds-dot bds-dot--cyan"></i>CPU</span><span class="bds-stat__value" id="t-cpu">–</span><div class="bds-progress" id="tp-cpu"></div></div>
            <div class="bds-stat" data-accent="violet"><span class="bds-stat__label"><i class="bds-dot bds-dot--violet"></i>Memory</span><span class="bds-stat__value" id="t-mem">–</span><div class="bds-progress" id="tp-mem"></div></div>
            <div class="bds-stat" data-accent="pink"><span class="bds-stat__label"><i class="bds-dot" style="--dot: var(--c-pink)"></i>Disk</span><span class="bds-stat__value" id="t-disk">–</span><div class="bds-progress" id="tp-disk"></div></div>
          </div>
        </section>
      </div>
    </div>

    <aside class="bds-rail" aria-label="Status">
      <section class="bds-card" aria-labelledby="health-h">
        <header class="bds-card__header">
          <h2 class="bds-card__title" id="health-h">${ico("systems", 18)}System Health</h2>
          <div class="bds-card__actions" id="health-badge"></div>
        </header>
        <div class="health-top">
          ${MAC_ILLUS}
          <div class="health-status">
            <span class="bds-muted" style="font-size:12px" id="health-host">Overall</span>
            <span class="health-great" id="health-word"><i class="bds-dot bds-dot--idle"></i>Checking…</span>
            <buster-sparkline id="health-spark" values="0,0" color="#34d399" height="24" fill></buster-sparkline>
          </div>
        </div>
        <div class="health-metrics" id="health-metrics"></div>
      </section>

      <section class="bds-card" aria-labelledby="goals-h">
        <header class="bds-card__header">
          <h2 class="bds-card__title" id="goals-h" style="--title-accent: var(--c-green)">${ico("target", 18)}Today's Goals</h2>
          <div class="bds-card__actions"><span class="bds-badge bds-badge--ok" id="goal-count">–</span></div>
        </header>
        <ul class="bds-checklist" id="goals"></ul>
      </section>

      <section class="bds-card" aria-labelledby="agents-h">
        <header class="bds-card__header">
          <h2 class="bds-card__title" id="agents-h" style="--title-accent: var(--c-violet-soft)">${ico("agents", 18)}Active Agents</h2>
          <div class="bds-card__actions"><a class="bds-muted view-all" href="/ui/agents" data-go="agents">View all</a></div>
        </header>
        <div class="bds-agents" id="ov-agents"></div>
      </section>

      <section class="bds-card" aria-labelledby="svc-h">
        <header class="bds-card__header">
          <h2 class="bds-card__title" id="svc-h" style="--title-accent: var(--c-blue-soft)">${ico("connections", 18)}Connected Services</h2>
          <div class="bds-card__actions"><a class="bds-muted view-all" href="/ui/nodes" data-go="nodes">Manage</a></div>
        </header>
        <div class="bds-list" id="ov-services"></div>
      </section>
    </aside>
  </div>`;

  overview.chart = $("#chart");
  $("#range-seg").addEventListener("bds-change", (e) => { overview.range = e.detail.value; overview.drawChart(); });

  // Ask bar
  let intent = "chat";
  $$("#ask [data-intent]").forEach((p) => p.addEventListener("click", () => {
    const on = p.getAttribute("aria-pressed") !== "true";
    $$("#ask [data-intent]").forEach((x) => x.setAttribute("aria-pressed", "false"));
    p.setAttribute("aria-pressed", String(on));
    intent = on ? p.dataset.intent : "chat";
    $("#ask").q.placeholder = { chat: "Ask Buster anything…", memory: "Search my memory…", research: "What should I research?", agent: "Describe a task for an agent…" }[intent];
    $("#ask").q.focus();
  }));
  $("#ask [data-voice]").addEventListener("click", () => voice.toggle());
  $("#ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    if (!q) { e.target.q.focus(); buddy()?.react?.("nod"); return; }
    if (intent === "memory") go("memory", { params: { q } });
    else if (intent === "research") go("research", { params: { q, run: true } });
    else if (intent === "agent") go("agents", { params: { prompt: q } });
    else go("chat", { params: { send: q } });
  });

  // Live activity (history + live)
  const list = $("#activity");
  const drawActivity = () => {
    const rows = activity.slice(0, 5);
    list.innerHTML = rows.length ? rows.map(activityRow).join("") : `<li>${empty("Quiet so far. Activity appears here as I work.", "activity")}</li>`;
  };
  drawActivity();
  const onAct = () => drawActivity();
  document.addEventListener("buster:activity", onAct);
  onLeave(() => document.removeEventListener("buster:activity", onAct));

  // Data
  const local = localModel(store.status);
  $("#ask-hint").textContent = !store.status ? "" : local.local.length ? "Local model · private" : local.models.length ? "Remote model · leaves your network" : "No model yet · configure in Settings";
  drawAgents();
  drawServices();
  pollStats();
  const timer = setInterval(() => { if (!document.hidden) pollStats(); }, 5000);
  onLeave(() => clearInterval(timer));
  loadOverviewData();
}

async function loadOverviewData() {
  const [check, tasks, runs, net] = await Promise.allSettled([
    api("/system/check"), api("/tasks"), api("/runtimes/runs"), api("/network/check"),
  ]);
  if (current !== "overview") return;
  if (check.status === "fulfilled") store.check = check.value.checks;
  if (tasks.status === "fulfilled") store.tasks = tasks.value.tasks || [];
  if (runs.status === "fulfilled") store.runs = runs.value.runs || [];
  drawHealth();
  drawGoals();
  document.dispatchEvent(new CustomEvent("buster:activity", { detail: {} })); // task titles for activity rows
  drawAgents();
  drawServices();
  drawHeroSub();
  drawNetwork($("#net"), net.status === "fulfilled" ? net.value.checks : [], $("#dev-count"));
}

const WORST = ["ok", "unknown", "warning", "critical"];
const worstOf = (checks) => (checks || []).reduce((w, c) => (WORST.indexOf(c.status) > WORST.indexOf(w) ? c.status : w), "ok");

function drawHeroSub() {
  const el = $("#hero-sub");
  if (!el) return;
  const w = store.check ? worstOf(store.check) : null;
  const openAlerts = store.alerts.filter((a) => !a.acknowledged);
  const running = store.tasks.filter((t) => t.status === "running").length + store.runs.filter((r) => r.status === "running" || r.status === "queued").length;
  const agents = store.runtimes.length;
  const health = w === null ? "I'm checking your systems." : w === "ok" ? "Your systems are healthy." : w === "critical" ? "Something needs attention right now." : "A few things could use a look.";
  const work = running ? ` <strong>${plural(running, "task")}</strong> ${running === 1 ? "is" : "are"} running.`
    : agents ? ` <strong>${plural(agents, "agent")}</strong> ${agents === 1 ? "is" : "are"} standing by.` : "";
  const alerts = openAlerts.length ? ` <strong>${plural(openAlerts.length, "alert")}</strong> to review.` : "";
  el.innerHTML = esc(health) + work + alerts;
  const b = $("#buster");
  if (b && !busy) {
    if (w === "critical" || openAlerts.some((a) => a.severity === "critical")) { b.state = "needs-help"; b.say(`Heads up — ${openAlerts[0]?.title || "a health check failed"}.`, { duration: 0 }); }
    else if (openAlerts.length) b.say(`I noticed ${plural(openAlerts.length, "thing")} worth a look. Want me to walk you through it?`, { duration: 0 });
  }
}

function metricRow(icon, label, accent, value, text) {
  return `<div class="bds-metric" data-accent="${accent}">${ico(icon)}<span class="bds-metric__label">${esc(label)}</span><div class="bds-progress" style="--value:${Math.max(0, Math.min(100, value || 0))}"></div><span class="bds-metric__value">${esc(text)}</span></div>`;
}

async function pollStats() {
  try { store.stats = await api("/system/stats"); } catch (_) { return; }
  if (current !== "overview") return;
  const c = store.stats.current;
  const tile = (id, v) => { const el = $("#t-" + id); if (el) el.innerHTML = v == null ? "–" : `${Math.round(v)}<small>%</small>`; const p = $("#tp-" + id); if (p) p.style.setProperty("--value", Math.round(v || 0)); };
  tile("cpu", c.cpu); tile("mem", c.memory); tile("disk", c.disk);
  overview.drawChart();
  drawHealth();
}

function drawHealth() {
  const box = $("#health-metrics");
  if (!box) return;
  const c = store.stats?.current;
  if (c) {
    const rows = [
      metricRow("cpu", "CPU", "cyan", c.cpu, pct(c.cpu)),
      metricRow("memory", "Memory", "violet", c.memory, pct(c.memory)),
      metricRow("disk", "Disk", "pink", c.disk, pct(c.disk)),
      metricRow("wifi", "Network", "blue", c.net_mbps == null ? 0 : Math.min(100, c.net_mbps), c.net_mbps == null ? "…" : `${c.net_mbps < 10 ? c.net_mbps.toFixed(1) : Math.round(c.net_mbps)} Mb/s`),
      c.temperature_c != null
        ? metricRow("thermometer", "Temperature", "green", c.temperature_c, `${Math.round(c.temperature_c)}°C`)
        : metricRow("gauge", "Load", "green", c.load ? (c.load[0] / (c.cores || 1)) * 100 : 0, c.load ? c.load[0].toFixed(2) : "–"),
    ];
    box.innerHTML = rows.join("");
    const spark = $("#health-spark");
    const vals = (store.stats.history || []).slice(-24).map((h) => Math.round(100 - h.cpu));
    if (spark && vals.length > 1) spark.setAttribute("values", vals.join(","));
  }
  if (store.check) {
    const w = worstOf(store.check);
    const [word, tone] = { ok: ["Great", "ok"], unknown: ["Good", "ok"], warning: ["Needs a look", "warn"], critical: ["Critical", "error"] }[w];
    $("#health-badge").innerHTML = `<span class="bds-badge bds-badge--${tone}"><i class="bds-dot bds-dot--${tone}"></i>${word}</span>`;
    $("#health-word").innerHTML = `<i class="bds-dot bds-dot--${tone} bds-dot--pulse"></i>${word}`;
    $("#health-word").dataset.tone = tone;
    const host = store.check.find((x) => x.check === "hostname");
    if (host) $("#health-host").textContent = host.summary;
    $("#health-spark")?.setAttribute("color", tone === "ok" ? "#34d399" : tone === "warn" ? "#fbbf24" : "#f87171");
  }
}

function drawGoals() {
  const ul = $("#goals");
  if (!ul) return;
  const today = new Date().toDateString();
  const goals = [];
  store.alerts.filter((a) => !a.acknowledged).slice(0, 3).forEach((a) => goals.push({ kind: "alert", id: a.id, text: `Review: ${a.title}`, done: false }));
  store.tasks.filter((t) => new Date(t.created_at).toDateString() === today).slice(0, 5 - goals.length)
    .forEach((t) => goals.push({ kind: "task", id: t.id, text: t.title, done: t.status === "completed", failed: t.status === "failed" }));
  if (!goals.length) {
    ul.innerHTML = `<li>${empty("Nothing on today's list yet — ask me something and I'll track it here.", "target")}</li>`;
    $("#goal-count").textContent = "0/0";
    return;
  }
  ul.innerHTML = goals.map((g) => `<li><label${g.failed ? ' class="is-failed"' : ""}><input class="bds-check" type="checkbox" ${g.done ? "checked" : ""} ${g.kind === "task" ? "disabled" : ""} data-kind="${g.kind}" data-id="${esc(g.id)}"><span>${esc(g.text)}</span></label></li>`).join("");
  const count = () => { const all = $$("#goals input"); $("#goal-count").textContent = `${all.filter((i) => i.checked).length}/${all.length}`; return all; };
  count();
  ul.onchange = async (e) => {
    const i = e.target;
    if (i.dataset.kind !== "alert" || !i.checked) return;
    i.disabled = true;
    try { await post(`/alerts/${i.dataset.id}/ack`); } catch (err) { i.checked = false; i.disabled = false; toast({ title: "Couldn't acknowledge", body: err.message, tone: "error" }); return; }
    const all = count();
    if (all.every((x) => x.checked)) react("success", "All goals done — amazing! 🎉", 3000); else buddy()?.react?.("nod");
    refreshSoon();
  };
}

const AGENT_ACCENTS = ["green", "blue", "violet", "amber", "cyan", "pink"];
function agentModels() {
  const runningTasks = store.tasks.filter((t) => t.status === "running");
  const list = [{
    name: "Buster", accent: "cyan",
    status: runningTasks.length ? "working" : "idle",
    text: runningTasks.length ? runningTasks[0].title : "Ready when you are",
  }];
  store.runtimes.forEach((r, i) => {
    if (r.runtime_type === "buster") return; // Buster itself is the first entry
    const runs = store.runs.filter((x) => x.runtime_id === r.id);
    const live = runs.find((x) => x.status === "running" || x.status === "queued");
    const last = runs[0];
    let status = "idle", text = `${humanize(r.status)} · via ${r.detected_via || r.runtime_type}`;
    if (live) { status = "working"; text = "Working on a delegated task"; }
    else if (r.status === "running") { status = "communicating"; text = `Online · ${r.runtime_type}`; }
    else if (last && last.status === "completed") { status = "done"; text = "Finished its last task"; }
    if (!live && r.trust !== "trusted" && r.runtime_type !== "buster" && !r.task_submission_enabled) { status = status === "done" ? status : "waiting-approval"; text = status === "done" ? text : "Needs approval to take tasks"; }
    list.push({ name: r.name, accent: AGENT_ACCENTS[i % AGENT_ACCENTS.length], status, text });
  });
  return list;
}
function drawAgents() {
  const box = $("#ov-agents");
  if (!box) return;
  box.innerHTML = agentModels().slice(0, 4).map((a) => `<buster-agent name="${esc(a.name)}" accent="${a.accent}" status="${a.status}">${esc(a.text)}</buster-agent>`).join("");
}

function drawServices() {
  const box = $("#ov-services");
  if (!box) return;
  const rows = [];
  const { models } = localModel(store.status);
  const byProvider = {};
  models.forEach((m) => { (byProvider[m.provider] = byProvider[m.provider] || []).push(m); });
  const PROVIDER_ACCENT = { ollama: "#6e7681", lmstudio: "#a855f7", openai: "#10b981", anthropic: "#f97316" };
  Object.entries(byProvider).forEach(([p, ms]) => rows.push({ icon: "cpu", accent: PROVIDER_ACCENT[p] || "#6366f1", name: `${humanize(p)} · ${plural(ms.length, "model")}`, status: ms[0].inference_location === "remote" ? "Remote" : "Connected", tone: ms[0].inference_location === "remote" ? "warn" : "ok" }));
  if (store.status && !models.length) rows.push({ icon: "cpu", accent: "#6e7681", name: "Local models", status: "Not reachable", tone: "warn" });
  store.nodes.forEach((n) => rows.push({ icon: "mac", accent: "#0ea5e9", name: n.name, status: n.trust === "trusted" ? "Trusted" : humanize(n.trust), tone: n.trust === "trusted" ? "ok" : n.trust === "ignored" ? "idle" : "info" }));
  store.services.forEach((s) => rows.push({ icon: /db|postgres|sql|redis/i.test(s.product + s.name) ? "database" : "server", accent: "#10b981", name: s.name, status: s.trust === "trusted" ? "Connected" : humanize(s.trust), tone: s.trust === "trusted" ? "ok" : s.trust === "ignored" ? "idle" : "info" }));
  box.innerHTML = rows.slice(0, 6).map((r) => `<div class="bds-service"><span class="bds-service__logo" style="--accent:${r.accent}">${ico(r.icon)}</span><span class="bds-service__name">${esc(r.name)}</span><span class="bds-service__status">${esc(r.status)}<i class="bds-dot bds-dot--${r.tone}"></i></span></div>`).join("")
    || empty("No services yet. Buster will list them as it discovers them.", "connections");
}

/* ---- network map (shared by Overview + Network + Nodes) ---- */
const CHECK_NODE = {
  default_gateway: ["Gateway", "router"], internet_reachability: ["Internet", "cloud"], dns_resolution: ["DNS", "server"],
  ollama_endpoint: ["Ollama", "server"], network_interfaces: ["Interfaces", "laptop"],
};
const CHECK_STATUS = { ok: "ok", warning: "warn", critical: "down", unknown: "degraded" };
function networkModel(checks) {
  const nodes = [], links = [];
  (checks || []).forEach((c, i) => {
    const [label, kind] = CHECK_NODE[c.check] || [humanize(c.check), "server"];
    nodes.push({ id: "chk:" + c.check, label, kind, status: CHECK_STATUS[c.status] || "degraded", group: "checks", meta: c.summary });
  });
  store.nodes.forEach((n) => nodes.push({ id: "node:" + n.id, label: n.name, kind: /pi|raspberry/i.test(n.device_type || "") ? "iot" : /mac|laptop/i.test((n.platform || "") + (n.device_type || "")) ? "laptop" : "desktop", status: n.trust === "ignored" ? "offline" : "ok", group: "nodes", meta: `Buster node · ${n.trust}` }));
  store.services.forEach((s) => nodes.push({ id: "svc:" + s.id, label: s.name, kind: /nas|storage/i.test(s.product || "") ? "nas" : "server", status: s.trust === "ignored" ? "offline" : "ok", group: "services", meta: `${s.product || "service"} · ${s.host || ""}` }));
  nodes.forEach((n) => links.push({ source: "hub", target: n.id, status: n.status, traffic: n.kind === "cloud" ? 0.8 : n.group === "checks" ? 0.5 : 0.35 }));
  if (nodes.find((n) => n.id === "chk:default_gateway") && nodes.find((n) => n.id === "chk:internet_reachability"))
    links.push({ source: "chk:default_gateway", target: "chk:internet_reachability", status: nodes.find((n) => n.id === "chk:internet_reachability").status, traffic: 0.7 });
  return { nodes, links };
}
function drawNetwork(el, checks, countEl) {
  if (!el) return null;
  const model = networkModel(checks);
  el.update(model);
  if (countEl) countEl.textContent = plural(model.nodes.length, "Node");
  return model;
}

/* =====================================================================
   CHAT
   ===================================================================== */
const chat = { cid: null, send: null };
function md(text) {
  // Minimal, safe markdown: escape first, then code fences, lists, inline code, bold, line breaks.
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code class="bds-code-inline">$1</code>').replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const block = (p) => p.split(/\n{2,}/).map((para) => {
    const lines = para.split("\n");
    if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l) || !l.trim())) {
      const ordered = /^\s*\d+\./.test(lines[0]);
      return `<${ordered ? "ol" : "ul"}>${lines.filter((l) => l.trim()).map((l) => `<li>${inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>`).join("")}</${ordered ? "ol" : "ul"}>`;
    }
    return `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("");
  return String(text || "").split(/```(?:[\w-]*)\n?/).map((p, i) => (i % 2 ? `<pre class="bds-code">${esc(p.replace(/\n$/, ""))}</pre>` : block(p.trim()))).join("");
}
function msgHtml(role, content, meta) {
  return role === "user"
    ? `<div class="msg msg--user"><div class="bds-bubble bds-bubble--user">${md(content)}</div></div>`
    : `<div class="msg msg--buster"><buster-companion size="xs" ground="none" no-follow aria-hidden="true"></buster-companion><div class="msg__body"><div class="bds-bubble">${md(content)}</div>${meta ? `<div class="msg__meta">${meta}</div>` : ""}</div></div>`;
}
function resultMeta(r) {
  const chips = [`${ico("cpu", 12)}${esc(r.model)}`, `${esc(r.inference_location)}`, r.external_data_shared ? '<span class="warn-text">data left this machine</span>' : "stayed private"];
  if (r.tools_used?.length) chips.push(`${ico("build", 12)}${esc(r.tools_used.join(", "))}`);
  return chips.map((c) => `<span>${c}</span>`).join("");
}

async function renderChat(sec, params) {
  sec.innerHTML = `
  <div class="chat">
    <aside class="bds-card chat__convos" aria-label="Conversations">
      <header class="bds-card__header"><h2 class="bds-card__title">${ico("chat", 18)}Conversations</h2>
        <div class="bds-card__actions"><button class="bds-iconbtn bds-iconbtn--sm" type="button" id="new-chat" aria-label="New conversation" title="New conversation">${ico("plus", 16)}</button></div></header>
      <ul class="bds-list" id="convos"></ul>
    </aside>
    <section class="bds-card chat__main" aria-label="Conversation">
      <div class="chat__log" id="chat-log" role="log" aria-live="polite"></div>
      <div class="chat__status" id="chat-status" hidden><buster-companion size="xs" state="thinking" hold ground="none" no-follow aria-hidden="true"></buster-companion><buster-waveform bars="10" active></buster-waveform><span></span></div>
      <form class="bds-card bds-ask chat__composer" id="chat-form" autocomplete="off">
        <div class="bds-ask__row">
          <buster-icon name="sparkle" class="ask-spark"></buster-icon>
          <textarea class="bds-ask__input" id="chat-input" rows="1" placeholder="Ask Buster anything…" aria-label="Message"></textarea>
          <button class="bds-iconbtn bds-iconbtn--ghost" type="button" data-voice aria-label="Voice input">${ico("mic", 18)}</button>
          <button class="bds-send" type="submit" aria-label="Send">${ico("send", 20)}</button>
        </div>
      </form>
    </section>
  </div>`;
  const log = $("#chat-log"), input = $("#chat-input"), status = $("#chat-status");
  const intro = () => { log.innerHTML = `<div class="chat__intro">${msgHtml("assistant", "Hi! I'm Buster. Ask me about your machine, your network, research a topic, or hand work to an agent. I'll keep things local whenever I can.")}</div>`; };
  const scroll = () => { log.scrollTop = log.scrollHeight; };

  async function loadConvos() {
    let convos = [];
    try { convos = (await api("/conversations")).conversations || []; } catch (_) { /* ignore */ }
    $("#convos").innerHTML = convos.length ? convos.slice(0, 30).map((c) => `<li><button type="button" class="bds-row convo${c.id === chat.cid ? " is-active" : ""}" data-cid="${esc(c.id)}"><span class="bds-row__text"><span class="bds-row__title">${esc(c.title)}</span><span class="bds-row__sub">${esc(timeAgo(c.updated_at))}</span></span></button></li>`).join("")
      : `<li>${empty("No conversations yet.", "chat")}</li>`;
  }
  async function openConvo(cid) {
    chat.cid = cid;
    $$("#convos .convo").forEach((b) => b.classList.toggle("is-active", b.dataset.cid === cid));
    const msgs = (await api(`/conversations/${cid}/messages`)).messages || [];
    log.innerHTML = msgs.length ? msgs.map((m) => msgHtml(m.role === "user" ? "user" : "assistant", m.content)).join("") : "";
    if (!msgs.length) intro();
    scroll();
  }
  $("#convos").addEventListener("click", (e) => { const b = e.target.closest("[data-cid]"); if (b) openConvo(b.dataset.cid).catch(() => {}); });
  $("#new-chat").addEventListener("click", () => { chat.cid = null; intro(); loadConvos(); input.focus(); });

  // Live tool/step updates while the agent works.
  const onAct = (e) => {
    const d = e.detail;
    if (!busy || status.hidden) return;
    if (d.type === "tool.started") { status.lastElementChild.textContent = `Using ${d.tool || d.title}…`; buddy()?.react?.("wow"); react("discovering"); }
    else if (d.type === "model.selected") status.lastElementChild.textContent = `Thinking with ${d.metadata?.model || d.title}…`;
    else if (d.type === "research.source_found") status.lastElementChild.textContent = "Found a source…";
  };
  document.addEventListener("buster:activity", onAct);
  onLeave(() => document.removeEventListener("buster:activity", onAct));

  async function send(text) {
    text = (text ?? input.value).trim();
    if (!text) return;
    input.value = ""; autosize();
    if (log.querySelector(".chat__intro")) log.innerHTML = "";
    log.insertAdjacentHTML("beforeend", msgHtml("user", text));
    status.hidden = false; status.lastElementChild.textContent = "Thinking…";
    scroll();
    thinking(true, "Let me think about that…");
    try {
      if (!chat.cid) { chat.cid = (await post("/conversations", { title: text.slice(0, 60) })).id; loadConvos(); }
      const r = await post("/ask", { prompt: text, conversation_id: chat.cid });
      if (r.task_id) ownTasks.add(r.task_id);
      log.insertAdjacentHTML("beforeend", msgHtml("assistant", r.content || "(no reply)", resultMeta(r)));
      busy = Math.max(0, busy - 1);
      if (r.model === "none") react("needs-help", "I need a language model for chat — install Ollama and pull one.", 6000);
      else react("success", r.tools_used?.length ? `Done — I used ${r.tools_used.length} tool${r.tools_used.length > 1 ? "s" : ""}.` : "Here you go! ✨", 3000);
    } catch (err) {
      busy = Math.max(0, busy - 1);
      log.insertAdjacentHTML("beforeend", `<div class="bds-card notice notice--error">${ico("alert")}<div><b>I couldn't answer that</b><div class="bds-muted">${esc(err.message)}</div></div></div>`);
      react("error", "Oops — that didn't work. Check that a model is available.");
      toast({ title: "Chat failed", body: err.message, tone: "error" });
    } finally {
      status.hidden = true;
      scroll();
    }
  }
  chat.send = send;
  onLeave(() => { chat.send = null; });
  const autosize = () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 180) + "px"; };
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  $("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); send(); });
  $("#chat-form [data-voice]").addEventListener("click", () => voice.toggle());

  await loadConvos();
  if (params.c) chat.cid = params.c;
  if (chat.cid) await openConvo(chat.cid).catch(intro); else intro();
  if (params.send) send(params.send); else input.focus();
}

/* =====================================================================
   SYSTEMS: system checks + alerts
   ===================================================================== */
function checksTable(checks) {
  return `<div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Status</th><th>Check</th><th>Summary</th><th>Recommendations</th></tr></thead><tbody>${
    checks.map((c) => `<tr><td>${badge(c.status)}</td><td class="mono">${esc(c.check)}</td><td>${esc(c.summary)}</td><td>${(c.recommendations || []).map(esc).join("<br>") || '<span class="bds-muted">—</span>'}</td></tr>`).join("")}</tbody></table></div>`;
}
async function renderSystem(sec, params) {
  $("#page-actions").innerHTML = `<button class="bds-btn bds-btn--ghost bds-btn--sm" type="button" id="run-doctor">${ico("fix", 14)}Run doctor</button><button class="bds-btn bds-btn--primary bds-btn--sm" type="button" id="rerun">${ico("refresh", 14)}Run check</button>`;
  const run = async () => {
    react("thinking", "Running a health check…", 0);
    const data = await api("/system/check");
    store.check = data.checks;
    const by = Object.fromEntries(data.checks.map((c) => [c.check, c]));
    const ev = (k, f) => by[k]?.evidence?.[f];
    const tiles = [
      ["CPU", "cyan", ev("cpu_usage", "percent"), `${ev("cpu_usage", "cores") ?? "?"} cores`],
      ["Memory", "violet", ev("memory_pressure", "percent"), `${ev("memory_pressure", "available_mb") ?? "?"} MB free`],
      ["Swap", "amber", ev("swap_usage", "percent"), `${ev("swap_usage", "used_mb") ?? "?"} MB used`],
      ["Disk", "pink", ev("disk_usage", "percent"), `${ev("disk_usage", "free_gb") ?? "?"} GB free`],
    ];
    const procs = by.top_processes?.evidence?.processes || [];
    const w = worstOf(data.checks);
    sec.innerHTML = `
      <div class="bds-stats sys-tiles" style="--cols:4">${tiles.map(([l, a, v, sub]) => `<div class="bds-stat" data-accent="${a}"><span class="bds-stat__label"><i class="bds-dot" style="--dot: var(--accent)"></i>${l}</span><span class="bds-stat__value">${v == null ? "–" : Math.round(v)}<small>%</small></span><div class="bds-progress" style="--value:${Math.round(v || 0)}"></div><span class="bds-muted tile-sub">${esc(sub)}</span></div>`).join("")}</div>
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("systems", 18)}Health checks</h2><div class="bds-card__actions">${badge(w, `Overall: ${w}`)}<span class="bds-muted small">${esc(by.hostname?.summary || "")}</span></div></header>${checksTable(data.checks.filter((c) => c.check !== "top_processes"))}</section>
      <div id="doctor"></div>
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("activity", 18)}Top processes <span class="bds-muted small">by memory</span></h2></header>
        <div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>PID</th><th>Process</th><th class="num">CPU %</th><th class="num">Memory %</th></tr></thead><tbody>${
          procs.map((p) => `<tr><td class="mono">${p.pid}</td><td>${esc(p.name)}</td><td class="num">${(p.cpu_percent ?? 0).toFixed(1)}</td><td class="num">${(p.memory_percent ?? 0).toFixed(1)}</td></tr>`).join("") || '<tr><td colspan="4" class="bds-muted">No process data.</td></tr>'}</tbody></table></div></section>`;
    if (w === "ok") react("success", "All systems healthy! 💚", 3000);
    else react("needs-help", w === "critical" ? "Something's critical — see the checks below." : "A couple of things could use a look.", 5000);
  };
  const doctor = async () => {
    const box = $("#doctor");
    if (!box) return;
    box.innerHTML = `<section class="bds-card"><div class="loading">${ico("refresh")}<span>Running Buster doctor…</span></div></section>`;
    react("thinking", "Diagnosing… hang tight.", 0);
    try {
      const r = await api("/doctor");
      const issues = r.checks.filter((c) => c.status !== "ok");
      box.innerHTML = `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title" style="--title-accent: var(--c-orange)">${ico("fix", 18)}Doctor</h2><div class="bds-card__actions">${badge(r.status, `${issues.length} issue${issues.length === 1 ? "" : "s"}`)}</div></header>${checksTable(r.checks)}
        <div class="bds-card__footer"><span class="bds-muted small">Need a fix? Safe, previewed repairs live in Workflows.</span><span class="bds-spacer"></span><a class="bds-btn bds-btn--ghost bds-btn--sm" href="/ui/actions" data-go="actions">${ico("automate", 14)}Open actions</a></div></section>`;
      if (issues.length) react("needs-help", `I found ${plural(issues.length, "issue")}. Recommendations are listed.`, 6000);
      else react("success", "Doctor says everything looks great! 🩺", 3000);
    } catch (err) { box.innerHTML = `<div class="bds-card notice notice--error">${ico("alert")}<div><b>Doctor failed</b><div class="bds-muted">${esc(err.message)}</div></div></div>`; react("error"); }
  };
  $("#rerun").onclick = () => run().catch((e) => toast({ title: "Check failed", body: e.message, tone: "error" }));
  $("#run-doctor").onclick = doctor;
  await run();
  if (params.doctor) doctor();
}

async function renderAlerts(sec) {
  const data = await api("/alerts");
  const open = data.alerts.filter((a) => !a.acknowledged), acked = data.alerts.filter((a) => a.acknowledged);
  const row = (a, canAck) => `<li class="bds-row alert-row"><span class="bds-row__tile" data-accent="${a.severity === "critical" ? "red" : "amber"}">${ico("alert")}</span>
    <div class="bds-row__text"><div class="bds-row__title">${esc(a.title)}</div><div class="bds-row__sub">${esc(a.detail || a.code)}</div></div>
    <span class="bds-row__meta">${badge(a.severity === "critical" ? "critical" : "warning", a.severity)}<span>${esc(timeAgo(a.created_at))}</span>${canAck ? `<button class="bds-btn bds-btn--ghost bds-btn--sm" data-ack="${esc(a.id)}">${ico("check", 14)}Acknowledge</button>` : ""}</span></li>`;
  sec.innerHTML = `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title" style="--title-accent: var(--c-amber)">${ico("bell", 18)}Open alerts</h2><div class="bds-card__actions">${badge(open.length ? "warning" : "ok", `${open.length} open`)}</div></header>
      ${open.length ? `<ul class="bds-list">${open.map((a) => row(a, true)).join("")}</ul>` : empty("No open alerts. Everything's calm. 🎉", "check")}</section>
    ${acked.length ? `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("check", 18)}Acknowledged</h2></header><ul class="bds-list">${acked.map((a) => row(a, false)).join("")}</ul></section>` : ""}`;
  if (!open.length) react("success", "No alerts — nice and quiet.", 2500);
  else buddy().state = "needs-help";
  sec.querySelectorAll("[data-ack]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    await post(`/alerts/${b.dataset.ack}/ack`);
    react("success", "Got it — marked as seen.", 2000);
    refreshSoon();
    renderAlerts(sec);
  });
}

/* =====================================================================
   NETWORK
   ===================================================================== */
async function renderNetwork(sec) {
  $("#page-actions").innerHTML = `<button class="bds-btn bds-btn--primary bds-btn--sm" type="button" id="rerun">${ico("refresh", 14)}Run check</button>`;
  sec.innerHTML = `<div class="net-layout">
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("network", 18)}Network map</h2><div class="bds-card__actions"><span class="bds-chip" data-accent="cyan"><i class="bds-dot bds-dot--cyan"></i><span id="net-count">–</span></span></div></header>
      <buster-network id="net-big" height="340"></buster-network></section>
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("activity", 18)}Checks</h2><div class="bds-card__actions" id="net-overall"></div></header><div id="net-checks"><div class="loading">${ico("refresh")}<span>Scanning…</span></div></div></section>
  </div>`;
  const run = async () => {
    react("thinking", "Scanning your network…", 0);
    const data = await api("/network/check");
    drawNetwork($("#net-big"), data.checks, $("#net-count"));
    const w = worstOf(data.checks);
    $("#net-overall").innerHTML = badge(w, `Overall: ${w}`);
    const ifaces = data.checks.find((c) => c.check === "network_interfaces")?.evidence?.interfaces;
    $("#net-checks").innerHTML = checksTable(data.checks) + (Array.isArray(ifaces) && ifaces.length
      ? `<h3 class="sub-h">Interfaces up</h3><div class="bds-cluster iface-list">${ifaces.map((i) => `<span class="bds-chip bds-chip--plain mono">${esc(typeof i === "string" ? i : i.name || JSON.stringify(i))}</span>`).join("")}</div>` : "");
    const failed = data.checks.filter((c) => c.status !== "ok");
    if (!failed.length) react("success", "Your network looks healthy! 🌐", 3000);
    else react("needs-help", `${humanize(failed[0].check)}: ${failed[0].summary}`, 6000);
  };
  $("#rerun").onclick = () => run().catch((e) => toast({ title: "Network check failed", body: e.message, tone: "error" }));
  await run();
}

/* =====================================================================
   AGENTS (runtimes + delegated runs)
   ===================================================================== */
async function renderAgents(sec, params) {
  const [data, runsData, tasksData] = await Promise.all([api("/runtimes"), api("/runtimes/runs"), api("/tasks").catch(() => ({ tasks: [] }))]);
  store.runtimes = data.runtimes; store.runs = runsData.runs; store.tasks = tasksData.tasks || [];
  const models = agentModels();
  sec.innerHTML = `
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title" style="--title-accent: var(--c-violet-soft)">${ico("agents", 18)}Agents</h2><div class="bds-card__actions"><span class="bds-muted small">${plural(data.runtimes.length, "runtime")} detected</span></div></header>
      <div class="bds-agents agents-row">${models.map((a) => `<buster-agent name="${esc(a.name)}" accent="${a.accent}" status="${a.status}">${esc(a.text)}</buster-agent>`).join("")}</div></section>
    <div class="rt-grid">${data.runtimes.map((r, i) => `
      <section class="bds-card rt-card">
        <header class="bds-card__header"><h3 class="bds-card__title" style="--title-accent: var(--c-${["green", "blue-soft", "violet-soft", "amber", "cyan", "pink"][(i + 1) % 6]})">${ico("agents", 18)}${esc(r.name)}</h3><div class="bds-card__actions">${badge(r.status === "running" ? "ok" : "info", r.status)}</div></header>
        <dl class="kv"><dt>Type</dt><dd>${esc(r.runtime_type)}</dd><dt>Detected via</dt><dd>${esc(r.detected_via || "—")}</dd><dt>Trust</dt><dd>${esc(r.trust)}</dd><dt>Capabilities</dt><dd>${esc((r.capabilities || []).join(", ") || "—")}</dd></dl>
        <form class="delegate" data-rt="${esc(r.id)}"><input class="bds-input" name="prompt" placeholder="Delegate a task to ${esc(r.name)}…" aria-label="Task for ${esc(r.name)}"><button class="bds-btn bds-btn--primary bds-btn--sm" type="submit">${ico("send", 14)}Submit</button></form>
        <div class="delegate__out bds-muted" data-out="${esc(r.id)}"></div>
      </section>`).join("") || `<section class="bds-card">${empty("No agent runtimes detected yet. Install Hermes, OpenClaw or an MCP runtime and I'll find it.", "agents")}</section>`}</div>
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("list", 18)}Recent runs</h2></header>
      ${runsData.runs.length ? `<div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Run</th><th>Runtime</th><th>Status</th><th>Data left machine</th></tr></thead><tbody>${
        runsData.runs.map((r) => `<tr><td class="mono">${esc(r.run_id)}</td><td>${esc(r.runtime_id)}</td><td>${badge(r.status)}</td><td>${r.external_data_shared ? '<span class="warn-text">yes</span>' : "no"}</td></tr>`).join("")}</tbody></table></div>` : empty("No delegated runs yet.", "list")}</section>`;

  sec.querySelectorAll("form.delegate").forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = f.dataset.rt, prompt = f.prompt.value.trim();
    const out = sec.querySelector(`[data-out="${CSS.escape(id)}"]`);
    if (!prompt) return;
    out.textContent = "Submitting…";
    thinking(true, "Handing that off…");
    try {
      const rs = await post(`/runtimes/${id}/request-submission`, { prompt });
      let permission_id = null;
      if (rs.permission_required) {
        if (!confirm("This is a real external runtime (risk level 2). Approve sending this task to it?")) { out.textContent = "Cancelled."; return; }
        permission_id = rs.permission_id;
        await post(`/permissions/${permission_id}/decide`, { approved: true });
      }
      const run = await post(`/runtimes/${id}/submit`, { prompt, permission_id });
      out.innerHTML = `${badge(run.status)} ${esc(run.output || run.error)} <span class="bds-muted">· data left machine: ${run.external_data_shared ? "yes" : "no"}</span>`;
      react(run.status === "completed" ? "success" : "error", run.status === "completed" ? "Task delivered! 🚀" : "That run didn't finish.");
    } catch (err) { out.textContent = "Error: " + err.message; react("error"); }
    finally { busy = Math.max(0, busy - 1); }
  }));
  const first = sec.querySelector("form.delegate input");
  if (first && params.prompt) first.value = params.prompt;
  if (first && (params.focus || params.prompt)) first.focus();
  else if (!first && params.focus) toast({ title: "No agent runtimes yet", body: "Buster can delegate once a runtime (Hermes, OpenClaw, MCP) is detected.", tone: "info" });
}

/* =====================================================================
   WORKFLOWS: safe actions
   ===================================================================== */
async function renderActions(sec) {
  const data = await api("/actions");
  const CATALOG = [["clear_buster_cache", "Clear Buster cache", "Risk level 1 · frees cache space", "disk", "cyan"],
    ["restart_buster", "Restart Buster", "Risk level 1 · restarts the service", "refresh", "violet"],
    ["restart_ollama", "Restart Ollama", "Risk level 2 · restarts local models", "cpu", "orange"]];
  sec.innerHTML = `
    <div class="bds-actions">${CATALOG.map(([k, t, s, i, a]) => `<button class="bds-card bds-card--interactive bds-action" type="button" data-k="${k}" data-accent="${a}"><span class="bds-action__icon">${ico(i, 20)}</span><span><span class="bds-action__title">${t}</span><span class="bds-action__sub">${s}</span></span></button>`).join("")}</div>
    <div id="apreview"></div>
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("list", 18)}History</h2></header>
      ${data.actions.length ? `<div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Action</th><th class="num">Risk</th><th>Status</th></tr></thead><tbody>${
        data.actions.map((a) => `<tr><td>${esc(a.title)}</td><td class="num">${a.risk_level}</td><td>${badge(a.status === "verified" || a.status === "completed" ? "ok" : a.status === "failed" ? "critical" : "info", a.status)}</td></tr>`).join("")}</tbody></table></div>` : empty("No actions yet.", "automate")}</section>`;
  sec.querySelectorAll("[data-k]").forEach((b) => b.onclick = async () => {
    const r = await post("/actions/propose", { catalog_key: b.dataset.k });
    const pv = $("#apreview");
    pv.innerHTML = `<section class="bds-card bds-spring-in"><header class="bds-card__header"><h2 class="bds-card__title" style="--title-accent: var(--c-amber)">${ico("lock", 18)}Preview · ${esc(r.action.title)}</h2><div class="bds-card__actions">${badge("warning", `risk ${r.risk_level}`)}</div></header>
      <pre class="bds-code">${esc(r.preview)}</pre>
      <div class="bds-card__footer"><span class="bds-muted small">Nothing runs until you approve.</span><span class="bds-spacer"></span><button class="bds-btn bds-btn--ghost bds-btn--sm" id="deny">Deny</button><button class="bds-btn bds-btn--primary bds-btn--sm" id="approve">${ico("check", 14)}Approve &amp; run</button></div></section>`;
    react("needs-help", "Want me to run this? I'll wait for your OK.", 5000);
    $("#approve").onclick = async () => {
      thinking(true, "Running it carefully…");
      try {
        const res = await post(`/actions/${r.action.id}/approve`);
        pv.innerHTML = `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico(res.ok ? "check" : "alert", 18)}${res.ok ? "Verified" : "Failed"}</h2></header><pre class="bds-code">${esc(JSON.stringify(res, null, 2))}</pre></section>`;
        busy = Math.max(0, busy - 1);
        react(res.ok ? "success" : "error", res.ok ? "Done and verified! ✅" : "That didn't verify — see the details.");
      } catch (err) { busy = Math.max(0, busy - 1); react("error"); toast({ title: "Action failed", body: err.message, tone: "error" }); }
      renderActions(sec).then(() => { if (!$("#apreview").innerHTML) $("#apreview").replaceWith(pv); });
    };
    $("#deny").onclick = () => { pv.innerHTML = ""; react("idle", "Okay, I won't run it."); };
  });
}

/* =====================================================================
   CONNECTIONS: nodes/services + tools
   ===================================================================== */
async function renderNodes(sec) {
  const [nodes, services] = await Promise.all([api("/nodes"), api("/services")]);
  store.nodes = nodes.nodes; store.services = services.services;
  const table = (items, kind) => items.length ? `<div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Name</th><th>${kind === "nodes" ? "Platform" : "Product"}</th><th>Host</th><th>Trust</th><th></th></tr></thead><tbody>${items.map((n) =>
    `<tr><td>${esc(n.name)}</td><td>${esc(kind === "nodes" ? n.platform || n.device_type || "—" : n.product || "—")}</td><td class="mono">${esc(n.api_url || n.host || "—")}</td><td>${badge(n.trust)}</td>
     <td class="num"><button class="bds-btn bds-btn--ghost bds-btn--sm" data-kind="${kind}" data-id="${esc(n.id)}" data-trust="trusted">Trust</button> <button class="bds-btn bds-btn--ghost bds-btn--sm" data-kind="${kind}" data-id="${esc(n.id)}" data-trust="ignored">Ignore</button></td></tr>`).join("")}</tbody></table></div>`
    : empty(kind === "nodes" ? "No other Buster nodes found yet." : "No services discovered yet. Add manifest URLs under discovery in Settings.", "connections");
  sec.innerHTML = `<div class="net-layout">
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("network", 18)}Connection map</h2><div class="bds-card__actions"><span class="bds-chip" data-accent="cyan"><i class="bds-dot bds-dot--cyan"></i><span id="conn-count">–</span></span></div></header><buster-network id="conn-net" height="300"></buster-network></section>
    <div class="bds-stack">
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("mac", 18)}Buster nodes</h2></header>${table(nodes.nodes, "nodes")}</section>
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("server", 18)}Services</h2></header>${table(services.services, "services")}</section>
    </div></div>`;
  drawNetwork($("#conn-net"), [], $("#conn-count"));
  sec.querySelectorAll("button[data-kind]").forEach((b) => b.onclick = async () => {
    await post(`/${b.dataset.kind}/${b.dataset.id}/trust`, { trust: b.dataset.trust });
    if (b.dataset.trust === "trusted") react("success", "Trusted! I'll keep it connected.", 2500);
    refreshSoon();
    renderNodes(sec);
  });
}

async function renderTools(sec) {
  const data = await api("/tools");
  const byPack = {};
  data.tools.forEach((t) => (byPack[t.pack] = byPack[t.pack] || []).push(t));
  $("#page-actions").innerHTML = `<label class="bds-search page-filter">${ico("filter", 16)}<input type="search" id="tool-filter" placeholder="Filter ${data.tools.length} tools…" aria-label="Filter tools"></label>`;
  sec.innerHTML = Object.entries(byPack).map(([pack, tools]) => `<section class="bds-card tool-pack"><header class="bds-card__header"><h2 class="bds-card__title">${ico("apps", 18)}${esc(pack)}</h2><div class="bds-card__actions"><span class="bds-muted small">${tools.length}</span></div></header>
    <div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Tool</th><th class="num">Risk</th><th>Description</th></tr></thead><tbody>${tools.map((t) =>
      `<tr data-q="${esc((t.id + " " + t.description).toLowerCase())}"><td class="mono">${esc(t.id)}</td><td class="num">${badge(t.risk_level >= 2 ? "warning" : "ok", t.risk_level)}</td><td>${esc(t.description)}</td></tr>`).join("")}</tbody></table></div></section>`).join("");
  $("#tool-filter").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    sec.querySelectorAll("tr[data-q]").forEach((tr) => { tr.hidden = q && !tr.dataset.q.includes(q); });
    sec.querySelectorAll(".tool-pack").forEach((p) => { p.hidden = !p.querySelector("tr[data-q]:not([hidden])"); });
  });
}

/* =====================================================================
   KNOWLEDGE: research, reports, memory, prompts
   ===================================================================== */
async function renderResearch(sec, params) {
  const data = await api("/research");
  sec.innerHTML = `
    <form class="bds-card bds-ask" id="rform" autocomplete="off">
      <div class="bds-ask__row"><buster-icon name="research" class="ask-spark"></buster-icon>
        <input class="bds-ask__input" id="rq" placeholder="What should I research?" aria-label="Research question">
        <button class="bds-send" type="submit" aria-label="Start research">${ico("send", 20)}</button></div>
      <div class="bds-ask__tools"><span class="bds-muted small">I'll gather sources, write a report and suggest next steps. Nothing runs without your OK.</span></div>
    </form>
    <div id="rresult"></div>
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("projects", 18)}Research projects</h2></header>
      ${data.projects.length ? `<ul class="bds-list">${data.projects.map((p) => `<li class="bds-row"><span class="bds-row__tile" data-accent="pink">${ico("research")}</span><div class="bds-row__text"><div class="bds-row__title">${esc(p.question)}</div><div class="bds-row__sub">${esc(p.status)}</div></div><span class="bds-row__meta">${badge(p.status === "completed" ? "ok" : "info", p.status)}</span></li>`).join("")}</ul>` : empty("No research projects yet.", "research")}</section>`;
  const start = async (q) => {
    const btn = $("#rform .bds-send");
    btn.disabled = true;
    $("#rresult").innerHTML = `<section class="bds-card"><div class="loading">${ico("research")}<span>Researching “${esc(q)}”…</span></div></section>`;
    thinking(true, "Researching — gathering sources…");
    try {
      const r = await post("/research", { question: q });
      busy = Math.max(0, busy - 1);
      renderResearchResult($("#rresult"), r);
      react("discovering", `Found ${plural(r.sources, "source")} and wrote a report!`, 5000);
    } catch (e) {
      busy = Math.max(0, busy - 1);
      $("#rresult").innerHTML = `<div class="bds-card notice notice--error">${ico("alert")}<div><b>Research failed</b><div class="bds-muted">${esc(e.message)}</div></div></div>`;
      react("error");
    } finally { btn.disabled = false; }
  };
  $("#rform").addEventListener("submit", (e) => { e.preventDefault(); const q = $("#rq").value.trim(); if (q) start(q); });
  if (params.q) { $("#rq").value = params.q; if (params.run) start(params.q); }
  if (params.focus) $("#rq").focus();
}

function renderResearchResult(el, r) {
  const sols = (r.solutions || []).map((s) => `<li><strong>${esc(s.title)}</strong>${s.detail ? " — " + esc(s.detail) : ""}</li>`).join("");
  const a = r.action;
  el.innerHTML = `<section class="bds-card bds-spring-in"><header class="bds-card__header"><h2 class="bds-card__title" style="--title-accent: var(--c-pink)">${ico("file", 18)}${esc(r.title)}</h2>
      <div class="bds-card__actions"><span class="bds-muted small">${plural(r.sources, "source")} · ${esc(r.solutions_engine || "deterministic")}</span><a class="bds-btn bds-btn--ghost bds-btn--sm" href="/ui/reports" data-go="reports" data-params='${esc(JSON.stringify({ id: r.report_id }))}'>Open report</a></div></header>
    <h3 class="sub-h">Proposed solutions</h3><ul class="prose-list">${sols || "<li class='bds-muted'>none</li>"}</ul>
    ${a ? `<h3 class="sub-h">Recommended action <span class="bds-muted small">(nothing runs until you launch it)</span></h3><p>${esc(a.summary)}</p>
      <div class="bds-cluster" style="margin-top:10px">
        <label class="bds-inline small bds-muted">Where <select class="bds-select bds-select--inline" id="ra-rt">${(a.runtime_options || []).map((x) => `<option value="${esc(x)}" ${x === a.recommended_runtime ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
        <label class="bds-inline small bds-muted">When <select class="bds-select bds-select--inline" id="ra-when">${(a.when_options || ["now"]).map((w) => `<option>${esc(w)}</option>`).join("")}</select></label>
        <button class="bds-btn bds-btn--primary bds-btn--sm" id="ra-go">${ico("play", 14)}Launch agent</button></div>
      <div class="bds-muted small" id="ra-out" style="margin-top:8px"></div>` : ""}</section>`;
  if (!a) return;
  $("#ra-go").onclick = async () => {
    const runtime = $("#ra-rt").value, when = $("#ra-when").value, out = $("#ra-out");
    out.textContent = "Launching…";
    try {
      const res = await post("/research/act", { prompt: a.prompt, runtime_id: runtime, when });
      if (res.launched) { out.innerHTML = `${badge("ok", res.run.outcome)} ${esc((res.run.output || "").slice(0, 300))}`; react("success", "Launched! 🚀"); }
      else if (res.permission_required) out.innerHTML = `${badge("warning", "approval needed")} '${esc(runtime)}' is a real runtime — approve it from the CLI (<code class="bds-code-inline">buster research "…" --act</code>) or pick Buster-self.`;
      else out.innerHTML = `${badge("info", res.when || "queued")} ${esc(res.note || "")}`;
    } catch (e) { out.textContent = "Error: " + e.message; react("error"); }
  };
}

async function renderReports(sec, params) {
  const data = await api("/reports");
  sec.innerHTML = `<div class="reports">
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("file", 18)}Reports</h2></header>
      ${data.reports.length ? `<ul class="bds-list" id="rl">${data.reports.map((r) => `<li><button type="button" class="bds-row report-row" data-id="${esc(r.id)}"><span class="bds-row__tile" data-accent="violet">${ico("file")}</span><span class="bds-row__text"><span class="bds-row__title">${esc(r.title)}</span><span class="bds-row__sub">v${r.version} · ${esc(timeAgo(r.updated_at))}</span></span></button></li>`).join("")}</ul>` : empty("No reports yet. Run a deep research to create one.", "file")}</section>
    <section class="bds-card" id="rview">${empty("Pick a report to read it.", "knowledge")}</section></div>`;
  const open = async (id) => {
    $$("#rl .report-row").forEach((b) => b.classList.toggle("is-active", b.dataset.id === id));
    const r = await api("/reports/" + id);
    // Server returns sanitized HTML (html=False render + href scrubbing).
    $("#rview").innerHTML = `<article class="prose">${r.html || `<pre class="bds-code">${esc(r.markdown)}</pre>`}</article>`;
  };
  sec.querySelectorAll(".report-row").forEach((b) => b.onclick = () => open(b.dataset.id));
  if (params.id) open(params.id).catch(() => {}); else if (data.reports[0]) open(data.reports[0].id).catch(() => {});
}

async function renderMemory(sec, params) {
  sec.innerHTML = `<form class="bds-card bds-ask" id="mform" autocomplete="off"><div class="bds-ask__row"><buster-icon name="search" class="ask-spark"></buster-icon>
      <input class="bds-ask__input" id="mq" placeholder="Search memory…" aria-label="Search memory"><button class="bds-send" type="submit" aria-label="Search">${ico("send", 20)}</button></div></form>
    <div id="mres" class="bds-stack"></div>`;
  const run = async (q) => {
    $("#mres").innerHTML = `<div class="loading">${ico("refresh")}<span>Searching…</span></div>`;
    const r = await api("/memory/search?q=" + encodeURIComponent(q));
    $("#mres").innerHTML = r.hits.length ? r.hits.map((h) => `<section class="bds-card bds-card--compact"><div class="bds-muted small mono">${esc(h.heading_path || h.path)}</div><p class="hit">${esc(h.text)}</p></section>`).join("")
      : `<section class="bds-card">${empty(`Nothing in memory matches “${q}”.`, "search")}</section>`;
    if (r.hits.length) react("discovering", `Found ${plural(r.hits.length, "match")}!`, 2500);
  };
  $("#mform").addEventListener("submit", (e) => { e.preventDefault(); const q = $("#mq").value.trim(); if (q) run(q).catch((err) => toast({ title: "Search failed", body: err.message, tone: "error" })); });
  if (params.q) { $("#mq").value = params.q; run(params.q).catch(() => {}); } else $("#mq").focus();
}

async function renderPrompts(sec) {
  const data = await api("/prompts");
  sec.innerHTML = `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("list", 18)}Prompt library</h2></header>${data.prompts.length
    ? `<div class="bds-table-wrap"><table class="bds-table"><thead><tr><th>Title</th><th>Visibility</th><th>Tags</th></tr></thead><tbody>${data.prompts.map((p) => `<tr><td>${esc(p.title)}</td><td>${badge("info", p.visibility)}</td><td>${(p.tags || []).map((t) => `<span class="bds-chip bds-chip--plain tag">${esc(t)}</span>`).join(" ")}</td></tr>`).join("")}</tbody></table></div>`
    : empty("No prompt records yet.", "list")}</section>`;
}

/* =====================================================================
   PROJECTS: dev workflow + tokens
   ===================================================================== */
let devRepoPath = (() => { try { return localStorage.getItem("buster.devRepo") || ""; } catch (_) { return ""; } })();
async function renderDev(sec) {
  sec.innerHTML = `
    <form class="bds-card bds-ask" id="devform" autocomplete="off"><div class="bds-ask__row"><buster-icon name="projects" class="ask-spark"></buster-icon>
      <input class="bds-ask__input mono-input" id="devpath" placeholder="/path/to/your/repo" value="${esc(devRepoPath)}" aria-label="Repository path">
      <button class="bds-btn bds-btn--primary" type="submit">${ico("search", 14)}Inspect</button></div></form>
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("code", 18)}Repository</h2></header><div id="devrepo">${empty("Enter a repository path to begin.", "projects")}</div></section>
    <section class="bds-card" id="devactions" hidden><header class="bds-card__header"><h2 class="bds-card__title">${ico("automate", 18)}Actions</h2></header>
      <div class="bds-cluster"><button class="bds-btn bds-btn--primary bds-btn--sm" id="devscan">${ico("eye", 14)}Adopt (scan)</button><button class="bds-btn bds-btn--ghost bds-btn--sm" id="devdocs">${ico("file", 14)}Generate docs + diagrams</button></div>
      <p class="bds-muted small" style="margin-top:8px">The adoption scan is observation-only — it never modifies your application files.</p></section>
    <section class="bds-card" id="devreport" hidden></section>`;
  const yes = (on, okText, offText) => on ? badge("ok", okText) : badge("warning", offText);
  const doInspect = async () => {
    const path = $("#devpath").value.trim(); if (!path) return;
    devRepoPath = path; try { localStorage.setItem("buster.devRepo", path); } catch (_) { /* ignore */ }
    $("#devrepo").innerHTML = `<div class="loading">${ico("refresh")}<span>Inspecting…</span></div>`;
    try {
      const r = await post("/dev/inspect", { path });
      const c = r.repository, b = r.binding, s = r.sync;
      $("#devrepo").innerHTML = `<dl class="kv kv--wide"><dt>Git</dt><dd>${c.is_git ? `yes · <span class="mono">${esc(c.current_branch || "?")}</span>` : "no"}</dd><dt>Framework</dt><dd>${esc(c.framework || "(unknown)")}</dd>
        <dt>Languages</dt><dd>${esc((c.languages || []).join(", ") || "—")}</dd><dt>Topology</dt><dd>${esc(c.topology)}</dd>
        <dt>Buildly</dt><dd>${yes(b.bound, b.product_name, "local only")}</dd><dt>Labs</dt><dd>${yes(s.connected, "connected", "offline")} ${s.connected ? "" : '<span class="bds-muted small">(local features still work)</span>'}</dd></dl>`;
      $("#devactions").hidden = false;
    } catch (e) { $("#devrepo").innerHTML = `<div class="notice notice--error">${ico("alert")}<span>${esc(e.message)}</span></div>`; }
  };
  $("#devform").addEventListener("submit", (e) => { e.preventDefault(); doInspect(); });
  $("#devscan").onclick = async () => {
    const path = $("#devpath").value.trim(); if (!path) return;
    const rv = $("#devreport"); rv.hidden = false;
    rv.innerHTML = `<div class="loading">${ico("refresh")}<span>Scanning (observation-only)…</span></div>`;
    thinking(true, "Reading your repo…");
    try { renderAdoption(rv, await post("/dev/scan", { path })); react("discovering", "Scan complete — here's what I found."); }
    catch (e) { rv.innerHTML = `<div class="notice notice--error">${ico("alert")}<span>${esc(e.message)}</span></div>`; react("error"); }
    finally { busy = Math.max(0, busy - 1); }
  };
  $("#devdocs").onclick = async () => {
    const path = $("#devpath").value.trim(); if (!path) return;
    try {
      const r = await post("/dev/docs", { path });
      toast({ title: "Docs generated", body: [...r.docs, ...r.diagrams].join(", "), tone: "ok", duration: 9000 });
      react("success");
    } catch (e) { toast({ title: "Docs failed", body: e.message, tone: "error" }); }
  };
  if (devRepoPath) doInspect();
}

function renderAdoption(el, r) {
  const pill = (s) => badge({ observed: "ok", inferred: "warning", contradictory: "critical" }[s] || "info", s);
  const inv = r.inventory || {};
  const counts = [["Frameworks", inv.frameworks], ["Languages", inv.languages], ["API routes", inv.api_routes], ["Models", inv.models_schemas],
    ["Tests", inv.tests], ["Migrations", inv.migrations], ["Docs", inv.existing_docs], ["Build/deploy", inv.build_deploy]];
  el.innerHTML = `<header class="bds-card__header"><h2 class="bds-card__title">${ico("eye", 18)}Adoption report</h2><div class="bds-card__actions"><span class="bds-muted small">engine: ${esc(r.engine)} · no app files modified</span></div></header>
    <div class="bds-stats" style="--cols:4">${counts.map(([k, v]) => `<div class="bds-stat"><span class="bds-stat__label">${k}</span><span class="bds-stat__value stat-sm">${(v || []).length ? (["Frameworks", "Languages"].includes(k) ? esc((v || []).join(", ")) : (v || []).length) : "–"}</span></div>`).join("")}</div>
    <h3 class="sub-h">Proposed features <span class="bds-muted small">(inferred — not approved)</span></h3>
    ${(r.proposed_features || []).map((f) => `<div class="kv-row">${pill(f.status)} <strong>${esc(f.name)}</strong> <span class="bds-muted">— ${esc(f.description)}</span></div>`).join("") || "<div class='bds-muted'>none</div>"}
    <h3 class="sub-h">Statements</h3>
    ${(r.statements || []).map((s) => `<div class="kv-row">${pill(s.status)} <span class="bds-muted small">${esc(s.confidence)}</span> ${esc(s.text)}${s.sources?.length ? ` <span class="bds-muted small mono">(${esc(s.sources[0].file)})</span>` : ""}</div>`).join("")}
    <p class="bds-muted small" style="margin-top:10px">Approvals turn inferred items into contracts — coming in the next phase. Inferred items never become product truth automatically.</p>`;
}

async function renderTokens(sec) {
  sec.innerHTML = `<section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("gauge", 18)}TokenJam</h2></header><div id="tj"><div class="loading">${ico("refresh")}<span>Loading…</span></div></div></section>`;
  const data = await api("/dev/tokens");
  const el = $("#tj");
  if (!data.available) { el.innerHTML = empty(`TokenJam not installed. ${data.note || ""}`, "gauge"); return; }
  if (!data.findings?.length) { el.innerHTML = empty("No token findings available.", "gauge"); return; }
  el.innerHTML = `<div class="health-metrics tokens">${data.findings.map((f) => `<div class="bds-metric" data-accent="violet">${ico("cpu")}<span class="bds-metric__label">${esc(f.service || "service")} <span class="bds-muted small">${esc(f.model || "")}</span></span><div class="bds-progress" style="--value:${Math.min(100, Math.round(f.estimated_usage_percent || 0))}"></div><span class="bds-metric__value">${Math.round(f.estimated_usage_percent || 0)}%</span></div>${f.note ? `<div class="bds-muted small token-note">${esc(f.note)}</div>` : ""}`).join("")}</div>`;
}

/* =====================================================================
   SETTINGS
   ===================================================================== */
async function renderSettings(sec) {
  const [cfg, pers, vs] = await Promise.all([api("/config"), api("/personality"), api("/voice").catch(() => null)]);
  const seg = (id, label, opts, cur) => `<div class="bds-seg bds-seg--lg" role="radiogroup" aria-label="${label}" id="${id}">${opts.map(([v, l]) => `<button type="button" role="radio" value="${v}" aria-checked="${v === cur}" tabindex="${v === cur ? 0 : -1}">${l}</button>`).join("")}</div>`;
  const seasonNow = BusterDS.seasons.current;
  const seasonVal = ["calendar", "server", "default", "disabled", "server-lock"].includes(seasonNow.source) ? "auto" : seasonNow.variant || seasonNow.season;
  sec.innerHTML = `
    <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("sparkle", 18)}Appearance</h2></header>
      <div class="settings-grid">
        <div class="bds-field"><span class="bds-label">Mode</span>${seg("set-mode", "Mode", [["companion", "Companion"], ["operations", "Operations"]], getMode())}<span class="bds-help">Companion is playful; Operations is calm and dense. Same features.</span></div>
        <div class="bds-field"><span class="bds-label">Motion</span>${seg("set-motion", "Motion", [["auto", "Auto"], ["full", "Full"], ["low", "Low"], ["off", "Off"]], Motion.override || "auto")}<span class="bds-help">Auto follows Reduce Motion, battery and frame rate. Now: <b id="motion-now">${esc(Motion.level)}</b>.</span></div>
        <div class="bds-field"><span class="bds-label">Season</span>${seg("set-season", "Season", [["auto", "Auto"], ["none", "None"], ["halloween", "Halloween"], ["thanksgiving", "Thanksgiving"], ["winter", "Winter"], ["newyear", "New Year"]], seasonVal)}<span class="bds-help">${cfg.ui?.season && cfg.ui.season !== "auto" ? `Locked to <b>${esc(cfg.ui.season)}</b> by <code class="bds-code-inline">[ui] season</code> in config.toml.` : `Calendar windows come from <code class="bds-code-inline">[ui] season_windows</code> (or the defaults).`}</span></div>
      </div></section>
    <div class="bds-grid" style="--cols:2">
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("user", 18)}Personality</h2></header>
        <div class="bds-field"><label class="bds-label" for="prof">Profile</label><select class="bds-select" id="prof">${Object.keys(pers.profiles).map((p) => `<option value="${p}" ${p === pers.profile ? "selected" : ""}>${esc(humanize(p))}</option>`).join("")}</select><span class="bds-help">Changes how I talk, not what I'm allowed to do.</span></div>
        <div class="bds-card__footer"><span class="bds-spacer"></span><button class="bds-btn bds-btn--primary bds-btn--sm" id="savep">${ico("check", 14)}Save</button></div></section>
      <section class="bds-card"><header class="bds-card__header"><h2 class="bds-card__title">${ico("mic", 18)}Voice</h2><div class="bds-card__actions">${vs ? badge(vs.enabled ? "ok" : "info", vs.enabled ? "enabled" : "disabled") : ""}</div></header>
        ${vs ? `<dl class="kv"><dt>Provider</dt><dd>${esc(vs.provider)} ${vs.available ? "" : '<span class="bds-muted small">(unavailable)</span>'}</dd><dt>Voice</dt><dd>${esc(vs.voice)}</dd><dt>Announces</dt><dd>${esc((vs.announce_events || []).join(", "))}</dd></dl>` : empty("Voice status unavailable.", "mic")}
        <div class="bds-card__footer"><span class="bds-muted small">Browser voice input: ${voice.supported ? "available" : "not supported here"}</span><span class="bds-spacer"></span><a class="bds-btn bds-btn--ghost bds-btn--sm" href="/voice">${ico("external", 14)}Voice mode</a></div></section>
    </div>
    <section class="bds-card"><details><summary class="bds-card__title summary">${ico("code", 18)}Configuration <span class="bds-muted small">(read-only · config.toml)</span></summary>
      <pre class="bds-code cfg">${esc(JSON.stringify(cfg, null, 2))}</pre></details></section>`;
  $("#set-mode").addEventListener("bds-change", (e) => setMode(e.detail.value));
  $("#set-motion").addEventListener("bds-change", (e) => { Motion.set(e.detail.value); setTimeout(() => { const m = $("#motion-now"); if (m) m.textContent = Motion.level; }, 50); });
  $("#set-season").addEventListener("bds-change", (e) => BusterDS.seasons.set(e.detail.value));
  $("#savep").onclick = async () => {
    await post("/personality", { profile: $("#prof").value });
    react("success", "Personality updated!", 2500);
    toast({ title: "Saved", body: `Personality: ${humanize($("#prof").value)}`, tone: "ok" });
  };
}

const SECTIONS = {
  overview: renderOverview, chat: renderChat, system: renderSystem, alerts: renderAlerts, network: renderNetwork,
  agents: renderAgents, actions: renderActions, nodes: renderNodes, tools: renderTools, research: renderResearch,
  reports: renderReports, memory: renderMemory, prompts: renderPrompts, dev: renderDev, tokens: renderTokens, settings: renderSettings,
};

/* =====================================================================
   Boot
   ===================================================================== */
(async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get("mode")) setMode(q.get("mode"), { persist: false }); // e.g. ?mode=operations (review / screenshots)
  try {
    const recent = await api("/events/recent?limit=60");
    (recent.events || []).forEach((d) => ingest(d, false));
    activity.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  } catch (_) { /* ignore */ }
  const shell = refreshShell().catch(() => {});
  if (UI.active === "overview") await shell; // the overview hero reads status/alerts
  go(UI.active, { push: false, params: Object.fromEntries(new URLSearchParams(location.search)) });
  startEvents();
  setInterval(() => { if (!document.hidden) refreshShell().catch(() => {}); }, 30000);
})();
