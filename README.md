# FormSage

Privacy-first Chrome extension that autofills job application forms using constrained AI agents. Your data stays local — no accounts, no cloud sync, no tracking.

---

## What It Does

1. **You create a YAML profile** with your personal info, work history, education, and skills  
2. **You click "Analyze"** on any job application page  
3. **Agents scan the DOM**, identify form fields, and match them to your profile  
4. **You review the matches** and confirm before anything gets filled  
5. **Optional AI** (Groq / OpenRouter) handles ambiguous fields the rules can't match  

---

## Architecture

```
src/
├── agents/                 # Constrained agent system
│   ├── analyzer.js         # Tier 0 — DOM analysis, field detection, label extraction
│   ├── matcher.js          # Tier 1 — Profile-to-field matching, confidence scoring
│   └── capabilities.js     # Tier enforcement (0–3 capability gates)
│
├── ai/                     # Optional LLM integration
│   └── provider.js         # Groq + OpenRouter, batch mode, keyword-context pipeline
│
├── tasks/                  # Plugin task architecture
│   ├── base-task.js        # Abstract base class (lifecycle: init → run → cleanup)
│   ├── form-fill.js        # Form-fill task (wraps existing agent pipeline)
│   ├── job-tracker.js      # Job application tracker (scrapes metadata, persists locally)
│   └── task-registry.js    # Singleton registry for task management
│
├── background/
│   └── service-worker.js   # Message routing, AI proxying, task registration
│
├── content/
│   ├── content-script.js   # DOM interaction, autofill execution
│   └── content-script.bundle.js  # esbuild output (IIFE)
│
├── popup/                  # Extension popup UI
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
│
├── options/                # Settings page with YAML editor
│   ├── options.html
│   ├── options.css
│   └── options.js
│
├── profile/                # User profile handling
│   ├── schema.js           # Validation rules
│   ├── storage.js          # chrome.storage.local wrapper, YAML parser
│   └── template.yaml       # Starter profile template
│
└── utils/
    └── sanitizer.js        # OWASP-compliant XSS prevention
```

### Agent Capability Tiers

| Tier | Name | Autonomy | Examples |
|------|------|----------|----------|
| 0 | Observe | Fully autonomous | Scan DOM, identify fields, extract labels |
| 1 | Suggest | Fully autonomous | Match profile, rank suggestions, flag ambiguity |
| 2 | Execute | User-gated only | Fill field, clear field, highlight |
| 3 | Submit | **Always blocked** | Submit form, click buttons, navigate |

Form submission is explicitly disallowed at the architecture level — agents cannot submit forms or navigate pages regardless of context.

### Task Plugin System

Tasks extend `BaseTask` and register with the singleton `TaskRegistry`. Each task has a standard lifecycle:

```
initialize() → run(context) → onError(error) → cleanup()
```

The registry validates tasks on registration, manages lifecycle hooks, and provides centralized error handling via `runTask()`.

**Built-in tasks:**
- **`form-fill`** — Orchestrates the analyze → match → fill pipeline
- **`job-tracker`** — Extracts job title, company, and URL from the current page and saves it to local storage

---

## Setup

```bash
# Install build dependency
npm install

# Bundle the content script
npm run build

# For development (auto-rebuild on changes)
npm run dev
```

Then load the extension in Chrome:
1. Go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this project folder

### AI Setup (Optional)

AI is **disabled by default**. To enable:
1. Open the extension's Settings page
2. Toggle AI on and choose a provider (Groq or OpenRouter)
3. Paste your API key

All AI requests are stateless and ephemeral — no data is stored on external servers.

---

## Security Model

- **All data stored locally** via `chrome.storage.local` — no cloud, no accounts
- **API keys stored separately** and never sent to content scripts
- **AI calls proxied** through the service worker to avoid CORS and key exposure
- **OWASP-compliant sanitization** on all user-facing output (`escapeHtml`, `sanitizeUrl`)
- **Import/export validated** with size limits, type checks, and key whitelisting
- **Content Security Policy** enforced: `script-src 'self'; object-src 'none'`

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Extension | Chrome Manifest V3 |
| Build | esbuild (content script only) |
| AI Providers | Groq (Llama 3.3 70B), OpenRouter (Gemini 2.0 Flash) |
| Storage | chrome.storage.local |
| Profile Format | YAML (custom parser, zero dependencies) |

---

## License

MIT
