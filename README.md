<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="auto-cmt — Chrome extension (MV3) that opens Microsoft CMT conferences in parallel tabs, fills metadata, co-authors, and up to 3 documents silently, and drafts extra questions with NVIDIA NIM while keeping final submit manual">
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#what-it-fills">What It Fills</a> ·
  <a href="#paper-library--documents">Paper Library</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#privacy--permissions">Privacy &amp; Permissions</a> ·
  <a href="#good-to-know">Good to Know</a>
</p>

**auto-cmt** is a frontend-only Chrome extension (Manifest V3) that automates **Microsoft CMT** (`cmt3.research.microsoft.com`) paper submissions directly inside your browser. Starting from the CMT **Recent Conferences** page, it finds matching conferences, opens them simultaneously in separate tabs, attaches your **paper PDF + up to 2 supporting documents** without file-picker pop-ups, fills co-authors and AI-drafted questions, and reports live **`PASS` / `FAIL`** status—while **never clicking Submit**.

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="Four-step parallel workflow: 01 Import Paper PDF and up to 2 supporting docs in Options, 02 Open matching CMT conferences in parallel tabs and attach files silently, 03 Draft additional CMT questions with NVIDIA NIM and optional Tavily search, 04 Review live PASS/FAIL results and click Submit manually">
</p>

## Quick Start

Requires **Node.js 18+**, **Google Chrome** (or a Chromium-based browser), and an **NVIDIA API key** (`nvapi-...`) from [build.nvidia.com](https://build.nvidia.com).

### 1. Configure & build

Copy `.env.example` to `.env` if you want to customize how many conference rows are processed (defaults to `5`):

```env
MAX_CONFERENCES_TR=5
```

Then install dependencies and build the extension bundle into `apps/extension/dist`:

```bash
npm install
npm run build
```

### 2. Load in Chrome

1. Open `chrome://extensions/` and turn on **Developer mode**.
2. Click **Load unpacked**.
3. Select the `apps/extension/dist` folder.

### 3. Add your key & upload your paper (up to 3 docs)

1. Open the extension's **Options** page and go to **AI Setup**.
2. Paste your **NVIDIA API Key**, click **Save**, and *(optionally)* add a **Tavily API Key** from [tavily.com](https://tavily.com) for web search context.
3. Click **Test API Connection** to verify access.
4. Switch to **Paper Library**:
   - **Slot 1 — PAPER PDF (required):** upload only your main paper PDF (used for AI extraction of title, abstract, and authors).
   - **Slots 2 & 3 — Supporting Documents (optional):** attach similarity reports, AI score reports, or other related documents.
5. Review the extracted details and click **Save to Library & Set Active**.

### 4. Run batch automation

1. Open `https://cmt3.research.microsoft.com/Conference/Recent`.
2. Click the **auto-cmt** toolbar icon and press **`Execute`**.
3. The extension switches to **All Conferences**, filters for `india`, opens up to `MAX_CONFERENCES_TR` conference tabs **in parallel**, clicks **Create new submission**, and fills every form simultaneously.
4. Track each row's live **`PASS` / `FAIL`** badge in the popup (use **Stop** to halt pending steps or **Clear** to wipe the list).
5. Review each opened tab and submit manually.

> **Single-page mode:** Clicking **`Execute`** while already on a `*/Submission/Create*` page fills just that open form directly.

---

## What It Fills

| CMT Form Field | Mode | Behavior |
| --- | --- | --- |
| **Conference Discovery** | Deterministic | Clicks **All Conferences** (never *My Conferences*), writes `india` into the filter input without pressing Enter, and reads up to `MAX_CONFERENCES_TR` rows from `#conferenceListFormTable`. |
| **Title & Abstract** | Deterministic | Populates `#titleTextbox` and `#abstractTextbox` directly from your active paper. |
| **Co-authors** | Deterministic | Opens CMT's inline **Add author** form for each missing co-author (skips duplicate emails and matches Country/Region). |
| **Paper + Supporting Docs** | Deterministic | Silently drops up to 3 stored files directly onto CMT's `#fileDropBox` (or assigns `#submissionFormFile` if present) **without opening an OS file picker**. Toggleable in **AI Setup**. |
| **Additional Questions** | AI-assisted | Reads `sq_*` fields (`text`, `textarea`, `radio`, `checkbox`, `dropdown`, `listbox`) and reproducibility prompts, then drafts answers via NVIDIA NIM. Skipped when no extra questions exist. |
| **Final Submit Button** | Never touched | Only the inline **Add author** submit action is triggered; final paper submission stays strictly manual. |

---

## Paper Library & Documents

Manage multiple submissions from **Options → Paper Library**:

- **3 dedicated upload slots:**
  1. **PAPER PDF** (`.pdf` only) — parsed locally (page 1 via `pdfjs-dist`) and sent to NVIDIA NIM to extract title, abstract, and authors.
  2. **Supporting Document 1** *(optional)* — similarity report, AI score report, or any related attachment.
  3. **Supporting Document 2** *(optional)* — second supporting attachment.
- **Accepted supporting formats:** `.pdf`, `.doc`, `.docx`, `.png`, `.jpg`, `.jpeg`.
- **Edit after saving:** Click **Edit** on any saved paper card to update its title, abstract, comma-separated keywords, authors (primary contact, email, name, organization, country), and **replace or remove any of the 3 documents** without re-importing.
- **Automatic multi-file attachment:** Files are stored locally in Chrome and attached in order (`Paper PDF` → `Supporting Doc 1` → `Supporting Doc 2`) during **`Execute`**.

---

## Configuration

### Extension settings (**Options → AI Setup**)

| Setting | Default | Description |
| --- | --- | --- |
| **NVIDIA API Key** | — | Required for PDF extraction and answering additional questions. |
| **Tavily API Key** | — | Optional. Enables the `web_search` tool when a form question needs conference context. |
| **Model Name** | `nvidia/nemotron-3.5-lightning-30b-a3b` | Chat model called at `https://integrate.api.nvidia.com/v1/chat/completions`. |
| **Remember API Keys** | On | Encrypts keys with **AES-GCM-256** in `chrome.storage.local`. Turn off to keep keys in session memory only (`chrome.storage.session`). |
| **Auto-Attach PDF** | On | Automatically attaches the active paper PDF and supporting documents during **`Execute`**. |

### Build-time environment (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `MAX_CONFERENCES_TR` | `5` | Maximum number of `<tr>` rows processed from `#conferenceListFormTable` per batch run. Rebuild with `npm run build` after changing. |

> **Default model parameters:** `temperature: 1.0`, `top_p: 0.95`, `max_tokens: 16384`, `reasoning_effort: "low"`, `seed: 0`, `stream: false`. Structured JSON mode (`response_format: { "type": "json_object" }`) is enabled for PDF extraction.

---

## Privacy & Permissions

<p align="center">
  <img src="./assets/readme/security-boundary.svg" width="100%" alt="Security boundary diagram showing AES-GCM-256 key vault and PDF parsing inside Chrome, isolated from the CMT content script, calling only cmt3.research.microsoft.com, integrate.api.nvidia.com, and optional api.tavily.com directly">
</p>

- **Browser-only execution:** Requests go directly from the MV3 service worker to your configured endpoints—no intermediary backend or proxy.
- **Encrypted key storage:** When **Remember API Keys** is enabled, keys are encrypted at rest with a per-install AES-GCM-256 key via Web Crypto. When disabled, keys stay in `chrome.storage.session` and clear when Chrome closes.
- **Key isolation:** Content scripts never receive your API keys, and the service worker rejects runtime messages whose `sender.id` does not match the extension.
- **Chrome permissions:** `storage`, `unlimitedStorage` (for paper metadata, stored documents, and encrypted keys), and `tabs` (to open and track conference tabs in parallel).
- **Host permissions:** `https://cmt3.research.microsoft.com/*`, `https://integrate.api.nvidia.com/*`, and `https://api.tavily.com/*`.

---

## Good to Know

- **Check extracted countries:** Initial PDF extraction defaults author `countryCode` to `India`. Use **Edit** in **Paper Library** to adjust any co-author's country before running **`Execute`**.
- **Page 1 metadata extraction:** Only the first page of the Paper PDF is sent (up to 4,000 characters) to extract title, abstract, and authors. Edit title, abstract, keywords, authors, or documents anytime in **Paper Library**.
- **Keep opened tabs open:** Closing a conference tab before the batch finishes marks that row as **`FAIL`**.
- **Background tab timing:** When running all tabs simultaneously, Chrome may slightly throttle timers in inactive tabs, adding a second or two per tab while still finishing faster overall than sequential runs.
- **Upgrading from an older build:** If an older model name (such as `gemma4:31b`) is saved in browser storage, update **Model Name** to `nvidia/nemotron-3.5-lightning-30b-a3b` in **AI Setup** and re-enter your NVIDIA API key.
