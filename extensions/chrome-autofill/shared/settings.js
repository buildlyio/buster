// Settings shared by background, options and popup. All local to chrome.storage —
// nothing here is sent anywhere except to the user's own Assistant.

export const DEFAULTS = {
  assistantUrl: "http://127.0.0.1:8787",
  assistantToken: "",
  cloudFallbackEnabled: false,
  cloudProvider: "anthropic", // "anthropic" | "openai"
  cloudApiKey: "",
  cloudModel: "claude-sonnet-5-5",
};

export async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(partial) {
  await chrome.storage.local.set(partial);
}

export async function isConfigured() {
  const s = await getSettings();
  return Boolean(s.assistantUrl && s.assistantToken);
}
