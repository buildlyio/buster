import { getSettings, setSettings } from "../shared/settings.js";
import { pingAssistant } from "../shared/api.js";

const $ = (id) => document.getElementById(id);

async function load() {
  const s = await getSettings();
  $("assistantUrl").value = s.assistantUrl;
  $("assistantToken").value = s.assistantToken;
  $("cloudFallbackEnabled").checked = s.cloudFallbackEnabled;
  $("cloudProvider").value = s.cloudProvider;
  $("cloudModel").value = s.cloudModel;
  $("cloudApiKey").value = s.cloudApiKey;
  toggleCloudFields();
}

function toggleCloudFields() {
  $("cloud-fields").classList.toggle("enabled", $("cloudFallbackEnabled").checked);
}

$("cloudFallbackEnabled").addEventListener("change", toggleCloudFields);

$("save").addEventListener("click", async () => {
  await setSettings({
    assistantUrl: $("assistantUrl").value.trim(),
    assistantToken: $("assistantToken").value.trim(),
    cloudFallbackEnabled: $("cloudFallbackEnabled").checked,
    cloudProvider: $("cloudProvider").value,
    cloudModel: $("cloudModel").value.trim(),
    cloudApiKey: $("cloudApiKey").value.trim(),
  });
  const status = $("saveStatus");
  status.textContent = "Saved.";
  status.className = "status ok";
  setTimeout(() => { status.textContent = ""; }, 2000);
});

$("test").addEventListener("click", async () => {
  await setSettings({
    assistantUrl: $("assistantUrl").value.trim(),
    assistantToken: $("assistantToken").value.trim(),
  });
  const status = $("pingStatus");
  status.textContent = "Checking…";
  status.className = "status";
  const result = await pingAssistant();
  if (result.ok) {
    status.textContent = `Connected: ${result.detail.name || "Assistant"} (model ${result.detail.model_ready ? "ready" : "not ready"})`;
    status.className = "status ok";
  } else {
    status.textContent = `Couldn't connect: ${typeof result.detail === "string" ? result.detail : JSON.stringify(result.detail)}`;
    status.className = "status bad";
  }
});

load();
