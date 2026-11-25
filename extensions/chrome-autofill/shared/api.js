// Talks to the user's own local Assistant (built on Buster) and, only when the user has
// explicitly opted in, to a cloud LLM for fields that need research/deep reasoning beyond
// what the local model can do. Both paths are explained in README.md.

import { getSettings } from "./settings.js";

export class AssistantError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** Draft (and voice-rewrite) one form field through the user's local Assistant. */
export async function draftField({ label, context, conversationId }) {
  const s = await getSettings();
  if (!s.assistantUrl || !s.assistantToken) {
    throw new AssistantError("Assistant isn't configured yet — open the extension's options.", 0);
  }
  const res = await fetch(`${s.assistantUrl.replace(/\/$/, "")}/api/fields/draft`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Assistant-Token": s.assistantToken,
    },
    body: JSON.stringify({
      label,
      context: context || "",
      conversation_id: conversationId || null,
      client: "extension",
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new AssistantError(
      `Assistant returned ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status,
    );
  }
  return res.json(); // { reply, draft_text, voice_applied, conversation_id, cloud, ... }
}

/**
 * Deep research / reasoning beyond the local model, using the user's own cloud API key.
 * Only called when the user explicitly enabled cloud fallback AND chose to use it for this
 * field (never automatic) — see content/content.js's "Research with cloud" action.
 */
export async function cloudResearch({ label, context, question }) {
  const s = await getSettings();
  if (!s.cloudFallbackEnabled || !s.cloudApiKey) {
    throw new AssistantError("Cloud fallback isn't enabled — turn it on in options first.", 0);
  }
  const prompt = `I'm filling out an application field labeled: ${JSON.stringify(label)}\n\n` +
    `Context from the page:\n${(context || "").slice(0, 4000)}\n\n` +
    (question ? `Specifically: ${question}\n\n` : "") +
    "Research/reason this out and draft a complete, specific, factual answer. Return only " +
    "the answer text, no preamble.";

  if (s.cloudProvider === "anthropic") {
    return callAnthropic(s, prompt);
  }
  return callOpenAI(s, prompt);
}

async function callAnthropic(s, prompt) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": s.cloudApiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: s.cloudModel || "claude-sonnet-5-5",
      max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    throw new AssistantError(`Claude API returned ${res.status}`, res.status);
  }
  const data = await res.json();
  const text = (data.content || []).map((b) => b.text || "").join("").trim();
  return { reply: text, voice_applied: false, cloud: { provider: "anthropic" } };
}

async function callOpenAI(s, prompt) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${s.cloudApiKey}`,
    },
    body: JSON.stringify({
      model: s.cloudModel || "gpt-5",
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    throw new AssistantError(`OpenAI API returned ${res.status}`, res.status);
  }
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content?.trim() || "";
  return { reply: text, voice_applied: false, cloud: { provider: "openai" } };
}

/** The owner's profile text from Assistant, used to ground the opportunity search. */
export async function fetchProfile() {
  const s = await getSettings();
  if (!s.assistantUrl || !s.assistantToken) {
    throw new AssistantError("Assistant isn't configured yet — open the extension's options.", 0);
  }
  const res = await fetch(`${s.assistantUrl.replace(/\/$/, "")}/api/fields/profile`, {
    headers: { "X-Assistant-Token": s.assistantToken },
  });
  if (!res.ok) {
    throw new AssistantError(`Assistant returned ${res.status}`, res.status);
  }
  const data = await res.json();
  return data.profile || "";
}

/**
 * Search for grants, jobs, advisory roles and fellowships that fit the user's profile.
 * Uses the user's own cloud API key (same opt-in as cloudResearch) since finding real,
 * current listings needs live web access the local model doesn't have. Anthropic's
 * server-side web search tool is used when available; OpenAI gets a best-effort prompt
 * from the model's own knowledge, clearly caveated either way as AI-suggested leads.
 */
export async function findOpportunities({ query }) {
  const s = await getSettings();
  if (!s.cloudFallbackEnabled || !s.cloudApiKey) {
    throw new AssistantError("Cloud fallback isn't enabled — turn it on in options first.", 0);
  }
  const profile = await fetchProfile();
  const ask = `Find current, real grant programs, job openings, advisory positions and ` +
    `fellowships that would be a good fit for this person/organization profile:\n\n` +
    `${(profile || "").slice(0, 3000)}\n\n` +
    (query ? `Specifically: ${query}\n\n` : "") +
    `For each one you find, give: a title, the direct URL to the actual posting (not a search ` +
    `results page), and one short sentence on why it fits this profile. Only include things ` +
    `you're reasonably confident are real and currently open — skip anything you're not sure ` +
    `exists. Return ONLY a JSON array like ` +
    `[{"title": "...", "url": "...", "why": "..."}], no other text.`;

  const text = s.cloudProvider === "anthropic"
    ? await callAnthropicWithSearch(s, ask)
    : await callOpenAIPlain(s, ask);
  return { items: parseOpportunityList(text) };
}

function parseOpportunityList(text) {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it) => it && typeof it === "object")
      .map((it) => ({
        title: String(it.title || "").slice(0, 200),
        url: String(it.url || "").slice(0, 2000),
        why: String(it.why || "").slice(0, 400),
      }))
      .filter((it) => it.title || it.url);
  } catch {
    return [];
  }
}

async function callAnthropicWithSearch(s, prompt) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": s.cloudApiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: s.cloudModel || "claude-sonnet-5-5",
      max_tokens: 2048,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }],
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    throw new AssistantError(`Claude API returned ${res.status}`, res.status);
  }
  const data = await res.json();
  return (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text || "")
    .join("")
    .trim();
}

async function callOpenAIPlain(s, prompt) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${s.cloudApiKey}`,
    },
    body: JSON.stringify({
      model: s.cloudModel || "gpt-5",
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    throw new AssistantError(`OpenAI API returned ${res.status}`, res.status);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim() || "";
}

/** Quick reachability check for the options page / popup status pill. */
export async function pingAssistant() {
  const s = await getSettings();
  if (!s.assistantUrl) return { ok: false, detail: "No Assistant URL set" };
  try {
    const res = await fetch(`${s.assistantUrl.replace(/\/$/, "")}/api/health`);
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, detail: data };
  } catch (err) {
    return { ok: false, detail: String(err) };
  }
}
