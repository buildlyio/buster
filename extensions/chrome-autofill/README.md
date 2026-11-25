# Buster: Grant & Application Autofill (Chrome extension)

Drafts and fills in grant, job, advisory and fellowship application form fields using
your own local [Assistant](../../../assistant) (built on [Buster](../..)) — grounded in
what it already knows about you, Buildly, NullRecords and Open Build, and rewritten to
sound like you rather than an AI. It also notices when a page looks like an application
and offers to help, and can search for grants/jobs/fellowships/advisory openings that
fit your profile.

## How it works

```
content script (finds fields) → background worker → Assistant /api/fields/draft
                                                         │
                                            pass 1: draft (facts, via chat.ask)
                                            pass 2: voice rewrite (voice-samples topic)
                                                         │
                                            Buster's local-first → LAN → remote router
```

Everything runs through your Assistant by default — local-first, same as any other
chat turn. A per-field **"Research with cloud"** button is the only way cloud tokens
(your own Claude/OpenAI API key) get used, and only for that one field; nothing is ever
sent to a cloud provider automatically.

Every draft is shown in a review card for you to edit before it's inserted into the
page — nothing is typed into a form or submitted without you clicking Insert.

## Setup

1. **Assistant must be running** (`assistant serve`, default `http://127.0.0.1:8787`).
2. Generate the extension's token:
   ```sh
   assistant fields token
   ```
3. (Recommended) Seed your writing voice so answers don't sound AI-generated:
   ```sh
   assistant fields voice-sample
   ```
   Paste a few paragraphs of your own past writing (a cover letter, a grant answer, a
   bio) into the file it opens.
4. Load the extension: `chrome://extensions` → enable **Developer mode** → **Load
   unpacked** → select this folder.
5. Click the extension icon → **Settings** → paste the Assistant URL (default is
   already filled in) and the token from step 2 → **Test connection**.
6. (Optional) Enable cloud fallback and paste your own Claude/OpenAI API key, for
   fields that need research or reasoning beyond your local model.

## Using it

Open any application form. A small blue **B** button appears next to text fields and
textareas. Click it — Buster drafts an answer using your profile/project context, then
rewrites it in your voice if you've added voice samples. Review the draft, edit it if
needed, and click **Insert**.

### "This looks like an application"

When a page has several fillable fields and text like "grant application", "cover
letter", "fellowship application" or "advisory board", Buster shows a small banner
offering to help — click **Fill it in** to jump straight to the first field, or dismiss
it for that page.

### Finding opportunities

Click the extension icon → **Opportunities** tab → **Search for opportunities**
(optionally narrow it with a query like "open source sustainability grants"). Buster
sends your Assistant profile to your cloud provider (requires cloud fallback, see
below) with web search enabled, and saves real, current leads to your Assistant — each
with a link and a one-line reason it fits — always AI-suggested, so verify the details
on the actual posting before applying.

The search keeps running even if you close the popup (results are saved to Assistant,
not held in the popup), so reopen the **Opportunities** tab any time to check on it.
Each new suggestion gets **Accept — start working on it** or **Pass**; use the
**New / Accepted / Passed / All** filters to review your decisions later.

## Privacy

- The extension only talks to the Assistant URL you configure (default
  `127.0.0.1:8787`, loopback-only) and, if you enable it, directly to
  `api.anthropic.com` / `api.openai.com` with your own key.
- Your Assistant/cloud settings and API key are stored in `chrome.storage.local` —
  this browser only, never synced or sent anywhere else.
- Fields that look like passwords, card numbers, SSNs or bank routing/account numbers
  are skipped entirely; the extension never offers to draft those.
- The Assistant requires the token for every `/api/fields/*` request (unlike its web
  UI/CLI, which are trusted automatically from this machine) — only you can draft or
  pull your profile through the extension, not just anything that can reach port 8787.
- Opportunity search sends your profile text (from Assistant) directly to your chosen
  cloud provider, from your browser, using your own API key — only when you click
  **Search for opportunities**, never automatically.
