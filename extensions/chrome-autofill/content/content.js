// Detects fillable fields on grant/job/advisory/fellowship application pages, shows a small
// button next to each one, and on click asks the background worker to draft an answer (via
// the user's local Assistant). The user always reviews/edits before it's inserted — nothing
// is typed into the page or submitted without that review.

const FIELD_SELECTOR = [
  'input[type="text"]:not([type="hidden"])',
  'input[type="email"]',
  'input[type="url"]',
  'input:not([type])',
  "textarea",
].join(",");

const SKIP_NAME_PATTERN = /password|ssn|social.?security|credit.?card|card.?number|cvv|cvc|routing|account.?number/i;

const seen = new WeakSet();
let activeCard = null;

// -- "this looks like an application" page banner ------------------------------------------

const APPLICATION_KEYWORDS =
  /\b(grant application|job application|apply now|submit your application|cover letter|resum[eé]|curriculum vitae|fellowship application|advisory board|board of advisors|letter of interest|statement of interest|proposal narrative|funding request|applicant|nomination form)\b/i;

let bannerShown = false;
let bannerDismissedForPage = false;

function countFillableFields(root = document) {
  return root.querySelectorAll(FIELD_SELECTOR).length;
}

function looksLikeApplication() {
  if (countFillableFields() < 3) return false;
  const sample = document.body.innerText.slice(0, 6000);
  return APPLICATION_KEYWORDS.test(sample) || APPLICATION_KEYWORDS.test(document.title);
}

function showApplicationBanner() {
  if (bannerShown || bannerDismissedForPage) return;
  bannerShown = true;
  const banner = document.createElement("div");
  banner.className = "buster-page-banner";
  banner.innerHTML = `
    <img src="${chrome.runtime.getURL("icons/icon48.png")}" alt="" />
    <span>This looks like an application. Buster can help draft the fields.</span>
    <button class="buster-banner-start" type="button">Fill it in</button>
    <button class="buster-banner-dismiss" type="button" aria-label="Dismiss">&times;</button>
  `;
  document.body.appendChild(banner);
  banner.querySelector(".buster-banner-dismiss").addEventListener("click", () => {
    banner.remove();
    bannerDismissedForPage = true;
  });
  banner.querySelector(".buster-banner-start").addEventListener("click", () => {
    banner.remove();
    document.querySelectorAll(".buster-fill-btn")[0]?.scrollIntoView({ block: "center" });
    scan(document);
  });
}

function maybeShowBanner() {
  if (looksLikeApplication()) showApplicationBanner();
}

function visible(el) {
  const r = el.getBoundingClientRect();
  return r.width > 20 && r.height > 10 && getComputedStyle(el).visibility !== "hidden";
}

function looksSensitive(el) {
  const probe = `${el.name || ""} ${el.id || ""} ${el.autocomplete || ""}`;
  return SKIP_NAME_PATTERN.test(probe);
}

function fieldLabel(el) {
  if (el.labels && el.labels.length) {
    return Array.from(el.labels).map((l) => l.innerText.trim()).join(" ").trim();
  }
  const aria = el.getAttribute("aria-label");
  if (aria) return aria.trim();
  const describedBy = el.getAttribute("aria-describedby");
  if (describedBy) {
    const d = document.getElementById(describedBy);
    if (d) return d.innerText.trim();
  }
  if (el.placeholder) return el.placeholder.trim();
  // Walk up a couple of ancestors for the nearest preceding text — common on form builders
  // (Google Forms, Submittable, Grants.gov style pages) that don't use <label for>.
  let node = el;
  for (let i = 0; i < 4 && node; i++) {
    node = node.parentElement;
    if (!node) break;
    const text = node.innerText?.trim();
    if (text && text.length < 200 && text.length > 2) return text.split("\n")[0];
  }
  return el.name || el.id || "this field";
}

function surroundingContext(el) {
  let node = el;
  for (let i = 0; i < 5 && node; i++) {
    node = node.parentElement;
  }
  const text = (node || el.parentElement)?.innerText || "";
  return text.slice(0, 1500);
}

function placeButton(btn, el) {
  const r = el.getBoundingClientRect();
  btn.style.top = `${window.scrollY + r.top + 2}px`;
  btn.style.left = `${window.scrollX + r.right + 6}px`;
}

function closeCard() {
  if (activeCard) {
    activeCard.remove();
    activeCard = null;
  }
}

function showReviewCard(el, btn, draftText, meta) {
  closeCard();
  const card = document.createElement("div");
  card.className = "buster-review-card";
  const metaLine = meta.voiceApplied
    ? "Drafted and rewritten in your voice"
    : "Drafted (no voice samples yet — run `assistant fields voice-sample`)";
  card.innerHTML = `
    <div class="buster-meta">${metaLine}</div>
    <textarea></textarea>
    <div class="buster-actions">
      <button class="buster-research" type="button">Research with cloud</button>
      <button class="buster-cancel" type="button">Cancel</button>
      <button class="buster-insert" type="button">Insert</button>
    </div>
  `;
  const textarea = card.querySelector("textarea");
  textarea.value = draftText;
  const r = el.getBoundingClientRect();
  card.style.top = `${window.scrollY + r.bottom + 6}px`;
  card.style.left = `${window.scrollX + r.left}px`;
  document.body.appendChild(card);
  activeCard = card;
  textarea.focus();

  card.querySelector(".buster-cancel").addEventListener("click", closeCard);
  card.querySelector(".buster-insert").addEventListener("click", () => {
    insertValue(el, textarea.value);
    closeCard();
  });
  card.querySelector(".buster-research").addEventListener("click", async () => {
    card.querySelector(".buster-meta").textContent = "Researching with cloud…";
    const resp = await chrome.runtime.sendMessage({
      type: "CLOUD_RESEARCH",
      payload: { label: meta.label, context: meta.context },
    });
    if (resp.ok) {
      textarea.value = resp.result.reply;
      card.querySelector(".buster-meta").textContent = "Researched with cloud (review before inserting)";
    } else {
      card.querySelector(".buster-meta").textContent = `Cloud research failed: ${resp.error}`;
    }
  });
}

function insertValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(el.__proto__, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

async function onButtonClick(el, btn) {
  btn.dataset.state = "loading";
  btn.textContent = "⋯";
  const label = fieldLabel(el);
  const context = surroundingContext(el);
  const resp = await chrome.runtime.sendMessage({
    type: "DRAFT_FIELD",
    payload: { label, context },
  });
  btn.dataset.state = "idle";
  btn.textContent = "B";
  if (!resp.ok) {
    btn.dataset.state = "error";
    btn.title = resp.error;
    return;
  }
  showReviewCard(el, btn, resp.result.reply, {
    label,
    context,
    voiceApplied: resp.result.voice_applied,
  });
}

function attachButton(el) {
  if (seen.has(el) || !visible(el) || looksSensitive(el)) return;
  seen.add(el);
  const btn = document.createElement("button");
  btn.className = "buster-fill-btn";
  btn.type = "button";
  btn.textContent = "B";
  btn.title = "Draft this field with Buster";
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onButtonClick(el, btn);
  });
  document.body.appendChild(btn);
  placeButton(btn, el);

  const reposition = () => placeButton(btn, el);
  window.addEventListener("scroll", reposition, { passive: true });
  window.addEventListener("resize", reposition, { passive: true });
}

function scan(root = document) {
  root.querySelectorAll(FIELD_SELECTOR).forEach(attachButton);
}

scan();
maybeShowBanner();
const observer = new MutationObserver((mutations) => {
  for (const m of mutations) {
    if (m.addedNodes.length) scan(document);
  }
  maybeShowBanner();
});
observer.observe(document.body, { childList: true, subtree: true });

document.addEventListener("click", (e) => {
  if (activeCard && !activeCard.contains(e.target) && !e.target.classList.contains("buster-fill-btn")) {
    closeCard();
  }
});
