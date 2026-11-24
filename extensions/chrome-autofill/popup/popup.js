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
