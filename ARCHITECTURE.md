# Architecture & Design Decisions

## Overview

FormSage is a privacy-first Chrome extension for automating job application form filling. It uses constrained AI agents with enforced capability tiers and a plugin task system that allows the extension to scale beyond form-filling without architectural changes.

---

## Key Design Decisions

### 1. Why Constrained Agent Tiers (Not a Simple Script)

**Problem:** Unrestricted DOM manipulation is dangerous — auto-submitting forms or navigating pages could cause real damage during a job application.

**Decision:** A 4-tier capability system where every action has an explicit permission level. Tier 0–1 (observe/suggest) run autonomously, Tier 2 (fill fields) requires user confirmation, and Tier 3 (submit/navigate) is permanently blocked at the architecture level.

**Alternative considered:** A simple content script that fills fields directly. Rejected because it doesn't scale to multiple task types, has no safety boundaries, and makes it impossible to audit what actions were taken.

**Benefit:** Every action is auditable. Adding a new action means assigning it a tier — the enforcement is automatic. An interviewer can look at `capabilities.js` and immediately understand the security boundary without reading anything else.

### 2. Why YAML for Profile Storage (Not JSON or a Form UI)

**Problem:** User profiles have nested, variable-length data — multiple jobs, multiple degrees, lists of skills with different categories.

**Decision:** YAML stored locally with a built-in editor in the options page. A custom parser handles basic YAML structures without external dependencies.

**Alternative considered:**
- **JSON** — structurally equivalent but harder for humans to read and edit. Users shouldn't need to worry about trailing commas and bracket matching.
- **Traditional form UI** — rigid, can't handle arbitrary custom fields, and would require building a dynamic form builder for the options page.

**Benefit:** Power users can edit profiles directly in the YAML editor. The format is human-readable, custom fields are trivial to add, and the built-in parser means zero bundle size from YAML libraries.

### 3. Why Batch AI Calls (Not Per-Field)

**Problem:** Job applications commonly have 15–20 fields. Per-field API calls hit rate limits instantly on free-tier LLMs (Groq allows ~30 req/min on free tier).

**Decision:** All unmatched fields are sent in a single batch API call. The LLM returns a JSON object with answers keyed by field, which gets parsed and mapped back to individual fields.

**Alternative considered:** Per-field calls with a queue and retry logic. Rejected because:
- 15 round trips vs. 1 means 15× the latency
- Rate limit handling adds complexity with no user benefit
- Queue state is fragile in a Manifest V3 service worker that can be killed at any time

**Benefit:** One API call regardless of field count. A keyword-context pipeline (`extractKeywords` → `buildProfileSections` → `findRelevantContext`) gives the AI targeted profile sections per question, so it doesn't need the entire profile in context for every field.

### 4. Why a Plugin Task Architecture (Not Hardcoded Logic)

**Problem:** The extension started as form-filling only, but workplace automation involves many distinct tasks — tracking applications, managing contacts, generating cover letters.

**Decision:** `BaseTask` abstract class with a standard lifecycle (`initialize` → `run` → `cleanup`) and a singleton `TaskRegistry` that manages registration, lookup, and error-handled execution.

**Alternative considered:** Adding more message handlers directly to the service worker. With 2 tasks this is fine, but with 10 tasks the service worker becomes an unmaintainable switch statement. Each task would also lack a consistent error handling pattern.

**Benefit:** Adding a new automation is one file (extend `BaseTask`) + one line of registration. Existing tasks are completely unaffected. Tasks have consistent status tracking, error handling, and lifecycle management.

### 5. Why Client-Side AI (Not a Backend)

**Problem:** AI suggestions need access to the user's full profile — work history, skills, education — to generate contextual answers.

**Decision:** Direct API calls from the service worker to Groq/OpenRouter. The user provides their own API key, which is stored locally and never touches a server we control.

**Alternative considered:** A FormSage backend that proxies AI calls. Rejected because:
- Contradicts the privacy-first principle (profile data would transit through our server)
- Adds infrastructure cost and operational burden
- Creates a single point of failure

**Benefit:** Zero server infrastructure. The user controls their own API key and can revoke it at any time. No data leaves the browser except the API call itself.

### 6. Why Chrome Extension (Not a Desktop App or Web App)

**Problem:** The core requirement is interacting with form fields on arbitrary third-party websites where job applications live.

**Decision:** Chrome Extension with Manifest V3 — content scripts for DOM access, a service worker for background processing, and the extension popup for UI.

**Alternative considered:**
- **Electron desktop app** — too heavy for the use case, and embedding a browser to interact with job sites adds complexity without benefit.
- **Bookmarklet** — can't persist state, can't run background tasks, no storage API, and gets cleared on navigation.

**Benefit:** Direct DOM access on any website, persistent local storage via `chrome.storage.local`, a background service worker for API calls, and the user is already in their browser where they're applying.

---

## Security Architecture

| Layer | Protection |
|-------|-----------|
| API Keys | Isolated in service worker, never sent to content scripts |
| Content Scripts | No access to API keys or raw profile YAML |
| AI Calls | Proxied through service worker to avoid CORS and key exposure |
| Output Sanitization | OWASP-compliant `escapeHtml` on all user-facing content |
| CSP | `script-src 'self'; object-src 'none'` — no inline scripts, no plugins |
| Import/Export | Size limits (500KB), type validation, key whitelisting |
| Agent Actions | Tier 3 (submit/navigate) permanently blocked regardless of context |

---

## Scaling Path

The task plugin system is designed so the extension can grow from 2 tasks to 20+ without architectural changes:

- **Each task is independent** — different deployments could enable different task sets
- **Profile import/export** provides the foundation for team features (shared templates, admin-managed profiles)
- **The registry pattern** means tasks can be loaded conditionally based on user preferences or subscription tier
- **Natural next steps:** cover letter generation, interview prep extraction, salary data tracking — each is a single file extending `BaseTask`
