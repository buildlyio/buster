// MV3 service worker: the only place that talks to the Assistant/cloud APIs. The content
// script sends a message per field; this relays to shared/api.js and sends the result back.

import {
  draftField, cloudResearch, startOpportunitySearch, getOpportunitySearch,
  listOpportunities, setOpportunityStatus, pingAssistant,
} from "../shared/api.js";

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "DRAFT_FIELD") {
    draftField(msg.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true; // keep the message channel open for the async response
  }
  if (msg?.type === "CLOUD_RESEARCH") {
    cloudResearch(msg.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "START_OPPORTUNITY_SEARCH") {
    startOpportunitySearch(msg.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "GET_OPPORTUNITY_SEARCH") {
    getOpportunitySearch(msg.payload.searchId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "LIST_OPPORTUNITIES") {
    listOpportunities(msg.payload?.status)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "SET_OPPORTUNITY_STATUS") {
    setOpportunityStatus(msg.payload.id, msg.payload.status)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "PING_ASSISTANT") {
    pingAssistant()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  return false;
});
