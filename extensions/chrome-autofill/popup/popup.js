const statusEl = document.getElementById("status");

document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.sendMessage({ type: "PING_ASSISTANT" }, (resp) => {
  if (resp?.ok && resp.result.ok) {
    statusEl.textContent = `Connected to ${resp.result.detail.name || "Assistant"}`;
    statusEl.className = "status ok";
  } else {
    statusEl.textContent = "Not connected — check Settings";
    statusEl.className = "status bad";
  }
});

// -- tabs ---------------------------------------------------------------------------------

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll(".tab")) t.classList.remove("active");
    for (const p of document.querySelectorAll(".pane")) p.classList.remove("active");
    tab.classList.add("active");
    document.getElementById(`pane-${tab.dataset.pane}`).classList.add("active");
  });
}

// -- opportunity search ---------------------------------------------------------------------

const oppStatus = document.getElementById("oppStatus");
const oppList = document.getElementById("oppList");
let oppFilter = "new";
let pollTimer = null;

function renderOpportunities(items) {
  oppList.innerHTML = "";
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "Nothing here yet.";
    oppList.appendChild(empty);
    return;
  }
  for (const item of items) {
    const card = document.createElement("div");
    card.className = "opp-card";

    const title = document.createElement("div");
    title.className = "title";
    if (item.url) {
      const a = document.createElement("a");
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = item.title || item.url;
      title.appendChild(a);
    } else {
      title.textContent = item.title || "Untitled";
    }
    card.appendChild(title);

    const why = document.createElement("div");
    why.className = "why";
    why.textContent = item.why || "";
    card.appendChild(why);

    if (item.status === "new") {
      const actions = document.createElement("div");
      actions.className = "opp-actions";
      const accept = document.createElement("button");
      accept.className = "opp-accept";
      accept.textContent = "Accept — start working on it";
      accept.addEventListener("click", () => decide(item.id, "accepted"));
      const pass = document.createElement("button");
      pass.className = "opp-pass";
      pass.textContent = "Pass";
      pass.addEventListener("click", () => decide(item.id, "passed"));
      actions.appendChild(accept);
      actions.appendChild(pass);
      card.appendChild(actions);
    } else {
      const badge = document.createElement("span");
      badge.className = `opp-badge ${item.status}`;
      badge.textContent = item.status === "accepted" ? "Accepted" : "Passed";
      card.appendChild(badge);
    }

    oppList.appendChild(card);
  }
}

async function decide(id, status) {
  const resp = await chrome.runtime.sendMessage({
    type: "SET_OPPORTUNITY_STATUS", payload: { id, status },
  });
  if (!resp.ok) {
    oppStatus.textContent = `Couldn't update: ${resp.error}`;
    return;
  }
  await loadOpportunities();
}

async function loadOpportunities() {
  const resp = await chrome.runtime.sendMessage({
    type: "LIST_OPPORTUNITIES", payload: { status: oppFilter },
  });
  if (!resp.ok) {
    oppStatus.textContent = `Couldn't load: ${resp.error}`;
    return;
  }
  const { items, counts } = resp.result;
  renderOpportunities(items);
  return counts;
}

for (const btn of document.querySelectorAll(".opp-filters button")) {
  btn.addEventListener("click", () => {
    for (const b of document.querySelectorAll(".opp-filters button")) b.classList.remove("active");
    btn.classList.add("active");
    oppFilter = btn.dataset.status;
    loadOpportunities();
  });
}

async function pollSearch(searchId) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    const resp = await chrome.runtime.sendMessage({
      type: "GET_OPPORTUNITY_SEARCH", payload: { searchId },
    });
    if (!resp.ok) return;
    const st = resp.result;
    if (st.status === "running") {
      oppStatus.textContent = "Searching… (safe to close this popup, results are saved)";
      return;
    }
    clearInterval(pollTimer);
    pollTimer = null;
    oppStatus.textContent = st.error
      ? `Search failed: ${st.error}`
      : st.found
        ? `Found ${st.found} new suggestion${st.found === 1 ? "" : "s"} — verify each before applying`
        : "No new suggestions found. Try narrowing or widening the query.";
    loadOpportunities();
  }, 2500);
}

document.getElementById("oppSearch").addEventListener("click", async () => {
  const query = document.getElementById("oppQuery").value.trim();
  oppStatus.textContent = "Starting search…";
  const resp = await chrome.runtime.sendMessage({
    type: "START_OPPORTUNITY_SEARCH", payload: { query },
  });
  if (!resp.ok) {
    oppStatus.textContent = `Couldn't search: ${resp.error}`;
    return;
  }
  oppStatus.textContent = "Searching… (safe to close this popup, results are saved)";
  pollSearch(resp.result.search_id);
});

loadOpportunities().then((counts) => {
  if (counts && !oppStatus.textContent) {
    oppStatus.textContent = counts.new
      ? `${counts.new} new suggestion${counts.new === 1 ? "" : "s"} to review`
      : "";
  }
});
