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

function renderOpportunities(items) {
  oppList.innerHTML = "";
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
    const why = document.createElement("div");
    why.className = "why";
    why.textContent = item.why || "";
    card.appendChild(title);
    card.appendChild(why);
    oppList.appendChild(card);
  }
}

document.getElementById("oppSearch").addEventListener("click", async () => {
  const query = document.getElementById("oppQuery").value.trim();
  oppStatus.textContent = "Searching…";
  oppList.innerHTML = "";
  const resp = await chrome.runtime.sendMessage({ type: "FIND_OPPORTUNITIES", payload: { query } });
  if (!resp.ok) {
    oppStatus.textContent = `Couldn't search: ${resp.error}`;
    return;
  }
  const items = resp.result.items || [];
  oppStatus.textContent = items.length
    ? `${items.length} suggestion${items.length === 1 ? "" : "s"} — verify each before applying`
    : "No suggestions found. Try narrowing or widening the query.";
  renderOpportunities(items);
});
